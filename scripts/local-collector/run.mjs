// 로컬 리그 컷 수집기 실행기 — `node scripts/local-collector/run.mjs`
//
// wrangler dev 로 collector.ts 를 이 PC 에서 띄우고 5분마다 수집을 한 번씩 돌린다
// (wrangler dev 는 크론을 스스로 돌리지 않아 /__scheduled 를 직접 부른다).
// 꺼지면 다시 띄운다. Ctrl+C 로 끝낸다. PC 가 켜져 있는 동안만 수집된다.
//
// 필요한 것: `npx wrangler login` 이 된 상태(운영 KV 원격 바인딩). Supabase 공개 키는
// 데스크탑 코드의 상수를 읽어 .dev.vars 에 넣는다(anon 키는 설계상 공개 값).
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "../..");
const PORT = 8796;
const EVERY_MS = 5 * 60 * 1000;

const vars = path.join(HERE, ".dev.vars");
if (!fs.existsSync(vars)) {
  const src = fs.readFileSync(path.join(ROOT, "apps/desktop/electron/services/league-cutoff-collector.ts"), "utf8");
  const key = src.match(/TIKKE_SB_KEY\s*=\s*"([^"]+)"/)?.[1];
  if (!key) throw new Error("Supabase 공개 키를 찾지 못했습니다");
  fs.writeFileSync(vars, `SUPABASE_URL=https://ihdubmvdpggiecnmhpsu.supabase.co\nSUPABASE_ANON_KEY=${key}\n`);
}

// 원격 KV 인증은 수집기 전용 API 토큰(.cf-token, git 무시)으로 한다.
// `wrangler login` OAuth 를 쓰면 다른 곳에서 wrangler 를 실행할 때 refresh token 이 회전되고,
// 수집기가 들고 있던 옛 토큰은 1시간 뒤 갱신에서 400 으로 거부된다. 그러면 원격 KV 를 못 읽어
// `TIKTOK_SESSION_ID missing` 으로 수집이 통째로 멈춘다(2026-11-27 05:14 실측). API 토큰은 회전하지 않는다.
const tokenFile = path.join(HERE, ".cf-token");
const childEnv = { ...process.env };
if (fs.existsSync(tokenFile)) {
  childEnv.CLOUDFLARE_API_TOKEN = fs.readFileSync(tokenFile, "utf8").trim();
  childEnv.CLOUDFLARE_ACCOUNT_ID = "aebe293192e7178f8accb3c6cc346a12";
}

const stamp = () => new Date().toLocaleString("ko-KR", { hour12: false });

// 예약 작업은 창 없이 돌아 콘솔 출력이 어디에도 안 남는다 — 같은 내용을 collector.log 에도 쓴다.
// 1MB 넘으면 collector.old.log 로 한 번 돌린다(최대 약 2MB).
const LOG = path.join(HERE, "collector.log");
const rawLog = console.log.bind(console);
console.log = (...args) => {
  rawLog(...args);
  try {
    if (fs.existsSync(LOG) && fs.statSync(LOG).size > 1024 * 1024) fs.renameSync(LOG, LOG.replace(/\.log$/, ".old.log"));
    fs.appendFileSync(LOG, args.join(" ") + "\n");
  } catch { /* 로그 실패가 수집을 막지 않게 */ }
};
let child = null;
// 마지막으로 cron 이 무엇이든 출력한 시각. 프로세스·포트가 살아 있어도 cron 이 출력 없이 멈출 수 있다.
let lastCronAt = Date.now();
// shell:true 로 띄운 자식은 child.kill() 이 셸만 죽이고 wrangler·workerd 는 남는다 — 트리째 끊는다.
function killTree() {
  if (!child?.pid) return;
  spawn("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true, stdio: "ignore" });
}
function startWrangler() {
  // 설정 경로는 apps/worker 기준 상대 경로로 넘긴다. 절대 경로(한글·공백 포함)를 셸로 넘기면
  // 인자가 쪼개져 wrangler 가 바로 죽는다(0xC0000409 실측).
  child = spawn("npx", ["wrangler", "dev", "-c", "../../scripts/local-collector/wrangler.toml", "--port", String(PORT), "--ip", "127.0.0.1", "--test-scheduled"],
    { cwd: path.join(ROOT, "apps/worker"), shell: true, windowsHide: true, env: childEnv, stdio: ["ignore", "pipe", "pipe"] });
  lastCronAt = Date.now(); // 기동 직후는 유예
  const show = (b) => {
    for (const line of String(b).split(/\r?\n/)) {
      if (/\[(cutoff|rank)-cron\]/.test(line)) lastCronAt = Date.now();
      // 실패 줄도 남긴다 — 예전엔 성공 줄만 걸러 남겨서, 수집이 47시간 멈춘 동안 로그가 조용했다(2026-11-25).
      if (/\[cutoff-cron\] (polled=|upserted)|\[rank-cron\] upserted|Ready on|ERROR.*(20003|세션)|missing|실패|\[ERROR\]|✘/.test(line)) console.log(stamp(), line.replace(/\x1b\[[0-9;]*m/g, "").slice(0, 200));
    }
  };
  child.stdout.on("data", show);
  child.stderr.on("data", show);
  child.on("exit", (code) => { console.log(stamp(), `wrangler 종료(${code}) — 30초 뒤 다시 띄움`); child = null; setTimeout(startWrangler, 30_000); });
}

// wrangler 프로세스는 살아 있는데 포트만 잃는 경우가 있다(2026-11-07 실측: 하루 넘게 8796 미수신, 수집 0).
// 프로세스가 안 죽으니 exit 재기동이 안 걸린다 — 연속 실패를 세서 직접 끊고 다시 띄운다.
const MAX_FAILS = 3;
// /__scheduled 가 200 이어도 cron 이 실제로 도는지는 모른다. 2026-11-25 07:52 운영 KV 원격 연결이 끊긴 뒤
// cron 이 첫 KV 호출에서 응답 없이 멈췄고, 포트는 살아 200 을 줘서 47시간 동안 "수집 실행"만 찍혔다.
// 정상이면 실행마다 요약·저장 줄이 나오고 23시 마감 모드의 긴 실행도 저장 줄을 계속 낸다 → 15분 무출력이면 재기동.
const SILENT_RESTART_MS = 15 * 60 * 1000;
let fails = 0;
async function tick() {
  if (child && Date.now() - lastCronAt > SILENT_RESTART_MS) {
    console.log(stamp(), `cron 출력 ${Math.round((Date.now() - lastCronAt) / 60000)}분 없음 — 원격 연결 끊김 추정, wrangler 를 끊고 다시 띄움`);
    lastCronAt = Date.now();
    killTree(); // exit 핸들러가 30초 뒤 재기동한다
    return;
  }
  try {
    await fetch(`http://127.0.0.1:${PORT}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30_000) });
    fails = 0;
    console.log(stamp(), "수집 실행");
  } catch {
    fails++;
    console.log(stamp(), `수집기 응답 없음(${fails}/${MAX_FAILS}, 기동 중이면 정상)`);
    if (fails >= MAX_FAILS && child) {
      fails = 0;
      console.log(stamp(), "연속 무응답 — wrangler 를 끊고 다시 띄움");
      killTree(); // exit 핸들러가 30초 뒤 재기동한다
    }
  }
}

console.log(stamp(), childEnv.CLOUDFLARE_API_TOKEN ? "원격 KV 인증: API 토큰(.cf-token)" : "경고: .cf-token 없음 — wrangler login OAuth 로 동작(토큰 회전 시 수집 정지 위험)");
startWrangler();
setTimeout(() => { void tick(); setInterval(() => void tick(), EVERY_MS); }, 20_000);
const stop = () => { try { killTree(); } catch {} process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
