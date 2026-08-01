// 진행 중인 PK/매치 상태 집계 — linkMicBattle(참가자/팀)과 linkMicArmies(점수/후원자)를 모아 룸 관찰 페이지에 제공
// 본인 방 webcast 연결로 양 팀 전체 데이터가 들어온다. 매치 중이 아니면 state = null.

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

// 실전 필드 구조 검증용 1회 raw 로그 (subEventLogged 패턴)
function logRawOnce(kind: string, data: unknown): void {
  if (rawLogged.has(kind)) return;
  rawLogged.add(kind);
  try {
    console.log(`[match-observer] ${kind} raw:`, JSON.stringify(data).slice(0, 1200));
  } catch { /* 순환 참조 등 — 무시 */ }
}

function ensureState(battleId: string): MatchState {
  if (!state || (battleId && state.battleId !== battleId)) {
    state = { battleId, hosts: {}, armies: {}, teams: [], updatedAt: Date.now() };
  }
  return state;
}

// teamArmies[] → 팀 목록 (1:1 PK는 teamArmies 없이 올 수 있음 → 빈 배열 유지, 렌더러가 호스트 단독 컬럼 폴백)
function parseTeams(teamArmies: unknown): MatchTeam[] {
  if (!Array.isArray(teamArmies)) return [];
  const teams: MatchTeam[] = [];
  for (const t of teamArmies as Array<{ teamId?: unknown; teamTotalScore?: unknown; teamUsers?: Array<{ userIdStr?: unknown; userId?: unknown }> }>) {
    const hostIds = (Array.isArray(t?.teamUsers) ? t.teamUsers : [])
      .map((u) => String(u?.userIdStr ?? u?.userId ?? "")).filter(Boolean);
    if (!hostIds.length) continue;
    teams.push({ teamId: String(t?.teamId ?? ""), totalScore: num(t?.teamTotalScore), hostIds });
  }
  return teams;
}

// battleItems{anchorId→BattleUserArmies} → 호스트별 군단
function parseArmies(items: unknown, into: MatchState): void {
  if (!items || typeof items !== "object") return;
  for (const [anchorId, v] of Object.entries(items as Record<string, { hostScore?: unknown; userArmy?: unknown[] }>)) {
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
    into.armies[anchorId] = { hostScore: num(v?.hostScore), supporters };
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
    const teams = parseTeams(d?.teamArmies);
    if (teams.length) s.teams = teams;
    s.updatedAt = Date.now();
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
    // armies 메시지는 전체 호스트 스냅샷 — 이탈한 호스트의 stale 항목이 남지 않게 갈아끼움
    if (d?.battleItems && typeof d.battleItems === "object" && Object.keys(d.battleItems as object).length > 0) {
      s.armies = {};
    }
    parseArmies(d?.battleItems, s);
    const teams = parseTeams(d?.teamArmies);
    if (teams.length) s.teams = teams;
    s.updatedAt = Date.now();
  } catch (e) {
    console.warn("[match-observer] linkMicArmies 파싱 실패:", String(e).slice(0, 100));
  }
}

// 렌더러 폴링용. 10분 무갱신이면 매치 종료로 보고 null (streamEnd 리셋은 일시중지 오탐 때문에 안 걺)
const EXPIRE_MS = 10 * 60_000;

export function getMatchState(): MatchState | null {
  if (!state) return null;
  if (Date.now() - state.updatedAt > EXPIRE_MS) {
    state = null;
    return null;
  }
  return state;
}
