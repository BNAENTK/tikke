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

const stamp = () => new Date().toLocaleTimeString("ko-KR", { hour12: false });
let child = null;
function startWrangler() {
  // 설정 경로는 apps/worker 기준 상대 경로로 넘긴다. 절대 경로(한글·공백 포함)를 셸로 넘기면
  // 인자가 쪼개져 wrangler 가 바로 죽는다(0xC0000409 실측).
  child = spawn("npx", ["wrangler", "dev", "-c", "../../scripts/local-collector/wrangler.toml", "--port", String(PORT), "--ip", "127.0.0.1", "--test-scheduled"],
    { cwd: path.join(ROOT, "apps/worker"), shell: true, windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  const show = (b) => {
    for (const line of String(b).split(/\r?\n/)) {
      if (/\[cutoff-cron\] (polled=|upserted)|\[rank-cron\] upserted|Ready on|ERROR.*(20003|세션)/.test(line)) console.log(stamp(), line.replace(/\x1b\[[0-9;]*m/g, "").slice(0, 200));
    }
  };
  child.stdout.on("data", show);
  child.stderr.on("data", show);
  child.on("exit", (code) => { console.log(stamp(), `wrangler 종료(${code}) — 30초 뒤 다시 띄움`); child = null; setTimeout(startWrangler, 30_000); });
}

async function tick() {
  try {
    await fetch(`http://127.0.0.1:${PORT}/__scheduled?cron=*/5+*+*+*+*`, { signal: AbortSignal.timeout(30_000) });
    console.log(stamp(), "수집 실행");
  } catch {
    console.log(stamp(), "수집기 응답 없음(기동 중이면 정상)");
  }
}

startWrangler();
setTimeout(() => { void tick(); setInterval(() => void tick(), EVERY_MS); }, 20_000);
const stop = () => { try { child?.kill(); } catch {} process.exit(0); };
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
