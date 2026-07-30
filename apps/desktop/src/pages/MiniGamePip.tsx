// 미니게임 룸 대전 플레이 보드 팝업 — 호스트가 큰 화면에서 직접 플레이하는 창
// 본 화면과 같은 방에 같은 playerId로 붙는다(localStorage 공유). 서버는 같은 플레이어로 보고
// 양쪽 소켓에 모두 브로드캐스트하므로 어느 창에서 눌러도 점수는 하나로 쌓인다.
import React, { useEffect, useState } from "react";
import { useGameRoom } from "../hooks/useGameRoom";
import { GameBoard } from "../components/GameBoard";

const C = { page: "#FDF6EC", barBg: "#EAF6DE", ink: "#1F2937", dim: "#9CA3AF" };

export function MiniGamePip(): React.ReactElement {
  const params = new URLSearchParams(window.location.search);
  const kind = params.get("kind") === "tiles" ? "tiles" : "apple";
  const code = (params.get("code") ?? "").toUpperCase();
  const name = params.get("name") ?? "";

  const game = useGameRoom(kind);
  const [left, setLeft] = useState(0);
  const [cellPx, setCellPx] = useState(kind === "apple" ? 46 : 26);

  useEffect(() => {
    if (code.length === 6) game.connect(code, name);
    // 최초 1회만 — connect가 매 렌더 새로 만들어지므로 deps에 넣으면 재연결이 반복된다
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = setInterval(() => setLeft(game.remainingMs()), 250);
    return () => clearInterval(id);
  }, [game]);

  // 창 크기에 맞춰 칸 크기를 잡는다 — 창을 키우면 보드가 같이 커진다
  useEffect(() => {
    function fit(): void {
      const cols = game.room?.cols ?? (kind === "apple" ? 10 : 20);
      const rows = game.room?.rows ?? (kind === "apple" ? 17 : 30);
      const w = (window.innerWidth - 90) / cols;
      const h = (window.innerHeight - 190) / rows;
      const px = Math.floor(Math.min(w, h) / 1.12); // 칸 사이 간격 몫을 뺀다
      setCellPx(Math.max(10, Math.min(90, px)));
    }
    fit();
    window.addEventListener("resize", fit);
    return () => window.removeEventListener("resize", fit);
  }, [game.room?.rows, game.room?.cols, kind]);

  const players = game.ranking ?? game.room?.players ?? [];
  const myIdx = players.findIndex((p) => p.id === game.playerId);
  const me = myIdx >= 0 ? players[myIdx] : null;
  const total = game.room?.total ?? (kind === "apple" ? 170 : 200);
  const playing = game.room?.status === "playing";
  const mm = Math.floor(left / 60000), ss = Math.floor((left % 60000) / 1000);

  return (
    <div style={{
      minHeight: "100vh", background: C.page, padding: 16,
      display: "flex", flexDirection: "column", gap: 12, alignItems: "center",
    }}>
      <div style={{
        background: C.barBg, borderRadius: 12, padding: "14px 22px",
        display: "flex", alignItems: "center", gap: 24, width: "100%", maxWidth: 1200,
      }}>
        <div style={{ fontSize: 14, color: C.dim, fontWeight: 600 }}>
          점수 <b style={{ fontSize: 26, color: C.ink }}>{me?.score ?? 0}</b>
          <span> / {total}</span>
        </div>
        <div style={{ fontSize: 13, color: C.dim, fontWeight: 700, letterSpacing: 2 }}>{game.code || code}</div>
        <div style={{ flex: 1, textAlign: "center", fontSize: 20, fontWeight: 800, color: C.ink }}>
          #{myIdx >= 0 ? myIdx + 1 : "-"}
          <span style={{ fontSize: 14, color: C.dim, fontWeight: 600 }}> /{players.length}</span>
        </div>
        <div style={{ fontSize: 26, fontWeight: 800, color: left < 15000 && playing ? "#E8382B" : C.ink }}>
          🕐 {mm}:{String(ss).padStart(2, "0")}
        </div>
      </div>

      <GameBoard
        kind={kind}
        board={game.board}
        playing={playing}
        cellPx={cellPx}
        onMove={game.move}
        emptyText={
          game.error ? game.error
            : game.room?.status === "ended" ? "게임이 끝났습니다."
            : !game.connected ? "방에 연결하는 중..."
            : "방장이 시작하면 보드가 나타납니다."
        }
      />
    </div>
  );
}
