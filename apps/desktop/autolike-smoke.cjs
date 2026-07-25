// 자동 좋아요 입력 주입 스모크 테스트 — 메모장을 띄워 키/마우스 SendInput을 실측 검증
const { spawn, execSync } = require("child_process");
const koffi = require("koffi");

const user32 = koffi.load("user32.dll");
const SendInput = user32.func("unsigned int SendInput(unsigned int cInputs, void *pInputs, int cbSize)");
const GetForegroundWindow = user32.func("uintptr_t GetForegroundWindow()");
const GetWindowTextW = user32.func("int GetWindowTextW(uintptr_t hWnd, void *lpString, int nMaxCount)");

const INPUT_SIZE = 40;
const MOUSEEVENTF_LEFTDOWN = 0x0002;
const MOUSEEVENTF_LEFTUP = 0x0004;
const KEYEVENTF_KEYUP = 0x0002;
const VK_CONTROL = 0x11;

function title(hwnd) {
  const b = Buffer.alloc(512);
  const n = GetWindowTextW(hwnd, b, 256);
  return n > 0 ? b.toString("utf16le", 0, n * 2) : "";
}
function keyInput(vk, flags) {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(1, 0);
  b.writeUInt16LE(vk, 8);
  b.writeUInt32LE(flags, 12);
  return b;
}
function mouseInput(flags) {
  const b = Buffer.alloc(INPUT_SIZE);
  b.writeUInt32LE(0, 0);
  b.writeUInt32LE(flags, 20);
  return b;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let target = 0;
/** 대상 창이 맨 앞일 때만 입력을 보낸다. 아니면 즉시 중단해 엉뚱한 창으로 새는 것을 막는다. */
function guardedSend(count, buf) {
  if (GetForegroundWindow() !== target) throw new Error("ABORT: 포그라운드가 대상 창이 아님");
  return SendInput(count, buf, INPUT_SIZE);
}
function tapKey(vk) {
  return guardedSend(2, Buffer.concat([keyInput(vk, 0), keyInput(vk, KEYEVENTF_KEYUP)]));
}
function chord(mod, vk) {
  return guardedSend(4, Buffer.concat([
    keyInput(mod, 0), keyInput(vk, 0), keyInput(vk, KEYEVENTF_KEYUP), keyInput(mod, KEYEVENTF_KEYUP),
  ]));
}

(async () => {
  const np = spawn("notepad.exe", { detached: true, stdio: "ignore" });
  np.unref();
  await sleep(2500);

  target = GetForegroundWindow();
  const t = title(target);
  console.log("foreground:", JSON.stringify(t), "hwnd:", target);
  if (!/notepad|메모장/i.test(t)) {
    console.log("FAIL: 메모장이 앞으로 오지 않음. 입력 주입 안 하고 중단.");
    process.exit(1);
  }

  // 1) 키 입력 + 레이트 실측 — 40회/10초 = 250ms 간격을 짧게 재현
  const N = 12;
  const started = Date.now();
  for (let i = 0; i < N; i++) {
    const r = tapKey(0x4c); // 'L'
    if (r !== 2) { console.log("FAIL: SendInput 반환값", r); process.exit(1); }
    await sleep(250);
  }
  const elapsed = Date.now() - started;
  console.log(`sent ${N} keys in ${elapsed}ms (기대 ~${N * 250}ms)`);

  await sleep(300);
  chord(VK_CONTROL, 0x41); // Ctrl+A
  await sleep(150);
  chord(VK_CONTROL, 0x43); // Ctrl+C
  await sleep(400);

  const clip = execSync("powershell -NoProfile -Command Get-Clipboard", { encoding: "utf8" }).replace(/\r?\n$/, "");
  const lCount = (clip.match(/L/g) || []).length;
  console.log("clipboard:", JSON.stringify(clip), "→ L 개수:", lCount);
  console.log(lCount === N ? "PASS: 키 입력 주입 정확" : `FAIL: L ${N}개 기대, ${lCount}개 수신`);

  // 2) 마우스 down/up 배치가 구조체상 수락되는지 (더블클릭 타이밍은 실사용에서 확인)
  const pair = Buffer.concat([mouseInput(MOUSEEVENTF_LEFTDOWN), mouseInput(MOUSEEVENTF_LEFTUP)]);
  const m1 = guardedSend(2, pair);
  await sleep(40);
  const m2 = guardedSend(2, pair);
  console.log(m1 === 2 && m2 === 2 ? "PASS: 마우스 INPUT 수락 (2+2)" : `FAIL: 마우스 반환 ${m1}/${m2}`);

  execSync("taskkill /IM notepad.exe /F", { stdio: "ignore" });
  console.log("notepad closed");
})().catch((e) => {
  console.log("ERROR:", e.message);
  try { execSync("taskkill /IM notepad.exe /F", { stdio: "ignore" }); } catch { /* 이미 종료 */ }
  process.exit(1);
});
