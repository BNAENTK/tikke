// 미니게임 룸 대전 화면 — 방 만들기/참가, 보드 플레이(사과=드래그, 컬러=클릭), 리더보드(상대 보드 미니어처), 오버레이 송출
// 사과·컬러 두 메뉴가 이 컴포넌트를 kind만 바꿔 재사용한다. 규칙 차이는 보드 렌더와 입력뿐이다.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGameRoom, type RoomPlayer } from "../hooks/useGameRoom";
import { MiniBoardThumb } from "../components/MiniBoardThumb";

type Win = {
  tikke?: {
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (t: string) => Promise<void> };
    overlay?: { send: (msg: unknown) => Promise<unknown> };
  };
};

// 밝은 게임판 팔레트 — 앱은 다크 테마지만 게임 영역만 밝게 간다(참고 디자인과 동일한 가독성)
const C = {
  page: "#FDF6EC",
  panel: "#FFFFFF",
  line: "#E7E5E4",
  boardBg: "#E9F5DC",
  boardGrid: "#D5E8C0",
  barBg: "#EAF6DE",
  ink: "#1F2937",
  dim: "#9CA3AF",
  apple: "#E8382B",
  badge: "#F3F4F6",
};
const TILE_COLORS = ["", "#E8382B", "#F2B705", "#3BA3E0", "#5BB85B", "#A46BD8", "#F2793D"];
const DURATIONS = [60, 120, 180, 300];

export function MiniGameVersus({ kind }: { kind: "apple" | "tiles" }): React.ReactElement {
  const game = useGameRoom(kind);
  const [name, setName] = useState("");
  const [joinCode, setJoinCode] = useState("");
  const [duration, setDuration] = useState(120);
  const [left, setLeft] = useState(0);
  const [drag, setDrag] = useState<{ r: number; c: number; r2: number; c2: number } | null>(null);
  const [roomKey, setRoomKey] = useState("");
  const dragging = useRef(false);

  const title = kind === "apple" ? "🍏 사과게임 (멀티)" : "🧩 컬러 매치 (멀티)";
  const rule = kind === "apple"
    ? "드래그해서 감싼 숫자의 합이 정확히 10이면 지워집니다."
    : "빈 칸을 누르면 상하좌우 첫 타일을 봅니다. 2방향 이상에서 같은 색이면 지워집니다.";

  useEffect(() => {
    const w = window as unknown as Win;
    w.tikke?.cloudOverlay?.getUrls?.().then((urls) => {
      const any = Object.values(urls)[0] ?? "";
      const m = any.match(/[?&]room=([^&]+)/);
      if (m) setRoomKey(m[1]);
    }).catch(() => { /* 클라우드 미연결 — 오버레이 URL만 못 만든다 */ });
  }, []);

  useEffect(() => {
    try { setName(localStorage.getItem("tikke.minigame.name") ?? ""); } catch { /* 저장소 차단 */ }
  }, []);
  useEffect(() => {
    try { localStorage.setItem("tikke.minigame.name", name); } catch { /* 무시 */ }
  }, [name]);

  useEffect(() => {
    const id = setInterval(() => setLeft(game.remainingMs()), 250);
    return () => clearInterval(id);
  }, [game]);

  const isHost = !!game.room && game.room.hostId === game.playerId;
  const playing = game.room?.status === "playing";
  const players = game.ranking ?? game.room?.players ?? [];
  const myIdx = players.findIndex((p) => p.id === game.playerId);
  const me = myIdx >= 0 ? players[myIdx] : null;
  const rows = game.room?.rows ?? (kind === "apple" ? 10 : 20);
  const cols = game.room?.cols ?? (kind === "apple" ? 17 : 30);
  const total = game.room?.total ?? (kind === "apple" ? 170 : 200);

  // ── 오버레이 송출 ──────────────────────────────────────────────────────────
  const overlayPayload = useMemo(() => {
    if (!game.room) return null;
    return {
      kind,
      code: game.code,
      status: game.ranking ? "ended" : game.room.status,
      endsAt: game.room.endsAt,
      serverNow: game.room.serverNow,
      durationSec: game.room.durationSec,
      rows, cols, total,
      players: players.slice(0, 8),
      meId: game.playerId,
    };
  }, [game.room, game.ranking, game.code, game.playerId, kind, players, rows, cols, total]);

  useEffect(() => {
    if (!overlayPayload) return;
    const w = window as unknown as Win;
    void w.tikke?.overlay?.send?.({ type: "minigame_versus", payload: overlayPayload });
  }, [overlayPayload]);

  // ── 입력 ──────────────────────────────────────────────────────────────────
  const cellAt = useCallback((r: number, c: number): number => {
    const b = game.board;
    return b ? b.cells[r * b.cols + c] : 0;
  }, [game.board]);

  const dragSum = useMemo(() => {
    if (kind !== "apple" || !drag || !game.board) return 0;
    let s = 0;
    for (let r = Math.min(drag.r, drag.r2); r <= Math.max(drag.r, drag.r2); r++) {
      for (let c = Math.min(drag.c, drag.c2); c <= Math.max(drag.c, drag.c2); c++) s += cellAt(r, c);
    }
    return s;
  }, [drag, kind, game.board, cellAt]);

  function onCellDown(r: number, c: number): void {
    if (!playing) return;
    if (kind === "tiles") { game.move(r, c); return; }
    dragging.current = true;
    setDrag({ r, c, r2: r, c2: c });
  }
  function onCellEnter(r: number, c: number): void {
    if (!dragging.current || kind !== "apple") return;
    setDrag((d) => (d ? { ...d, r2: r, c2: c } : d));
  }
  useEffect(() => {
    function up(): void {
      if (!dragging.current) return;
      dragging.current = false;
      setDrag((d) => {
        if (d) game.move(Math.min(d.r, d.r2), Math.min(d.c, d.c2), Math.max(d.r, d.r2), Math.max(d.c, d.c2));
        return null;
      });
    }
    window.addEventListener("mouseup", up);
    return () => window.removeEventListener("mouseup", up);
  }, [game]);

  const inDrag = (r: number, c: number): boolean => !!drag
    && r >= Math.min(drag.r, drag.r2) && r <= Math.max(drag.r, drag.r2)
    && c >= Math.min(drag.c, drag.c2) && c <= Math.max(drag.c, drag.c2);

  const overlayUrl = roomKey ? `https://api.tikke.kr/overlay/minigame-versus?room=${roomKey}` : "";
  const cellPx = kind === "apple" ? 30 : 18;
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);

  return (
    <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14, height: "100%", overflow: "auto" }}>
      <div>
        <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>{title}</h2>
        <p style={{ fontSize: 12, color: "var(--text-muted)" }}>{rule}</p>
      </div>

      {/* 방 관리 — 앱 테마 그대로 */}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 14 }}>
        {!game.connected ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <Field label="내 이름">
              <input value={name} onChange={(e) => setName(e.target.value.slice(0, 20))} placeholder="닉네임" style={inputStyle(140)} />
            </Field>
            <Field label="제한시간">
              <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} style={inputStyle(110)}>
                {DURATIONS.map((d) => <option key={d} value={d}>{d}초</option>)}
              </select>
            </Field>
            <button onClick={() => void game.createRoom(name, duration)} style={primaryBtn}>방 만들기</button>
            <span style={{ color: "var(--text-dim)", fontSize: 12, paddingBottom: 8 }}>또는</span>
            <input value={joinCode} onChange={(e) => setJoinCode(e.target.value.toUpperCase().slice(0, 6))}
              placeholder="방코드 6글자" style={{ ...inputStyle(140), letterSpacing: 3, fontWeight: 800 }} />
            <button onClick={() => game.connect(joinCode, name)} style={ghostBtn}>참가</button>
          </div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 14, alignItems: "center" }}>
            <div>
              <div style={{ fontSize: 10, color: "var(--text-dim)" }}>방코드</div>
              <div style={{ fontSize: 24, fontWeight: 900, letterSpacing: 5, color: "var(--primary)" }}>{game.code}</div>
            </div>
            <button onClick={() => void (window as unknown as Win).tikke?.clipboard?.write?.(game.code)} style={ghostBtn}>코드 복사</button>
            <div style={{ flex: 1 }} />
            {!playing && (isHost
              ? <button onClick={game.start} style={primaryBtn}>{game.room?.status === "ended" ? "다시 시작" : "게임 시작"}</button>
              : <span style={{ fontSize: 12, color: "var(--text-muted)" }}>방장이 시작하기를 기다리는 중...</span>)}
            <button onClick={game.disconnect} style={ghostBtn}>나가기</button>
          </div>
        )}
        {game.error && <p style={{ marginTop: 8, fontSize: 12, color: "#FF4D6D" }}>{game.error}</p>}
      </div>

      {/* 게임판 — 참고 디자인과 같은 밝은 영역 */}
      {game.connected && (
        <div style={{ background: C.page, borderRadius: 14, padding: 16, display: "flex", gap: 16, alignItems: "flex-start", flexWrap: "wrap" }}>
          {/* 리더보드 */}
          <div style={{ background: C.panel, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12, width: 268, flexShrink: 0 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: C.dim, letterSpacing: 0.6, marginBottom: 10 }}>
              LEADERBOARD ({players.length})
            </div>
            {/* 참가자 전원 보드 미니어처. 인원이 많으면 목록이 길어지므로 이 패널만 스크롤한다 */}
            <div style={{ maxHeight: 560, overflowY: "auto", overflowX: "hidden", paddingRight: 2 }}>
              {players.map((p: RoomPlayer, i: number) => (
                <div key={p.id} style={{
                  marginBottom: 12, padding: 8, borderRadius: 10,
                  background: p.id === game.playerId ? "#EAF6DE" : "transparent",
                  border: p.id === game.playerId ? "1px solid #C7E3AE" : "1px solid transparent",
                }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: p.mask ? 6 : 0 }}>
                    <span style={{ fontSize: 12, fontWeight: 700, color: i === 0 ? "#D9A400" : C.dim }}>#{i + 1}</span>
                    <span style={{
                      flex: 1, fontSize: 13, color: C.ink,
                      fontWeight: p.id === game.playerId ? 800 : 600,
                      whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
                    }}>
                      {p.name}{p.id === game.playerId ? " (me)" : ""}
                    </span>
                    <span style={{
                      minWidth: 34, textAlign: "center", fontSize: 12, fontWeight: 700, color: C.ink,
                      background: C.badge, borderRadius: 6, padding: "2px 6px",
                    }}>{p.score}</span>
                  </div>
                  {p.mask && (
                    <MiniBoardThumb mask={p.mask} rows={rows} cols={cols} width={228}
                      color={kind === "apple" ? C.apple : "#3BA3E0"} />
                  )}
                </div>
              ))}
            </div>
            {overlayUrl && (
              <div style={{ marginTop: 12, borderTop: `1px solid ${C.line}`, paddingTop: 10 }}>
                <div style={{ fontSize: 10, color: C.dim, marginBottom: 4 }}>오버레이 (TTLS 브라우저 소스)</div>
                <code style={{ fontSize: 10, wordBreak: "break-all", color: C.dim }}>{overlayUrl}</code>
                <button onClick={() => void (window as unknown as Win).tikke?.clipboard?.write?.(overlayUrl)}
                  style={{ ...ghostBtn, marginTop: 6, width: "100%", color: C.ink, borderColor: C.line }}>복사</button>
              </div>
            )}
          </div>

          {/* 상태 바 + 보드 */}
          <div style={{ display: "flex", flexDirection: "column", gap: 12, flex: 1, minWidth: 0 }}>
            <div style={{
              background: C.barBg, borderRadius: 12, padding: "14px 20px",
              display: "flex", alignItems: "center", gap: 20,
            }}>
              <div style={{ fontSize: 13, color: C.dim, fontWeight: 600 }}>
                점수 <b style={{ fontSize: 22, color: C.ink }}>{me?.score ?? 0}</b>
                <span style={{ color: C.dim }}> / {total}</span>
              </div>
              <div style={{ flex: 1, textAlign: "center", fontSize: 18, fontWeight: 800, color: C.ink }}>
                #{myIdx >= 0 ? myIdx + 1 : "-"}<span style={{ fontSize: 13, color: C.dim, fontWeight: 600 }}> /{players.length}</span>
              </div>
              <div style={{ fontSize: 22, fontWeight: 800, color: left < 15000 && playing ? "#E8382B" : C.ink }}>
                🕐 {mm}:{String(ss).padStart(2, "0")}
              </div>
            </div>

            <div style={{
              background: C.boardBg, borderRadius: 12, padding: 16, alignSelf: "flex-start",
              backgroundImage: `linear-gradient(${C.boardGrid} 1px, transparent 1px), linear-gradient(90deg, ${C.boardGrid} 1px, transparent 1px)`,
              backgroundSize: "12px 12px",
            }}>
              {game.board ? (
                <div style={{ userSelect: "none", display: "grid", gridTemplateColumns: `repeat(${game.board.cols}, ${cellPx}px)`, gap: 3 }}>
                  {Array.from({ length: game.board.rows * game.board.cols }, (_, i) => {
                    const r = Math.floor(i / game.board!.cols), c = i % game.board!.cols;
                    const v = game.board!.cells[i];
                    const sel = inDrag(r, c);
                    const filled = v > 0;
                    return (
                      <div key={i}
                        onMouseDown={() => onCellDown(r, c)}
                        onMouseEnter={() => onCellEnter(r, c)}
                        style={{
                          width: cellPx, height: cellPx,
                          borderRadius: kind === "apple" ? "50%" : 3,
                          display: "flex", alignItems: "center", justifyContent: "center",
                          fontSize: cellPx * 0.5, fontWeight: 800, color: "#fff",
                          cursor: playing ? "pointer" : "default",
                          background: filled
                            ? (kind === "apple" ? C.apple : TILE_COLORS[v] ?? "#888")
                            : (sel ? "rgba(232,56,43,0.16)" : "transparent"),
                          outline: sel ? "2px solid #E8382B" : "none",
                          boxShadow: filled ? "0 1px 2px rgba(0,0,0,0.18)" : "none",
                        }}>
                        {kind === "apple" && filled ? v : ""}
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p style={{ fontSize: 12, color: C.dim, padding: 30 }}>
                  {game.room?.status === "ended" ? "게임이 끝났습니다." : "방장이 시작하면 보드가 나타납니다."}
                </p>
              )}
              {kind === "apple" && drag && (
                <div style={{ marginTop: 10, fontSize: 13, fontWeight: 800, color: dragSum === 10 ? "#2F9E44" : C.dim }}>
                  합계 {dragSum}{dragSum === 10 ? " ✓" : ""}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── 작은 UI 조각 ─────────────────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  return (
    <label style={{ display: "flex", flexDirection: "column", gap: 3 }}>
      <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{label}</span>
      {children}
    </label>
  );
}

function inputStyle(width: number): React.CSSProperties {
  return {
    width, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5,
    padding: "6px 9px", color: "var(--text)", fontSize: 12,
  };
}

const primaryBtn: React.CSSProperties = {
  padding: "8px 16px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
  background: "rgba(0,229,255,0.12)", border: "1px solid rgba(0,229,255,0.4)", color: "var(--primary)",
};
const ghostBtn: React.CSSProperties = {
  padding: "7px 12px", fontSize: 11, fontWeight: 600, borderRadius: 6, cursor: "pointer",
  background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)",
};
