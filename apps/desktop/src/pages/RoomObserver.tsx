// 다중 룸 관찰 (P2) — PK 상대 사전 정찰. TikTok 라이브 5분 폴링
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
  startTimeMs?: number;
  durationSec?: number;
  hosts: Record<string, { userId: string; displayId: string; nickname: string; avatarUrl?: string }>;
  armies: Record<string, { hostScore: number; supporters: MatchSupporter[] }>;
  teams: Array<{ teamId: string; totalScore: number; hostIds: string[] }>;
  updatedAt: number;
}

type TikkeWindow = {
  tikke?: {
    rooms?: {
      list: () => Promise<{ rooms: WatchedRoom[]; snapshots: RoomSnapshot[] }>;
      add: (uniqueId: string, nickname?: string) => Promise<{ rooms?: WatchedRoom[]; error?: string }>;
      remove: (uniqueId: string) => Promise<{ rooms?: WatchedRoom[]; error?: string }>;
      refetch: () => Promise<{ rooms: WatchedRoom[]; snapshots: RoomSnapshot[] }>;
      matchState?: () => Promise<MatchState | null>;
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
  return `${Math.floor(diff / 3600000)}시간 전`;
}

export function RoomObserver(): React.ReactElement {
  const [rooms, setRooms] = useState<WatchedRoom[]>([]);
  const [snapshots, setSnapshots] = useState<Record<string, RoomSnapshot>>({});
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [match, setMatch] = useState<MatchState | null>(null);

  const api = (window as unknown as TikkeWindow).tikke?.rooms;

  // 매치 현황 폴링 — 마운트 중에만 3초 간격 (본인 방 webcast linkMic 이벤트 집계)
  useEffect(() => {
    if (!api?.matchState) return;
    const poll = () => { void api.matchState?.().then(setMatch).catch(() => {}); };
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

  async function handleAdd(): Promise<void> {
    if (!api || !input.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const res = await api.add(input.trim());
      if (res.error) setErr(res.error);
      else {
        setRooms(res.rooms ?? []);
        setInput("");
        setTimeout(load, 2000); // 첫 페치 결과 반영
      }
    } finally {
      setBusy(false);
    }
  }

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
      <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>👁️ 다중 룸 관찰</h2>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 16 }}>
        PK 상대 사전 정찰 / 경쟁 라이버 모니터링. 5분마다 자동 폴링 (시청자 수, 라이브 상태, 제목). TikTok 라이브 페이지 직접 스크래핑 — 부담 줄이려 간격 5분 고정.
      </p>

      {/* 추가 */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16, alignItems: "center" }}>
        <input type="text" placeholder="TikTok uniqueId (@제외)"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void handleAdd(); }}
          style={{ flex: 1, maxWidth: 320, padding: "8px 12px", fontSize: 13, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", outline: "none" }} />
        <button onClick={() => void handleAdd()} disabled={busy || !input.trim()}
          style={{ padding: "8px 16px", fontSize: 12, fontWeight: 700, borderRadius: 6, background: "rgba(0,242,234,0.15)", border: "1px solid rgba(0,242,234,0.4)", color: "var(--primary)", cursor: busy ? "not-allowed" : "pointer", opacity: !input.trim() ? 0.5 : 1 }}>
          + 추가
        </button>
        <button onClick={() => void handleRefetch()} disabled={busy}
          style={{ padding: "8px 16px", fontSize: 12, borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", cursor: busy ? "wait" : "pointer" }}>
          ↻ 지금 갱신
        </button>
      </div>

      {err && (
        <div style={{ padding: "8px 14px", marginBottom: 12, background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)", borderRadius: 6, fontSize: 12, color: "#FF0050" }}>
          ⚠ {err}
        </div>
      )}

      {/* 진행 중인 매치 — 본인 방 linkMic 이벤트 집계. 매치 중이 아니면 숨김 */}
      {match && Object.keys(match.hosts).length > 0 && (() => {
        const stale = Date.now() - match.updatedAt > 90_000;
        const hostIds = Object.keys(match.hosts);
        // teamArmies 없는 1:1 PK — 호스트별 단독 팀 폴백
        const teams = match.teams.length >= 2
          ? match.teams
          : hostIds.map((id) => ({ teamId: id, totalScore: match.armies[id]?.hostScore ?? 0, hostIds: [id] }));
        const remainSec = match.startTimeMs && match.durationSec
          ? Math.max(0, Math.floor((match.startTimeMs + match.durationSec * 1000 - Date.now()) / 1000))
          : null;
        const TEAM_COLOR = ["#00F2EA", "#FF0050", "#FFD166", "#7CFC9B"];
        return (
          <div style={{ marginBottom: 18, padding: 16, background: "var(--surface)", border: "1px solid rgba(0,242,234,0.35)", borderRadius: 12, opacity: stale ? 0.65 : 1 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
              <span style={{ fontSize: 15, fontWeight: 800 }}>⚔️ 진행 중인 매치</span>
              {remainSec !== null && !stale && (
                <span style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 5, padding: "2px 8px" }}>
                  ⏱ {Math.floor(remainSec / 60)}:{String(remainSec % 60).padStart(2, "0")}
                </span>
              )}
              {stale && (
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>수신 없음 — 종료된 매치일 수 있음</span>
              )}
            </div>
            <div style={{ display: "grid", gridTemplateColumns: `repeat(${Math.min(teams.length, 2)}, 1fr)`, gap: 12 }}>
              {teams.map((t, ti) => {
                const color = TEAM_COLOR[ti % TEAM_COLOR.length];
                return (
                  <div key={t.teamId || ti} style={{ background: "var(--surface-2)", border: `1px solid ${color}44`, borderRadius: 10, padding: 12 }}>
                    <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 10 }}>
                      <span style={{ fontSize: 12, fontWeight: 800, color }}>{ti + 1}팀</span>
                      {teams.length >= 2 && match.teams.length >= 2 && (
                        <span style={{ fontSize: 13, fontWeight: 800, color, fontFamily: "'Bebas Neue', sans-serif" }}>{fmtNum(t.totalScore)}</span>
                      )}
                    </div>
                    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                      {t.hostIds.map((hid) => {
                        const h = match.hosts[hid];
                        const army = match.armies[hid];
                        const supporters = army?.supporters ?? [];
                        return (
                          <div key={hid} style={{ borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
                              <div style={{ width: 34, height: 34, borderRadius: 17, overflow: "hidden", background: "var(--surface)", flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center", fontSize: 13, fontWeight: 700, color: "var(--text-muted)" }}>
                                {h?.avatarUrl ? <img src={h.avatarUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "cover" }} /> : (h?.nickname || "?").charAt(0)}
                              </div>
                              <div style={{ flex: 1, minWidth: 0 }}>
                                <div style={{ fontSize: 13, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>{h?.nickname || hid}</div>
                                {h?.displayId && <div style={{ fontSize: 10, color: "var(--text-muted)", whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>@{h.displayId}</div>}
                              </div>
                              <div style={{ textAlign: "right", flexShrink: 0 }}>
                                <div style={{ fontSize: 9, color: "var(--text-muted)" }}>매치 파워</div>
                                <div style={{ fontSize: 16, fontWeight: 800, color, fontFamily: "'Bebas Neue', sans-serif" }}>{fmtNum(army?.hostScore ?? 0)}</div>
                              </div>
                            </div>
                            {supporters.length > 0 && (
                              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>후원 ({supporters.length}명)</div>
                                {supporters.slice(0, 5).map((sp, si) => (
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
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        );
      })()}

      {rooms.length === 0 ? (
        <div style={{ padding: 36, fontSize: 13, color: "var(--text-muted)", textAlign: "center", background: "var(--surface)", borderRadius: 8, border: "1px solid var(--border)" }}>
          관찰 중인 룸이 없습니다. 위에 TikTok uniqueId를 입력하면 추가됩니다.
        </div>
      ) : (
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
                    <div style={{ fontSize: 11, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 4 }}>
                      <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>@{r.uniqueId}</span>
                      {r.source === "pk" && (
                        <span style={{ flexShrink: 0, fontSize: 9, fontWeight: 700, color: "#FF0050", background: "rgba(255,0,80,0.12)", border: "1px solid rgba(255,0,80,0.35)", borderRadius: 4, padding: "1px 4px" }}>⚔️ PK</span>
                      )}
                    </div>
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
      )}

      <div style={{ marginTop: 20, padding: 12, background: "var(--surface-2)", borderRadius: 8, fontSize: 11, color: "var(--text-muted)" }}>
        ℹ️ TikTok 라이브 페이지를 5분마다 폴링. 추가 직후 첫 페치까지 1~2초 소요. 부하 줄이려 rate limit 적용 (500ms 간격).
      </div>
    </div>
  );
}
