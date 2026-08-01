// 진행 중인 PK/매치 상태 집계 — linkMicBattle(참가자/팀)과 linkMicArmies(점수/후원자)를 모아 매치정보 페이지에 제공
// 본인 방 webcast 연결로 양 팀 전체 데이터가 들어온다. 매치 중이 아니면 current = null.
// 종료된 매치는 최근 3개까지 설정(matchHistory)에 저장.
import { getSetting, setSetting } from "./settings";

export interface MatchHost {
  userId: string;
  displayId: string;
  nickname: string;
  avatarUrl?: string;
}

export interface MatchSupporter {
  userId: string;
  nickname: string;
  avatarUrl?: string;
  score: number;        // 매치 파워 기여
  diamondScore: number; // 실측 다이아
}

export interface MatchArmy {
  hostScore: number;
  supporters: MatchSupporter[];
}

export interface MatchTeam {
  teamId: string;
  totalScore: number;
  hostIds: string[];
}

export interface MatchState {
  battleId: string;
  startTimeMs?: number;
  durationSec?: number;
  hosts: Record<string, MatchHost>;  // key = userId
  armies: Record<string, MatchArmy>; // key = 호스트 userId
  // 호스트별 점수(teamUsers[].score) — armies 키가 호스트와 안 맞을 때의 정확한 출처
  hostScores: Record<string, number>;
  teams: MatchTeam[];
  updatedAt: number;
}

// proto 숫자는 string — 표시 문자열 콤마 절사 함정 대비 정리 후 파싱
function num(v: unknown): number {
  const n = Number(String(v ?? "").replace(/[,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

type Img = { urlList?: string[] };

function imgUrl(img: unknown): string | undefined {
  return (img as Img | undefined)?.urlList?.[0];
}

let state: MatchState | null = null;
const rawLogged = new Set<string>();

// ── 매치 히스토리 — 최근 3개만 저장 ──────────────────────────────────────────
const HISTORY_MAX = 3;

function loadHistory(): MatchState[] {
  try {
    const arr = JSON.parse(String(getSetting("matchHistory" as never) ?? "[]")) as MatchState[];
    return Array.isArray(arr) ? arr.slice(0, HISTORY_MAX) : [];
  } catch { return []; }
}

// 지연 로드 — 이 모듈은 tiklive가 정적 import하므로 initDb() 전에 평가된다.
// 모듈 최상위에서 읽으면 InMemoryFallback을 읽어 히스토리가 항상 비게 된다.
let history: MatchState[] | null = null;
function getHistory(): MatchState[] {
  if (history === null) history = loadHistory();
  return history;
}

// 종료된 매치를 히스토리 맨 앞에 저장. 참가자 없는 빈 상태/중복 battleId는 버림.
function archiveMatch(s: MatchState): void {
  if (Object.keys(s.hosts).length === 0) return;
  const prev = getHistory();
  if (prev.some((h) => h.battleId && h.battleId === s.battleId)) return;
  history = [s, ...prev].slice(0, HISTORY_MAX);
  try {
    setSetting("matchHistory" as never, JSON.stringify(history) as never);
  } catch (e) {
    console.warn("[match-observer] 히스토리 저장 실패:", String(e).slice(0, 100));
  }
}

// 실전 필드 구조 검증용 1회 raw 로그 (subEventLogged 패턴)
function logRawOnce(kind: string, data: unknown): void {
  if (rawLogged.has(kind)) return;
  rawLogged.add(kind);
  try {
    console.log(`[match-observer] ${kind} raw:`, JSON.stringify(data).slice(0, 1200));
  } catch { /* 순환 참조 등 — 무시 */ }
}

// 호스트 키와 군단 키가 어긋나면 상대 팀이 0으로 보인다 — 매치당 1회만 대조 로그
function logKeyMatchOnce(s: MatchState): void {
  const hostIds = Object.keys(s.hosts);
  const armyIds = Object.keys(s.armies);
  if (hostIds.length === 0 || armyIds.length === 0) return;
  if (hostIds.every((h) => armyIds.includes(h))) return;
  const tag = `keys:${s.battleId}`;
  if (rawLogged.has(tag)) return;
  rawLogged.add(tag);
  console.warn("[match-observer] 호스트/군단 키 불일치 — hosts:", hostIds.join(","), "armies:", armyIds.join(","));
}

function ensureState(battleId: string): MatchState {
  if (!state || (battleId && state.battleId !== battleId)) {
    if (state) archiveMatch(state); // 새 매치 시작 — 직전 매치 히스토리로
    state = { battleId, hosts: {}, armies: {}, hostScores: {}, teams: [], updatedAt: Date.now() };
  }
  return state;
}

// teamArmies[] → 팀 목록 (1:1 PK는 teamArmies 없이 올 수 있음 → 빈 배열 유지, 렌더러가 호스트 단독 컬럼 폴백)
// teamUsers[].score = 호스트 개별 점수. 틱톡 화면에 뜨는 값과 같아 armies보다 신뢰도가 높다.
function parseTeams(teamArmies: unknown, into: MatchState): MatchTeam[] {
  if (!Array.isArray(teamArmies)) return [];
  const teams: MatchTeam[] = [];
  for (const t of teamArmies as Array<{ teamId?: unknown; teamTotalScore?: unknown; teamUsers?: Array<{ userIdStr?: unknown; userId?: unknown; score?: unknown }> }>) {
    const users = Array.isArray(t?.teamUsers) ? t.teamUsers : [];
    const hostIds: string[] = [];
    for (const u of users) {
      const id = String(u?.userIdStr ?? u?.userId ?? "");
      if (!id) continue;
      hostIds.push(id);
      const sc = num(u?.score);
      if (sc > 0 || into.hostScores[id] === undefined) into.hostScores[id] = sc;
    }
    if (!hostIds.length) continue;
    teams.push({ teamId: String(t?.teamId ?? ""), totalScore: num(t?.teamTotalScore), hostIds });
  }
  return teams;
}

type RawArmies = { hostScore?: unknown; anchorIdStr?: unknown; userArmy?: unknown[] };

// BattleUserArmies 하나 → armies에 반영. 키는 값 안의 anchorIdStr 우선 —
// 맵 키가 호스트 userId가 아닌 경우가 있어 상대 팀이 매칭되지 않았다(매치 파워 0으로 보임).
function putArmy(v: RawArmies, mapKey: string, into: MatchState): void {
  const key = String(v?.anchorIdStr ?? "") || mapKey;
  if (!key) return;
  const userArmy = Array.isArray(v?.userArmy) ? v.userArmy : [];
  const supporters: MatchSupporter[] = (userArmy as Array<{ userIdStr?: unknown; userId?: unknown; nickname?: unknown; avatarThumb?: unknown; score?: unknown; diamondScore?: unknown }>)
    .map((u) => ({
      userId: String(u?.userIdStr ?? u?.userId ?? ""),
      nickname: String(u?.nickname ?? ""),
      avatarUrl: imgUrl(u?.avatarThumb),
      score: num(u?.score),
      diamondScore: num(u?.diamondScore),
    }))
    .filter((s) => s.nickname || s.userId)
    .sort((a, b) => b.score - a.score);
  const hostScore = num(v?.hostScore);
  const prev = into.armies[key];
  // 부분 스냅샷 방어 — 빈 갱신이 이미 받은 상대 팀 정보를 지우지 못하게 한다
  if (prev && hostScore === 0 && supporters.length === 0) return;
  into.armies[key] = { hostScore, supporters };
}

// battleItems{key→BattleUserArmies} / armies{key→BattleUserArmies} → 호스트별 군단
function parseArmies(items: unknown, into: MatchState): void {
  if (!items || typeof items !== "object") return;
  for (const [k, v] of Object.entries(items as Record<string, RawArmies>)) {
    if (v && typeof v === "object") putArmy(v, k, into);
  }
}

// teamArmies[].userArmies — 팀 단위 메시지에만 상대 팀 군단이 실려 오는 경우가 있다
function parseTeamArmies(teamArmies: unknown, into: MatchState): void {
  if (!Array.isArray(teamArmies)) return;
  for (const t of teamArmies as Array<{ userArmies?: unknown }>) {
    const ua = t?.userArmies;
    if (!ua || typeof ua !== "object") continue;
    if (Array.isArray(ua)) {
      for (const one of ua as RawArmies[]) putArmy(one, "", into);
    } else {
      putArmy(ua as RawArmies, "", into);
    }
  }
}

// WebcastLinkMicBattle — 매치 시작/참가자 정보. tiklive linkMicBattle 리스너에서 호출
export function handleBattleMessage(data: unknown): void {
  try {
    logRawOnce("linkMicBattle", data);
    const d = data as {
      battleId?: unknown;
      battleSetting?: { startTimeMs?: unknown; duration?: unknown };
      anchorInfo?: Record<string, { user?: { userId?: unknown; nickName?: unknown; displayId?: unknown; avatarThumb?: unknown } }>;
      armies?: unknown;
      teamArmies?: unknown;
    };
    const s = ensureState(String(d?.battleId ?? ""));
    if (d?.battleSetting) {
      const start = num(d.battleSetting.startTimeMs);
      const dur = num(d.battleSetting.duration);
      if (start > 0) s.startTimeMs = start;
      // duration 단위 미확정 방어 — 매치는 수 분 단위, 10000 초과면 ms로 보고 초로 환산
      if (dur > 0) s.durationSec = dur > 10_000 ? Math.round(dur / 1000) : dur;
    }
    if (d?.anchorInfo && typeof d.anchorInfo === "object") {
      for (const entry of Object.values(d.anchorInfo)) {
        const u = entry?.user;
        const userId = String(u?.userId ?? "");
        if (!userId) continue;
        s.hosts[userId] = {
          userId,
          displayId: String(u?.displayId ?? ""),
          nickname: String(u?.nickName ?? ""),
          avatarUrl: imgUrl(u?.avatarThumb),
        };
      }
    }
    parseArmies(d?.armies, s);
    parseTeamArmies(d?.teamArmies, s);
    const teams = parseTeams(d?.teamArmies, s);
    if (teams.length) s.teams = teams;
    s.updatedAt = Date.now();
    logKeyMatchOnce(s);
  } catch (e) {
    console.warn("[match-observer] linkMicBattle 파싱 실패:", String(e).slice(0, 100));
  }
}

// WebcastLinkMicArmies — 점수/후원자 갱신. tiklive linkMicArmies 리스너에서 호출
export function handleArmiesMessage(data: unknown): void {
  try {
    logRawOnce("linkMicArmies", data);
    const d = data as { battleId?: unknown; battleItems?: unknown; teamArmies?: unknown };
    const s = ensureState(String(d?.battleId ?? ""));
    // 통째로 비우지 않는다 — battleItems가 일부 호스트만 담아 오면 상대 팀 정보가 매번 사라진다.
    // stale 항목은 battleId가 바뀔 때 state 자체가 리셋되며 정리된다.
    parseArmies(d?.battleItems, s);
    parseTeamArmies(d?.teamArmies, s);
    const teams = parseTeams(d?.teamArmies, s);
    if (teams.length) s.teams = teams;
    s.updatedAt = Date.now();
    logKeyMatchOnce(s);
  } catch (e) {
    console.warn("[match-observer] linkMicArmies 파싱 실패:", String(e).slice(0, 100));
  }
}

// 렌더러 폴링용. 10분 무갱신이면 매치 종료로 보고 히스토리로 이관 (streamEnd 리셋은 일시중지 오탐 때문에 안 걺)
const EXPIRE_MS = 10 * 60_000;

export function getMatchInfo(): { current: MatchState | null; history: MatchState[] } {
  if (state && Date.now() - state.updatedAt > EXPIRE_MS) {
    archiveMatch(state);
    state = null;
  }
  return { current: state, history: getHistory() };
}
