/**
 * pnpm 심링크를 실제 파일로 교체 — electron-builder가 심링크를 따라가지 못하는 문제 해결
 */
const fs = require("fs");
const path = require("path");

const NODE_MODULES = path.join(__dirname, "..", "node_modules");
const TARGETS = ["electron-updater", "fs-extra", "graceful-fs", "jsonfile", "universalify", "lazy-val", "builder-util-runtime", "onnxruntime-node", "onnxruntime-common"];

function copyDir(src, dest) {
  if (!fs.existsSync(src)) return;
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) {
      copyDir(s, d);
    } else {
      fs.copyFileSync(s, d);
    }
  }
}

for (const pkg of TARGETS) {
  const linkPath = path.join(NODE_MODULES, pkg);
  if (!fs.existsSync(linkPath)) {
    console.log(`[prepare-deps] skip (not found): ${pkg}`);
    continue;
  }
  let realPath;
  try {
    realPath = fs.realpathSync(linkPath);
  } catch {
    continue;
  }
  if (realPath === linkPath) {
    console.log(`[prepare-deps] already real: ${pkg}`);
    continue;
  }
  fs.rmSync(linkPath, { recursive: true, force: true });
  copyDir(realPath, linkPath);
  console.log(`[prepare-deps] resolved: ${pkg} <- ${realPath}`);
}
// VC++ 재배포 런타임 — onnxruntime 네이티브(.node) DLL 의존. 인스톨러 번들용 (win)
const { execSync } = require("child_process");
const buildDir = path.join(__dirname, "..", "build");
const vcPath = path.join(buildDir, "vc_redist.x64.exe");
if (!fs.existsSync(vcPath)) {
  try {
    fs.mkdirSync(buildDir, { recursive: true });
    console.log("[prepare-deps] downloading vc_redist.x64.exe...");
    execSync(`curl -L -o "${vcPath}" https://aka.ms/vs/17/release/vc_redist.x64.exe`, { stdio: "inherit" });
  } catch (e) {
    console.error("[prepare-deps] vc_redist download failed:", e.message);
  }
}

console.log("[prepare-deps] done");
