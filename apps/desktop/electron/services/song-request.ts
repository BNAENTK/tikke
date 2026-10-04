// 유튜브 신청곡 — 채팅으로 받은 곡을 큐에 넣고 오버레이에서 순서대로 재생한다.
//
// 검색은 yt-dlp 로 한다(`ytsearch1:`). YouTube Data API 는 키·할당량이 필요한데
// 신청이 몰리면 바로 막힌다. yt-dlp 는 유튜브 음원 추출 기능 때문에 이미 설치돼 있다.
// 재생은 오버레이의 유튜브 IFrame 플레이어가 맡는다 — 음원을 내려받지 않는다.
//
// 설계 근거와 TIK SCAN 결함 회피는 tikke/context-notes-신청곡.md 참고.
import { spawn } from "child_process";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import { getSetting } from "./settings";
import { ytdlpBinary, ensureYtdlp } from "./ytmp3-service";
import { checkPermission, type CommandPermission } from "./command-service";

export interface SongItem {
  id: string;            // 큐 항목 id
  videoId: string;
  title: string;
  duration: number;      // 초
  uploader: string;
  requestedBy: string;   // 닉네임
  requestedById: string; // uniqueId — 1인당 제한 판정용
  addedAt: number;
}

export type AddResult =
  | { ok: true; item: SongItem }
  | { ok: false; reason: "disabled" | "cooldown" | "queue-full" | "user-limit" | "too-long" | "not-found" | "no-ytdlp" | "yt-blocked" | "permission" | "no-ticket" | "blocked" };

const queue: SongItem[] = [];
let current: SongItem | null = null;
/** 오버레이가 실제로 재생 중인지. 자동재생이 막히면 false 로 남아 안내를 띄운다. */
let playing = false;
const cooldowns = new Map<string, number>();
let seq = 0;

/**
 * 선물 티켓 — uniqueId → 남은 신청권.
 *
 * 켜 두면 "기준 코인 이상 선물한 사람만" 신청할 수 있다. 선물 한 번에 1장이 쌓이고
 * 신청이 **성공했을 때만** 한 장 쓴다(검색 실패로 못 담았는데 티켓을 잃으면 항의가 온다).
 * 방송이 끝나면 비운다 — 다음 방송까지 들고 가면 그날 선물한 사람과 형평이 어긋난다.
 */
const tickets = new Map<string, number>();

export function getTickets(uid: string): number {
  return tickets.get(uid) ?? 0;
}

export function resetTickets(): void {
  tickets.clear();
  blocked.clear();   // 차단도 방송 단위다
}

/** 설정에 지정된 선물 id 목록. 형식이 깨져 있으면 빈 목록으로 본다. */
function configuredGiftIds(): Set<number> {
  try {
    const raw = String(getSetting("songRequestGiftIds" as never) ?? "[]");
    const arr = JSON.parse(raw) as Array<{ giftId?: number }>;
    return new Set(arr.map((g) => Number(g?.giftId)).filter((n) => Number.isFinite(n)));
  } catch {
    return new Set();
  }
}

/**
 * 선물 이벤트 → 티켓 지급.
 *
 * 판정 방식 세 가지 — 코인 기준만 두면 "이 선물을 보내야 신청 가능" 같은 운영을 못 한다(K 요청).
 *   coins  : 기준 코인 이상
 *   gifts  : 지정한 선물일 때만 (코인 무관)
 *   either : 둘 중 하나만 맞으면
 */
export function grantFromGift(uid: string, coins: number, giftId?: number): void {
  if (getSetting("songRequestGiftEnabled" as never) !== true) return;
  if (!uid) return;

  const mode = String(getSetting("songRequestGiftMatch" as never) ?? "coins");
  const byCoins = coins >= num("songRequestGiftMinCoins", 100);
  const ids = configuredGiftIds();
  const byGift = Number.isFinite(giftId) && ids.has(Number(giftId));

  // 지정 선물이 하나도 없는데 gifts 모드면 아무도 티켓을 못 받는다 — 코인 기준으로 되돌린다.
  // 설정을 하다 만 상태에서 기능이 조용히 죽는 것보다 낫다.
  const ok =
    mode === "gifts"  ? (ids.size ? byGift : byCoins) :
    mode === "either" ? (byCoins || byGift) :
    byCoins;
  if (!ok) return;

  tickets.set(uid, (tickets.get(uid) ?? 0) + 1);
  publish();
}

function num(key: string, dflt: number): number {
  const v = Number(getSetting(key as never));
  return Number.isFinite(v) && v > 0 ? v : dflt;
}

/** 재생 볼륨 0~100. num() 은 0 을 기본값으로 되돌려서 못 쓴다 — 0(음소거)은 유효한 값이다. */
function volumePct(): number {
  const v = Number(getSetting("songRequestVolume" as never));
  if (!Number.isFinite(v)) return 100;
  return Math.max(0, Math.min(100, Math.round(v)));
}

// 시청자 신청 실패 기록 — 채팅으로 되돌릴 통로가 없어서 실패가 통째로 사라졌다.
// 방송인은 "명령어를 쳤는데 아무 일도 안 일어난다"만 보고 원인을 알 방법이 없었다.
// 최근 것만 20건 들고 있다가 신청곡 화면에 보여 준다.
export interface SongFailure { at: number; nick: string; query: string; reason: string }
const failures: SongFailure[] = [];
export function noteFailure(nick: string, query: string, reason: string): void {
  failures.unshift({ at: Date.now(), nick, query, reason });
  if (failures.length > 20) failures.length = 20;
  console.warn(`[song] 신청 실패 ${nick}: ${reason} (${query.slice(0, 40)})`);
  publish();
}
export function clearFailures(): void { failures.length = 0; publish(); }

export function getState(): {
  current: SongItem | null; queue: SongItem[]; playing: boolean;
  tickets: Array<{ uid: string; n: number }>; blocked: string[]; failures: SongFailure[];
} {
  return {
    current, queue: [...queue], playing,
    tickets: [...tickets.entries()].filter(([, n]) => n > 0).map(([uid, n]) => ({ uid, n })),
    blocked: [...blocked],
    failures: [...failures],
  };
}

/** 오버레이·앱에 현재 상태를 알린다. 큐를 바꾼 곳은 전부 이걸 부른다. */
function publish(): void {
  const msg = {
    type: "song-request",
    // showThumb 는 표시 설정이지만 상태 payload 에 같이 싣는다 — 별도 config 메시지를 만들면
    // 로컬 재연결·클라우드 새로고침 복원 배선(SYNC_TYPES 등)을 전부 따로 태워야 한다.
    // 여기 실으면 상태가 갈 때마다 같이 가고, 토글 직후엔 resend() 가 즉시 반영한다.
    payload: {
      // 목록은 10곡까지만 싣고(방송 화면 크기), **대기 곡 수는 전체**를 따로 싣는다 — 잘린 목록 길이를 세면 12곡이어도 10곡으로 보였다.
      current, queue: queue.slice(0, 10), queueTotal: queue.length, playing,
      showThumb: getSetting("songRequestShowThumb" as never) === true,
      externalPlayer: getSetting("songRequestExternalPlayer" as never) === true,
      volume: volumePct(),
    },
  };
  overlayServer.broadcast(msg as never);
  // 클라우드에도 보낸다 — 앱이 안내하는 "오버레이 주소"가 클라우드 주소라
  // 이게 없으면 TikTok LIVE Studio 브라우저 소스는 아무것도 못 받아 화면이 비어 있다.
  void cloudOverlayService.broadcastMessage(msg as never);
}

/**
 * 재생을 이어 붙인다.
 *
 * **큐가 0→1 이 되는 순간에도 부른다.** TIK SCAN 은 곡 종료 시점에만 다음 곡을 걸어서,
 * 플레이어가 멈춰 있으면 신청곡이 쌓이기만 하고 영영 시작되지 않았다(그쪽 소스 실측).
 */
function pump(): void {
  if (current) return;          // 이미 틀고 있다
  const next = queue.shift();
  if (!next) { publish(); return; }
  current = next;
  playing = false;              // 오버레이가 실제 재생을 알려 줄 때까지 false
  publish();
}

/**
 * 오버레이가 "재생 시작됨/끝남"을 알려 준다.
 *
 * **어느 곡에 대한 보고인지 확인한다.** 오버레이는 여러 개가 동시에 떠 있을 수 있다 —
 * TTLS 브라우저 소스, 앱의 오버레이 미리보기, 프리미엄 재생 창, 새로고침 직전의 옛 창.
 * 곡을 안 보고 받으면 늦게 도착한 "끝남" 을 지금 곡의 것으로 착각해 큐를 한 칸 더 넘긴다
 * → 안 튼 곡이 건너뛰어지고, 마지막 곡이었으면 화면이 통째로 빈다. (K 신고: "잘 되다가 사라져")
 *
 * videoId 를 안 준 옛 오버레이는 그대로 받아 준다 — 업데이트 전 사용자를 끊지 않는다.
 */
export function reportPlayback(state: "playing" | "ended" | "blocked" | "paused", videoId?: string): void {
  if (videoId && current && videoId !== current.videoId) return;   // 지난 곡에 대한 보고 — 무시
  if (state === "playing") { playing = true; publish(); return; }
  // 일시정지는 곡을 넘기지 않는다 — 멈춘 상태만 알린다(앱 버튼이 맞게 보이려면 필요)
  if (state === "blocked" || state === "paused") { playing = false; publish(); return; }
  if (videoId && !current) return;   // 이미 넘어간 뒤 도착한 "끝남" — 다음 곡을 밀어내면 안 된다
  current = null;
  playing = false;
  pump();
}

/**
 * 방송인이 곡을 넘긴다 — **넘기기만 한다.**
 *
 * 예전엔 넘기면 그 방송 동안 자동으로 차단됐다. 그런데 넘기는 이유는 대부분
 * "지금 안 듣고 싶다" 지 "이 곡을 막고 싶다" 가 아니다. 자동 차단은 방송인이
 * 의도하지 않은 곡까지 조용히 막아 버린다. 막는 건 차단 버튼으로 직접 한다.
 */
export function skip(): void {
  current = null;
  playing = false;
  pump();
}

/**
 * 방송인이 그 곡을 **직접 차단한다.** 그 방송 동안 다시 안 올라온다.
 *
 * 넘기기만으로는 구멍이 남는다 — 부적절한 곡을 넘겨도 시청자가 같은 걸 또 신청하면
 * 그대로 다시 나온다. 그래서 차단은 남기되, 넘기기와 분리해 방송인이 고르게 한다.
 * 대기열에 같은 곡이 있으면 함께 걷어낸다.
 *
 * videoId 를 안 주면 지금 나가는 곡을 막고 넘긴다.
 */
export function block(videoId?: string): void {
  const vid = videoId ?? current?.videoId;
  if (!vid) return;
  blocked.add(vid);
  for (let i = queue.length - 1; i >= 0; i--) if (queue[i].videoId === vid) queue.splice(i, 1);
  if (current?.videoId === vid) {
    current = null;
    playing = false;
    pump();      // 지금 나가던 곡을 막았으면 다음 곡으로 넘어간다
    return;
  }
  publish();     // 대기열만 바뀐 경우
}

/** 차단 목록 — 방송인이 넘긴 곡. 방송이 끝나면 비운다. */
const blocked = new Set<string>();

export function getBlocked(): string[] {
  return [...blocked];
}

export function clearBlocked(): void {
  blocked.clear();
  publish();
}

export function remove(itemId: string): void {
  const i = queue.findIndex((q) => q.id === itemId);
  if (i >= 0) { queue.splice(i, 1); publish(); }
}

export function clearQueue(): void {
  queue.length = 0;
  publish();
}

interface YtEntry { id?: string; title?: string; duration?: number; uploader?: string }

/**
 * 입력이 유튜브 링크(또는 영상 ID)면 그 영상 ID를 돌려준다. 아니면 null → 검색어로 취급.
 *
 * 제목 검색만으로는 원하는 영상이 안 걸리는 경우가 있어 링크 신청을 함께 받는다.
 * 허용 호스트를 고정하고 ID 형태를 검사한다 — 임의 문자열이 yt-dlp 인자로 흘러가면 안 된다
 * (`-` 로 시작하는 값은 플래그로 먹힌다. 음원 추출 쪽과 같은 방침).
 */
function parseVideoId(input: string): string | null {
  const s = input.trim();
  const isId = (v: string): boolean => /^[A-Za-z0-9_-]{11}$/.test(v);
  if (isId(s)) return s;                     // 영상 ID 만 붙여넣은 경우
  if (!/^https?:\/\//i.test(s)) return null;
  try {
    const u = new URL(s);
    const host = u.hostname.replace(/^www\./, "").toLowerCase();
    if (host === "youtu.be") {
      const v = u.pathname.slice(1).split("/")[0];
      return isId(v) ? v : null;
    }
    if (host === "youtube.com" || host === "m.youtube.com" || host === "music.youtube.com") {
      const v = u.searchParams.get("v");
      if (v && isId(v)) return v;
      // /shorts/<id>, /embed/<id> 형태
      const m = u.pathname.match(/^\/(?:shorts|embed|live)\/([A-Za-z0-9_-]{11})/);
      if (m) return m[1];
    }
    return null;
  } catch { return null; }
}

// 검색 실패 사유를 결과와 함께 돌려준다.
// 예전엔 모듈 전역(lastSearchError)이라 동시 신청끼리 값을 덮어썼다 — A 가 yt-blocked 를
// 세운 직후 B 가 성공하며 지우면 A 는 엉뚱하게 not-found 로 응답했다.
type SearchFail = "no-ytdlp" | "yt-blocked" | null;
interface SearchResult { entry: YtEntry | null; error: SearchFail }

/**
 * yt-dlp 로 곡 하나를 가져온다.
 * 링크·ID 면 그 영상을 그대로, 아니면 검색 첫 결과를 쓴다. 실패하면 null.
 */
/** 검색 1회. 유튜브 차단이 잡히면 바이너리를 갱신하고 한 번만 다시 시도한다. */
async function search(query: string): Promise<SearchResult> {
  const first = await searchOnce(query);
  if (first.entry || first.error !== "yt-blocked") return first;
  // 낡은 바이너리는 유튜브 변경 때마다 같은 증상을 낸다 — 갱신하면 대개 바로 풀린다.
  console.warn("[song] 유튜브 차단 감지 — 구성요소를 갱신하고 다시 시도한다");
  if (!await ensureYtdlp((l) => console.log("[song]", l.trim()), true)) {
    return { entry: null, error: "yt-blocked" };
  }
  return searchOnce(query);
}

async function searchOnce(query: string): Promise<SearchResult> {
  // 바이너리가 없으면 **여기서 받아 온다**(~17MB, 한 번뿐).
  // 예전엔 그냥 null 을 돌려줬고, 호출부가 그걸 "곡을 못 찾았습니다"로 바꿔 보여줬다.
  // 실제 원인은 검색어가 아니라 구성요소 부재였고, 그 바이너리는 음원 추출 화면에서만 깔렸다.
  if (!ytdlpBinary()) {
    const ready = await ensureYtdlp((l) => console.log("[song]", l.trim()));
    if (!ready) return { entry: null, error: "no-ytdlp" };
  }
  const exe = ytdlpBinary();
  if (!exe) return { entry: null, error: "no-ytdlp" };
  const vid = parseVideoId(query);
  // --no-playlist: 링크에 &list= 가 붙어 있으면 재생목록 전체가 딸려 온다. 한 곡만 받는다.
  const target = vid ? `https://www.youtube.com/watch?v=${vid}` : `ytsearch1:${query}`;
  return new Promise<SearchResult>((resolve) => {
    // 검색은 --flat-playlist 로 받는다. 없으면 yt-dlp 가 포맷 목록까지 전부 끌고 와
    // 응답이 592KB / 5.2초가 되는데(실측), 우리가 쓰는 건 id·title·duration·uploader 뿐이다.
    // flat 이면 1.9KB / 3.3초로 줄어 느린 PC 의 시간 초과가 거의 사라진다.
    // 링크는 단일 영상이라 flat 이 의미가 없다 — 검색일 때만 붙인다.
    const args = [target, "--dump-single-json", "--no-warnings", "--skip-download", "--no-playlist"];
    if (!vid) args.push("--flat-playlist");
    const p = spawn(exe, args, { windowsHide: true });
    let out = "";
    // stderr 를 안 읽어서 "왜 실패했는지"가 코드 어디에도 안 남았다.
    // 유튜브 차단("Sign in to confirm you're not a bot")·낡은 바이너리가 여기로만 보고된다.
    let err = "";
    let fail: SearchFail = null;
    p.stdout?.on("data", (d: Buffer) => { out += d.toString(); });
    p.stderr?.on("data", (d: Buffer) => { if (err.length < 2000) err += d.toString(); });
    // 타임아웃과 close 가 모두 오면 늦게 온 쪽이 결과를 덮어쓴다 — 한 번만 결정한다.
    let settled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const done = (entry: YtEntry | null): void => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolve({ entry, error: fail });
    };
    p.on("error", (e) => { console.error("[song] 검색 실행 실패:", String(e).slice(0, 200)); done(null); });
    p.on("close", (code) => {
      if (code !== 0 && err.trim()) {
        console.error(`[song] 검색 실패(exit ${code}):`, err.trim().slice(0, 400));
        // 낡은 바이너리는 유튜브가 추출 로직을 바꿀 때마다 죽는다 — 갱신하라고 알려 준다.
        if (/sign in to confirm|not a bot|unable to extract|update.*yt-dlp/i.test(err)) fail = "yt-blocked";
      }
      try {
        // 검색이면 { entries: [...] }, 링크면 영상 객체가 그대로 온다
        const j = JSON.parse(out) as YtEntry & { entries?: YtEntry[] };
        const e = j.entries?.[0] ?? j;
        done(e?.id ? e : null);
      } catch { done(null); }
    });
    // 검색이 매달리면 채팅 처리가 밀린다 — 상한을 둔다
    // 첫 실행은 PyInstaller 자체 압축 해제 때문에 느리다(백신 검사까지 겹치면 15초를 넘긴다).
    // 상한을 40초로 두되 넘으면 남긴다 — 예전엔 조용히 죽어 "검색어 문제"로 보였다.
    timer = setTimeout(() => {
      if (settled) return;
      console.error("[song] 검색 시간 초과(40초) — 첫 실행이면 백신 검사로 느릴 수 있다");
      try { p.kill(); } catch { /* 이미 끝남 */ }
      done(null);
    }, 40_000);
  });
}

/**
 * 신청 처리.
 *
 * 쿨다운은 **큐에 실제로 들어간 뒤에만** 기록한다. TIK SCAN 은 검색 전에 기록해서
 * 검색이 실패해도 쿨다운을 날렸고, 시청자는 아무 반응도 못 받았다.
 */
/**
 * 방송인이 앱에서 직접 담는다.
 *
 * 시청자 신청과 달리 **게이트를 안 탄다** — 등급·티켓·쿨다운·1인당 제한은 시청자를
 * 줄 세우기 위한 장치지 방송인 본인에게 걸 이유가 없다. "신청곡 받기" 가 꺼져 있어도
 * 담을 수 있다(방송인이 혼자 틀어 두는 용도).
 *
 * 다만 두 가지는 그대로 지킨다.
 *   · 넘긴 곡(blocked)은 다시 안 담는다 — 부적절해서 넘긴 건데 본인이 실수로 다시 담으면 의미가 없다
 *   · 큐 상한은 지킨다 — 넘기면 재생 목록이 무한정 길어진다
 */
export async function requestByHost(query: string, byNick: string): Promise<AddResult> {
  if (!query.trim()) return { ok: false, reason: "not-found" };
  if (queue.length >= num("songRequestMaxQueue", 20)) return { ok: false, reason: "queue-full" };

  const { entry: e, error: searchErr } = await search(query);
  if (!e?.id) return { ok: false, reason: searchErr ?? "not-found" };
  if (blocked.has(e.id)) return { ok: false, reason: "blocked" };

  const item: SongItem = {
    id: `sr${++seq}-${Date.now()}`,
    videoId: e.id,
    title: String(e.title ?? e.id),
    duration: Number(e.duration ?? 0),   // 길이 상한도 안 건다 — 방송인이 고른 곡이다
    uploader: String(e.uploader ?? ""),
    requestedBy: byNick || "방송인",
    requestedById: "__host__",           // 1인당 제한 계산에 섞이지 않게 별도 id
    addedAt: Date.now(),
  };
  queue.push(item);
  pump();
  publish();
  return { ok: true, item };
}

export async function request(
  query: string, byNick: string, byId: string,
  raw?: Record<string, unknown>, user?: Record<string, unknown>,
): Promise<AddResult> {
  if (getSetting("songRequestEnabled" as never) !== true) return { ok: false, reason: "disabled" };
  if (!query.trim()) return { ok: false, reason: "not-found" };

  // 등급 제한 — 기본은 "all"(모두 신청 가능). 명령어 기능과 같은 판정을 쓴다.
  const perm = String(getSetting("songRequestPermission" as never) ?? "all") as CommandPermission;
  if (perm !== "all" && !checkPermission(perm, raw, user)) return { ok: false, reason: "permission" };

  // 선물 티켓제 — 켜져 있으면 티켓이 있어야 신청할 수 있다
  const giftMode = getSetting("songRequestGiftEnabled" as never) === true;
  if (giftMode && (tickets.get(byId) ?? 0) <= 0) return { ok: false, reason: "no-ticket" };

  const cooldownMs = num("songRequestCooldownSec", 60) * 1000;
  const last = cooldowns.get(byId) ?? 0;
  if (Date.now() - last < cooldownMs) return { ok: false, reason: "cooldown" };

  if (queue.length >= num("songRequestMaxQueue", 20)) return { ok: false, reason: "queue-full" };
  const perUser = num("songRequestPerUser", 1);
  if (queue.filter((q) => q.requestedById === byId).length >= perUser) {
    return { ok: false, reason: "user-limit" };
  }

  const { entry: e, error: searchErr } = await search(query);
  if (!e?.id) return { ok: false, reason: searchErr ?? "not-found" };
  if (blocked.has(e.id)) return { ok: false, reason: "blocked" };  // 방송인이 넘긴 곡
  const dur = Number(e.duration ?? 0);
  if (dur > num("songRequestMaxDurationSec", 600)) return { ok: false, reason: "too-long" };

  const item: SongItem = {
    id: `sr${++seq}-${Date.now()}`,
    videoId: e.id,
    title: String(e.title ?? e.id),
    duration: dur,
    uploader: String(e.uploader ?? ""),
    requestedBy: byNick,
    requestedById: byId,
    addedAt: Date.now(),
  };
  queue.push(item);
  cooldowns.set(byId, Date.now());   // 성공했을 때만
  if (giftMode) tickets.set(byId, Math.max(0, (tickets.get(byId) ?? 0) - 1)); // 티켓도 성공했을 때만 차감
  pump();                            // 비어 있었으면 여기서 바로 시작된다
  publish();
  return { ok: true, item };
}

/** 오버레이가 새로 붙었을 때 현재 상태를 다시 보낸다 */
export function resend(): void {
  publish();
}
