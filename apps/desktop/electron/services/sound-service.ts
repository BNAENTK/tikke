import { existsSync } from "fs";
import { randomUUID } from "crypto";
import type { BrowserWindow } from "electron";
import type { TikkeEvent } from "@tikke/shared";
import { getDb, type SoundFileRow, type SoundRuleRow } from "./db";
import { getSetting } from "./settings";

export interface SoundFile {
  id: string;
  name: string;
  filePath: string;
  durationMs: number | null;
  volume: number;
  playbackRate: number; // 재생 배속 (0.5~2.0)
  createdAt: number;
}

export interface SoundCondition {
  giftId?: number;
  giftName?: string;
  minDiamonds?: number;
  contains?: string;
}

export interface SoundRule {
  id: string;
  eventType: string;
  condition: SoundCondition;
  soundId: string;
  enabled: boolean;
  createdAt: number;
}

export interface SoundPlayPayload {
  ruleId: string;
  fileId: string;
  url: string;
  volume: number;
  playbackRate: number;
  name: string;
}

const ALLOWED_EXTENSIONS = new Set([".mp3", ".wav", ".ogg", ".m4a", ".flac"]);

function isRemoteUrl(filePath: string): boolean {
  return filePath.startsWith("https://") || filePath.startsWith("http://");
}

function rowToFile(row: SoundFileRow): SoundFile {
  return {
    id: row.id,
    name: row.name,
    filePath: row.file_path,
    durationMs: row.duration_ms,
    volume: row.volume,
    playbackRate: row.playback_rate || 1,
    createdAt: row.created_at,
  };
}

function rowToRule(row: SoundRuleRow): SoundRule {
  let condition: SoundCondition = {};
  try {
    condition = JSON.parse(row.condition_json) as SoundCondition;
  } catch {}
  return {
    id: row.id,
    eventType: row.event_type,
    condition,
    soundId: row.sound_id,
    enabled: row.enabled === 1,
    createdAt: row.created_at,
  };
}

function isAllowedExtension(filePath: string): boolean {
  const lower = filePath.toLowerCase();
  return [...ALLOWED_EXTENSIONS].some((ext) => lower.endsWith(ext));
}

function matchCondition(event: TikkeEvent, cond: SoundCondition): boolean {
  const e = event as unknown as Record<string, unknown>;
  if (cond.giftId !== undefined) {
    // giftId 우선: 일치하면 giftName 체크 불필요
    if (Number(e["giftId"]) !== Number(cond.giftId)) return false;
  } else if (cond.giftName !== undefined) {
    // giftId 없을 때만 giftName 체크 (대소문자 무시)
    const evName = typeof e["giftName"] === "string" ? e["giftName"].toLowerCase() : "";
    if (evName !== cond.giftName.toLowerCase()) return false;
  }
  if (cond.minDiamonds !== undefined) {
    const d = Number(e["diamondCount"]) || 0;
    if (d < cond.minDiamonds) return false;
  }
  if (cond.contains !== undefined) {
    const msg = typeof e["message"] === "string" ? e["message"] : "";
    if (!msg.includes(cond.contains)) return false;
  }
  return true;
}

class SoundService {
  private files = new Map<string, SoundFile>();
  private rules: SoundRule[] = [];
  private win: BrowserWindow | null = null;
  private lastEmoteTime = 0;

  init(win: BrowserWindow): void {
    this.win = win;
    this.reload();
  }

  reload(): void {
    const db = getDb();
    this.files = new Map(db.getSoundFiles().map((r) => [r.id, rowToFile(r)]));
    this.rules = db.getSoundRules().map(rowToRule);
    console.log(`[sound] loaded ${this.files.size} files, ${this.rules.length} rules`);
  }

  handleEvent(event: TikkeEvent): void {
    // 전역 사운드 토글 — soundEnabled=false면 재생 안 함 (틱피니티 "Sounds enabled" 대응)
    if (getSetting("soundEnabled") === false) return;

    // 이모티콘 중복 방지
    if (event.type === "emote") {
      const dedupMs = getSetting("soundEmoteDedupeMs") ?? 300;
      if (dedupMs > 0) {
        const now = Date.now();
        if (now - this.lastEmoteTime < dedupMs) return;
        this.lastEmoteTime = now;
      }
    }

    // 선물 재생 횟수 계산
    let playTimes = 1;
    if (event.type === "gift") {
      const g = event as unknown as { isStreakEnd?: boolean; repeatCount?: number };
      // streak 중간 이벤트 스킵 — 최종/단독 이벤트에서 repeatCount 전체 재생
      if (g.isStreakEnd === false) return;
      playTimes = Math.min(g.repeatCount ?? 1, 500);
    }

    // 매칭 규칙 전체 수집 후 재생 1회마다 랜덤 선택
    const candidates: { rule: SoundRule; file: SoundFile }[] = [];
    for (const rule of this.rules) {
      if (!rule.enabled) continue;
      if (rule.eventType !== "*" && rule.eventType !== event.type) continue;
      if (!matchCondition(event, rule.condition)) continue;
      const file = this.files.get(rule.soundId);
      if (!file) continue;
      if (!isRemoteUrl(file.filePath) && !existsSync(file.filePath)) continue;
      candidates.push({ rule, file });
    }
    if (candidates.length === 0) return;

    // 연속 선물(streak)은 재생마다 다시 추첨한다. 이벤트당 1회만 뽑으면
    // 장미 5연타에 같은 음원이 5번 반복돼 랜덤이 안 도는 것처럼 보인다.
    for (let i = 0; i < playTimes; i++) {
      const { rule, file } = candidates[Math.floor(Math.random() * candidates.length)];
      this.pushPlay(rule.id, file);
    }
  }

  playFile(id: string): void {
    const file = this.files.get(id);
    if (!file) { console.warn(`[sound] playFile: id not in library: ${id}`); return; }
    if (!isRemoteUrl(file.filePath) && !existsSync(file.filePath)) {
      console.warn(`[sound] playFile: file not on disk: ${file.filePath}`);
      return;
    }
    this.pushPlay(randomUUID(), file);
  }

  playFileWithVolume(id: string, volume: number): void {
    const file = this.files.get(id);
    if (!file) { console.warn(`[sound] playFileWithVolume: id not in library: ${id}`); return; }
    if (!isRemoteUrl(file.filePath) && !existsSync(file.filePath)) {
      console.warn(`[sound] playFileWithVolume: file not on disk: ${file.filePath}`);
      return;
    }
    const overridden: SoundFile = { ...file, volume: Math.max(0, Math.min(1, volume)) };
    this.pushPlay(randomUUID(), overridden);
  }

  stopAll(): void {
    this.win?.webContents.send("tikke:sound:stopAll");
  }

  private pushPlay(ruleId: string, file: SoundFile): void {
    const url = isRemoteUrl(file.filePath)
      ? file.filePath
      : `tikke-sound://x/${file.filePath.replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/")}`;
    const payload: SoundPlayPayload = {
      ruleId,
      fileId: file.id,
      url,
      volume: file.volume,
      playbackRate: file.playbackRate || 1,
      name: file.name,
    };
    this.win?.webContents.send("tikke:sound:play", payload);
  }

  // ── CRUD ──────────────────────────────────────────────────────────────────

  getFiles(): SoundFile[] {
    return [...this.files.values()].sort((a, b) => a.createdAt - b.createdAt);
  }

  addFile(file: SoundFile): { error?: string } {
    if (!isRemoteUrl(file.filePath)) {
      if (!isAllowedExtension(file.filePath)) {
        return { error: "지원하지 않는 파일 형식입니다. (mp3, wav, ogg, m4a, flac)" };
      }
      if (!existsSync(file.filePath)) {
        return { error: "파일을 찾을 수 없습니다." };
      }
    }
    getDb().addSoundFile({
      id: file.id,
      name: file.name,
      file_path: file.filePath,
      duration_ms: file.durationMs,
      volume: file.volume,
      playback_rate: file.playbackRate ?? 1,
      created_at: file.createdAt,
    });
    this.files.set(file.id, file);
    return {};
  }

  removeFile(id: string): void {
    getDb().deleteSoundFile(id);
    this.files.delete(id);
    this.rules = this.rules.filter((r) => r.soundId !== id);
  }

  updateVolume(id: string, volume: number): void {
    const clamped = Math.max(0, Math.min(1, volume));
    getDb().updateSoundFileVolume(id, clamped);
    const file = this.files.get(id);
    if (file) file.volume = clamped;
  }

  updateRate(id: string, rate: number): void {
    const clamped = Math.max(0.5, Math.min(2, rate));
    getDb().updateSoundFileRate(id, clamped);
    const file = this.files.get(id);
    if (file) file.playbackRate = clamped;
  }

  getRules(): SoundRule[] {
    return [...this.rules];
  }

  addRule(rule: SoundRule): { error?: string } {
    if (!this.files.has(rule.soundId)) {
      return { error: "존재하지 않는 사운드 파일입니다." };
    }
    getDb().addSoundRule({
      id: rule.id,
      event_type: rule.eventType,
      condition_json: JSON.stringify(rule.condition),
      sound_id: rule.soundId,
      enabled: rule.enabled ? 1 : 0,
      created_at: rule.createdAt,
    });
    this.rules = this.rules.filter((r) => r.id !== rule.id);
    this.rules.push(rule);
    return {};
  }

  removeRule(id: string): void {
    getDb().deleteSoundRule(id);
    this.rules = this.rules.filter((r) => r.id !== id);
  }

  toggleRule(id: string, enabled: boolean): void {
    getDb().toggleSoundRule(id, enabled);
    const rule = this.rules.find((r) => r.id === id);
    if (rule) rule.enabled = enabled;
  }
}

export const soundService = new SoundService();
