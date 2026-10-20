// 내 IP 의 비밀번호 실패 차단 풀기 — 관리자 비밀번호를 5번 틀려 admin 화면까지 막혔을 때 쓴다.
//
//   pnpm unblock:admin            지금 이 PC 의 공인 IP
//   pnpm unblock:admin 1.2.3.4    IP 를 직접 지정
//
// 관리자 차단(admin:try:)과 다운로드 암호 차단(yukke:try:)을 둘 다 지운다. wrangler 로그인이 필요하다.
import { spawnSync } from "node:child_process";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const WORKER_DIR = path.join(ROOT, "apps", "worker");

let ip = process.argv[2]?.trim();
if (!ip) {
  // 워커가 보는 것과 같은 IP 를 얻으려고 Cloudflare 를 거쳐 묻는다.
  const text = await fetch("https://tikke.kr/cdn-cgi/trace").then((r) => r.text()).catch(() => "");
  ip = /^ip=(.+)$/m.exec(text)?.[1]?.trim();
  if (!ip) {
    console.error("[실패] 공인 IP 를 알아내지 못했습니다. `pnpm unblock:admin <IP>` 로 직접 넣어 주세요.");
    process.exit(1);
  }
}
if (!/^[0-9a-fA-F.:]{3,45}$/.test(ip)) {
  console.error("[실패] IP 형식이 아닙니다: " + ip);
  process.exit(1);
}

console.log(`IP ${ip} 의 차단을 풉니다.`);
for (const prefix of ["admin:try:", "yukke:try:"]) {
  const r = spawnSync("npx", ["wrangler", "kv", "key", "delete", "--binding", "TIKKE_SETTINGS", `"${prefix}${ip}"`, "--remote"], {
    cwd: WORKER_DIR, stdio: ["ignore", "ignore", "inherit"], shell: true,
  });
  console.log(`  ${prefix}${ip}: ${r.status === 0 ? "지움" : "실패"}`);
}
console.log("모든 지역에 반영되기까지 최대 1분 걸립니다.");
