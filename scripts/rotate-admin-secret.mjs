// 관리자 비밀번호(ADMIN_SECRET) 한 번에 바꾸기.
//
// 바꿀 곳이 세 군데다 — 워커 secret ADMIN_SECRET, tikke/.env, apps/desktop/.env 의 TIKKE_ADMIN_SECRET.
// 하나라도 빠지면 어드민 화면이나 데스크탑 관리자 기능이 403 이 난다. 이 스크립트가 셋을 같이 바꾼다.
//
//   pnpm rotate:admin          새 값을 입력(빈 채로 Enter = 자동 생성)
//
// 테스트용 옵션: --skip-server (워커는 건드리지 않음), --env <경로> (바꿀 .env 지정, 여러 번 가능)
import { spawnSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_DIR = path.join(ROOT, "apps", "worker");
const ENV_KEY = "TIKKE_ADMIN_SECRET";
const CHECK_URL = "https://api.tikke.kr/admin/yukke/blocks";

const args = process.argv.slice(2);
const skipServer = args.includes("--skip-server");
const envFiles = args.flatMap((a, i) => (a === "--env" && args[i + 1] ? [path.resolve(args[i + 1])] : []));
if (!envFiles.length) envFiles.push(path.join(ROOT, ".env"), path.join(ROOT, "apps", "desktop", ".env"));

function fail(msg) {
  console.error("\n[실패] " + msg);
  process.exit(1);
}

async function askSecret() {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const typed = (await rl.question("새 관리자 비밀번호 (빈 채로 Enter = 자동 생성): ")).trim();
  rl.close();
  if (!typed) return crypto.randomBytes(24).toString("base64url");
  if (typed.length < 4) fail("4자 이상으로 정하세요.");
  if (/\s/.test(typed)) fail("공백은 넣을 수 없습니다.");
  return typed;
}

// 워커 secret 저장 — 표준입력으로 넘기면 줄바꿈이 값에 섞일 수 있어 JSON 파일로 넘긴다.
function putWorkerSecret(value) {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "tikke-admin-")), "secret.json");
  fs.writeFileSync(tmp, JSON.stringify({ ADMIN_SECRET: value }), { mode: 0o600 });
  try {
    const r = spawnSync("npx", ["wrangler", "secret", "bulk", tmp], { cwd: WORKER_DIR, stdio: "inherit", shell: true });
    if (r.status !== 0) fail("wrangler secret bulk 가 실패했습니다. 아무 것도 바뀌지 않았습니다. `npx wrangler login` 상태를 확인하세요.");
  } finally {
    fs.rmSync(path.dirname(tmp), { recursive: true, force: true });
  }
}

// .env 의 TIKKE_ADMIN_SECRET 줄만 바꾼다 — 다른 줄과 줄바꿈 형식(CRLF)은 그대로 둔다.
function updateEnvFile(file, value) {
  if (!fs.existsSync(file)) return "없음(건너뜀)";
  const text = fs.readFileSync(file, "utf8");
  const re = new RegExp(`^${ENV_KEY}=.*?(\\r?)$`, "m");
  let next;
  if (re.test(text)) {
    next = text.replace(re, (_m, cr) => `${ENV_KEY}=${value}${cr}`);
  } else {
    const eol = text.includes("\r\n") ? "\r\n" : "\n";
    next = text + (text === "" || text.endsWith("\n") ? "" : eol) + `${ENV_KEY}=${value}${eol}`;
  }
  fs.writeFileSync(file, next, "utf8");
  return "바뀜";
}

// 새 값이 실제 서버에서 통하는지 — secret 반영은 보통 몇 초 걸린다.
// 반영 전 시도는 관리자 비밀번호 실패로 세진다(IP 당 5회면 차단). 먼저 기다리고 3번까지만 묻는다.
async function verify(value) {
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  await wait(10000);
  for (let i = 0; i < 3; i++) {
    try {
      const res = await fetch(CHECK_URL, { headers: { "x-admin-secret": value } });
      if (res.ok) return true;
    } catch { /* 다음 시도 */ }
    await wait(10000);
  }
  return false;
}

const value = await askSecret();

if (!skipServer) {
  console.log("\n1/3 워커 secret ADMIN_SECRET 저장 중...");
  putWorkerSecret(value);
}

console.log("\n2/3 .env 파일 갱신");
for (const f of envFiles) console.log(`  ${path.relative(ROOT, f) || f}: ${updateEnvFile(f, value)}`);

if (!skipServer) {
  console.log("\n3/3 새 비밀번호로 서버 접속 확인 중...");
  if (!(await verify(value))) {
    fail("40초 안에 새 비밀번호가 통하지 않았습니다. 다시 실행하지 말고 1분쯤 뒤 tikke.kr/admin-yukke 에서 .env 의 값으로 로그인해 보세요. 막혔다면 pnpm unblock:admin");
  }
  console.log("  확인됨");
}

// 클립보드 복사 — 어드민 화면에 바로 붙여 넣을 수 있게. 실패해도 .env 에 값이 있다.
let copied = false;
if (process.platform === "win32") copied = spawnSync("clip", { input: value }).status === 0;

console.log("\n완료. 새 비밀번호는 tikke/.env 의 " + ENV_KEY + " 에 있습니다." + (copied ? " 클립보드에도 복사했습니다." : ""));
console.log("어드민 화면(admin-yukke, admin-online)은 새 비밀번호로 다시 로그인하세요. 실행 중인 데스크탑 개발 앱은 재시작해야 반영됩니다.");
