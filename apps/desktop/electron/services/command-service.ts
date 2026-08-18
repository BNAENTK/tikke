// 채팅 !명령어 트리거 → 오버레이/사운드/TTS 액션 실행 서비스
import type { TikkeEvent } from "@tikke/shared";
import { getDb, type CommandRow } from "./db";
import { overlayServer } from "./overlay-server";
import { soundService } from "./sound-service";
import { cloudOverlayService } from "./cloud-overlay";
import { topDonorService } from "./top-donor-service";
import { getSetting } from "./settings";
import { request as songRequest, noteFailure as noteSongFailure } from "./song-request";
import { getAnchorLeagueSummary } from "./league-cutoff-collector";
import type { BrowserWindow } from "electron";

export type CommandActionType =
  | "sound"
  | "marquee"
  | "fireworks"
  | "overlay_clear"
  | "tts"
  | "slotmachine"
  | "emoji_rain"
  | "welcome"
  | "roulette"
  | "tornado"
  | "goal_add"
  | "goal_reset";
export type CommandPermission = "all" | "follower" | "subscriber" | "top_gifter" | "moderator" | "team";

export interface CommandActionConfig {
  soundId?: string;
  text?: string;
  durationMs?: number;
  intensity?: number;
  emoji?: string;
  goalValue?: number;
  // meta — stored alongside action config in action_config_json
  permission?: CommandPermission;
  maxTriggersPerStream?: number;
}

export interface Command {
  id: string;
  command: string;
  actionType: CommandActionType;
  actionConfig: CommandActionConfig;
  cooldownSeconds: number;
  permission: CommandPermission;
  maxTriggersPerStream: number;
  enabled: boolean;
  createdAt: number;
}

export interface CommandLog {
  commandId: string;
  command: string;
  triggeredBy: string;
  timestamp: number;
}

function rowToCommand(row: CommandRow): Command {
  let actionConfig: CommandActionConfig = {};
  try { actionConfig = JSON.parse(row.action_config_json) as CommandActionConfig; } catch {}
  return {
    id: row.id,
    command: row.command,
    actionType: row.action_type as CommandActionType,
    actionConfig,
    cooldownSeconds: row.cooldown_seconds,
    permission: actionConfig.permission ?? "all",
    maxTriggersPerStream: actionConfig.maxTriggersPerStream ?? 0,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
  };
}

function readField(raw: Record<string, unknown> | undefined, user: Record<string, unknown> | undefined, key: string): unknown {
  if (raw?.[key] !== undefined) return raw[key];
  const ua = raw?.["userAttributes"] as Record<string, unknown> | undefined;
  if (ua?.[key] !== undefined) return ua[key];
  if (user?.[key] !== undefined) return user[key];
  return undefined;
}

function detectModerator(raw: Record<string, unknown> | undefined, user: Record<string, unknown> | undefined): boolean {
  if (Boolean(readField(raw, user, "isModerator"))) return true;
  const badgeSources = [raw?.["userBadges"], raw?.["badges"], (raw?.["userAttributes"] as Record<string, unknown> | undefined)?.["userBadges"]];
  for (const src of badgeSources) {
    if (!Array.isArray(src)) continue;
    for (const b of src as Record<string, unknown>[]) {
      if (String(b?.["type"] ?? "").toLowerCase().includes("moderator")) return true;
      if (Number(b?.["badgeSceneType"] ?? 0) === 1) return true;
    }
  }
  return false;
}

function detectSubscriber(raw: Record<string, unknown> | undefined, user: Record<string, unknown> | undefined): boolean {
  if (Boolean(readField(raw, user, "isSubscriber"))) return true;
  if (Number(readField(raw, user, "subscribingMonths") ?? 0) > 0) return true;
  if (Number(readField(raw, user, "subscriberLevel") ?? 0) > 0) return true;
  const badgeSources = [raw?.["userBadges"], raw?.["badges"], (raw?.["userAttributes"] as Record<string, unknown> | undefined)?.["userBadges"]];
  for (const src of badgeSources) {
    if (!Array.isArray(src)) continue;
    for (const b of src as Record<string, unknown>[]) {
      const url = String(b?.["url"] ?? "").toLowerCase();
      const type = String(b?.["type"] ?? "").toLowerCase();
      const scene = Number(b?.["badgeSceneType"] ?? 0);
      if (url.includes("/sub_") || type.includes("sub") || scene === 4 || scene === 7) return true;
    }
  }
  return false;
}

/** 신청곡도 같은 판정을 쓴다 — 권한 로직이 두 벌이면 언젠가 갈린다 */
export function checkPermission(
  permission: CommandPermission,
  raw: Record<string, unknown> | undefined,
  user: Record<string, unknown> | undefined,
): boolean {
  if (permission === "all") return true;
  const isMod = detectModerator(raw, user);
  if (isMod) return true; // 모더레이터는 모든 레벨 통과
  if (permission === "moderator") return false;
  if (permission === "follower") return Number(readField(raw, user, "followRole") ?? 0) >= 1;
  // 팀 멤버(구독 배지) — tiklive 가 chat raw 에 teamMemberLevel 을 넣어 준다
  if (permission === "team") return Number(readField(raw, user, "teamMemberLevel") ?? 0) >= 1;
  if (permission === "subscriber") return detectSubscriber(raw, user);
  if (permission === "top_gifter") {
    // TikTok 이벤트에 topGifterRank 필드가 없으므로 내부 topDonorService로 확인
    if (Number(readField(raw, user, "topGifterRank") ?? 0) > 0) return true;
    const top = topDonorService.getCurrentTop();
    const uid = String(user?.["uniqueId"] ?? "").toLowerCase();
    return !!top && !!uid && String(top.uniqueId ?? "").toLowerCase() === uid;
  }
  return false;
}

function applyTemplate(template: string, nick: string, args: string): string {
  return template
    .replace(/\{nickname\}/g, nick)
    .replace(/\{args\}/g, args);
}

class CommandService {
  private commands: Command[] = [];
  private cooldowns = new Map<string, number>(); // commandId → last triggered ms
  private triggerCounts = new Map<string, number>(); // commandId → count this stream
  private recentLogs: CommandLog[] = [];
  private win: BrowserWindow | null = null;
  private globalEnabled = true;

  init(win: BrowserWindow): void {
    this.win = win;
    this.reload();
  }

  setGlobalEnabled(enabled: boolean): void {
    this.globalEnabled = enabled;
  }

  /** 방송 시작 시 호출 — 스트림당 상한 카운터 초기화 */
  resetStreamCounts(): void {
    this.triggerCounts.clear();
  }

  reload(): void {
    this.commands = getDb().getCommands().map(rowToCommand);
    console.log(`[command] Loaded ${this.commands.length} commands`);
  }

  handleChatEvent(event: TikkeEvent): void {
    if (!this.globalEnabled) return;
    if (event.type !== "chat") return;
    const e = event as unknown as Record<string, unknown>;
    const message = String(e["message"] ?? "").trim();
    if (!message.startsWith("!")) return;

    const parts = message.split(/\s+/);
    const trigger = parts[0].toLowerCase();
    const args = parts.slice(1).join(" ");

    const raw = event.raw as Record<string, unknown> | undefined;
    const user = e["user"] as Record<string, unknown> | undefined;
    const nick = String(user?.["nickname"] ?? user?.["uniqueId"] ?? "");

    // 내장 명령 — 신청곡. 쿨다운·큐 상한은 song-request 안에서 판정한다(거기서만 상태를 안다).
    // 여기서 미리 막으면 검색 실패로 못 들어간 경우에도 쿨다운을 태우게 된다(TIK SCAN 결함).
    const songCmd = String(getSetting("songRequestCommand") ?? "!신청").trim().toLowerCase();
    if (songCmd && trigger === songCmd) {
      const uid = String(user?.["uniqueId"] ?? "");
      if (args.trim() && uid) {
        void songRequest(args.trim(), nick || uid, uid, raw, user).then((r) => {
          // 안내 음성은 끌 수 있다 — 신청이 몰리는 방송에서는 곡 제목을 매번 읽어 시끄럽다.
          // 기본은 켜짐(지금까지와 동일).
          if (r.ok && getSetting("songRequestTtsAnnounce" as never) !== false) {
            this.win?.webContents.send("tikke:tts:speak", { text: `${nick} 님 신청곡 ${r.item.title} 담았습니다` });
          }
          // 실패는 TTS 로 읽지 않는다(매번 읽으면 시끄럽다). 대신 **기록은 남긴다** —
          // 예전엔 통째로 버려서 방송인이 "왜 안 되는지" 알 수단이 하나도 없었다.
          if (!r.ok) noteSongFailure(nick || uid, args.trim(), r.reason);
        });
      }
      return;
    }

    // 내장 명령 !리그 — 앵커 리그 현황 TTS 응답 (30초 쿨다운, 사용자 명령보다 먼저)
    if (trigger === "!리그") {
      const last = this.cooldowns.get("builtin:league") ?? 0;
      if (Date.now() - last >= 30_000) {
        this.cooldowns.set("builtin:league", Date.now());
        const displayId = String(getSetting("lastConnectedUsername") ?? "").trim();
        if (displayId) {
          void getAnchorLeagueSummary(displayId).then((text) => {
            if (text) this.win?.webContents.send("tikke:tts:speak", { text });
          });
        }
      }
      return;
    }

    for (const cmd of this.commands) {
      if (!cmd.enabled) continue;
      if (cmd.command.toLowerCase() !== trigger) continue;

      // 권한 체크
      if (!checkPermission(cmd.permission, raw, user)) {
        console.log(`[command] '${cmd.command}' permission denied for @${nick} (requires ${cmd.permission})`);
        continue;
      }

      // 쿨다운 체크
      const last = this.cooldowns.get(cmd.id) ?? 0;
      if (cmd.cooldownSeconds > 0 && Date.now() - last < cmd.cooldownSeconds * 1000) {
        console.log(`[command] '${cmd.command}' on cooldown`);
        continue;
      }

      // 스트림당 상한 체크
      if (cmd.maxTriggersPerStream > 0) {
        const count = this.triggerCounts.get(cmd.id) ?? 0;
        if (count >= cmd.maxTriggersPerStream) {
          console.log(`[command] '${cmd.command}' maxTriggers reached (${count})`);
          continue;
        }
        this.triggerCounts.set(cmd.id, count + 1);
      }

      this.cooldowns.set(cmd.id, Date.now());

      const log: CommandLog = { commandId: cmd.id, command: cmd.command, triggeredBy: nick, timestamp: Date.now() };
      this.recentLogs = [...this.recentLogs.slice(-49), log];
      this.win?.webContents.send("tikke:command:triggered", log);

      console.log(`[command] '${cmd.command}' triggered by @${nick} args="${args}"`);
      this.executeAction(cmd, nick, args);
      break;
    }
  }

  private executeAction(cmd: Command, triggeredBy: string, args: string): void {
    const cfg = cmd.actionConfig;
    switch (cmd.actionType) {
      case "sound":
        if (cfg.soundId) soundService.playFile(cfg.soundId);
        break;
      case "marquee": {
        const raw = cfg.text ?? `{nickname}님이 ${cmd.command} 실행!`;
        const text = applyTemplate(raw, triggeredBy, args);
        const msg = { type: "marquee" as const, text, durationMs: cfg.durationMs ?? 5000 };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
      case "fireworks": {
        const msg = { type: "fireworks" as const, intensity: cfg.intensity ?? 3, durationMs: cfg.durationMs ?? 3000 };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
      case "overlay_clear":
        overlayServer.broadcast({ type: "clear" });
        void cloudOverlayService.broadcastMessage({ type: "clear" });
        break;
      case "tts":
        if (cfg.text) {
          const text = applyTemplate(cfg.text, triggeredBy, args);
          this.win?.webContents.send("tikke:tts:speak", { text });
        }
        break;
      case "slotmachine": {
        const msg = { type: "slotmachine" as const };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
      case "emoji_rain": {
        const msg = { type: "emoji_rain" as const, emoji: cfg.emoji ?? "🎉" };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
      case "welcome": {
        const msg = { type: "welcome" as const, user: { nickname: triggeredBy, uniqueId: triggeredBy } };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
      case "roulette": {
        const msg = { type: "roulette" as const };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
      case "tornado": {
        const msg = { type: "tornado" as const, payload: { giftImageUrl: "", diamonds: 1, repeat: 1 } };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
      case "goal_add": {
        const msg = { type: "goal_add" as const, value: cfg.goalValue ?? 1 };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
      case "goal_reset": {
        const msg = { type: "goal_reset" as const };
        overlayServer.broadcast(msg);
        void cloudOverlayService.broadcastMessage(msg);
        break;
      }
    }
  }

  getRecentLogs(): CommandLog[] { return [...this.recentLogs]; }

  getCommands(): Command[] { return [...this.commands]; }

  addCommand(cmd: Command): { error?: string } {
    if (!cmd.command.trim()) return { error: "명령어를 입력하세요." };
    if (!cmd.command.startsWith("!")) return { error: "명령어는 !로 시작해야 합니다." };
    const configJson = JSON.stringify({
      ...cmd.actionConfig,
      permission: cmd.permission,
      maxTriggersPerStream: cmd.maxTriggersPerStream,
    });
    getDb().addCommand({
      id: cmd.id,
      command: cmd.command,
      action_type: cmd.actionType,
      action_config_json: configJson,
      cooldown_seconds: cmd.cooldownSeconds,
      enabled: cmd.enabled ? 1 : 0,
      created_at: cmd.createdAt,
    });
    this.commands = this.commands.filter((c) => c.id !== cmd.id);
    this.commands.push(cmd);
    return {};
  }

  updateCommand(cmd: Command): void {
    const configJson = JSON.stringify({
      ...cmd.actionConfig,
      permission: cmd.permission,
      maxTriggersPerStream: cmd.maxTriggersPerStream,
    });
    getDb().updateCommand({
      id: cmd.id,
      command: cmd.command,
      action_type: cmd.actionType,
      action_config_json: configJson,
      cooldown_seconds: cmd.cooldownSeconds,
      enabled: cmd.enabled ? 1 : 0,
      created_at: cmd.createdAt,
    });
    const i = this.commands.findIndex((c) => c.id === cmd.id);
    if (i >= 0) this.commands[i] = cmd;
  }

  removeCommand(id: string): void {
    getDb().deleteCommand(id);
    this.commands = this.commands.filter((c) => c.id !== id);
    this.cooldowns.delete(id);
    this.triggerCounts.delete(id);
  }

  toggleCommand(id: string, enabled: boolean): void {
    getDb().toggleCommand(id, enabled);
    const cmd = this.commands.find((c) => c.id === id);
    if (cmd) cmd.enabled = enabled;
  }
}

export const commandService = new CommandService();
