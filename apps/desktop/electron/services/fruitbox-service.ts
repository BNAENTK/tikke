// 사과게임 라이브 — 17×10 보드에서 시청자가 채팅 좌표로 합 10을 묶어 제거, 선물로 시간 추가
import type { ChatEvent, GiftEvent } from "@tikke/shared";
import { eventBus } from "./event-bus";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import { getSetting, setSetting } from "./settings";
import { chatRoleEligible, isHostChat } from "./semantle-service";

const COLS = 17;
const ROWS = 10;
const TARGET = 10;
const TOP_N = 3;
const BROADCAST_DEBOUNCE_MS = 120;
const COL_LETTERS = "ABCDEFGHIJKLMNOPQ"; // 17열
// 묶음 선물 개수 상한 — 이상값이 와도 시간이 터무니없이 늘어나지 않게
const MAX_GIFT_REPEAT = 500;
// 실패 점멸 브로드캐스트 최소 간격 — 채팅이 몰릴 때 보드 전체를 매번 실어 보내지 않도록
const FAIL_BROADCAST_MS = 400;

interface ScoreEntry { nickname: string; count: number }
interface LastClear { by: string; cells: number[]; gained: number; at: number }
interface LastFail { by: string; cells: number[]; sum: number; at: number }
interface GiftHelp { nickname: string; sec: number; giftName: string }

// "A1 C3" / "a1c3" / "A1-C3" / "A1 B2 C3" 처럼 메시지의 좌표를 전부 뽑아
// 바운딩 박스로 만든다. 좌표 2개 = 두 모서리, 3개 이상 = 전부 감싸는 사각형.
// 열은 A~Q 한 글자, 행은 1~10.
const COORD_RE = /([A-Qa-q])\s*(10|[1-9])/g;
const COORD_RE_ALT = /(10|[1-9])\s*([A-Qa-q])/g;

function collect(s: string, re: RegExp, letterFirst: boolean) {
  let n = 0;
  let c1 = Infinity, c2 = -Infinity, r1 = Infinity, r2 = -Infinity;
  re.lastIndex = 0;
  let m: RegExpExecArray | null;
  // 좌표 개수 제한 없음 — 몇 개를 찍든 전부 감싸는 사각형이 된다
  while ((m = re.exec(s)) !== null) {
    const c = COL_LETTERS.indexOf((letterFirst ? m[1] : m[2]).toUpperCase());
    const r = Number(letterFirst ? m[2] : m[1]) - 1;
    if (c < 0 || r < 0 || r >= ROWS) continue;
    n++;
    if (c < c1) c1 = c;
    if (c > c2) c2 = c;
    if (r < r1) r1 = r;
    if (r > r2) r2 = r;
  }
  return { n, c1, c2, r1, r2 };
}

export function parsePick(msg: string): { c1: number; r1: number; c2: number; r2: number } | null {
  const s = String(msg ?? "");
  let g = collect(s, COORD_RE, true);
  if (g.n < 2) {
    const alt = collect(s, COORD_RE_ALT, false);
    if (alt.n >= 2) g = alt;
  }
  if (g.n < 2) return null;
  return { c1: g.c1, c2: g.c2, r1: g.r1, r2: g.r2 };
}

class FruitBoxService {
  private running = false;
  // 셀 값 0 = 제거됨. 인덱스 = row * COLS + col
  private grid: number[] = [];
  private endsAt = 0;
  private round = 0;
  private cleared = 0;
  private scores = new Map<string, ScoreEntry>();
  private giftHelps: GiftHelp[] = [];
  private lastClear: LastClear | null = null;
  private lastFail: LastFail | null = null;
  private lastFailBroadcastAt = 0;
  private endTimer: ReturnType<typeof setTimeout> | null = null;
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    eventBus.subscribe("chat", (e) => this.handleChat(e as ChatEvent));
    eventBus.subscribe("gift", (e) => this.handleGift(e as GiftEvent));
    // streamEnd 자동 stop 없음 — 방송 일시중지도 streamEnd로 오는 문제(초성퀴즈/시맨틀 동일 판단)
    this.newBoard();
  }

  private durationSec(): number {
    const v = Number(getSetting("fruitBoxDurationSec") ?? 120);
    return Math.max(30, Math.min(600, isNaN(v) ? 120 : v));
  }

  private newBoard(): void {
    this.grid = Array.from({ length: COLS * ROWS }, () => 1 + Math.floor(Math.random() * 9));
    this.cleared = 0;
    this.lastClear = null;
    this.lastFail = null;
  }

  start(): void {
    this.running = true;
    this.round++;
    this.newBoard();
    this.scores.clear();
    this.giftHelps = [];
    this.endsAt = Date.now() + this.durationSec() * 1000;
    this.armEndTimer();
    this.broadcast();
  }

  stop(): void {
    this.running = false;
    if (this.endTimer) { clearTimeout(this.endTimer); this.endTimer = null; }
    this.broadcast();
  }

  // 진행 중 판을 새로 깐다 (점수/시간은 유지)
  reshuffle(): void {
    if (!this.running) return;
    this.newBoard();
    this.broadcast();
  }

  setBgOpacity(v: number): void {
    const clamped = Math.max(0, Math.min(1, Number(v)));
    if (isNaN(clamped)) return;
    setSetting("fruitBoxBgOpacity", clamped);
    this.broadcast();
  }

  // 보드 배율 (%) — 오버레이가 zoom으로 적용. 50~250%
  setScale(v: number): void {
    const clamped = Math.round(Math.max(50, Math.min(250, Number(v))));
    if (isNaN(clamped)) return;
    setSetting("fruitBoxScale", clamped);
    this.broadcast();
  }

  // 호스트가 직접 좌표를 넣어보는 경로 (테스트/시연용)
  hostPick(text: string): boolean {
    return this.applyPick(text, "호스트", "__host__");
  }

  private armEndTimer(): void {
    if (this.endTimer) clearTimeout(this.endTimer);
    const left = this.endsAt - Date.now();
    if (left <= 0) { this.finish(); return; }
    this.endTimer = setTimeout(() => { this.endTimer = null; this.finish(); }, left);
  }

  private finish(): void {
    if (!this.running) return;
    this.running = false;
    this.broadcast();
  }

  private handleChat(e: ChatEvent): void {
    if (!this.running) return;
    if (!chatRoleEligible(e, String(getSetting("fruitBoxMinRole") ?? "all"))) return;
    // 방송인 본인 채팅은 패널 드래그(hostPick)와 같은 "호스트"로 합쳐서 집계한다
    if (isHostChat(e)) { this.hostPick(String(e.message ?? "")); return; }
    const uid = e.user?.uniqueId || e.user?.userId || "익명";
    const nickname = e.user?.nickname || uid;
    this.applyPick(String(e.message ?? ""), nickname, uid);
  }

  // 호스트가 지정한 선물만 시간에 영향을 준다. 초는 음수 가능(시간 깎기).
  // 규칙에 없는 선물은 아무 일도 일어나지 않는다.
  private parseRules(): Array<{ giftId: number; giftName: string; giftImageUrl?: string; sec: number }> {
    const out: Array<{ giftId: number; giftName: string; giftImageUrl?: string; sec: number }> = [];
    try {
      const raw = JSON.parse(String(getSetting("fruitBoxGiftRules") ?? "[]")) as unknown;
      if (!Array.isArray(raw)) return out;
      for (const r of raw as Array<{ giftId?: unknown; giftName?: unknown; giftImageUrl?: unknown; sec?: unknown }>) {
        const id = Number(r?.giftId);
        const sec = Number(r?.sec);
        if (!Number.isFinite(id) || id <= 0 || !Number.isFinite(sec) || sec === 0) continue;
        out.push({
          giftId: id,
          giftName: String(r?.giftName ?? ""),
          giftImageUrl: typeof r?.giftImageUrl === "string" ? r.giftImageUrl : undefined,
          sec: Math.max(-300, Math.min(300, Math.round(sec))),
        });
      }
    } catch { /* 손상된 JSON은 규칙 없음으로 취급 */ }
    return out;
  }

  private giftRules(): Map<number, number> {
    return new Map(this.parseRules().map((r) => [r.giftId, r.sec]));
  }

  private handleGift(e: GiftEvent): void {
    if (!this.running) return;
    if (e.isStreakEnd === false) return; // 연타 중간 이벤트는 무시, 종료 시점만 집계
    const giftId = Number(e.giftId);
    if (!Number.isFinite(giftId)) return;
    const unit = this.giftRules().get(giftId);
    if (unit === undefined) return;

    // 묶음(연타) 선물은 개수만큼 배로 적용 — 장미 x10 이면 규칙 초 × 10
    const repeat = Math.max(1, Math.min(MAX_GIFT_REPEAT, Math.floor(Number(e.repeatCount ?? 1)) || 1));
    const sec = unit * repeat;

    // 깎기로 남은 시간이 0 이하가 되면 그 자리에서 판을 끝낸다
    const now = Date.now();
    this.endsAt = Math.max(now, this.endsAt + sec * 1000);
    if (this.endsAt <= now) { this.recordGiftHelp(e, sec); this.finish(); return; }
    this.armEndTimer();
    this.recordGiftHelp(e, sec);
    this.broadcast();
  }

  private recordGiftHelp(e: GiftEvent, sec: number): void {
    const nickname = e.user?.nickname || e.user?.uniqueId || "익명";
    const giftName = String(e.giftName ?? "");
    const found = this.giftHelps.find((g) => g.nickname === nickname);
    if (found) { found.sec += sec; found.giftName = giftName; }
    else this.giftHelps.push({ nickname, sec, giftName });
    // 도움과 방해가 섞이므로 영향이 큰 순(절대값)으로 보여준다
    this.giftHelps.sort((a, b) => Math.abs(b.sec) - Math.abs(a.sec));
    if (this.giftHelps.length > 20) this.giftHelps.length = 20;
  }

  // 실패 점멸 — 채팅이 몰려도 브로드캐스트가 폭주하지 않게 최소 간격을 둔다
  private recordFail(nickname: string, cells: number[], sum: number): void {
    const now = Date.now();
    if (now - this.lastFailBroadcastAt < FAIL_BROADCAST_MS) return;
    this.lastFailBroadcastAt = now;
    this.lastFail = { by: nickname, cells, sum, at: now };
    this.broadcast();
  }

  private applyPick(text: string, nickname: string, uid: string): boolean {
    const pick = parsePick(text);
    if (!pick) return false;
    const cells: number[] = [];
    let sum = 0;
    for (let r = pick.r1; r <= pick.r2; r++) {
      for (let c = pick.c1; c <= pick.c2; c++) {
        const i = r * COLS + c;
        const v = this.grid[i];
        if (v > 0) { sum += v; cells.push(i); }
      }
    }
    // 합이 안 맞으면 고른 칸을 오버레이에서 점멸시킨다 (빈 영역은 보여줄 게 없어 제외)
    if (sum !== TARGET || cells.length === 0) {
      if (cells.length > 0) this.recordFail(nickname, cells, sum);
      return false;
    }

    for (const i of cells) this.grid[i] = 0;
    this.cleared += cells.length;
    const prev = this.scores.get(uid) ?? { nickname, count: 0 };
    this.scores.set(uid, { nickname, count: prev.count + cells.length });
    this.lastClear = { by: nickname, cells, gained: cells.length, at: Date.now() };
    this.broadcast();
    return true;
  }

  getState(): Record<string, unknown> {
    const leaderboard = [...this.scores.values()].sort((a, b) => b.count - a.count).slice(0, TOP_N);
    // 보드는 행마다 문자열 1줄(0=제거)로 압축해 보낸다 — 170칸을 매번 배열로 보내지 않기 위해.
    const rows: string[] = [];
    for (let r = 0; r < ROWS; r++) {
      rows.push(this.grid.slice(r * COLS, r * COLS + COLS).join(""));
    }
    return {
      running: this.running,
      // 한 판이라도 끝난 뒤 정지 상태 — 오버레이가 대기 화면 대신 결과 화면을 띄운다
      finished: !this.running && this.round > 0,
      cols: COLS,
      rows: ROWS,
      grid: rows,
      // 남은 시간은 오버레이가 endsAt-serverNow 차이로 자체 카운트다운한다.
      // 매초 브로드캐스트하면 보드까지 같이 실려 나가므로 상태 변화 때만 보낸다.
      endsAt: this.endsAt,
      serverNow: Date.now(),
      round: this.round,
      cleared: this.cleared,
      remaining: this.grid.reduce((n, v) => n + (v > 0 ? 1 : 0), 0),
      lastClear: this.lastClear,
      lastFail: this.lastFail,
      leaderboard,
      giftHelps: this.giftHelps.slice(0, TOP_N),
      // 오버레이에 "어떤 선물이 몇 초"인지 보여주기 위한 규칙 목록
      giftRules: this.parseRules(),
      bgOpacity: Number(getSetting("fruitBoxBgOpacity") ?? 0.9),
      scale: Number(getSetting("fruitBoxScale") ?? 100),
    };
  }

  private broadcast(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = setTimeout(() => {
      const msg = { type: "fruit_box" as const, action: "update" as const, data: this.getState() };
      try { overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]); } catch {}
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }, BROADCAST_DEBOUNCE_MS);
  }
}

export const fruitBoxService = new FruitBoxService();
