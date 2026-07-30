// 미니게임 룸 대전 화면 — 방 만들기/참가, 보드 플레이(사과=드래그, 컬러=클릭), 실시간 순위, 오버레이 송출
// 사과·컬러 두 메뉴가 이 컴포넌트를 kind만 바꿔 재사용한다. 규칙 차이는 보드 렌더와 입력뿐이다.
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useGameRoom, type RoomPlayer } from "../hooks/useGameRoom";

type Win = {
  tikke?: {
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (t: string) => Promise<void> };
    overlay?: { send: (msg: unknown) => Promise<unknown> };
  };
};

const TILE_COLORS = ["", "#FF4D6D", "#FFC93C", "#4DD4FF", "#7CE577", "#C08BFF", "#FF8A3D"];
const COL_LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ";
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

  const title = kind === "apple" ? "🍎 사과게임 (멀티)" : "🎨 컬러 매치 (멀티)";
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

  // 남은 시간은 서버 기준으로 매초 다시 계산한다
  useEffect(() => {
    const id = setInterval(() => setLeft(game.remainingMs()), 250);
    return () => clearInterval(id);
  }, [game]);

  const isHost = !!game.room && game.room.hostId === game.playerId;
  const playing = game.room?.status === "playing";

  // ── 오버레이 송출 ──────────────────────────────────────────────────────────
  // 방 상태가 바뀔 때마다 오버레이로 밀어준다. 오버레이는 보드가 아니라 순위 레이스를 그린다
  // (참가자마다 보드가 다르므로 하나만 띄우면 나머지 참가자에겐 남의 판이 된다).
  const overlayPayload = useMemo(() => {
    if (!game.room) return null;
    return {
      kind,
      code: game.code,
      status: game.ranking ? "ended" : game.room.status,
      endsAt: game.room.endsAt,
      serverNow: game.room.serverNow,
      durationSec: game.room.durationSec,
      players: (game.ranking ?? game.room.players).slice(0, 8),
      meId: game.playerId,
    };
  }, [game.room, game.ranking, game.code, game.playerId, kind]);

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
  const cell = kind === "apple" ? 34 : 20;
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);

  return (
    <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 14, height: "100%", overflow: "auto" }}>
      <div>
        <h2 style={{ fontSize: 20, fontWeight: 800, marginBottom: 4 }}>{title}</h2>
        <p style={{ fontSize: 12, color: "var(--text-muted)" }}>{rule}</p>
      </div>

      {/* 방 관리 */}
      <Card>
        {!game.connected ? (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
            <Field label="내 이름">
              <input value={name} onChange={(e) => setName(e.target.value.slice(0, 20))} placeholder="닉네임"
                style={inputStyle(140)} />
            </Field>
            <Field label="제한시간">
              <select value={duration} onChange={(e) => setDuration(Number(e.target.value))} style={inputStyle(110)}>
                {DURATIONS.map((d) => <option key={d} value={d}>{d}초</option>)}
              </select>
            </Field>
            <button onClick={() => void game.createRoom(name, duration)} style={primaryBtn}>방 만들기</button>
            <span style={{ color: "var(--text-dim)", fontSize: 12 }}>또는</span>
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
            <div style={{ fontSize: 12, color: "var(--text-muted)" }}>참가자 {game.room?.players.length ?? 0}/8</div>
            <div style={{ flex: 1 }} />
            {playing ? (
              <div style={{ fontSize: 26, fontWeight: 900, color: left < 15000 ? "#FF4D6D" : "var(--text)" }}>
                {mm}:{String(ss).padStart(2, "0")}
              </div>
            ) : isHost ? (
              <button onClick={game.start} style={primaryBtn}>
                {game.room?.status === "ended" ? "다시 시작" : "게임 시작"}
              </button>
            ) : (
              <span style={{ fontSize: 12, color: "var(--text-muted)" }}>방장이 시작하기를 기다리는 중...</span>
            )}
            <button onClick={game.disconnect} style={ghostBtn}>나가기</button>
          </div>
        )}
        {game.error && <p style={{ marginTop: 8, fontSize: 12, color: "#FF4D6D" }}>{game.error}</p>}
      </Card>

      {game.connected && (
        <div style={{ display: "flex", gap: 14, alignItems: "flex-start", flexWrap: "wrap" }}>
          {/* 보드 */}
          <Card>
            {game.board ? (
              <div style={{ userSelect: "none" }}>
                <div style={{ display: "grid", gridTemplateColumns: `repeat(${game.board.cols}, ${cell}px)`, gap: 2 }}>
                  {Array.from({ length: game.board.rows * game.board.cols }, (_, i) => {
                    const r = Math.floor(i / game.board!.cols), c = i % game.board!.cols;
                    const v = game.board!.cells[i];
                    const sel = inDrag(r, c);
                    return (
                      <div key={i}
                        onMouseDown={() => onCellDown(r, c)}
                        onMouseEnter={() => onCellEnter(r, c)}
                        style={{
                          width: cell, height: cell, borderRadius: kind === "apple" ? "50%" : 4,
                          display: "flex", alignItems: "center", justifyContent: "center",
                          fontSize: cell * 0.45, fontWeight: 800, color: "#fff",
                          cursor: playing ? "pointer" : "default",
                          background: v === 0
                            ? (sel ? "rgba(0,229,255,0.18)" : "rgba(255,255,255,0.04)")
                            : (kind === "apple" ? "#E03131" : TILE_COLORS[v] ?? "#888"),
                          outline: sel ? "2px solid var(--primary)" : "none",
                        }}>
                        {kind === "apple" && v > 0 ? v : ""}
                      </div>
                    );
                  })}
                </div>
                {kind === "apple" && drag && (
                  <div style={{ marginTop: 8, fontSize: 13, fontWeight: 800, color: dragSum === 10 ? "#7CE577" : "var(--text-muted)" }}>
                    합계 {dragSum} {dragSum === 10 ? "✓" : ""}
                  </div>
                )}
              </div>
            ) : (
              <p style={{ fontSize: 12, color: "var(--text-muted)" }}>
                {game.room?.status === "ended" ? "게임이 끝났습니다." : "시작을 기다리는 중입니다."}
              </p>
            )}
          </Card>

          {/* 순위 */}
          <Card style={{ minWidth: 240 }}>
            <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
              {game.ranking ? "🏆 최종 순위" : "순위"}
            </div>
            {(game.ranking ?? game.room?.players ?? []).map((p: RoomPlayer, i: number) => (
              <div key={p.id} style={{
                display: "flex", alignItems: "center", gap: 8, padding: "6px 8px", borderRadius: 6,
                background: p.id === game.playerId ? "rgba(0,229,255,0.08)" : "transparent",
              }}>
                <span style={{ width: 22, fontWeight: 900, color: i === 0 ? "#FFD700" : "var(--text-dim)" }}>{i + 1}</span>
                <span style={{ flex: 1, fontSize: 13 }}>{p.name}{p.id === game.playerId ? " (나)" : ""}</span>
                <span style={{ fontWeight: 800 }}>{p.score}</span>
              </div>
            ))}
            {overlayUrl && (
              <div style={{ marginTop: 12, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                <div style={{ fontSize: 10, color: "var(--text-dim)", marginBottom: 4 }}>오버레이 (TTLS 브라우저 소스)</div>
                <code style={{ fontSize: 10, wordBreak: "break-all", color: "var(--text-muted)" }}>{overlayUrl}</code>
                <button onClick={() => void (window as unknown as Win).tikke?.clipboard?.write?.(overlayUrl)}
                  style={{ ...ghostBtn, marginTop: 6, width: "100%" }}>복사</button>
              </div>
            )}
          </Card>
        </div>
      )}

      {/* 좌표 안내 — 컬러 매치는 보드가 넓어 라벨을 쓰지 않는다 */}
      {kind === "apple" && game.board && (
        <p style={{ fontSize: 11, color: "var(--text-dim)" }}>
          열 {COL_LETTERS.slice(0, game.board.cols)} · 행 1~{game.board.rows}
        </p>
      )}
    </div>
  );
}

// ── 작은 UI 조각 ─────────────────────────────────────────────────────────────

function Card({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }): React.ReactElement {
  return (
    <div style={{
      background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 14, ...style,
    }}>{children}</div>
  );
}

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
