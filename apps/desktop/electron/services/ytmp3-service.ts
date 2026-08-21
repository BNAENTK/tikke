// 유튜브 음원 추출 — yt-dlp + ffmpeg 온디맨드 다운로드 후 로컬 mp3 변환 (tikketonic 다운로드 패턴 재사용)
import { app, net } from "electron";
import { spawn, type ChildProcess } from "child_process";
import { createWriteStream, existsSync, mkdirSync, statSync, rmSync, renameSync, readdirSync, copyFileSync, openSync, readSync, closeSync } from "fs";
import { Readable } from "stream";
import { join } from "path";

const YTDLP_URL = "https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp.exe";
const FFMPEG_ZIP_URL = "https://github.com/yt-dlp/FFmpeg-Builds/releases/latest/download/ffmpeg-master-latest-win64-gpl.zip";

function binDir(): string { return join(app.getPath("userData"), "ytmp3"); }
function ytdlpPath(): string { return join(binDir(), "yt-dlp.exe"); }
/** 신청곡 검색이 같은 바이너리를 쓴다 — 없으면 null(설치 안내는 호출부가 한다) */
export function ytdlpBinary(): string | null {
  // 크기까지 본다: 존재만 확인하면 0바이트/받는 중인 파일도 "설치됨"으로 통과한다.
  try { return statSync(ytdlpPath()).size > 0 ? ytdlpPath() : null; } catch { return null; }
}
function ffmpegPath(): string { return join(binDir(), "ffmpeg.exe"); }

let _installing = false;
let _child: ChildProcess | null = null;

export function isInstalling(): boolean { return _installing; }

// 신청곡 전용 경량 준비 — **yt-dlp 만** 받는다(17MB).
// 신청곡은 검색·메타데이터만 쓰므로 ffmpeg(90MB)가 필요 없다. install() 을 그대로 부르면
// 곡 한 곡 담자고 90MB 를 받게 된다.
//
// 이게 없어서 "나는 되는데 남은 안 된다" 가 났다. 바이너리는 음원 추출 화면의 버튼으로만 깔렸고,
// 신청곡은 설치 여부를 확인도 안내도 하지 않았다. 개발자 PC 는 추출 기능을 써서 이미 깔려 있었다.
// 유튜브는 수 주 단위로 추출 로직을 바꾸고, 그때마다 낡은 yt-dlp 는 검색까지 통째로 죽는다.
// 예전엔 존재 여부만 봐서 몇 달 전 바이너리를 영원히 썼다 — "예전엔 됐는데 지금 안 된다"의 정체.
const YTDLP_MAX_AGE_MS = 21 * 24 * 3600 * 1000;   // 3주
function ytdlpStale(): boolean {
  try {
    const st = statSync(ytdlpPath());
    return st.size === 0 || Date.now() - st.mtimeMs > YTDLP_MAX_AGE_MS;
  } catch { return true; }
}

let _ytdlpReady: Promise<boolean> | null = null;
/** force: 낡음·차단이 확인됐을 때 나이와 무관하게 다시 받는다. */
export async function ensureYtdlp(onLog: (line: string) => void = () => {}, force = false): Promise<boolean> {
  if (ytdlpBinary() && !force && !ytdlpStale()) return true;
  // 갱신 대상이면 기존 파일을 지우고 새로 받는다(덮어쓰기는 실행 중 잠김에 걸릴 수 있다).
  if (existsSync(ytdlpPath()) && (force || ytdlpStale())) {
    try { rmSync(ytdlpPath(), { force: true }); onLog("검색 구성요소 갱신\n"); }
    catch { return true; }   // 지우지 못하면(사용 중) 있는 걸 그대로 쓴다 — 빈손보다 낫다
    // 이전 성공 약속이 남아 있으면 아래에서 그대로 재사용돼 **다시 받지 않는다**.
    _ytdlpReady = null;
  }
  // 동시에 여러 신청이 들어와도 다운로드는 한 번만 — 같은 파일에 동시 쓰기를 막는다.
  if (!_ytdlpReady) {
    _ytdlpReady = (async () => {
      try {
        mkdirSync(binDir(), { recursive: true });
        onLog("신청곡 구성요소 다운로드 (~17MB)\n");
        // 최종 경로에 바로 받으면 받는 도중의 파일을 다른 신청이 "설치됨"으로 보고 실행한다.
        // .part 로 받아 크기를 확인한 뒤 원자적으로 옮긴다.
        const tmp = `${ytdlpPath()}.part`;
        try { rmSync(tmp, { force: true }); } catch { /* 남은 조각 무시 */ }
        await downloadFile(YTDLP_URL, tmp, onLog, "신청곡 구성요소");
        if (!(statSync(tmp).size > 0)) throw new Error("받은 파일이 비어 있음");
        renameSync(tmp, ytdlpPath());
        return statSync(ytdlpPath()).size > 0;
      } catch (e) {
        console.error("[ytmp3] yt-dlp 자동 설치 실패:", String(e).slice(0, 200));
        return false;
      } finally {
        // 실패했으면 다음 신청에서 다시 시도할 수 있게 캐시를 비운다.
        setTimeout(() => { if (!ytdlpBinary()) _ytdlpReady = null; }, 0);
      }
    })();
  }
  return _ytdlpReady;
}

function ffprobePath(): string { return join(binDir(), "ffprobe.exe"); }

/**
 * 구성요소별 최소 크기. 실제 크기는 yt-dlp ~18MB, ffmpeg/ffprobe ~140MB 다.
 * 넉넉히 낮게 잡아 "받다 만 파일"만 걸러낸다 — 배포본이 작아져도 오탐하지 않게.
 */
const MIN_SIZE: Record<string, number> = { ytdlp: 3e6, ffmpeg: 10e6, ffprobe: 10e6 };

function fileOk(path: string, min: number): boolean {
  try { return statSync(path).size >= min; } catch { return false; }
}

/**
 * 설치 완료 판정.
 *
 * 존재만 보면 **받다 만 파일도 "설치됨"으로 통과**한다. 그 상태로 화면이 넘어가면
 * 사용자는 설치 버튼조차 못 보고 추출만 계속 실패한다(실제 신고 사례).
 * 크기까지 보고, ffmpeg 와 짝인 ffprobe 도 같이 확인한다.
 */
export function checkInstalled(): boolean {
  return fileOk(ytdlpPath(), MIN_SIZE.ytdlp)
    && fileOk(ffmpegPath(), MIN_SIZE.ffmpeg)
    && fileOk(ffprobePath(), MIN_SIZE.ffprobe);
}

// 단일 파일 다운로드 (스트리밍 + 진행률 로그). label — 사용자 로그 표시명 (실제 파일명 숨김)
async function downloadFile(url: string, dest: string, onLog: (line: string) => void, label?: string): Promise<void> {
  const res = await net.fetch(url, {
    redirect: "follow",
    headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36" },
  });
  if (!res.ok || !res.body) throw new Error(`다운로드 실패 ${res.status}`);
  const total = Number(res.headers.get("content-length") ?? 0);
  const name = label ?? (url.split("/").pop() ?? dest);
  let received = 0;
  let lastPct = -1;
  const fileStream = createWriteStream(dest);
  const nodeStream = Readable.fromWeb(res.body as Parameters<typeof Readable.fromWeb>[0]);
  nodeStream.on("data", (chunk: Buffer) => {
    received += chunk.length;
    if (total > 0) {
      const pct = Math.floor((received / total) * 100);
      if (pct !== lastPct && pct % 10 === 0) { lastPct = pct; onLog(`  ${name} ${pct}%\n`); }
    }
  });
  await new Promise<void>((resolve, reject) => {
    nodeStream.pipe(fileStream);
    fileStream.on("finish", () => resolve());
    fileStream.on("error", reject);
    nodeStream.on("error", reject);
  });
  // 잘린 다운로드 검증 — 손상 파일 저장 방지
  if (total > 0 && received !== total) {
    rmSync(dest, { force: true });
    throw new Error(`다운로드 불완전 (${received}/${total} bytes) — 다시 시도해주세요`);
  }
  onLog(`✓ ${name} (${(received / 1e6).toFixed(1)}MB)\n`);
}

/**
 * zip이 끝까지 받아졌는지 확인 — 끝에 있는 중앙 디렉터리 종료 표식(PK\x05\x06)을 찾는다.
 *
 * 왜 필요한가: 다운로드가 중간에 끊겨도 서버가 연결을 정상 종료하면 스트림은 에러 없이 끝난다.
 * content-length 가 없으면(청크 전송) 크기 대조도 못 해 잘린 파일이 그대로 저장된다.
 * 그 파일을 풀면 큰 항목에서 `ZIP decompression failed (-3)` 이 난다 — 실제로 겪은 증상.
 */
function isZipComplete(path: string): boolean {
  try {
    const size = statSync(path).size;
    if (size < 22) return false;
    const len = Math.min(size, 66000); // EOCD + 최대 코멘트(64KB)
    const buf = Buffer.alloc(len);
    const fd = openSync(path, "r");
    try { readSync(fd, buf, 0, len, size - len); } finally { closeSync(fd); }
    return buf.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) >= 0;
  } catch {
    return false;
  }
}

// zip에서 파일 찾기 — Windows 10+ 내장 tar(bsdtar)로 압축 해제
async function extractZip(zipPath: string, destDir: string): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    const p = spawn("tar", ["-xf", zipPath, "-C", destDir], { windowsHide: true });
    let err = "";
    p.stderr?.on("data", (d: Buffer) => { err += d.toString(); });
    p.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`tar 실패 (${code}): ${err.slice(0, 300)}`))));
    p.on("error", reject);
  });
}

// 하위 폴더에서 파일 재귀 탐색
function findFile(dir: string, name: string): string | null {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      const found = findFile(full, name);
      if (found) return found;
    } else if (entry.name.toLowerCase() === name) {
      return full;
    }
  }
  return null;
}

// yt-dlp.exe + ffmpeg.exe 설치 (없는 것만)
export async function install(onLog: (line: string) => void, force = false): Promise<{ ok: boolean; error?: string }> {
  if (_installing) return { ok: false, error: "이미 설치 중" };
  _installing = true;
  try {
    mkdirSync(binDir(), { recursive: true });
    if (force || !fileOk(ytdlpPath(), MIN_SIZE.ytdlp)) {
      onLog("구성요소 1/2 다운로드 시작 (~17MB)\n");
      // 최종 경로에 바로 받으면, 받다가 앱이 꺼졌을 때 남은 조각이 다음 설치에서
      // "이미 있음"으로 통과해 영영 고쳐지지 않는다. .part 로 받아 검증 후 옮긴다.
      const tmp = `${ytdlpPath()}.part`;
      try { rmSync(tmp, { force: true }); } catch { /* 남은 조각 무시 */ }
      await downloadFile(YTDLP_URL, tmp, onLog, "구성요소 1/2");
      if (!fileOk(tmp, MIN_SIZE.ytdlp)) { rmSync(tmp, { force: true }); throw new Error("구성요소 1/2 이 온전하지 않습니다 — 다시 시도해주세요"); }
      try { rmSync(ytdlpPath(), { force: true }); } catch { /* 없거나 사용 중 */ }
      renameSync(tmp, ytdlpPath());
    } else {
      onLog("= 구성요소 1/2 (이미 있음)\n");
    }
    if (force || !fileOk(ffmpegPath(), MIN_SIZE.ffmpeg) || !fileOk(ffprobePath(), MIN_SIZE.ffprobe)) {
      onLog("구성요소 2/2 다운로드 시작 (~90MB, 압축 해제 포함 수 분 소요)\n");
      const zipPath = join(binDir(), "ffmpeg.zip");
      const tmpDir = join(binDir(), "ffmpeg-tmp");
      // 잘린 다운로드는 흔하다(대용량 + 회선). 한 번은 조용히 다시 받는다.
      let lastErr: unknown = null;
      for (let attempt = 1; attempt <= 2; attempt++) {
        if (attempt > 1) onLog("파일이 온전하지 않아 다시 받습니다...\n");
        // 실패 경로에서도 zip과 임시 트리를 반드시 지운다. 안 지우면 재시도할 때마다
        // 그 위에 다시 받아 디스크만 먹는다.
        try {
          await downloadFile(FFMPEG_ZIP_URL, zipPath, onLog, "구성요소 2/2");
          if (!isZipComplete(zipPath)) throw new Error("받은 파일이 중간에 잘렸습니다");
          onLog("압축 해제 중...\n");
          mkdirSync(tmpDir, { recursive: true });
          await extractZip(zipPath, tmpDir);
          for (const exe of ["ffmpeg.exe", "ffprobe.exe"]) {
            const found = findFile(tmpDir, exe);
            if (!found) throw new Error("구성요소 압축 해제 실패");
            const target = join(binDir(), exe);
            copyFileSync(found, target);
            // 복사가 중간에 끊겨도 파일은 남는다 — 크기로 확인해야 "설치됨"으로 새어 나가지 않는다.
            if (!fileOk(target, MIN_SIZE.ffmpeg)) throw new Error("구성요소 2/2 복사가 온전하지 않습니다");
          }
          lastErr = null;
          break;
        } catch (e) {
          lastErr = e;
        } finally {
          rmSync(zipPath, { force: true });
          rmSync(tmpDir, { recursive: true, force: true });
        }
      }
      if (lastErr) throw lastErr;
      onLog("✓ 구성요소 2/2 설치 완료\n");
    } else {
      onLog("= 구성요소 2/2 (이미 있음)\n");
    }
    onLog("설치 완료\n");
    _installing = false;
    return { ok: true };
  } catch (e) {
    _installing = false;
    onLog(`설치 실패: ${String(e)}\n`);
    return { ok: false, error: String(e) };
  }
}

// 유튜브 URL만 허용 (플래그 주입 방지 포함)
function validateUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || s.startsWith("-")) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    const host = u.hostname.replace(/^www\./, "");
    const allowed = ["youtube.com", "m.youtube.com", "music.youtube.com", "youtu.be"];
    if (!allowed.includes(host)) return null;
    return u.toString();
  } catch { return null; }
}

export interface ExtractResult { ok: boolean; filePath?: string; error?: string }

// 최근 30분 내 수정된 가장 새 mp3 — stdout 경로 파싱 실패 시 폴백
function findRecentMp3(dir: string): string | null {
  try {
    let best: { path: string; mtime: number } | null = null;
    const cutoff = Date.now() - 30 * 60 * 1000;
    for (const name of readdirSync(dir)) {
      if (!name.toLowerCase().endsWith(".mp3")) continue;
      const full = join(dir, name);
      const mtime = statSync(full).mtimeMs;
      if (mtime >= cutoff && (!best || mtime > best.mtime)) best = { path: full, mtime };
    }
    return best?.path ?? null;
  } catch { return null; }
}

// URL → mp3 추출. 진행률 0~100 콜백. 동시 1건만.
export async function extract(
  rawUrl: string,
  onProgress: (pct: number) => void,
  onLog: (line: string) => void,
): Promise<ExtractResult> {
  if (_child) return { ok: false, error: "이미 추출 중입니다" };
  if (!checkInstalled()) return { ok: false, error: "구성요소 미설치 — 먼저 다운로드하세요" };
  const url = validateUrl(rawUrl);
  if (!url) return { ok: false, error: "유효한 유튜브 URL이 아닙니다" };

  const outDir = app.getPath("downloads");
  const args = [
    "-x", "--audio-format", "mp3", "--audio-quality", "0",
    "--no-playlist", "--newline", "--no-simulate",
    // 마커 프리픽스 — stdout 마지막 줄이 경로라는 보장이 없어서 (스킵/삭제 로그 등) 명시적으로 표식
    "--print", "after_move:TIKKE_OUT:%(filepath)s",
    "--ffmpeg-location", binDir(),
    "-o", join(outDir, "%(title)s.%(ext)s"),
    "--", url,
  ];

  return new Promise<ExtractResult>((resolve) => {
    // 한글 제목 경로 깨짐 방지 — yt-dlp(내장 Python) stdout을 UTF-8로 강제
    const child = spawn(ytdlpPath(), args, {
      windowsHide: true,
      env: { ...process.env, PYTHONIOENCODING: "utf-8", PYTHONUTF8: "1" },
    });
    _child = child;
    let outPath = "";       // TIKKE_OUT: 마커에서 확보한 최종 경로
    let hintPath = "";      // 보조 — ExtractAudio/이미 다운로드됨 로그에서 추출
    let stderrTail = "";

    const onData = (d: Buffer): void => {
      for (const line of d.toString().split(/\r?\n/)) {
        const t = line.trim();
        if (!t) continue;
        if (t.startsWith("TIKKE_OUT:")) { outPath = t.slice("TIKKE_OUT:".length).trim(); continue; }
        const ea = t.match(/^\[ExtractAudio\] Destination: (.+)$/);
        if (ea) hintPath = ea[1].trim();
        const already = t.match(/^\[download\] (.+\.mp3) has already been downloaded/);
        if (already) hintPath = already[1].trim();
        const m = t.match(/\[download\]\s+([\d.]+)%/);
        if (m) onProgress(Math.min(100, parseFloat(m[1])));
        else onLog(t + "\n");
      }
    };
    child.stdout?.on("data", onData);
    child.stderr?.on("data", (d: Buffer) => { stderrTail = (stderrTail + d.toString()).slice(-1000); });

    child.on("close", (code) => {
      _child = null;
      if (code === 0) {
        onProgress(100);
        // 우선순위: 마커 경로 → 로그 힌트 경로 → 최근 생성 mp3 폴백
        const candidates = [outPath, hintPath].filter((p) => p && existsSync(p));
        resolve({ ok: true, filePath: candidates[0] ?? findRecentMp3(outDir) ?? undefined });
      } else if (/PYI-|Failed to extract/i.test(stderrTail)) {
        // PyInstaller 압축 해제 오류 = yt-dlp 바이너리 손상 — 삭제해서 재설치 유도
        rmSync(ytdlpPath(), { force: true });
        resolve({ ok: false, error: "구성요소가 손상되어 삭제했습니다. 필수 구성요소를 다시 다운로드해주세요." });
      } else {
        resolve({ ok: false, error: `추출 실패 (${code}): ${stderrTail.slice(-300) || "알 수 없는 오류"}` });
      }
    });
    child.on("error", (e) => { _child = null; resolve({ ok: false, error: String(e) }); });
  });
}

export function cancel(): { ok: boolean } {
  if (_child) { try { _child.kill(); } catch { /* 무시 */ } _child = null; }
  return { ok: true };
}

// 초 → 파일명용 mm.ss (':'는 Windows 파일명 불가)
function fmtSecForName(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}.${String(s).padStart(2, "0")}`;
}

// 추출된 mp3에서 구간 잘라 새 파일로 저장. 볼륨 100% = 스트림 복사, 그 외 = volume 필터 재인코딩
export async function trim(filePath: string, startSec: number, endSec: number, volumePct = 100): Promise<ExtractResult> {
  if (!existsSync(ffmpegPath())) return { ok: false, error: "ffmpeg 미설치" };
  if (!existsSync(filePath) || !filePath.toLowerCase().endsWith(".mp3")) return { ok: false, error: "파일을 찾을 수 없습니다" };
  const start = Number(startSec), end = Number(endSec);
  if (!isFinite(start) || !isFinite(end) || start < 0 || end <= start) return { ok: false, error: "구간이 잘못됐습니다" };
  const vol = Math.max(0, Math.min(200, Math.round(Number(volumePct) || 100)));

  const volTag = vol !== 100 ? ` vol${vol}` : "";
  const outPath = filePath.replace(/\.mp3$/i, ` (${fmtSecForName(start)}-${fmtSecForName(end)})${volTag}.mp3`);
  const args = ["-y", "-i", filePath, "-ss", String(start), "-to", String(end)];
  if (vol !== 100) args.push("-af", `volume=${(vol / 100).toFixed(2)}`, "-c:a", "libmp3lame", "-q:a", "0");
  else args.push("-c", "copy");
  args.push(outPath);

  return new Promise<ExtractResult>((resolve) => {
    const p = spawn(ffmpegPath(), args, { windowsHide: true });
    let errTail = "";
    p.stderr?.on("data", (d: Buffer) => { errTail = (errTail + d.toString()).slice(-1000); });
    p.on("close", (code) => {
      if (code === 0 && existsSync(outPath)) resolve({ ok: true, filePath: outPath });
      else resolve({ ok: false, error: `잘라내기 실패 (${code}): ${errTail.slice(-300)}` });
    });
    p.on("error", (e) => resolve({ ok: false, error: String(e) }));
  });
}
