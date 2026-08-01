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
  // 앱 사용자에 해당하는 호스트 userId — 화면이 이 호스트를 1팀 맨 위로 올린다
  selfHostId?: string;
  startTimeMs?: number;
  durationSec?: number;
  hosts: Record<string, MatchHost>;  // key = userId
  armies: Record<string, MatchArmy>; // key = 호스트 userId
  // 호스트별 점수(teamUsers[].score) — armies 키가 호스트와 안 맞을 때의 정확한 출처
  hostScores: Record<string, number>;
  // 팀 단위 후원자 (key = teamId) — 2대2에서는 군단이 호스트가 아니라 팀에 묶여 온다
  teamSupporters: Record<string, MatchSupporter[]>;
  teams: MatchTeam[];
  updatedAt: number;
}

// proto 숫자는 string — 표시 문자열 콤마 절사 함정 대비 정리 후 파싱
function num(v: unknown): number {
  const n = Number(String(v ?? "").replace(/[,\s]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

// proto Image — 실측 페이로드는 url 배열로 오고, 일부 경로는 urlList로 온다
type Img = { url?: string[]; urlList?: string[] };

function imgUrl(img: unknown): string | undefined {
  const i = img as Img | undefined;
  return i?.url?.[0] ?? i?.urlList?.[0];
}

let state: MatchState | null = null;
const rawLogged = new Set<string>();

// 호스트 신원 캐시 — 매치 도중 앱을 연결하면 참가자 메시지(anchorInfo)를 놓쳐
// 화면에 userId 숫자가 그대로 노출된다. 링크(게스트) 메시지에서 이름을 주워 채운다.
const knownHosts = new Map<string, MatchHost>();

// 본인 아이디 — 1팀 맨 위에 고정하려면 어느 호스트가 앱 사용자인지 알아야 한다
let selfUniqueId = "";
export function setSelfUniqueId(uniqueId: string): void {
  selfUniqueId = (uniqueId ?? "").replace(/^@/, "").trim().toLowerCase();
}

// 매치 참가자가 새로 확인되면 알림 — 리그 컷오프 수집이 라이브 앵커로 활용한다.
// 서비스 간 순환 import를 피하려고 콜백으로 받는다(등록은 tiklive).
type HostsHandler = (hosts: Array<{ anchorId: string; uniqueId: string }>) => void;
let onHostsSeen: HostsHandler | null = null;
export function setOnMatchHostsSeen(cb: HostsHandler | null): void {
  onHostsSeen = cb;
}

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

// battleItems가 호스트가 아니라 팀 번호("1","2")로 오는 매치가 있다.
// 그 경우 군단이 호스트에도 팀 목록에도 안 붙어 화면에서 사라진다 — 팀 후원자로 연결한다.
function reconcileTeamKeyedArmies(s: MatchState): void {
  for (const t of s.teams) {
    if (!t.teamId) continue;
    const army = s.armies[t.teamId];
    if (!army?.supporters.length) continue;
    if ((s.teamSupporters[t.teamId]?.length ?? 0) > 0) continue;
    s.teamSupporters[t.teamId] = army.supporters;
  }
}

// 후원자가 안 보이는 원인을 바로 특정하기 위한 매치당 1회 요약 로그
function logKeyMatchOnce(s: MatchState): void {
  const hostIds = Object.keys(s.hosts);
  const armyIds = Object.keys(s.armies);
  if (hostIds.length === 0) return;
  const hostsWithSupporters = hostIds.filter((h) => (s.armies[h]?.supporters.length ?? 0) > 0).length;
  const teamPools = Object.entries(s.teamSupporters).map(([k, v]) => `${k}:${v.length}`);
  if (hostsWithSupporters === hostIds.length) return; // 전원 정상 — 로그 불필요
  const tag = `keys:${s.battleId}`;
  if (rawLogged.has(tag)) return;
  rawLogged.add(tag);
  console.warn(
    "[match-observer] 후원자 매칭 요약 —",
    `hosts=${hostIds.join(",")}`,
    `armies=${armyIds.join(",") || "(없음)"}`,
    `후원자있는호스트=${hostsWithSupporters}/${hostIds.length}`,
    `팀단위후원자=${teamPools.join(",") || "(없음)"}`,
  );
}

// canStartNew=true는 참가자 정보(anchorInfo)를 담은 linkMicBattle에만 준다.
// 점수 갱신(linkMicArmies)은 battleId 체계가 달라 이걸 허용하면 매 갱신마다 매치를
// 새로 시작해버린다 — 호스트가 0명이 되어 진행 중인 매치가 "대기 중"으로 보였다.
function ensureState(battleId: string, canStartNew: boolean): MatchState {
  if (state && !canStartNew) return state;
  if (!state || (battleId && state.battleId !== battleId)) {
    // 참가자 없이 점수만 모아둔 상태였다면 그건 같은 매치의 선행 데이터 — 버리지 않고 이어받는다
    const carry = state && Object.keys(state.hosts).length === 0 ? state : null;
    if (state && !carry) archiveMatch(state); // 새 매치 시작 — 직전 매치 히스토리로
    state = {
      battleId,
      hosts: {},
      armies: carry?.armies ?? {},
      hostScores: carry?.hostScores ?? {},
      teamSupporters: carry?.teamSupporters ?? {},
      teams: carry?.teams ?? [],
      updatedAt: Date.now(),
    };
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

function parseSupporters(v: RawArmies): MatchSupporter[] {
  const userArmy = Array.isArray(v?.userArmy) ? v.userArmy : [];
  return (userArmy as Array<{ userIdStr?: unknown; userId?: unknown; nickname?: unknown; avatarThumb?: unknown; score?: unknown; diamondScore?: unknown }>)
    .map((u) => ({
      userId: String(u?.userIdStr ?? u?.userId ?? ""),
      nickname: String(u?.nickname ?? ""),
      avatarUrl: imgUrl(u?.avatarThumb),
      score: num(u?.score),
      diamondScore: num(u?.diamondScore),
    }))
    .filter((s) => s.nickname || s.userId)
    .sort((a, b) => b.score - a.score);
}

// BattleUserArmies 하나 → armies에 반영. 키는 값 안의 anchorIdStr 우선 —
// 맵 키가 호스트 userId가 아닌 경우가 있어 상대 팀이 매칭되지 않았다(매치 파워 0으로 보임).
function putArmy(v: RawArmies, mapKey: string, into: MatchState): void {
  const key = String(v?.anchorIdStr ?? "") || mapKey;
  if (!key) return;
  const supporters = parseSupporters(v);
  const hostScore = num(v?.hostScore);
  const prev = into.armies[key];
  // 갱신은 덮어쓰기가 아니라 병합 — 점수만 담긴 메시지가 이미 받아둔 후원자 목록을 지우면 안 된다
  into.armies[key] = {
    hostScore: hostScore || prev?.hostScore || 0,
    supporters: supporters.length ? supporters : (prev?.supporters ?? []),
  };
}

// battleItems{key→BattleUserArmies} / armies{key→BattleUserArmies} → 호스트별 군단
function parseArmies(items: unknown, into: MatchState): void {
  if (!items || typeof items !== "object") return;
  for (const [k, v] of Object.entries(items as Record<string, RawArmies>)) {
    if (v && typeof v === "object") putArmy(v, k, into);
  }
}

// teamArmies[].userArmies — 2대2 팀전은 군단이 호스트가 아니라 팀에 묶여 온다.
// anchorIdStr이 있으면 호스트별로, 없으면 팀 단위로 보관한다(예전엔 키가 없다고 버려서
// 상대 팀 후원자가 통째로 사라졌다).
function parseTeamArmies(teamArmies: unknown, into: MatchState): void {
  if (!Array.isArray(teamArmies)) return;
  const list = teamArmies as Array<{ teamId?: unknown; userArmies?: unknown }>;
  list.forEach((t, i) => {
    const ua = t?.userArmies;
    if (!ua || typeof ua !== "object") return;
    const teamKey = String(t?.teamId ?? "") || String(i);
    const armies: RawArmies[] = Array.isArray(ua) ? (ua as RawArmies[]) : [ua as RawArmies];
    const teamPool: MatchSupporter[] = [];
    for (const one of armies) {
      if (!one || typeof one !== "object") continue;
      if (String(one.anchorIdStr ?? "")) { putArmy(one, "", into); continue; }
      teamPool.push(...parseSupporters(one));
    }
    // 빈 갱신이 기존 목록을 지우지 못하게 — 내용이 있을 때만 교체
    if (!teamPool.length) return;
    into.teamSupporters[teamKey] = teamPool.sort((a, b) => b.score - a.score);
  });
}

// 링크/게스트 계열 메시지(linkLayer, linkMessage)에서 사용자 정보를 주워 호스트 이름 캐시를 채운다.
// 메시지 형태가 버전마다 달라 특정 경로를 고정하지 않고 얕게 훑는다.
function scanUsers(node: unknown, depth: number, out: MatchHost[]): void {
  if (!node || typeof node !== "object" || depth > 6) return;
  if (Array.isArray(node)) {
    for (const v of node) scanUsers(v, depth + 1, out);
    return;
  }
  const o = node as Record<string, unknown>;
  const id = String(o.idStr ?? o.userId ?? o.id ?? "");
  const nickname = String(o.nickname ?? o.nickName ?? "");
  // 앵커 ID는 긴 숫자다 — 짧은 인덱스 값이 사용자로 오인되지 않게 자릿수로 거른다
  if (id.length >= 10 && /^\d+$/.test(id) && nickname) {
    out.push({
      userId: id,
      displayId: String(o.displayId ?? o.uniqueId ?? ""),
      nickname,
      avatarUrl: imgUrl(o.avatarThumb) ?? imgUrl(o.avatarLarger),
    });
  }
  for (const v of Object.values(o)) scanUsers(v, depth + 1, out);
}

export function handleLinkUsersMessage(data: unknown): void {
  try {
    const found: MatchHost[] = [];
    scanUsers(data, 0, found);
    if (!found.length) return;
    for (const h of found) {
      const prev = knownHosts.get(h.userId);
      knownHosts.set(h.userId, {
        userId: h.userId,
        displayId: h.displayId || prev?.displayId || "",
        nickname: h.nickname || prev?.nickname || "",
        avatarUrl: h.avatarUrl ?? prev?.avatarUrl,
      });
    }
    if (state) fillHostsFromCache(state);
  } catch { /* 이름 보강 실패가 매치 표시를 막지 않게 */ }
}

// 팀 구성에는 있는데 참가자 정보가 없는 호스트를 캐시로 메운다
function fillHostsFromCache(s: MatchState): void {
  for (const t of s.teams) {
    for (const id of t.hostIds) {
      if (s.hosts[id]) continue;
      const cached = knownHosts.get(id);
      if (cached) s.hosts[id] = cached;
    }
  }
  markSelfHost(s);
}

// 본인 호스트 식별 — displayId로 매칭한다(userId는 매치 데이터에 본인 것이 따로 표시되지 않음)
function markSelfHost(s: MatchState): void {
  if (!selfUniqueId || s.selfHostId) return;
  for (const h of Object.values(s.hosts)) {
    if (h.displayId && h.displayId.toLowerCase() === selfUniqueId) {
      s.selfHostId = h.userId;
      return;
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
    // 참가자 정보가 실려 있을 때만 새 매치로 인정 — 빈 메시지가 진행 중인 매치를 밀어내지 않게
    const hasAnchors = !!d?.anchorInfo && Object.keys(d.anchorInfo).length > 0;
    const s = ensureState(String(d?.battleId ?? ""), hasAnchors);
    if (d?.battleSetting) {
      const start = num(d.battleSetting.startTimeMs);
      const dur = num(d.battleSetting.duration);
      if (start > 0) s.startTimeMs = start;
      // duration 단위 미확정 방어 — 매치는 수 분 단위, 10000 초과면 ms로 보고 초로 환산
      if (dur > 0) s.durationSec = dur > 10_000 ? Math.round(dur / 1000) : dur;
    }
    const freshHosts: Array<{ anchorId: string; uniqueId: string }> = [];
    if (d?.anchorInfo && typeof d.anchorInfo === "object") {
      for (const entry of Object.values(d.anchorInfo)) {
        const u = entry?.user;
        const userId = String(u?.userId ?? "");
        if (!userId) continue;
        const displayId = String(u?.displayId ?? "");
        if (!s.hosts[userId] && displayId) freshHosts.push({ anchorId: userId, uniqueId: displayId });
        s.hosts[userId] = {
          userId,
          displayId,
          nickname: String(u?.nickName ?? ""),
          avatarUrl: imgUrl(u?.avatarThumb),
        };
      }
    }
    parseArmies(d?.armies, s);
    parseTeamArmies(d?.teamArmies, s);
    const teams = parseTeams(d?.teamArmies, s);
    if (teams.length) s.teams = teams;
    reconcileTeamKeyedArmies(s);
    fillHostsFromCache(s);
    s.updatedAt = Date.now();
    logKeyMatchOnce(s);
    // 새로 확인된 참가자 알림 — 리그 컷오프 수집이 라이브 앵커로 쓴다
    if (freshHosts.length && onHostsSeen) {
      try { onHostsSeen(freshHosts); } catch { /* 수집 실패가 매치 표시를 막지 않게 */ }
    }
  } catch (e) {
    console.warn("[match-observer] linkMicBattle 파싱 실패:", String(e).slice(0, 100));
  }
}

// WebcastLinkMicArmies — 점수/후원자 갱신. tiklive linkMicArmies 리스너에서 호출
export function handleArmiesMessage(data: unknown): void {
  try {
    logRawOnce("linkMicArmies", data);
    const d = data as { battleId?: unknown; battleItems?: unknown; teamArmies?: unknown };
    const s = ensureState(String(d?.battleId ?? ""), false);
    // 통째로 비우지 않는다 — battleItems가 일부 호스트만 담아 오면 상대 팀 정보가 매번 사라진다.
    // stale 항목은 battleId가 바뀔 때 state 자체가 리셋되며 정리된다.
    parseArmies(d?.battleItems, s);
    parseTeamArmies(d?.teamArmies, s);
    const teams = parseTeams(d?.teamArmies, s);
    if (teams.length) s.teams = teams;
    reconcileTeamKeyedArmies(s);
    fillHostsFromCache(s);
    s.updatedAt = Date.now();
    logKeyMatchOnce(s);
  } catch (e) {
    console.warn("[match-observer] linkMicArmies 파싱 실패:", String(e).slice(0, 100));
  }
}

// 렌더러 폴링용. 10분 무갱신이면 매치 종료로 보고 히스토리로 이관 (streamEnd 리셋은 일시중지 오탐 때문에 안 걺)
const EXPIRE_MS = 10 * 60_000;

// 후원자가 비어 보일 때 원인을 화면에서 바로 확인하기 위한 요약 (main 로그는 앱에서 안 보인다)
function buildDiag(s: MatchState): string | undefined {
  const hostIds = Object.keys(s.hosts);
  if (!hostIds.length) return undefined;
  const withSup = hostIds.filter((h) => (s.armies[h]?.supporters.length ?? 0) > 0).length;
  const teamPools = Object.values(s.teamSupporters).reduce((n, v) => n + v.length, 0);
  if (withSup === hostIds.length || teamPools > 0) return undefined; // 정상 — 표시 안 함
  return [
    `호스트 ${hostIds.length}명`,
    `후원자 붙은 호스트 ${withSup}명`,
    `군단 키 ${Object.keys(s.armies).join(",") || "없음"}`,
    `호스트 키 ${hostIds.join(",")}`,
    `팀 단위 후원자 ${teamPools}명`,
  ].join(" · ");
}

export function getMatchInfo(): { current: MatchState | null; history: MatchState[]; diag?: string } {
  if (state && Date.now() - state.updatedAt > EXPIRE_MS) {
    archiveMatch(state);
    state = null;
  }
  return { current: state, history: getHistory(), diag: state ? buildDiag(state) : undefined };
}
