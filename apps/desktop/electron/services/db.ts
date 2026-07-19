import { app } from "electron";
import { join } from "path";
import { readFileSync, writeFileSync, existsSync, renameSync, copyFileSync, mkdirSync, statSync } from "fs";
import initSqlJs, { type Database } from "sql.js";
import { DEFAULT_APP_SETTINGS } from "./default-settings";

export interface EventLogRow {
  id: string;
  type: string;
  payload: string;
  created_at: number;
}

export interface SoundFileRow {
  id: string;
  name: string;
  file_path: string;
  duration_ms: number | null;
  volume: number;
  playback_rate: number;
  created_at: number;
}

export interface SoundRuleRow {
  id: string;
  event_type: string;
  condition_json: string;
  sound_id: string;
  enabled: number;
  created_at: number;
}

export interface OverlayRuleRow {
  id: string;
  trigger_type: string;
  overlay_type: string;
  config_json: string;
  enabled: number;
  created_at: number;
}

export interface CommandRow {
  id: string;
  command: string;
  action_type: string;
  action_config_json: string;
  cooldown_seconds: number;
  enabled: number;
  created_at: number;
}

export interface DbService {
  getSettings(key: string): string | undefined;
  setSettings(key: string, value: string): void;
  getAllSettingsRows(): Array<{ key: string; value: string }>;
  logEvent(id: string, type: string, payload: string): void;
  getRecentEvents(limit: number): EventLogRow[];

  getSoundFiles(): SoundFileRow[];
  addSoundFile(row: SoundFileRow): void;
  deleteSoundFile(id: string): void;
  updateSoundFileVolume(id: string, volume: number): void;
  updateSoundFileRate(id: string, rate: number): void;

  getSoundRules(): SoundRuleRow[];
  addSoundRule(row: SoundRuleRow): void;
  deleteSoundRule(id: string): void;
  toggleSoundRule(id: string, enabled: boolean): void;

  getOverlayRules(): OverlayRuleRow[];
  addOverlayRule(row: OverlayRuleRow): void;
  deleteOverlayRule(id: string): void;
  toggleOverlayRule(id: string, enabled: boolean): void;

  getCommands(): CommandRow[];
  addCommand(row: CommandRow): void;
  deleteCommand(id: string): void;
  updateCommand(row: CommandRow): void;
  toggleCommand(id: string, enabled: boolean): void;

  persistNow(): void;
  backupNow(): void;
  close(): void;
}

const MIGRATION_SQL = `
CREATE TABLE IF NOT EXISTS app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS event_logs (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,
  payload TEXT NOT NULL,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sound_files (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  file_path TEXT NOT NULL,
  duration_ms INTEGER,
  volume REAL DEFAULT 1,
  playback_rate REAL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sound_rules (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  condition_json TEXT NOT NULL,
  sound_id TEXT NOT NULL,
  enabled INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS tts_rules (
  id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  condition_json TEXT NOT NULL,
  config_json TEXT NOT NULL,
  enabled INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS overlay_rules (
  id TEXT PRIMARY KEY,
  trigger_type TEXT NOT NULL,
  overlay_type TEXT NOT NULL,
  config_json TEXT NOT NULL,
  enabled INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS commands (
  id TEXT PRIMARY KEY,
  command TEXT NOT NULL UNIQUE,
  action_type TEXT NOT NULL,
  action_config_json TEXT NOT NULL,
  cooldown_seconds INTEGER DEFAULT 0,
  enabled INTEGER DEFAULT 1,
  created_at INTEGER NOT NULL
);
`;

class SqlJsDbService implements DbService {
  private db: Database;
  private dbPath: string;
  private dirty = false;
  private flushTimer: ReturnType<typeof setInterval> | null = null;
  private logCount = 0;

  constructor(db: Database, dbPath: string) {
    this.db = db;
    this.dbPath = dbPath;
    this.db.run(MIGRATION_SQL);
    // 기존 DB 컬럼 추가 마이그레이션 — 이미 있으면 에러 무시
    try { this.db.run("ALTER TABLE sound_files ADD COLUMN playback_rate REAL DEFAULT 1"); } catch { /* 컬럼 존재 */ }
    this.seedDefaults();
    this.flushTimer = setInterval(() => {
      if (this.dirty) this.persist();
    }, 10_000);
  }

  getSettings(key: string): string | undefined {
    const stmt = this.db.prepare("SELECT value FROM app_settings WHERE key = ?");
    stmt.bind([key]);
    if (stmt.step()) {
      const row = stmt.getAsObject() as { value: string };
      stmt.free();
      return row.value;
    }
    stmt.free();
    return undefined;
  }

  setSettings(key: string, value: string): void {
    this.db.run(
      "INSERT INTO app_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at",
      [key, value, Date.now()]
    );
    this.dirty = true;
  }

  getAllSettingsRows(): Array<{ key: string; value: string }> {
    const rows: Array<{ key: string; value: string }> = [];
    const stmt = this.db.prepare("SELECT key, value FROM app_settings");
    while (stmt.step()) rows.push(stmt.getAsObject() as { key: string; value: string });
    stmt.free();
    return rows;
  }

  logEvent(id: string, type: string, payload: string): void {
    this.db.run(
      "INSERT OR IGNORE INTO event_logs (id, type, payload, created_at) VALUES (?, ?, ?, ?)",
      [id, type, payload, Date.now()]
    );
    // 매 insert마다 정렬+서브쿼리 DELETE는 비쌈(sql.js=순수JS, 메인스레드). 200건마다만 정리 → 상한 ~5200 허용.
    if (++this.logCount >= 200) {
      this.logCount = 0;
      this.db.run(
        "DELETE FROM event_logs WHERE id NOT IN (SELECT id FROM event_logs ORDER BY created_at DESC LIMIT 5000)"
      );
    }
    this.dirty = true;
  }

  getRecentEvents(limit: number): EventLogRow[] {
    const stmt = this.db.prepare(
      "SELECT id, type, payload, created_at FROM event_logs ORDER BY created_at DESC LIMIT ?"
    );
    stmt.bind([limit]);
    const rows: EventLogRow[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as EventLogRow);
    }
    stmt.free();
    return rows;
  }

  // ── Sound Files ────────────────────────────────────────────────────────────

  getSoundFiles(): SoundFileRow[] {
    const stmt = this.db.prepare(
      "SELECT id, name, file_path, duration_ms, volume, playback_rate, created_at FROM sound_files ORDER BY created_at ASC"
    );
    const rows: SoundFileRow[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as SoundFileRow);
    }
    stmt.free();
    return rows;
  }

  addSoundFile(row: SoundFileRow): void {
    this.db.run(
      "INSERT OR REPLACE INTO sound_files (id, name, file_path, duration_ms, volume, playback_rate, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [row.id, row.name, row.file_path, row.duration_ms ?? null, row.volume, row.playback_rate ?? 1, row.created_at]
    );
    this.dirty = true;
  }

  deleteSoundFile(id: string): void {
    this.db.run("DELETE FROM sound_files WHERE id = ?", [id]);
    this.db.run("DELETE FROM sound_rules WHERE sound_id = ?", [id]);
    this.dirty = true;
  }

  updateSoundFileVolume(id: string, volume: number): void {
    this.db.run("UPDATE sound_files SET volume = ? WHERE id = ?", [volume, id]);
    this.dirty = true;
  }

  updateSoundFileRate(id: string, rate: number): void {
    this.db.run("UPDATE sound_files SET playback_rate = ? WHERE id = ?", [rate, id]);
    this.dirty = true;
  }

  // ── Sound Rules ────────────────────────────────────────────────────────────

  getSoundRules(): SoundRuleRow[] {
    const stmt = this.db.prepare(
      "SELECT id, event_type, condition_json, sound_id, enabled, created_at FROM sound_rules ORDER BY created_at ASC"
    );
    const rows: SoundRuleRow[] = [];
    while (stmt.step()) {
      rows.push(stmt.getAsObject() as unknown as SoundRuleRow);
    }
    stmt.free();
    return rows;
  }

  addSoundRule(row: SoundRuleRow): void {
    this.db.run(
      "INSERT OR REPLACE INTO sound_rules (id, event_type, condition_json, sound_id, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [row.id, row.event_type, row.condition_json, row.sound_id, row.enabled, row.created_at]
    );
    this.dirty = true;
  }

  deleteSoundRule(id: string): void {
    this.db.run("DELETE FROM sound_rules WHERE id = ?", [id]);
    this.dirty = true;
  }

  toggleSoundRule(id: string, enabled: boolean): void {
    this.db.run("UPDATE sound_rules SET enabled = ? WHERE id = ?", [enabled ? 1 : 0, id]);
    this.dirty = true;
  }

  // ── Overlay Rules ──────────────────────────────────────────────────────────

  getOverlayRules(): OverlayRuleRow[] {
    const stmt = this.db.prepare(
      "SELECT id, trigger_type, overlay_type, config_json, enabled, created_at FROM overlay_rules ORDER BY created_at ASC"
    );
    const rows: OverlayRuleRow[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject() as unknown as OverlayRuleRow);
    stmt.free();
    return rows;
  }

  addOverlayRule(row: OverlayRuleRow): void {
    this.db.run(
      "INSERT OR REPLACE INTO overlay_rules (id, trigger_type, overlay_type, config_json, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?)",
      [row.id, row.trigger_type, row.overlay_type, row.config_json, row.enabled, row.created_at]
    );
    this.dirty = true;
  }

  deleteOverlayRule(id: string): void {
    this.db.run("DELETE FROM overlay_rules WHERE id = ?", [id]);
    this.dirty = true;
  }

  toggleOverlayRule(id: string, enabled: boolean): void {
    this.db.run("UPDATE overlay_rules SET enabled = ? WHERE id = ?", [enabled ? 1 : 0, id]);
    this.dirty = true;
  }

  // ── Commands ───────────────────────────────────────────────────────────────

  getCommands(): CommandRow[] {
    const stmt = this.db.prepare(
      "SELECT id, command, action_type, action_config_json, cooldown_seconds, enabled, created_at FROM commands ORDER BY created_at ASC"
    );
    const rows: CommandRow[] = [];
    while (stmt.step()) rows.push(stmt.getAsObject() as unknown as CommandRow);
    stmt.free();
    return rows;
  }

  addCommand(row: CommandRow): void {
    this.db.run(
      "INSERT OR REPLACE INTO commands (id, command, action_type, action_config_json, cooldown_seconds, enabled, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [row.id, row.command, row.action_type, row.action_config_json, row.cooldown_seconds, row.enabled, row.created_at]
    );
    this.dirty = true;
  }

  deleteCommand(id: string): void {
    this.db.run("DELETE FROM commands WHERE id = ?", [id]);
    this.dirty = true;
  }

  updateCommand(row: CommandRow): void {
    this.db.run(
      "UPDATE commands SET command = ?, action_type = ?, action_config_json = ?, cooldown_seconds = ?, enabled = ? WHERE id = ?",
      [row.command, row.action_type, row.action_config_json, row.cooldown_seconds, row.enabled, row.id]
    );
    this.dirty = true;
  }

  toggleCommand(id: string, enabled: boolean): void {
    this.db.run("UPDATE commands SET enabled = ? WHERE id = ?", [enabled ? 1 : 0, id]);
    this.dirty = true;
  }

  // ── Internal ───────────────────────────────────────────────────────────────

  // 신규 사용자 — 미존재 키만 default 값으로 seed. 기존 키는 변경 X.
  private seedDefaults(): void {
    try {
      const now = Date.now();
      const stmt = this.db.prepare(
        "INSERT OR IGNORE INTO app_settings (key, value, updated_at) VALUES (?, ?, ?)",
      );
      let inserted = 0;
      for (const [k, v] of Object.entries(DEFAULT_APP_SETTINGS)) {
        stmt.run([k, v, now]);
        inserted++;
      }
      stmt.free();
      this.dirty = true;
      console.log(`[db] seeded ${inserted} default settings (existing keys preserved)`);
    } catch (err) {
      console.warn("[db] seedDefaults failed:", err);
    }
  }

  persistNow(): void { this.persist(); }

  // 원자적 쓰기 — tmp에 완성 후 rename. 업데이트 설치 등으로 쓰기 도중 프로세스가
  // 강제 종료돼도 기존 tikke.db는 온전하게 남는다(잘린/0바이트 파일 방지).
  persist(): void {
    try {
      const data = this.db.export();
      const tmpPath = `${this.dbPath}.tmp`;
      writeFileSync(tmpPath, Buffer.from(data));
      renameSync(tmpPath, this.dbPath);
      this.dirty = false;
    } catch (err) {
      console.error("[db] Failed to persist:", err);
    }
  }

  // 백업 2곳 — userData 안(.bak) + userData 밖(설치/삭제로 userData가 날아가도 생존).
  backupNow(): void {
    try {
      const data = this.db.export();
      const buf = Buffer.from(data);
      writeFileSync(`${this.dbPath}.bak`, buf);
      const extDir = getExternalBackupDir();
      mkdirSync(extDir, { recursive: true });
      writeFileSync(join(extDir, "tikke.db.bak"), buf);
    } catch (err) {
      console.warn("[db] backupNow failed:", err);
    }
  }

  close(): void {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    if (this.dirty) this.persist();
    this.backupNow();
    this.db.close();
  }
}

let instance: DbService | null = null;
// 이번 실행에서 DB를 새로 만들었는지(기존 데이터 없음) — 클라우드 자동 복원 게이트용
let freshlyCreated = false;
// initDb 전에 fallback으로 들어온 setSettings — 실제 DB 로드 후 이관
let pendingEarlyWrites: Map<string, string> | null = null;

function getExternalBackupDir(): string {
  // userData(%APPDATA%/Tikke) 밖 — 설치/제거로 userData가 삭제돼도 백업은 생존
  return join(app.getPath("appData"), "Tikke-backup");
}

export function dbWasFreshlyCreated(): boolean {
  return freshlyCreated;
}

// 유효한(테이블 조회 가능한) DB 파일만 통과. 0바이트/잘린 파일은 sql.js가
// 조용히 빈 DB로 열어버리므로 반드시 내용 검증까지 한다.
function tryLoadDbFile(SQL: Awaited<ReturnType<typeof initSqlJs>>, path: string): Database | null {
  try {
    if (!existsSync(path)) return null;
    if (statSync(path).size === 0) return null;
    const db = new SQL.Database(readFileSync(path));
    const stmt = db.prepare("SELECT count(*) AS c FROM app_settings");
    stmt.step();
    const { c } = stmt.getAsObject() as { c: number };
    stmt.free();
    if (c === 0) { db.close(); return null; } // 빈 스키마 — 실데이터 없음
    return db;
  } catch {
    return null;
  }
}

export async function initDb(): Promise<void> {
  // getDb()가 initDb 전에 호출되면 InMemoryFallback이 instance를 선점한다.
  // 조기 반환하면 실제 DB를 영영 안 읽어 설정이 매번 기본값이 되므로(1.8.150~152 버그),
  // fallback은 실제 SQLite로 반드시 교체한다. fallback에 쌓인 초기 쓰기는 실제 DB로 이관.
  if (instance instanceof InMemoryFallback) {
    const early = instance.exportSettings();
    if (early.size > 0) console.warn(`[db] replacing pre-init fallback (${early.size} early writes will be merged)`);
    instance = null;
    pendingEarlyWrites = early;
  }
  if (instance) return;

  const userData = app.getPath("userData");
  const dbPath = join(userData, "tikke.db");

  try {
    const wasmPath = app.isPackaged
      ? join(process.resourcesPath, "sql-wasm.wasm")
      : require.resolve("sql.js/dist/sql-wasm.wasm");

    const SQL = await initSqlJs({ locateFile: () => wasmPath });

    // 1) 본 파일 → 2) userData 백업 → 3) 외부 백업 순서로 복구 시도
    let db = tryLoadDbFile(SQL, dbPath);
    let source = "primary";

    if (!db && existsSync(dbPath) && statSync(dbPath).size > 0) {
      // 파일은 있는데 손상 — 진단용으로 보존(덮어쓰지 않음)
      try {
        copyFileSync(dbPath, `${dbPath}.corrupt-${Date.now()}`);
        console.warn(`[db] corrupt db file preserved: ${dbPath}.corrupt-*`);
      } catch { /* 보존 실패해도 복구는 계속 */ }
    }

    if (!db) { db = tryLoadDbFile(SQL, `${dbPath}.bak`); source = "userData backup"; }
    if (!db) { db = tryLoadDbFile(SQL, join(getExternalBackupDir(), "tikke.db.bak")); source = "external backup"; }

    if (!db) {
      db = new SQL.Database();
      source = "new";
      freshlyCreated = true;
    }

    instance = new SqlJsDbService(db, dbPath);
    if (pendingEarlyWrites) {
      for (const [k, v] of pendingEarlyWrites) instance.setSettings(k, v);
      pendingEarlyWrites = null;
    }
    if (source !== "primary") {
      // 복구/신규 생성 즉시 본 파일로 영속화
      instance.persistNow();
    }
    console.log(`[db] SQLite ready at ${dbPath} (source: ${source})`);
  } catch (err) {
    console.error("[db] Failed to initialize SQLite, falling back to in-memory:", err);
    instance = new InMemoryFallback();
  }
}

export function getDb(): DbService {
  if (!instance) {
    console.warn("[db] getDb() called before initDb(). Using temporary in-memory store.");
    instance = new InMemoryFallback();
  }
  return instance;
}

export function closeDb(): void {
  instance?.close();
  instance = null;
}

class InMemoryFallback implements DbService {
  private settings = new Map<string, string>();
  private events: EventLogRow[] = [];
  private soundFiles: SoundFileRow[] = [];
  private soundRules: SoundRuleRow[] = [];
  private overlayRules: OverlayRuleRow[] = [];
  private commands: CommandRow[] = [];

  getSettings(key: string): string | undefined { return this.settings.get(key); }
  setSettings(key: string, value: string): void { this.settings.set(key, value); }
  getAllSettingsRows(): Array<{ key: string; value: string }> { return [...this.settings].map(([key, value]) => ({ key, value })); }
  persistNow(): void { /* in-memory: no-op */ }
  backupNow(): void { /* in-memory: no-op */ }
  // initDb가 실제 DB로 교체할 때 pre-init 쓰기를 이관하기 위한 스냅샷
  exportSettings(): Map<string, string> { return new Map(this.settings); }

  logEvent(id: string, type: string, payload: string): void {
    this.events.push({ id, type, payload, created_at: Date.now() });
    if (this.events.length > 5000) this.events.shift();
  }

  getRecentEvents(limit: number): EventLogRow[] {
    return [...this.events].reverse().slice(0, limit);
  }

  getSoundFiles(): SoundFileRow[] { return [...this.soundFiles]; }
  addSoundFile(row: SoundFileRow): void {
    this.soundFiles = this.soundFiles.filter((f) => f.id !== row.id);
    this.soundFiles.push(row);
  }
  deleteSoundFile(id: string): void {
    this.soundFiles = this.soundFiles.filter((f) => f.id !== id);
    this.soundRules = this.soundRules.filter((r) => r.sound_id !== id);
  }
  updateSoundFileVolume(id: string, volume: number): void {
    const f = this.soundFiles.find((x) => x.id === id);
    if (f) f.volume = volume;
  }
  updateSoundFileRate(id: string, rate: number): void {
    const f = this.soundFiles.find((x) => x.id === id);
    if (f) f.playback_rate = rate;
  }

  getSoundRules(): SoundRuleRow[] { return [...this.soundRules]; }
  addSoundRule(row: SoundRuleRow): void {
    this.soundRules = this.soundRules.filter((r) => r.id !== row.id);
    this.soundRules.push(row);
  }
  deleteSoundRule(id: string): void { this.soundRules = this.soundRules.filter((r) => r.id !== id); }
  toggleSoundRule(id: string, enabled: boolean): void {
    const r = this.soundRules.find((x) => x.id === id);
    if (r) r.enabled = enabled ? 1 : 0;
  }

  getOverlayRules(): OverlayRuleRow[] { return [...this.overlayRules]; }
  addOverlayRule(row: OverlayRuleRow): void {
    this.overlayRules = this.overlayRules.filter((r) => r.id !== row.id);
    this.overlayRules.push(row);
  }
  deleteOverlayRule(id: string): void { this.overlayRules = this.overlayRules.filter((r) => r.id !== id); }
  toggleOverlayRule(id: string, enabled: boolean): void {
    const r = this.overlayRules.find((x) => x.id === id);
    if (r) r.enabled = enabled ? 1 : 0;
  }

  getCommands(): CommandRow[] { return [...this.commands]; }
  addCommand(row: CommandRow): void {
    this.commands = this.commands.filter((c) => c.id !== row.id);
    this.commands.push(row);
  }
  deleteCommand(id: string): void { this.commands = this.commands.filter((c) => c.id !== id); }
  updateCommand(row: CommandRow): void {
    const i = this.commands.findIndex((c) => c.id === row.id);
    if (i >= 0) this.commands[i] = row;
  }
  toggleCommand(id: string, enabled: boolean): void {
    const c = this.commands.find((x) => x.id === id);
    if (c) c.enabled = enabled ? 1 : 0;
  }

  close(): void {}
}
