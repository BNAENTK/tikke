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

type TikkeWindow = {
  tikke?: {
    rooms?: {
      list: () => Promise<{ rooms: WatchedRoom[]; snapshots: RoomSnapshot[] }>;
      add: (uniqueId: string, nickname?: string) => Promise<{ rooms?: WatchedRoom[]; error?: string }>;
      remove: (uniqueId: string) => Promise<{ rooms?: WatchedRoom[]; error?: string }>;
      refetch: () => Promise<{ rooms: WatchedRoom[]; snapshots: RoomSnapshot[] }>;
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

  const api = (window as unknown as TikkeWindow).tikke?.rooms;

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
