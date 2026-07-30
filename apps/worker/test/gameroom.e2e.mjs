// GameRoom DO 실사용 검증 — 방 만들기 → 2인 접속 → 시작 → 같은 시드 확인 → 이동 검증
const BASE = "http://127.0.0.1:8798";
const WS = "ws://127.0.0.1:8798";
let pass = 0, fail = 0;
const ok = (n, c, e = "") => { if (c) { pass++; console.log(`  ok   ${n}`); } else { fail++; console.log(`  FAIL ${n} ${e}`); } };

function conn(code, playerId, name) {
  const ws = new WebSocket(`${WS}/game/rooms/${code}/ws?playerId=${playerId}&name=${encodeURIComponent(name)}`);
  const msgs = [];
  const waiters = [];
  ws.addEventListener("message", (e) => {
    const m = JSON.parse(e.data);
    msgs.push(m);
    for (let i = waiters.length - 1; i >= 0; i--) {
      if (waiters[i].pred(m)) { waiters[i].res(m); waiters.splice(i, 1); }
    }
  });
  return {
    ws, msgs,
    open: () => new Promise((r, j) => { ws.addEventListener("open", r); ws.addEventListener("error", j); }),
    send: (o) => ws.send(JSON.stringify(o)),
    want: (pred, ms = 4000) => {
      const hit = msgs.find(pred);
      if (hit) return Promise.resolve(hit);
      return new Promise((res, rej) => {
        waiters.push({ pred, res });
        setTimeout(() => rej(new Error("timeout waiting")), ms);
      });
    },
  };
}

const r = await fetch(`${BASE}/game/rooms`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ kind: "apple", hostId: "p1", durationSec: 120 }),
});
const created = await r.json();
ok("방 만들기 성공 + 6글자 코드", created.ok && /^[A-Z2-9]{6}$/.test(created.code), JSON.stringify(created));
const code = created.code;

const info = await (await fetch(`${BASE}/game/rooms/${code}`)).json();
ok("방 조회 = lobby, apple", info.status === "lobby" && info.kind === "apple", JSON.stringify(info).slice(0, 120));
const bad = await (await fetch(`${BASE}/game/rooms/ZZ`)).json();
ok("짧은 코드는 bad_code", bad.error === "bad_code");

const A = conn(code, "p1", "호스트"); await A.open();
const B = conn(code, "p2", "참가자"); await B.open();
await new Promise((r2) => setTimeout(r2, 300));

const st = await A.want((m) => m.t === "state");
ok("방장은 첫 접속자", st.hostId === "p1", String(st.hostId));
const st2 = await B.want((m) => m.t === "state" && m.players.length === 2);
ok("참가자 2명 반영", st2.players.length === 2, JSON.stringify(st2.players));

// 방장 아닌 사람이 start 하면 무시돼야 한다
B.send({ t: "start" });
await new Promise((r2) => setTimeout(r2, 400));
ok("비방장 start는 무시됨", !A.msgs.some((m) => m.t === "board"));

A.send({ t: "start" });
const bA = await A.want((m) => m.t === "board");
const bB = await B.want((m) => m.t === "board");
ok("시작하면 양쪽 다 보드 받음", !!bA && !!bB);
ok("같은 시드 = 같은 보드", bA.cells.join(",") === bB.cells.join(","));
ok("보드 10x17 = 170칸", bA.cells.length === 170 && bA.rows === 10 && bA.cols === 17);

// 서버가 이동을 검증하는지 — 합이 10인 사각형을 찾아 보낸다
const cells = bA.cells, COLS = bA.cols, ROWS = bA.rows;
const rectSum = (r1, c1, r2, c2) => { let s = 0; for (let rr = r1; rr <= r2; rr++) for (let cc = c1; cc <= c2; cc++) s += cells[rr * COLS + cc]; return s; };
let good = null, badMove = null;
for (let r1 = 0; r1 < ROWS && !good; r1++) for (let c1 = 0; c1 < COLS; c1++) for (let r2 = r1; r2 < ROWS; r2++) for (let c2 = c1; c2 < COLS; c2++) {
  const s = rectSum(r1, c1, r2, c2);
  if (s === 10 && !good) good = { r: r1, c: c1, r2, c2 };
  if (s !== 10 && !badMove) badMove = { r: r1, c: c1, r2, c2 };
}
A.send({ t: "move", ...good });
const mv = await A.want((m) => m.t === "moved");
ok("합10 이동 수락 + 점수 증가", mv.ok && mv.score > 0, JSON.stringify(mv).slice(0, 100));

A.send({ t: "move", ...badMove });
const mv2 = await A.want((m) => m.t === "moved" && m.ok === false);
ok("합≠10 이동은 서버가 거부", mv2.ok === false && mv2.reason === "bad_sum", JSON.stringify(mv2).slice(0, 100));

const sc = await B.want((m) => m.t === "scores" && m.players.some((p) => p.score > 0));
ok("상대 점수가 실시간 전파됨", !!sc, JSON.stringify(sc?.players));
ok("점수 높은 쪽이 1위", sc.players[0].id === "p1");

// 같은 자리 재시도는 이미 0이라 거부돼야 한다
A.send({ t: "move", ...good });
const mv3 = await A.want((m) => m.t === "moved" && m.ok === false && m.reason === "bad_sum", 4000).catch(() => null);
ok("이미 지운 자리 재시도 거부", !!mv3);

A.ws.close(); B.ws.close();
console.log(`\n결과: ${pass} pass / ${fail} fail\n`);
process.exit(fail ? 1 : 0);
