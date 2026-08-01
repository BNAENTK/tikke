// 매치정보 — 진행 중인 매치 현황 + 최근 매치 3개 히스토리. TikTok 라이브 5분 폴링(레거시 관찰 룸)
import React, { useCallback, useEffect, useState } from "react";

interface WatchedRoom {
  uniqueId: string;
  nickname?: string;
  addedAt: number;
  source?: "manual" | "pk";
}

interface RoomSnapshot {
  uniqueId: string;
  nickname?: string;
  isLive: boolean;
  viewerCount: number;
  title?: string;
  roomId?: string;
  avatarUrl?: string;
  fetchedAt: number;
}

interface MatchSupporter {
  userId: string;
  nickname: string;
  avatarUrl?: string;
  score: number;
  diamondScore: number;
}

interface MatchState {
  battleId: string;
  selfHostId?: string;
  startTimeMs?: number;
  durationSec?: number;
  hosts: Record<string, { userId: string; displayId: string; nickname: string; avatarUrl?: string }>;
  armies: Record<string, { hostScore: number; supporters: MatchSupporter[] }>;
  hostScores: Record<string, number>;
  teams: Array<{ teamId: string; totalScore: number; hostIds: string[]; supporters: MatchSupporter[] }>;
  updatedAt: number;
}

type TikkeWindow = {
  tikke?: {
    rooms?: {
      list: () => Promise<{ rooms: WatchedRoom[]; snapshots: RoomSnapshot[] }>;
      add: (uniqueId: string, nickname?: string) => Promise<{ rooms?: WatchedRoom[]; error?: string }>;
      remove: (uniqueId: string) => Promise<{ rooms?: WatchedRoom[]; error?: string }>;
      refetch: () => Promise<{ rooms: WatchedRoom[]; snapshots: RoomSnapshot[] }>;
      matchState?: () => Promise<{ current: MatchState | null; history: MatchState[]; diag?: string } | null>;
    };
  };
};

function fmtNum(n: number): string {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(1) + "K";
  return String(n);
}

function fmtAgo(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 60000) return "방금";
  if (diff < 3600000) return `${Math.floor(diff / 60000)}분 전`;
  if (diff < 86400000) return `${Math.floor(diff / 3600000)}시간 전`;
  return `${Math.floor(diff / 86400000)}일 전`;
}

const TEAM_COLOR = ["#00F2EA", "#FF0050", "#FFD166", "#7CFC9B"];

// 이름을 아직 못 받은 호스트 — 긴 숫자 ID를 그대로 보여주지 않는다
function hostLabel(userId: string): string {
  return userId.length > 6 ? `호스트 …${userId.slice(-4)}` : `호스트 ${userId}`;
}

// 후원 순위 목록 — 상위 10명
function SupporterList({ supporters, label = "후원" }: { supporters: MatchSupporter[]; label?: string }): React.ReactElement | null {
  if (!supporters.length) return null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <div style={{ fontSize: 10, color: "var(--text-muted)" }}>{label} ({supporters.length}명)</div>
      {supporters.slice(0, 10).map((sp, si) => (
        <div key={sp.userId || si} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11 }}>
          <span style={{ width: 14, textAlign: "center", fontWeight: 700, color: si < 3 ? "#FFD166" : "var(--text-dim)", flexShrink: 0 }}>{si + 1}</span>
          {sp.avatarUrl && (
            <img src={sp.avatarUrl} alt="" style={{ width: 16, height: 16, borderRadius: 8, objectFit: "cover", flexShrink: 0 }} />
          )}
          <span style={{ flex: 1, minWidth: 0, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: "var(--text)" }}>{sp.nickname}</span>
          <span style={{ fontWeight: 700, color: "var(--text)", flexShrink: 0 }}>{fmtNum(sp.score)}</span>
          {sp.diamondScore > 0 && (
            <span style={{ fontSize: 10, color: "var(--text-muted)", flexShrink: 0 }}>💎{fmtNum(sp.diamondScore)}</span>
          )}
        </div>
      ))}
    </div>
  );
}

const EMPTY_INFO: { current: MatchState | null; history: MatchState[]; diag?: string } = { current: null, history: [] };

// IPC 응답 정규화 — 필드가 없거나 구버전 main이 MatchState를 그대로 주는 경우가 있다.
// 렌더에서 undefined.length로 throw하면 ErrorBoundary가 없던 시절엔 앱 전체가 죽었다.
// 팀 목록 정규화 + 구버전 마이그레이션.
// 예전 저장분은 후원자를 teamSupporters(키=teamId, 없으면 순번) 맵에 따로 두었는데,
// teamId가 빈 문자열이면 두 팀이 같은 항목을 집어 1팀·2팀 후원자가 뒤바뀌었다.
function normalizeTeams(raw: unknown, legacyMap: unknown): MatchState["teams"] {
  if (!Array.isArray(raw)) return [];
  const legacy = (legacyMap && typeof legacyMap === "object") ? legacyMap as Record<string, MatchSupporter[]> : null;
  return raw.map((t, i) => {
    const o = (t ?? {}) as Partial<MatchState["teams"][number]>;
    const teamId = String(o.teamId ?? "");
    const own = Array.isArray(o.supporters) ? o.supporters : null;
    // 구버전은 teamId로 먼저 찾고, 비어 있으면 순번으로 찾는다(저장 당시 키 규칙과 동일)
    const migrated = legacy ? (legacy[teamId] ?? legacy[String(i)] ?? []) : [];
    return {
      teamId,
      totalScore: Number(o.totalScore) || 0,
      hostIds: Array.isArray(o.hostIds) ? o.hostIds : [],
      supporters: own ?? migrated,
    };
  });
}

function normalizeMatch(m: unknown): MatchState | null {
  if (!m || typeof m !== "object") return null;
  const o = m as Partial<MatchState>;
  if (!o.hosts || typeof o.hosts !== "object") return null;
  return {
    battleId: String(o.battleId ?? ""),
    selfHostId: typeof o.selfHostId === "string" ? o.selfHostId : undefined,
    startTimeMs: typeof o.startTimeMs === "number" ? o.startTimeMs : undefined,
    durationSec: typeof o.durationSec === "number" ? o.durationSec : undefined,
    hosts: o.hosts,
    armies: (o.armies && typeof o.armies === "object") ? o.armies : {},
    hostScores: (o.hostScores && typeof o.hostScores === "object") ? o.hostScores : {},
    // 구버전 저장분은 후원자를 teamSupporters 맵에 두었다 — 팀 객체로 옮겨 담는다
    teams: normalizeTeams(o.teams, (m as { teamSupporters?: unknown }).teamSupporters),
    updatedAt: typeof o.updatedAt === "number" ? o.updatedAt : Date.now(),
  };
}

function normalizeInfo(res: unknown): { current: MatchState | null; history: MatchState[]; diag?: string } {
  if (!res || typeof res !== "object") return EMPTY_INFO;
  const r = res as { current?: unknown; history?: unknown; hosts?: unknown; diag?: unknown };
  // 구버전 main은 {current, history} 대신 MatchState를 그대로 반환한다
  if (r.hosts && !("current" in r)) return { current: normalizeMatch(res), history: [] };
  return {
    current: normalizeMatch(r.current),
    history: Array.isArray(r.history)
      ? r.history.map(normalizeMatch).filter((x): x is MatchState => x !== null)
      : [],
    diag: typeof r.diag === "string" ? r.diag : undefined,
  };
}

// 매치 1건 렌더 — live=진행 중(타이머/수신 상태), false=히스토리(종료 시각 표시)
function MatchPanel({ m, live }: { m: MatchState; live: boolean }): React.ReactElement {
  const stale = live && Date.now() - m.updatedAt > 90_000;
  const hostIds = Object.keys(m.hosts);
  // teamArmies 없는 1:1 PK — 호스트별 단독 팀 폴백
  // 호스트 매치 파워 — teamUsers[].score(틱톡 표시값)가 가장 정확하고, 없으면 군단 점수로 폴백
  const powerOf = (id: string): number => m.hostScores?.[id] || m.armies[id]?.hostScore || 0;
  // 팀 점수는 원본 teamTotalScore 우선. 없을 때만 소속 호스트 합으로 대체한다
  // (호스트 합만 쓰면 키가 안 맞는 순간 양 팀 모두 0으로 표시된다)
  const teams = (m.teams.length >= 2
    ? m.teams.map((t) => ({
        ...t,
        hostIds: Array.isArray(t.hostIds) ? t.hostIds : [],
        supporters: Array.isArray(t.supporters) ? t.supporters : [],
      }))
    // teamArmies 없는 1:1 PK — 호스트 하나가 한 팀. 후원자는 그 호스트의 군단에서 가져온다
    : hostIds.map((id) => ({
        teamId: id,
        totalScore: 0,
        hostIds: [id],
        supporters: Array.isArray(m.armies[id]?.supporters) ? m.armies[id].supporters : [],
      }))
  ).map((t) => ({ ...t, totalScore: t.totalScore || t.hostIds.reduce((sum, id) => sum + powerOf(id), 0) }));

  // 표시 순서 고정 — 앱 사용자가 속한 팀이 1팀, 그 안에서 사용자가 맨 위. 나머지는 원래 순서 유지.
  const selfId = m.selfHostId;
  if (selfId) {
    const myTeam = teams.findIndex((t) => t.hostIds.includes(selfId));
    if (myTeam > 0) teams.unshift(...teams.splice(myTeam, 1));
    if (myTeam >= 0) {
      const t = teams[0];
      teams[0] = { ...t, hostIds: [selfId, ...t.hostIds.filter((id) => id !== selfId)] };
    }
  }
  // 팀/호스트 어디에도 안 붙은 군단 — 키가 호스트 ID와 다르게 와도 화면에서 사라지지 않게.
  // 팀에 이미 붙은 군단 키는 제외한다.
  const shownAsTeam = new Set(teams.map((t) => t.teamId).filter(Boolean));
  const unmatched = Object.entries(m.armies)
    .filter(([k]) => !m.hosts[k] && !shownAsTeam.has(k))
    .flatMap(([, v]) => (Array.isArray(v?.supporters) ? v.supporters : []))
    .sort((a, b) => b.score - a.score);
  const remainSec = live && m.startTimeMs && m.durationSec
    ? Math.max(0, Math.floor((m.startTimeMs + m.durationSec * 1000 - Date.now()) / 1000))
    : null;
  return (
    <div style={{ marginBottom: 14, padding: 16, background: "var(--surface)", border: `1px solid ${live ? "rgba(0,242,234,0.35)" : "var(--border)"}`, borderRadius: 12, opacity: stale ? 0.65 : 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <span style={{ fontSize: live ? 15 : 13, fontWeight: 800 }}>{live ? "⚔️ 진행 중인 매치" : "🏁 종료된 매치"}</span>
        {remainSec !== null && !stale && (
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 5, padding: "2px 8px" }}>
            ⏱ {Math.floor(remainSec / 60)}:{String(remainSec % 60).padStart(2, "0")}
          </span>
        )}
        {stale && (
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>수신 없음 — 종료된 매치일 수 있음</span>
        )}
        {!live && (
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{fmtAgo(m.updatedAt)}</span>
        )}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(teams.length, 2)}, 1fr)`, gap: 12 }}>
        {teams.map((t, ti) => {
          const color = TEAM_COLOR[ti % TEAM_COLOR.length];
          return (
            <div key={t.teamId || ti} style={{ background: "var(--surface-2)", border: `1px solid ${color}44`, borderRadius: 10, padding: 12 }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                <span style={{ fontSize: 12, fontWeight: 800, color }}>{ti + 1}팀</span>
                {teams.length >= 2 && m.teams.length >= 2 && (
                  <span style={{ fontSize: 13, fontWeight: 800, color, fontFamily: "'Bebas Neue', sans-serif" }}>{fmtNum(t.totalScore)}</span>
                )}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                {t.hostIds.map((hid) => {
                  const h = m.hosts[hid];
                  const army = m.armies[hid];
                  const supporters = Array.isArray(army?.supporters) ? army.supporters : [];
                  return (
                    <div key={hid} style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                        <div style={{ width: 34, height: 34, borderRadius: 17, overflow: "hidden", background: "var(--surface)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 700, color: "var(--text-muted)" }}>
                          {h?.avatarUrl ? <img src={h.avatarUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (h?.nickname || "?").charAt(0)}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis", color: h?.nickname ? undefined : "var(--text-muted)" }}>
                            {h?.nickname || hostLabel(hid)}
                            {hid === m.selfHostId && (
                              <span style={{ marginLeft: 5, fontSize: 9, fontWeight: 700, color: "var(--primary)", background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.35)", borderRadius: 4, padding: "1px 4px" }}>나</span>
                            )}
                          </div>
                          {h?.displayId && <div style={{ fontSize: 10, color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>@{h.displayId}</div>}
                        </div>
                        <div style={{ textAlign: "right", flexShrink: 0 }}>
                          <div style={{ fontSize: 9, color: "var(--text-muted)" }}>매치 파워</div>
                          <div style={{ fontSize: 16, fontWeight: 800, color, fontFamily: "'Bebas Neue', sans-serif" }}>{fmtNum(powerOf(hid))}</div>
                        </div>
                      </div>
                      <SupporterList supporters={supporters} />
                    </div>
                  );
                })}
              </div>
              {/* 2대2는 후원자가 팀 단위로 온다. 숨기는 조건을 두지 않는다 — 있으면 무조건 보여준다 */}
              {t.supporters.length > 0 && (
                <div style={{ borderTop: "1px solid var(--border)", marginTop: 10, paddingTop: 8 }}>
                  <SupporterList supporters={t.supporters} label="팀 후원" />
                </div>
              )}
            </div>
          );
        })}
      </div>
      {/* 어느 호스트에도 매칭되지 않은 후원 — 조용히 사라지는 것보다 낫다 */}
      {unmatched.length > 0 && (
        <div style={{ marginTop: 10, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
          <SupporterList supporters={unmatched} label="기타 후원" />
        </div>
      )}
    </div>
  );
}

export function RoomObserver(): React.ReactElement {
  const [rooms, setRooms] = useState<WatchedRoom[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, RoomSnapshot>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [matchInfo, setMatchInfo] = useState<{ current: MatchState | null; history: MatchState[]; diag?: string }>(EMPTY_INFO);

  const api = (window as unknown as TikkeWindow).tikke?.rooms;

  // 매치 현황 폴링 — 마운트 중에만 3초 간격 (본인 방 webcast linkMic 이벤트 집계)
  useEffect(() => {
    if (!api?.matchState) return;
    const poll = () => { void api.matchState?.().then((r) => setMatchInfo(normalizeInfo(r))).catch(() => {}); };
    poll();
    const h = setInterval(poll, 3_000);
    return () => clearInterval(h);
  }, [api]);

  const load = useCallback(async () => {
    if (!api) { setErr("rooms API 없음 — 앱 재시작 필요"); return; }
    try {
      const res = await api.list();
      setRooms(res.rooms);
      const m: Record<string, RoomSnapshot> = {};
      for (const s of res.snapshots) m[s.uniqueId] = s;
      setSnapshots(m);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  }, [api]);

  useEffect(() => {
    void load();
    const h = setInterval(load, 60_000); // 1분마다 UI 갱신 (실제 페치는 5분 간격)
    return () => clearInterval(h);
  }, [load]);

  async function handleRemove(uniqueId: string): Promise<void> {
    if (!api) return;
    if (!confirm(`@${uniqueId} 관찰 중단?`)) return;
    const res = await api.remove(uniqueId);
    setRooms(res.rooms ?? []);
  }

  async function handleRefetch(): Promise<void> {
    if (!api) return;
    setBusy(true);
    try {
      const res = await api.refetch();
      setRooms(res.rooms);
      const m: Record<string, RoomSnapshot> = {};
      for (const s of res.snapshots) m[s.uniqueId] = s;
      setSnapshots(m);
    } finally {
      setBusy(false);
    }
  }

  // 매치로 인정하는 조건 — 참가자뿐 아니라 팀/점수만 들어와도 표시한다
  // (호스트 정보만 기준으로 삼으면 참가자 메시지를 놓쳤을 때 진행 중인 매치가 "대기 중"으로 보인다)
  const cur = matchInfo.current;
  const hasLiveMatch = !!cur && (
    Object.keys(cur.hosts).length > 0 ||
    cur.teams.length > 0 ||
    Object.keys(cur.armies).length > 0
  );

  // 정렬: 라이브 중 + 시청자 많은 순
  const sorted = [...rooms].sort((a, b) => {
    const sa = snapshots[a.uniqueId];
    const sb = snapshots[b.uniqueId];
    const liveA = sa?.isLive ? 1 : 0;
    const liveB = sb?.isLive ? 1 : 0;
    if (liveA !== liveB) return liveB - liveA;
    return (sb?.viewerCount ?? 0) - (sa?.viewerCount ?? 0);
  });

  return (
    <div style={{ padding: 24, color: "var(--text)", maxWidth: 1100, margin: "0 auto", height: "100%", overflowY: "auto" }}>
      <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>⚔️ 매치정보</h2>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 16 }}>
        매치(PK)가 시작되면 자동으로 인식해 표시됩니다. 종료된 매치는 최근 3개까지 보관됩니다.
      </p>

      {err && (
        <div style={{ padding: "8px 14px", marginBottom: 12, background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)", borderRadius: 6, fontSize: 12, color: "#FF0050" }}>
          ⚠ {err}
        </div>
      )}

      {/* 진행 중인 매치 — 본인 방 linkMic 이벤트 집계. 매치 중이 아니면 숨김 */}
      {hasLiveMatch && matchInfo.current && (
        <MatchPanel m={matchInfo.current} live={true} />
      )}

      {/* 후원자가 안 붙었을 때만 원인 요약 표시 — main 로그는 앱에서 볼 수 없어 화면에 띄운다 */}
      {matchInfo.diag && (
        <div style={{ marginBottom: 14, padding: "8px 12px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, fontSize: 10, color: "var(--text-dim)", wordBreak: "break-all" }}>
          후원자 진단 — {matchInfo.diag}
          <button
            onClick={() => { void navigator.clipboard?.writeText(matchInfo.diag ?? ""); }}
            style={{ marginLeft: 8, padding: "2px 8px", fontSize: 10, borderRadius: 4, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer" }}
          >복사</button>
        </div>
      )}

      {/* 매치 대기 placeholder — 진행 중인 매치가 없을 때만 */}
      {!hasLiveMatch && (
        <div style={{ padding: 36, marginBottom: 14, fontSize: 13, color: "var(--text-muted)", textAlign: "center", background: "var(--surface)", borderRadius: 8, border: "1px solid var(--border)" }}>
          ⚔️ 매치 대기 중 — 라이브 연결 상태에서 매치가 시작되면 자동으로 표시됩니다.
        </div>
      )}

      {/* 최근 매치 히스토리 — 최대 3개 */}
      {matchInfo.history.length > 0 && (
        <>
          <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 8 }}>최근 매치</div>
          {matchInfo.history.map((h) => (
            <MatchPanel key={h.battleId || h.updatedAt} m={h} live={false} />
          ))}
        </>
      )}

      {rooms.length > 0 && (
        <>
        {/* 과거 수동 관찰 룸 (레거시) — 새로 추가하는 입력은 제거됨, 남은 카드 확인/제거만 */}
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)" }}>관찰 중인 룸</span>
          <button onClick={() => void handleRefetch()} disabled={busy}
            style={{ padding: "5px 12px", fontSize: 11, borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", cursor: busy ? "wait" : "pointer" }}>
            ↻ 지금 갱신
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 10 }}>
          {sorted.map((r) => {
            const s = snapshots[r.uniqueId];
            const isLive = !!s?.isLive;
            return (
              <div key={r.uniqueId} style={{
                padding: 14,
                background: "var(--surface)",
                border: `1px solid ${isLive ? "rgba(255,0,80,0.4)" : "var(--border)"}`,
                borderRadius: 10,
                position: "relative",
              }}>
                {/* 상태 점 */}
                <div style={{
                  position: "absolute", top: 12, right: 12,
                  display: "flex", alignItems: "center", gap: 4,
                }}>
                  <span style={{
                    width: 8, height: 8, borderRadius: 4,
                    background: isLive ? "#FF0050" : "var(--text-dim)",
                    boxShadow: isLive ? "0 0 8px #FF0050" : "none",
                  }} />
                  <span style={{ fontSize: 10, fontWeight: 700, color: isLive ? "#FF0050" : "var(--text-muted)" }}>
                    {isLive ? "LIVE" : "OFF"}
                  </span>
                </div>

                <div style={{ display: "flex", gap: 10, marginBottom: 8 }}>
                  <div style={{
                    width: 44, height: 44, borderRadius: 22,
                    background: "var(--surface-2)",
                    overflow: "hidden", flexShrink: 0,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 16, fontWeight: 700, color: "var(--text-muted)",
                  }}>
                    {s?.avatarUrl ? <img src={s.avatarUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (r.nickname ?? r.uniqueId).charAt(0).toUpperCase()}
                  </div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {s?.nickname ?? r.nickname ?? r.uniqueId}
                    </div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>@{r.uniqueId}</div>
                  </div>
                </div>

                {isLive ? (
                  <>
                    <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 6 }}>
                      <span style={{ fontSize: 22, fontWeight: 800, color: "#FF0050", fontFamily: "'Bebas Neue', sans-serif" }}>{fmtNum(s.viewerCount)}</span>
                      <span style={{ fontSize: 11, color: "var(--text-muted)" }}>명 시청 중</span>
                    </div>
                    {s.title && (
                      <div style={{ fontSize: 12, color: "var(--text)", marginBottom: 6, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                        {s.title}
                      </div>
                    )}
                  </>
                ) : (
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 6 }}>
                    오프라인
                  </div>
                )}

                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginTop: 8 }}>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>
                    {s ? `${fmtAgo(s.fetchedAt)} 페치` : "페치 대기 중"}
                  </span>
                  <button onClick={() => void handleRemove(r.uniqueId)}
                    style={{ padding: "3px 8px", fontSize: 10, borderRadius: 4, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer" }}>
                    제거
                  </button>
                </div>
              </div>
            );
          })}
        </div>
        <div style={{ marginTop: 20, padding: 12, background: "var(--surface-2)", borderRadius: 8, fontSize: 11, color: "var(--text-muted)" }}>
          ℹ️ 관찰 룸은 TikTok 라이브 페이지를 5분마다 폴링 (rate limit 500ms 간격).
        </div>
        </>
      )}
    </div>
  );
}
