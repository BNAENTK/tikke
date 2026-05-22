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
  // 선물 streak 추적: "userId:giftId" → 직전 repeatCount
  private giftStreakCounts = new Map<string, number>();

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
    // 이모티콘 중복 방지
    if (event.type === "emote") {
      const dedupMs = getSetting("soundEmoteDedupeMs") ?? 300;
      if (dedupMs > 0) {
        const now = Date.now();
        if (now - this.lastEmoteTime < dedupMs) return;
        this.lastEmoteTime = now;
      }
    }

    // 선물 재생 횟수 계산 (streak/배치 모두 정확하게)
    let playTimes = 1;
    if (event.type === "gift") {
      const g = event as unknown as { giftId?: number; isStreakEnd?: boolean; repeatCount?: number };
      const uid = (event.user?.userId ?? event.user?.uniqueId) ?? "anon";
      const key = `${uid}:${g.giftId ?? 0}`;
      const prev = this.giftStreakCounts.get(key) ?? 0;
      const curr = g.repeatCount ?? 1;
      // delta = 이번 이벤트로 새로 추가된 선물 수
      playTimes = Math.min(Math.max(1, curr - prev), 500);
      if (g.isStreakEnd !== false) {
        this.giftStreakCounts.delete(key);
      } else {
        this.giftStreakCounts.set(key, curr);
      }
    }

    for (const rule of this.rules) {
      if (!rule.enabled) continue;
      if (rule.eventType !== "*" && rule.eventType !== event.type) continue;
      if (!matchCondition(event, rule.condition)) continue;

      const file = this.files.get(rule.soundId);
      if (!file) continue;
      if (!isRemoteUrl(file.filePath) && !existsSync(file.filePath)) {
        console.warn(`[sound] File not found: ${file.filePath}`);
        continue;
      }
      for (let i = 0; i < playTimes; i++) {
        this.pushPlay(rule.id, file);
      }
      break;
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
