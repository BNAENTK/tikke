// 미니게임 룸 대전 WebSocket 클라이언트 — 방 만들기/참가, 보드 수신, 이동 전송, 점수 수신
// 보드를 지우는 판단은 전부 서버가 한다. 여기서는 서버가 ok를 준 칸만 지운다.
import { useCallback, useEffect, useRef, useState } from "react";

const API = "https://api.tikke.kr";

/** mask = 남은 칸 비트마스크(base64). 리더보드 미니어처용 — MiniBoardThumb.decodeMask로 편다. */
export interface RoomPlayer { id: string; name: string; score: number; mask?: string }

export interface RoomState {
  kind: "apple" | "tiles";
  status: "lobby" | "playing" | "ended";
  hostId: string | null;
  durationSec: number;
  endsAt: number;
  serverNow: number;
  rows: number;
  cols: number;
  total: number;
  players: RoomPlayer[];
}

export interface BoardState { cells: number[]; rows: number; cols: number }

/** 사용자 고유 ID — 재접속 시 같은 자리로 돌아가야 하므로 로컬에 고정 보관한다. */
function myPlayerId(): string {
  const KEY = "tikke.minigame.playerId";
  let v = "";
  try { v = localStorage.getItem(KEY) ?? ""; } catch { /* 저장소 차단 환경 */ }
  if (!v) {
    v = "p" + Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
    try { localStorage.setItem(KEY, v); } catch { /* 무시 — 세션 한정으로 동작 */ }
  }
  return v;
}

// 사과·타일이 지워질 때 나는 짧은 효과음.
// 오디오 파일을 두지 않고 합성한다 — 에셋을 넣으면 데스크탑·워커 양쪽에 배포해야 하고
// 로딩 실패 경로가 하나 더 생긴다. 이 소리는 짧고 단순해서 합성으로 충분하다.
let _sfxCtx: AudioContext | null = null;
// 0 이면 무음. 사용자가 조절한 값을 모듈에 들고 있어 훅 인스턴스가 여러 개여도 하나로 유지된다.
let _sfxVolume = 0.22;

export const SFX_VOLUME_KEY = "tikke.minigame.sfxVolume";

/** 0~100 을 받아 저장한다. 범위를 벗어난 값은 잘라낸다. */
export function setSfxVolume(percent: number): void {
  const v = Math.max(0, Math.min(100, Number(percent) || 0));
  _sfxVolume = (v / 100) * 0.45; // 0.45 = 귀가 아프지 않은 상한
}

export function loadSfxVolume(): number {
  try {
    const raw = localStorage.getItem(SFX_VOLUME_KEY);
    if (raw == null) return 50;
    return Math.max(0, Math.min(100, Number(raw) || 0));
  } catch { return 50; }
}

function sfxClear(count: number): void {
  if (_sfxVolume <= 0) return; // 음소거 — 컨텍스트를 열 필요도 없다
  try {
    if (!_sfxCtx) _sfxCtx = new AudioContext();
    // 백그라운드에서 만들어진 컨텍스트는 suspended로 시작해 소리가 안 난다(이 저장소에서 반복된 함정)
    if (_sfxCtx.state === "suspended") void _sfxCtx.resume();
    const ctx = _sfxCtx;
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    // 한 번에 많이 지울수록 높은 음 — 크게 터뜨린 보람이 들리게
    const base = 520 + Math.min(count, 8) * 45;
    osc.type = "triangle";
    osc.frequency.setValueAtTime(base, t);
    osc.frequency.exponentialRampToValueAtTime(base * 1.6, t + 0.09);
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(_sfxVolume, t + 0.012);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.2);
  } catch {
    /* 오디오를 못 쓰는 환경 — 게임 진행에는 영향 없다 */
  }
}

export function useGameRoom(kind: "apple" | "tiles") {
  const [code, setCode] = useState("");
  const [connected, setConnected] = useState(false);
  const [room, setRoom] = useState<RoomState | null>(null);
  const [board, setBoard] = useState<BoardState | null>(null);
  const [ranking, setRanking] = useState<RoomPlayer[] | null>(null);
  const [error, setError] = useState("");
  const wsRef = useRef<WebSocket | null>(null);
  const playerId = useRef(myPlayerId()).current;
  // 서버 시계와의 차이 — 참가자 PC 시계가 틀려도 남은 시간이 맞게 그려진다
  const clockSkew = useRef(0);

  const disconnect = useCallback(() => {
    const ws = wsRef.current;
    wsRef.current = null;
    if (ws) { try { ws.close(); } catch { /* 이미 닫힘 */ } }
    setConnected(false);
  }, []);

  useEffect(() => disconnect, [disconnect]);

  const connect = useCallback((roomCode: string, name: string) => {
    disconnect();
    const c = roomCode.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 6);
    if (c.length !== 6) { setError("방코드는 6글자입니다."); return; }
    setError("");
    setCode(c);
    setRanking(null);
    const url = `${API.replace(/^http/, "ws")}/game/rooms/${c}/ws?playerId=${playerId}&name=${encodeURIComponent(name || "게스트")}`;
    const ws = new WebSocket(url);
    wsRef.current = ws;
    ws.onopen = () => setConnected(true);
    ws.onclose = () => { if (wsRef.current === ws) { setConnected(false); setError("연결이 끊어졌습니다."); } };
    ws.onerror = () => setError("연결에 실패했습니다. 방코드를 확인하세요.");
    ws.onmessage = (e) => {
      let m: Record<string, unknown>;
      try { m = JSON.parse(String(e.data)) as Record<string, unknown>; } catch { return; }
      if (m.t === "state") {
        const s = m as unknown as RoomState;
        clockSkew.current = s.serverNow - Date.now();
        setRoom(s);
        if (s.status === "playing") setRanking(null);
      } else if (m.t === "board") {
        setBoard({ cells: m.cells as number[], rows: m.rows as number, cols: m.cols as number });
      } else if (m.t === "moved") {
        // 서버가 수락한 칸만 지운다 — 낙관적 갱신을 하면 거부된 이동에서 화면이 어긋난다
        if (m.ok) {
          const removed = m.removed as number[];
          // 이 메시지는 서버가 움직인 본인에게만 보낸다 — 남의 이동에는 소리가 안 난다
          if (removed.length > 0) sfxClear(removed.length);
          setBoard((b) => {
            if (!b) return b;
            const cells = b.cells.slice();
            for (const i of removed) cells[i] = 0;
            return { ...b, cells };
          });
        }
      } else if (m.t === "scores") {
        setRoom((r) => (r ? { ...r, players: m.players as RoomPlayer[] } : r));
      } else if (m.t === "ended") {
        setRanking(m.ranking as RoomPlayer[]);
        setRoom((r) => (r ? { ...r, status: "ended" } : r));
      }
    };
  }, [disconnect, playerId]);

  const createRoom = useCallback(async (name: string, durationSec: number): Promise<string> => {
    setError("");
    let res: Response;
    try {
      res = await fetch(`${API}/game/rooms`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind, hostId: playerId, durationSec }),
      });
    } catch {
      // 여기서 안 잡으면 미처리 거부로 콘솔에만 남고 화면엔 아무 반응이 없다
      setError("서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요.");
      return "";
    }
    if (res.status === 404) { setError("서버가 아직 이 기능을 지원하지 않습니다. 앱을 최신 버전으로 업데이트하세요."); return ""; }
    let body: { ok?: boolean; code?: string };
    try { body = (await res.json()) as typeof body; } catch { setError("서버 응답을 읽지 못했습니다."); return ""; }
    if (!body.ok || !body.code) { setError("방을 만들지 못했습니다."); return ""; }
    connect(body.code, name);
    return body.code;
  }, [kind, playerId, connect]);

  const send = useCallback((obj: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify(obj));
  }, []);

  const start = useCallback(() => send({ t: "start" }), [send]);
  const move = useCallback((r: number, c: number, r2?: number, c2?: number) => {
    send({ t: "move", r, c, r2: r2 ?? r, c2: c2 ?? c });
  }, [send]);

  /** 서버 기준 남은 밀리초. 컴포넌트가 타이머로 다시 그릴 때 쓴다. */
  const remainingMs = useCallback(() => {
    if (!room || room.status !== "playing") return 0;
    return Math.max(0, room.endsAt - (Date.now() + clockSkew.current));
  }, [room]);

  return { code, connected, room, board, ranking, error, playerId, createRoom, connect, disconnect, start, move, remainingMs };
}
