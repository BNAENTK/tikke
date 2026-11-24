// 유튜브 라이브 채팅 어댑터.
//
// 로그인·API 키·서명이 전부 필요 없다. youtubei.js(InnerTube)로 바로 붙는다.
// 채팅과 슈퍼챗을 YukkeEvent 로 바꿔 이벤트 버스에 넣는다.
import { randomUUID } from "crypto";
import type { Innertube as InnertubeType } from "youtubei.js";
// (tikke 이식) 유케 youtube.ts 그대로 — 금액 파서 이름만 바꿨다(superchat-amount: tikke 빌드의
// yukkeStripPlugin 이 `youtube-amount` 라는 이름을 빈 껍데기로 바꾼다). 시청자수 파싱은 받는 곳이 없어 뺐다.
import { parseSuperChatAmount } from "./superchat-amount";
import { nodeFetch } from "./node-fetch";
import { fail, describeError } from "./connect-fail";
import { patchYoutubei } from "./youtubei-patch";
import { app } from "electron";
import type { ExtEvent as YukkeEvent, User, Emote } from "./types";
import { LiveSource } from "./live-source";

// youtubei.js 는 타입이 방대하고 런타임 모양이 자주 바뀐다. 필요한 것만 좁게 본다.
interface MessageRun {
  text?: string;
  emoji?: {
    emoji_id?: string;
    /** youtubei.js 18 이 주는 이름은 is_custom 이다. is_custom_emoji 는 옛 이름이라 둘 다 본다. */
    is_custom?: boolean;
    is_custom_emoji?: boolean;
    shortcuts?: string[];
    /** 큰 것부터 정렬돼 온다 */
    image?: Array<{ url?: string }>;
  };
}
interface ChatText { toString(): string; runs?: MessageRun[] }

interface ChatItem {
  type: string;
  id?: string;
  author?: { id?: string; name?: string; thumbnails?: Array<{ url?: string }> };
  message?: ChatText;
  purchase_amount?: string;
}
interface ChatAction { type: string; item?: ChatItem; [k: string]: unknown }

/** 그림 주소로 받아 줄 것 — 남의 서버가 준 값이라 https 만 통과시킨다. */
const HTTPS = /^https:[/][/]/;

/**
 * 채팅 본문과 그림 이모지로 가른다.
 *
 * ⚠ `toString()` 을 그냥 쓰면 안 된다. 커스텀 이모지 run 의 text 가 내부 ID 라서
 * "안녕하세요UCkszU2WH9gy1mb0dV-11UJg/ssIfY..." 같은 게 나온다(실측).
 * 유니코드 이모지는 그대로 두고, 커스텀 이모지는 :이름: 으로 바꾼다.
 */
export function messageParts(msg: ChatText | undefined): { text: string; emotes: Emote[] } {
  if (!msg) return { text: "", emotes: [] };
  const runs = msg.runs;
  // 폴백 경로도 다듬는다 — 안 그러면 공백만 있는 채팅이 그대로 나간다.
  if (!Array.isArray(runs) || runs.length === 0) return { text: (msg.toString?.() ?? "").trim(), emotes: [] };
  let out = "";
  const byCode = new Map<string, string>();
  for (const r of runs) {
    if (r.emoji) {
      const id = r.emoji.emoji_id ?? "";
      // 유니코드 이모지는 emoji_id 가 그 문자 자체다(짧다). 커스텀은 "UC…/…" 형태.
      if (r.emoji.is_custom || r.emoji.is_custom_emoji || /[/]/.test(id) || id.length > 8) {
        const code = r.emoji.shortcuts?.[0] ?? "";
        if (!code) continue;   // 이름이 없으면 뺀다 — ID 를 흘리지 않는다
        out += code;
        // 그림 주소는 https 만 받는다. 같은 이모지가 여러 번 나와도 한 번만 싣는다.
        const url = String(r.emoji.image?.[0]?.url ?? "");
        if (!byCode.has(code) && HTTPS.test(url)) byCode.set(code, url);
      } else {
        out += id;
      }
      continue;
    }
    out += r.text ?? "";
  }
  return { text: out.trim(), emotes: [...byCode].map(([code, url]) => ({ code, url })) };
}

/** 그림 없이 글자만 쓰는 곳(장부·정산·번역·로그)이 쓴다. */
export function messageText(msg: ChatText | undefined): string {
  return messageParts(msg).text;
}

function authorOf(item: ChatItem): User {
  return {
    // 채널 ID 가 불변 식별자다. 순위 집계의 키라 없으면 이름으로 대신한다.
    id: item.author?.id ?? `name:${item.author?.name ?? "unknown"}`,
    nickname: item.author?.name ?? "익명",
    avatarUrl: item.author?.thumbnails?.[0]?.url,
  };
}

/**
 * `chat-update` 액션 하나 → YukkeEvent. 대응되는 게 없으면 null.
 *
 * 후원은 **원 단위 그대로** 담는다. 점수 환산은 집계 단계에서 한다 —
 * 여기서 바꿔 넣으면 나중에 비율이 바뀔 때 과거 기록을 다시 계산할 수 없다.
 */
export function toEvent(action: ChatAction): YukkeEvent | null {
  const item = action.item;
  if (!item) return null;
  const base = { id: item.id ?? randomUUID(), source: "youtube" as const, timestamp: Date.now(), user: authorOf(item) };

  switch (item.type) {
    case "LiveChatTextMessage": {
      const { text: message, emotes } = messageParts(item.message);
      if (!message) return null;
      return { ...base, type: "chat", message, ...(emotes.length ? { emotes } : {}) };
    }
    case "LiveChatPaidMessage":
    case "LiveChatPaidSticker": {
      const amt = parseSuperChatAmount(item.purchase_amount);
      const parts = messageParts(item.message);
      // 금액을 못 읽으면 버린다. 0원짜리 후원을 순위에 올리는 것보다 낫다.
      // 그래도 흔적은 남긴다 — 예전엔 모르는 통화 슈퍼챗이 아무 기록 없이 사라졌다(출시 전 점검 2026-10-06).
      if (amt.krw <= 0) {
        if (amt.raw) console.warn("[youtube] 금액을 원화로 못 바꿔 슈퍼챗을 건너뜀:", amt.raw, item.author?.name ?? "");
        return null;
      }
      return {
        ...base,
        type: "donation",
        amount: amt.krw,
        unit: "krw",
        raw: amt.raw,
        kind: item.type === "LiveChatPaidSticker" ? "슈퍼스티커" : "슈퍼챗",
        message: parts.text,
        ...(parts.emotes.length ? { emotes: parts.emotes } : {}),
      };
    }
    default:
      return null;   // 멤버십·배너·투표 등은 아직 안 다룬다
  }
}

/** 입력에서 영상 ID 를 뽑는다. 없으면 null(= 채널 핸들로 취급). */
export function extractVideoId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;
  const m =
    /[?&]v=([\w-]{11})/.exec(s) ??
    /youtu\.be\/([\w-]{11})/.exec(s) ??
    /\/live\/([\w-]{11})/.exec(s) ??
    /\/shorts\/([\w-]{11})/.exec(s);
  return m ? m[1] : null;
}

/** 채널 ID 는 `UC` + 22글자다. 핸들과 생김새가 달라 바로 구분된다. */
const CHANNEL_ID = /^UC[\w-]{22}$/;

/**
 * 무엇을 넣든 **채널 핸들(@…)** 로 만든다. 채널 ID(UC…) 만 예외로 그대로 돌려준다.
 *
 * 방송인은 주소창에서 복사해 붙여 넣는다. 예전에는 `https://www.youtube.com/` 만
 * 정확히 떼서, 폰에서 복사한 `m.youtube.com/@…` 은 `@https:` 로, `https://` 를 뺀
 * `youtube.com/@…` 은 `@youtube.com` 으로, `/channel/UC…` 는 `@channel` 로 망가졌다.
 * 방송 중인데도 못 찾는 원인이 여기 있었다. 이제 스킴·서브도메인·뒤 경로를 모두 무시한다.
 */
export function normalizeHandle(input: string): string {
  // 스킴(https:// 등)을 떼고, 쿼리·앵커를 버리고, 경로 조각으로 쪼갠다.
  const s = input.trim().replace(/^[a-z][\w+.-]*:\/\//i, "").split(/[?#]/)[0];
  const parts = s.split("/").filter(Boolean);
  // 맨 앞이 도메인이면 버린다 — youtube.com · m.youtube.com · music.youtube.com · youtu.be.
  // 단 youtu.be 는 **영상 전용 짧은 주소**다. 여기까지 왔다는 건 영상 ID 가 아니었다는 뜻이라
  // (extractVideoId 가 먼저 본다) 뒤에 오는 값을 핸들로 삼으면 안 된다.
  if (parts.length > 1 && /^(?:[\w-]+\.)*youtu\.be$/i.test(parts[0])) return "";
  if (parts.length > 1 && /^(?:[\w-]+\.)*youtube\.com$/i.test(parts[0])) parts.shift();
  // 뒤에 경로가 붙은 채로 남은 점찍힌 앞머리는 남의 사이트 주소다(vimeo.com/@x 등).
  else if (parts.length > 1 && parts[0].includes(".")) return "";
  const head = parts[0] ?? "";
  // 옛 주소 모양 — /channel/UC…, /c/이름, /user/이름
  if (/^channel$/i.test(head)) return parts[1] ?? "";
  if (/^(?:c|user)$/i.test(head)) return parts[1] ? `@${parts[1].replace(/^@/, "")}` : "";
  if (CHANNEL_ID.test(head)) return head;                  // 채널 ID 를 그대로 넣은 경우
  // 채널을 가리키지 않는 조각은 핸들로 꾸며 내지 않는다. 빈 값이면 부르는 쪽이 입력 오류로 처리한다 —
  // `@watch`, `@https:` 같은 가짜 핸들로 조회하면 엉뚱한 실패 문구가 나온다.
  if (/^(?:watch|playlist|results|shorts|live|embed|feed|@)$/i.test(head)) return "";
  // 주소만 덜렁 넣은 경우. 핸들에는 마침표가 들어갈 수 있으므로(`news.today`) 마침표만으로
  // 거르지 않는다 — 유튜브 도메인일 때만 막는다.
  if (/^(?:[\w-]+\.)*(?:youtube\.com|youtu\.be)$/i.test(head)) return "";
  if (!head) return "";
  return head.startsWith("@") ? head : `@${head}`;
}

/** 핸들 자리에 들어온 값이 채널 ID 인지. */
/**
 * 콘솔에 보여 줄 유튜브 계정(K 2026-09-21). 영상 링크로 붙으면 연결값이 영상 id 라 누구 방송인지 알 수 없다.
 * - 핸들("@Twobyul")이나 채널 주소를 적어 붙였으면 **그 핸들**을 그대로 보여 준다.
 * - 영상 링크·영상 id 로 붙었으면 방송 정보가 알려 주는 **채널 이름**을 쓴다.
 * - 둘 다 없으면 붙이는 데 쓴 값으로 떨어진다(빈 값보다 낫다).
 */
export function youtubeDisplayName(input: string, channelName: string, fallback: string): string {
  const 적은핸들 = extractVideoId(input) ? "" : normalizeHandle(input);
  return 적은핸들 || String(channelName ?? "").trim() || fallback;
}

export function isChannelId(v: string): boolean {
  return CHANNEL_ID.test(v);
}

/**
 * 새 노드(LockupView)의 라이브 여부는 썸네일 배지에만 있다.
 * 지난 방송은 같은 자리에 길이("5:56:08")가 들어가므로 배지 종류로 갈린다.
 */
function isLiveLockup(v: Record<string, unknown>): boolean {
  const overlays = (v?.content_image as { overlays?: Array<{ badges?: Array<Record<string, unknown>> }> } | undefined)?.overlays ?? [];
  return overlays.some((o) =>
    (o?.badges ?? []).some((b) => b?.icon_name === "LIVE" || String(b?.badge_style ?? "").endsWith("_LIVE")),
  );
}

// 검색·채널 결과 항목 타입이 여러 가지라 좁게 훑어 라이브 영상 ID 만 꺼낸다.
//
// 2026-08 에 유튜브가 채널 탭 항목을 **LockupView** 로 바꿨다. 이 노드에는 `id` 도 `is_live` 도
// 없고(영상 ID 는 `content_id`), 그래서 옛 검사만 두면 방송 중인데도 "라이브를 찾을 수 없습니다"
// 가 뜬다. 검색 폴백은 아직 옛 노드(Video)를 돌려주므로 두 형태를 다 받는다.
function pickLive(list: unknown): string | null {
  if (!Array.isArray(list)) return null;
  for (const v of list as Array<Record<string, unknown>>) {
    const id = typeof v?.id === "string" ? v.id : undefined;
    if (id && v?.is_live === true) return id;
    const contentId = typeof v?.content_id === "string" ? v.content_id : undefined;
    if (contentId && isLiveLockup(v)) return contentId;
  }
  return null;
}

/**
 * 채널의 `/live` 주소로 지금 켜진 방송을 찾는다.
 *
 * 채널 "라이브" 탭은 방송을 켠 직후에 바로 안 올라올 때가 있다(목록 갱신이 늦다).
 * 그때 탭만 보면 방송 중인데도 "라이브를 찾을 수 없습니다" 가 된다 — 실제 신고.
 * `/live` 는 방송 중이면 그 영상 페이지로 넘어가므로(`canonical` 이 `watch?v=…`),
 * 탭보다 빠르고 정확하다. 방송이 없으면 채널 홈으로 떨어져 영상 ID 가 안 나온다.
 * 실측(2026-08-23): 라이브 채널 → `watch?v=…` + `"isLiveNow":true`,
 * 안 하는 채널 → `channel/UC…` + `isLiveNow` 없음.
 */
async function liveVideoIdFromLivePage(handle: string, diag: string[]): Promise<string | null> {
  try {
    // 핸들은 `/@이름/live`, 채널 ID 는 `/channel/UC…/live` 로 들어가야 한다.
    const path = isChannelId(handle) ? `channel/${handle}` : handle;
    const res = await withDeadline(nodeFetch, YT_REQUEST_MS)(`https://www.youtube.com/${path}/live`, {
      headers: {
        // 사람이 쓰는 브라우저 표시를 안 보내면 유튜브가 다른(가벼운) 페이지를 준다.
        "user-agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36",
        "accept-language": "ko-KR,ko;q=0.9",
      },
    });
    if (!res.ok) { diag.push(`/live=HTTP ${res.status}`); return null; }
    const html = await res.text();
    const canonical = /<link rel="canonical" href="([^"]+)"/.exec(html)?.[1] ?? "";
    const id = /[?&]v=([\w-]{11})/.exec(canonical)?.[1] ?? null;
    if (!id) {
      // 방송이 없으면 채널 홈으로 떨어진다 — 그 사실을 그대로 남긴다.
      diag.push(`/live=${canonical.includes("/channel/") || canonical.includes("/@") ? "채널홈(방송없음)" : "영상없음"}`);
      return null;
    }
    // 예고만 걸어 둔 방송도 영상 주소가 나온다. 지금 켜져 있을 때만 쓴다.
    // 표시가 두 가지로 오고 사이 공백도 유튜브 마음이라 둘 다, 느슨하게 본다 —
    // 여기서 잘못 걸러 내면 방송 중인데 못 찾는 원래 증상으로 되돌아간다.
    // 혹시 새어 나가도 connect() 의 `basic_info.is_live` 검사가 마지막으로 막는다.
    const live = /"(?:isLiveNow|isLive)"\s*:\s*true/.test(html);
    diag.push(`/live=${live ? `라이브 ${id}` : `예정·종료 ${id}`}`);
    return live ? id : null;
  } catch (e) {
    diag.push(`/live=실패(${describeError(e).slice(0, 300)})`);
    return null;
  }
}

/** 채팅 머리글의 종류 고르기 칸(인기 채팅 / 실시간 채팅) — youtubei.js 가 주는 모양 중 우리가 보는 부분만. */
export interface ChatMenuItem { title?: string; selected?: boolean; continuation?: string }
export interface ChatHeaderLike { header?: { view_selector?: { sub_menu_items?: ChatMenuItem[] } } }

/**
 * 실시간 채팅으로 바꿔야 하는지 정한다(K 2026-09-18).
 *
 * 유튜브 채팅은 기본이 **인기 채팅**이라 유튜브가 고른 일부만 내려온다 — 집계는 전부 봐야 한다.
 * 두 번째 칸이 실시간이지만 자리만 믿지 않는다. 이름으로 먼저 찾고, 없으면 두 번째 칸.
 * 바꿀 continuation 이 없으면 **부르지 않는다** — 그대로 부르면 continuation 이 비어 채팅 폴링이 통째로 죽는다.
 */
export function planLiveChatFilter(items: ChatMenuItem[] | undefined): { apply: boolean; log: string } {
  const list = Array.isArray(items) ? items : [];
  if (!list.length) return { apply: false, log: "채팅 종류를 고르는 칸이 없습니다 — 유튜브가 주는 대로 받습니다." };
  const live = list.find((x) => /실시간|live/i.test(String(x?.title ?? ""))) ?? list[1];
  if (!live?.continuation) return { apply: false, log: "실시간 채팅 칸을 못 찾았습니다 — 유튜브가 주는 대로 받습니다." };
  if (live.selected) return { apply: false, log: "채팅 종류: 실시간 채팅" };
  const now = String(list.find((x) => x?.selected)?.title ?? "인기 채팅");
  return { apply: true, log: `채팅 종류: 실시간 채팅으로 바꿈(${now} → ${String(live.title ?? "실시간 채팅")})` };
}

/**
 * 요청 하나에 **전체 시간 상한**을 건다(2026-10-10 유튜브 채팅 멈춤).
 *
 * nodeFetch 의 15초 시간 초과는 "소켓이 15초 동안 조용할 때" 만 걸린다. 그래서
 * - 서버가 머리글만 주고 본문을 몇 초에 한 글자씩 흘리면 **영원히** 안 끝난다(실측: 60초 넘게 대기).
 * - 주소 찾기(DNS)·연결 맺기 단계는 아예 재지 않는다 — 공유기·와이파이가 잠깐 끊기면 몇 분씩 걸린다.
 * youtubei.js 는 채팅 요청 하나가 끝나야 다음 요청을 건다. 이 요청 하나가 안 끝나면 채팅이
 * 오류도 `end` 도 없이 그대로 멈추고, 상태는 계속 "연결됨" 이다 — 이게 멈춤의 길이다.
 * 상한을 넘으면 끊어서 youtubei.js 의 재시도(2초 뒤 다시)로 넘긴다.
 */
export function withDeadline(fetchFn: typeof nodeFetch, ms: number): typeof nodeFetch {
  return (input, init, hops) => {
    const ac = new AbortController();
    const outer = init?.signal;
    const onOuter = (): void => ac.abort(outer?.reason);
    if (outer) { if (outer.aborted) ac.abort(outer.reason); else outer.addEventListener("abort", onOuter, { once: true }); }
    const timer = setTimeout(() => ac.abort(new Error(`응답이 ${Math.round(ms / 1000)}초 안에 안 끝나 끊었습니다`)), ms);
    return fetchFn(input, { ...init, signal: ac.signal }, hops)
      .finally(() => { clearTimeout(timer); outer?.removeEventListener("abort", onOuter); });
  };
}
/** 유튜브 요청 하나의 전체 상한. 정상 응답은 1초 안팎이다. */
const YT_REQUEST_MS = 30_000;

/**
 * 채팅 받아오기가 멈췄는지 본다(2026-10-10).
 *
 * youtubei.js 는 요청 → 받은 묶음 처리 → 다음 요청을 한 줄로 잇는다. 채팅이 없어도 2초마다
 * 한 바퀴 돈다. 그래서 "한 바퀴" 표시(묶음 처리·첫 응답·오류)가 오래 없으면 그 줄이 끊긴 것이다.
 * 위 상한이 있어도 라이브러리 안쪽에서 다른 이유로 끊길 수 있어 마지막 그물로 둔다.
 */
export const YT_STALL_MS = 60_000;
export function isPollStalled(lastBeatAt: number, now: number, running: boolean, limitMs = YT_STALL_MS): boolean {
  return running && lastBeatAt > 0 && now - lastBeatAt > limitMs;
}

/**
 * 되붙이기를 계속할지(2026-10-10).
 *
 * 예전엔 5번 실패하면 그 방송 동안 영영 포기했다. 인터넷이 1~2분 끊기면 5번이 금방 다 차서,
 * 방송은 계속되는데 유튜브 채팅만 끝까지 안 들어왔다. 이제 방송이 **끝난 게 확인될 때만** 포기한다.
 * 5번을 넘기면 1분 간격으로 늦춰 계속 붙어 보고, 그렇게 30분이 지나도 안 되면 그때 내려놓는다.
 */
export const YT_SLOW_REJOIN_MS = 60_000;
export const YT_GIVE_UP_MS = 30 * 60_000;
export function rejoinPlan(count: number, max: number, delays: number[], failingSince: number, now: number):
  { go: boolean; delay: number; slow: boolean } {
  if (count < max) return { go: true, delay: delays[count] ?? YT_SLOW_REJOIN_MS, slow: false };
  if (failingSince > 0 && now - failingSince >= YT_GIVE_UP_MS) return { go: false, delay: 0, slow: true };
  return { go: true, delay: YT_SLOW_REJOIN_MS, slow: true };
}

class YoutubeService extends LiveSource {
  private yt: InstanceType<typeof InnertubeType> | null = null;
  /** 마지막 라이브 찾기의 단계별 결과. 실패 문구에 붙여 화면까지 보낸다. */
  private lastLookup: string[] = [];
  private chat: {
    start(): void; stop(): void;
    on(t: string, cb: (...a: unknown[]) => void): void;
    once(t: string, cb: (...a: unknown[]) => void): void;
    /** 인기 채팅 / 실시간 채팅 — 유튜브 채팅창 위의 고르기와 같다 */
    applyFilter(f: "TOP_CHAT" | "LIVE_CHAT"): void;
    running?: boolean;
    /** youtubei.js 가 받은 묶음을 넘기는 자리. 여기를 감싸 "한 바퀴 돌았다" 를 잰다. */
    smoothed_queue?: { callback: ((actions: unknown[]) => Promise<void>) | null };
  } | null = null;
  /** 채팅 받아오기가 마지막으로 한 바퀴 돈 시각. 0 이면 아직 모른다(감시 안 함). */
  private lastBeatAt = 0;
  private stallTimer: NodeJS.Timeout | null = null;
  /** 멈춤 판단 기준·확인 간격. 하네스만 줄여 쓴다. */
  stallMs = YT_STALL_MS;
  stallCheckMs = 5_000;
  /** 이만큼 넘게 채팅을 받아 왔으면 다음 끊김은 새 사건으로 본다(예산 되살림). */
  healthyMs = 60_000;
  /** 되붙이기가 처음 실패하기 시작한 시각 — 30분 넘게 안 되면 그때 포기한다. */
  private failingSince = 0;
  /** 마지막으로 붙은 입력. `end` 뒤 되붙일 때 쓴다. */
  private lastInput: string | null = null;
  /** 사용자가 직접 끊었는지. 이때는 되붙이지 않는다. */
  private manualStop = false;
  /** 연결 세대 — connect/disconnect 마다 올린다. 조회(await) 중에 끊거나 채널을 바꾸면 늦게 돌아온 옛 작업이 여기서 멈춘다(Codex). */
  private gen = 0;
  /** 연속 자동 재연결 횟수. 방송이 진짜 끝났으면 무한 반복하면 안 된다. */
  private rejoinCount = 0;
  private rejoinTimer: NodeJS.Timeout | null = null;
  /** 마지막으로 connected 가 된 시각. 오래 붙어 있었으면 재연결 예산을 되살린다. */
  private connectedAt = 0;
  /** 직전 채팅 오류 문구 — 같은 것이 반복될 때 기록을 덮지 않으려고 접는다. */
  private lastChatError = "";
  private sameErrorCount = 0;
  /** youtubei.js 방어 패치 적용 여부 — 기록에 남겨 빌드를 눈으로 확인한다. */
  private patchState = "미적용";

  private async client(): Promise<InstanceType<typeof InnertubeType>> {
    if (!this.yt) {
      // new Function 으로 감싼다 — 번들러가 이걸 require 로 바꿔 쓰지 못한다.
      // 번들에 넣으면 채팅 폴링이 조용히 멈춘다(연결은 되는데 이벤트가 0건).
      const dyn = new Function("s", "return import(s)") as (s: string) => Promise<{ Innertube: typeof InnertubeType }>;
      const mod = await dyn("youtubei.js");
      // 이모지 팔레트에 빈 항목이 하나만 있어도 채팅 응답 전체가 파싱 실패한다.
      // 동적으로 받은 **이 모듈 객체**를 고쳐야 continuations.js 와 같은 클래스가 잡힌다.
      this.patchState = patchYoutubei(mod);
      const { Innertube } = mod;
      // fetch 를 넘기지 않으면 Electron 의 Chromium 스택을 타고, 그러면 채팅이 안 온다.
      this.yt = await Innertube.create({
        generate_session_locally: true, lang: "ko", location: "KR",
        fetch: withDeadline(nodeFetch, YT_REQUEST_MS) as unknown as typeof globalThis.fetch,
      });
    }
    return this.yt;
  }

  /**
   * 채널 핸들로 지금 켜진 라이브의 영상 ID 를 찾는다. 없으면 null.
   *
   * 못 찾았을 때 **왜** 못 찾았는지가 `lastLookup` 에 남는다. 설치본에는 개발자 도구가
   * 없어 콘솔을 볼 수 없다 — 단계별 결과를 실패 문구에 실어 화면까지 보낸다.
   */
  /** 지금 붙어 있는 라이브 영상 id — 영상 id 로 붙었으면 그것, 채널로 붙었으면 라이브 영상을 찾아서. 안 붙어 있으면 null(증빙 보관함). */
  async liveVideoId(): Promise<string | null> {
    if (!this.connectedId) return null;
    if (/^[\w-]{11}$/.test(this.connectedId)) return this.connectedId;
    try { return await this.findLiveVideoId(this.connectedId); } catch { return null; }
  }
  async findLiveVideoId(handleOrId: string): Promise<string | null> {
    const diag: string[] = [];
    this.lastLookup = diag;
    const direct = extractVideoId(handleOrId);
    if (direct) { diag.push(`입력=영상주소 ${direct}`); return direct; }
    const yt = await this.client();
    const handle = normalizeHandle(handleOrId);
    let channelId: string | undefined;
    try {
      // 채널 ID 를 직접 받았으면 주소 해석을 건너뛴다 — 그게 곧 browseId 다.
      const id = isChannelId(handle)
        ? handle
        : ((await yt.resolveURL(`https://www.youtube.com/${handle}`))?.payload?.browseId as string | undefined);
      channelId = id;
      if (!id) diag.push("채널=못 찾음");
      if (id) {
        const channel = await yt.getChannel(id);
        const live = await channel.getLiveStreams().catch((e: unknown) => {
          diag.push(`라이브탭=읽기 실패(${describeError(e).slice(0, 300)})`);
          return null;
        });
        const first = pickLive(live?.videos);
        if (first) { diag.push(`라이브탭=라이브 ${first}`); return first; }
        if (live) diag.push(`라이브탭=${live.videos?.length ?? 0}건 중 라이브 0`);
      }
    } catch (e) {
      diag.push(`채널=조회 실패(${describeError(e).slice(0, 300)})`);
    }
    // 라이브 탭이 아직 안 갱신됐을 수 있다 — 채널의 /live 주소가 더 빠르다.
    const fromLivePage = await liveVideoIdFromLivePage(handle, diag);
    if (fromLivePage) return fromLivePage;
    try {
      if (isChannelId(handle)) { diag.push("검색=채널 ID 라 건너뜀"); return null; }
      // 검색은 **이 채널의 영상만** 본다. 예전엔 결과의 첫 라이브를 그대로 골라 흔한 핸들이면
      // 남의 라이브에 붙어 남의 슈퍼챗이 장부에 들어갈 수 있었다(2026-09-26 전수조사).
      if (!channelId) { diag.push("검색=채널 미확인이라 건너뜀"); return null; }
      const res = await yt.search(handle.replace(/^@/, ""), { type: "video" });
      const mine = (Array.isArray(res.videos) ? res.videos : [])
        .filter((v: unknown) => (v as { author?: { id?: unknown } })?.author?.id === channelId);
      const found = pickLive(mine);
      diag.push(`검색=${res.videos?.length ?? 0}건 중 라이브 ${found ? found : 0}`);
      return found;
    } catch (e) {
      diag.push(`검색=실패(${describeError(e).slice(0, 300)})`);
      return null;
    }
  }

  async connect(handleOrId: string, rejoin = false): Promise<void> {
    await this.disconnect();
    // disconnect() 가 manualStop 을 세운다. 여기서부터는 자동 되붙이기를 허용한다.
    this.manualStop = false;
    // 사람이 누른 연결이면 되붙기 예산을 새로 준다 — 지난 방송 끝에 다 쓴 예산이 남아 있었다(2026-09-26 회귀 검토).
    if (!rejoin) { this.rejoinCount = 0; this.connectedAt = 0; this.failingSince = 0; }
    this.lastInput = handleOrId;
    // 채널을 못 알아본 입력은 여기서 끊는다 — 가짜 핸들로 조회하면 엉뚱한 실패 문구가 나온다.
    if (!extractVideoId(handleOrId) && !normalizeHandle(handleOrId)) {
      const why = fail("YT-100", "채널 핸들(@…)을 넣으세요. 채널 주소를 붙여 넣어도 됩니다.",
        [`입력 "${handleOrId.trim().slice(0, 120)}"`]);
      this.setStatus("error", why);
      throw new Error(why);
    }
    this.setStatus("connecting");
    const gen = ++this.gen;
    const yt = await this.client();
    if (gen !== this.gen) return;   // 조회 중에 끊었거나 다른 채널로 바꿨다
    const videoId = await this.findLiveVideoId(handleOrId);
    if (gen !== this.gen) return;
    if (!videoId) {
      // 목록에 안 잡히는 방송(일부 공개 등)도 있다. 영상 주소를 그대로 넣으면 바로 붙는다.
      const why = fail("YT-410",
        "라이브를 찾을 수 없습니다. 방송을 켠 뒤에 연결하거나, 방송 영상 주소를 그대로 붙여 넣으세요.",
        this.lastLookup);
      this.setStatus("error", why);
      throw new Error(why);
    }
    let info;
    try {
      info = await yt.getInfo(videoId);
    } catch (e) {
      if (gen !== this.gen) return;
      const why = fail("YT-500", "방송 정보를 못 읽었습니다.", [`영상 ${videoId}`, describeError(e).slice(0, 300)]);
      this.setStatus("error", why);
      throw new Error(why);
    }
    if (gen !== this.gen) return;
    if (!info.basic_info.is_live) {
      const why = fail("YT-420", "지금 라이브 중이 아닙니다.", [`영상 ${videoId}`, ...this.lastLookup]);
      this.setStatus("error", why);
      throw new Error(why);
    }
    // 표시용 식별자는 채널 핸들을 우선한다(영상 ID 는 방송마다 바뀐다).
    this.connectedId = extractVideoId(handleOrId) ? videoId : normalizeHandle(handleOrId);
    // 콘솔에는 채널을 보여 준다(K 2026-09-21) — 영상 링크로 붙으면 connectedId 가 영상 id 라 알아볼 수 없다.
    const 채널 = String((info.basic_info as { channel?: { name?: string } } | undefined)?.channel?.name ?? "").trim()
      || String((info.basic_info as { author?: string } | undefined)?.author ?? "").trim();
    this.connectedName = youtubeDisplayName(handleOrId, 채널, this.connectedId ?? "");

    const chat = info.getLiveChat() as unknown as NonNullable<typeof this.chat>;
    this.chat = chat;
    let 변환오류 = 0;
    chat.on("chat-update", (action: unknown) => {
      if (gen !== this.gen) return;   // 교체된 옛 채팅
      // 낯선 항목 하나가 던져도 나머지 채팅은 살린다. 여기서 던지면 메인 프로세스의 처리 안 된 예외가 된다.
      try {
        const e = toEvent(action as ChatAction);
        if (e) this.emit(e);
      } catch (err) {
        if (변환오류++ < 3) this.log(`채팅 하나를 읽지 못해 건너뜁니다: ${describeError(err).slice(0, 120)}`);
      }
    });
    // 한 바퀴 표시 — 받은 묶음을 처리할 때마다(채팅이 없어도 2초마다) 찍힌다.
    this.lastBeatAt = 0;
    const q = chat.smoothed_queue;
    const orig = q?.callback;
    if (q && typeof orig === "function") {
      q.callback = (actions: unknown[]) => { if (gen === this.gen) this.lastBeatAt = Date.now(); return orig(actions); };
    } else {
      this.log("채팅 멈춤 감시를 걸지 못했습니다(라이브러리 모양이 바뀜) — 감시 없이 받습니다.");
    }
    // `end` 는 방송 종료만 뜻하지 않는다. youtubei.js 는 continuation 응답이 예상과
    // 다르거나(파서가 모르는 새 노드) 재시도 10회를 넘겨도 `end` 를 낸다 — 그중 한 경로는
    // error 없이 조용히 끝난다. 예전엔 여기서 바로 "연결 해제" 로 확정해, 방송은 그대로인데
    // 앱만 몇십 초 만에 떨어져 나갔다(실측 신고: 붙고 30초 뒤 해제).
    //
    // 그래서 `end` 를 곧바로 믿지 않는다. 방송이 아직 살아 있으면 조용히 다시 붙는다.
    // youtubei.js 는 응답이 비면 `end` 를 두 번 낸다. 두 번 되붙으면 예산만 두 배로 닳는다.
    let 끝남 = false;
    chat.on("end", () => { if (gen === this.gen && !끝남) { 끝남 = true; void this.onChatEnd(); } });
    // 파싱 경고는 흔하다(유튜브가 새 노드를 계속 추가한다). 연결을 끊지는 않는다.
    //
    // 다만 **화면 기록에도 남긴다**. `end` 직전에 오는 이 문구가 어느 경로로 끊겼는지
    // 알려 주는 유일한 단서다(응답이 비었는지, 재시도 한계인지, 네트워크인지).
    // 콘솔로만 보내면 설치본 사용자에게서 원인을 받아 볼 방법이 없다.
    chat.on("error", (err: unknown) => {
      if (gen === this.gen && this.lastBeatAt) this.lastBeatAt = Date.now();   // 재시도 중 — 줄은 살아 있다
      const e = err as { message?: string; stack?: string };
      // 스택 첫 프레임을 붙인다 — 같은 문구라도 어느 파일에서 났는지가 원인을 가른다.
      const at = String(e?.stack ?? "").split(String.fromCharCode(10))
        .find((l) => l.includes("youtubei.js"))?.trim().replace(/^at\s+/, "").slice(0, 110) ?? "";
      const msg = `${String(e?.message ?? err).slice(0, 160)}${at ? ` @ ${at}` : ""}`;
      // 같은 문구가 폭주하면 기록이 그것만으로 찬다. 연속 중복은 접는다.
      if (msg === this.lastChatError) { this.sameErrorCount += 1; return; }
      if (this.sameErrorCount > 0) this.log(`(같은 오류 ${this.sameErrorCount}회 더)`);
      this.lastChatError = msg;
      this.sameErrorCount = 0;
      this.log(`채팅 오류: ${msg}`);
    });

    // 실시간 채팅으로 고정(K 2026-09-18) — 유튜브는 기본이 **인기 채팅**이라 유튜브가 고른 일부만 온다.
    // 집계는 모든 후원·채팅을 봐야 하므로 첫 응답(머리글이 실려 오는 그 한 번)에서 바로 실시간으로 바꾼다.
    //
    // 이 자리가 중요하다. youtubei.js 는 첫 응답에서 continuation 을 받은 뒤 `start` 를 **동기로** 쏘고,
    // 그 직후 다음 폴링을 건다 — 여기서 바꾼 continuation 이 그 다음 폴링부터 바로 먹는다.
    // start() 보다 먼저 걸어 둬야 첫 응답을 놓치지 않는다.
    // once 가 아니라 on 이다 — youtubei.js 는 머리글이 실린 응답마다 `start` 를 다시 쏘고, 그때 continuation 을
    // 응답 값으로 덮어쓴다. 한 번만 듣고 말면 그 뒤로 조용히 인기 채팅으로 돌아갈 수 있다.
    // 이미 실시간이면 planLiveChatFilter 가 apply=false 를 줘서 두 번째부터는 아무 일도 안 한다.
    let 지난기록 = "";
    chat.on("start", (initial: unknown) => {
      if (gen !== this.gen) return;
      this.lastBeatAt = Date.now();
      try {
        const plan = planLiveChatFilter((initial as ChatHeaderLike)?.header?.view_selector?.sub_menu_items);
        if (plan.apply) chat.applyFilter("LIVE_CHAT");
        // 같은 문구가 반복되면 기록이 그것만으로 찬다 — 바뀔 때만 남긴다.
        if (plan.log !== 지난기록) { 지난기록 = plan.log; this.log(plan.log); }
      } catch (e) {
        this.log(`채팅 종류를 바꾸지 못했습니다: ${describeError(e).slice(0, 120)}`);
      }
    });
    // start() 이후 **새로 들어오는 것만** 온다. 접속 시점의 기존 채팅(백로그 70건 등)은
    // 흘리지 않는다 — 집계가 과거 후원까지 다시 세면 안 되므로 이게 맞다.
    chat.start();
    if (q && typeof orig === "function") {
      this.lastBeatAt = Date.now();
      this.watchStall(gen, () => 끝남, () => { 끝남 = true; });
    }
    // 한 번이라도 오래 붙어 있었으면 다음 끊김은 새 사건으로 본다 — 예산을 되살린다.
    // 그러지 않으면 몇 시간짜리 방송에서 다섯 번 끊긴 뒤로는 영영 안 붙는다.
    // 반대로 붙자마자 또 끊기면 예산이 줄어든다. 다 쓰면 빨리 되풀이하지 않고 1분 간격으로 늦춘다(rejoinPlan).
    this.connectedAt = Date.now();
    // failingSince 는 여기서 비우지 않는다 — 붙자마자 다시 끊기는 되풀이도 30분 상한에 걸리게 한다.
    // 실제로 1분 넘게 받아 오면 onChatEnd 가 비운다.
    this.log(this.rejoinCount > 0
      ? `다시 연결되었습니다. (${this.connectedId ?? ""})`
      : `연결되었습니다. (${this.connectedId ?? ""}) · v${app.getVersion()} · 방어패치 ${this.patchState}`);
    this.setStatus("connected");
  }

  /**
   * 채팅 받아오기 멈춤 감시. 한 바퀴 표시가 1분 넘게 없으면 끊긴 것으로 보고 되붙는다.
   * 상태는 "연결됨" 인데 채팅만 안 오던 바로 그 상황을 잡는다.
   */
  private watchStall(gen: number, ended: () => boolean, markEnded: () => void): void {
    this.stopStallWatch();
    const t = setInterval(() => {
      if (gen !== this.gen || ended()) { this.stopStallWatch(); return; }
      const now = Date.now();
      if (!isPollStalled(this.lastBeatAt, now, this.chat?.running !== false, this.stallMs)) return;
      this.stopStallWatch();
      markEnded();
      this.log(`유튜브 채팅 받아오기가 ${Math.round((now - this.lastBeatAt) / 1000)}초 동안 멈춰 있어 다시 연결합니다. (상태는 연결됨이었지만 채팅이 안 들어오던 상황)`);
      void this.onChatEnd();
    }, this.stallCheckMs);
    t.unref?.();
    this.stallTimer = t;
  }
  private stopStallWatch(): void {
    if (this.stallTimer) { clearInterval(this.stallTimer); this.stallTimer = null; }
  }

  /** 자동 되붙이기 상한. 이걸 넘으면 1분 간격으로 늦춘다(rejoinPlan). */
  private static readonly MAX_REJOIN = 5;
  /** 되붙이기 간격(초). 뒤로 갈수록 늘린다. */
  private static readonly REJOIN_DELAY_MS = [2000, 5000, 10000, 20000, 30000];

  /**
   * 채팅 스트림이 끝났다는 신호를 받았을 때.
   *
   * 방송이 아직 살아 있으면 되붙인다. 진짜 끝났으면 그때 해제로 확정한다.
   * 판정은 `getInfo().is_live` 로 한다 — 이게 유일하게 믿을 수 있는 근거다.
   */
  private async onChatEnd(): Promise<void> {
    if (this.manualStop) return;                 // 사용자가 끊은 것
    const gen = this.gen;
    // 60초 이상 정상 수신했다면 일시적 끊김으로 보고 예산을 되살린다.
    // 한 번 쓰면 비운다 — 안 비우면 되붙기가 실패할 때마다 예산이 0 으로 돌아가 2초마다 끝없이
    // 다시 붙으려 했다(2026-09-26 전수조사). 되붙기가 성공하면 connect 가 다시 채운다.
    //
    // "정상 수신" 은 붙어 있던 시간이 아니라 **채팅을 실제로 받아 온 시간**으로 잰다(리뷰 2026-10-10).
    // 붙자마자 폴링이 멈춰 1분 뒤 감시에 걸린 경우까지 "오래 붙어 있었다" 로 치면 예산이 매번 되살아나
    // 방송 내내 1분마다 되붙기를 되풀이한다. 한 바퀴 표시가 없으면 예전처럼 붙어 있던 시간으로 본다.
    const 받은시간 = this.connectedAt ? (this.lastBeatAt ? this.lastBeatAt : Date.now()) - this.connectedAt : 0;
    if (받은시간 > this.healthyMs) { this.rejoinCount = 0; this.failingSince = 0; }
    this.connectedAt = 0;
    this.stopStallWatch();
    const input = this.lastInput;
    if (!input) { this.setStatus("disconnected"); return; }
    if (!this.failingSince) this.failingSince = Date.now();

    if (!rejoinPlan(this.rejoinCount, YoutubeService.MAX_REJOIN, YoutubeService.REJOIN_DELAY_MS, this.failingSince, Date.now()).go) {
      this.log(`30분 동안 다시 붙지 못했습니다 — 연결을 해제합니다. 방송 주소로 다시 연결해 주세요.`);
      this.setStatus("disconnected");
      return;
    }

    // 방송이 살아 있는지 먼저 본다. 끝났으면 되붙일 이유가 없다.
    try {
      const videoId = this.connectedId && /^[\w-]{11}$/.test(this.connectedId)
        ? this.connectedId
        : await this.findLiveVideoId(input);
      // 채널로 붙었는데 켜진 방송이 안 보이고 예산도 다 썼으면 끝난 것으로 본다.
      // 늦춘 되붙이기(1분 간격)는 **확인이 안 될 때**(인터넷 끊김)만 쓴다 — 끝난 방송에 30분 매달리지 않는다.
      // findLiveVideoId 는 인터넷이 끊겨도 던지지 않고 null 을 준다 — 그래서 "방송 없음" 이 **실제로 확인된** 때만 끝으로 본다.
      const 없음확인 = this.lastLookup.some((d) => d.includes("방송없음") || d.startsWith("/live=예정·종료"));
      if (!videoId && 없음확인 && this.rejoinCount >= YoutubeService.MAX_REJOIN) {
        if (gen !== this.gen || this.manualStop) return;
        this.log("켜진 방송을 찾지 못해 연결을 해제합니다. 방송 중이면 방송 주소로 다시 연결해 주세요.");
        this.setStatus("disconnected");
        return;
      }
      if (videoId) {
        const info = await (await this.client()).getInfo(videoId);
        // 확인하는 사이 사용자가 끊었거나 다른 채널로 붙었으면 새 연결의 상태를 건드리지 않는다.
        if (gen !== this.gen || this.manualStop) return;
        if (!info.basic_info.is_live) {
          if (this.chat) { try { this.chat.stop(); } catch { /* 이미 멈춤 */ } this.chat = null; }
          this.log("방송이 종료되어 연결을 해제합니다.");
          this.setStatus("disconnected");
          return;
        }
      }
    } catch (e) {
      if (gen !== this.gen || this.manualStop) return;
      // 확인 자체가 실패하면 판단을 미룬다. 되붙이기를 시도해 보는 쪽이 낫다.
      this.log(`방송 상태를 확인하지 못했습니다 — 그래도 다시 붙어 봅니다. (${describeError(e).slice(0, 80)})`);
    }
    // 확인하는 사이 끊었거나 채널을 바꿨으면 옛 채널로 되붙이지 않는다(Codex).
    if (gen !== this.gen || this.manualStop) return;

    const plan = rejoinPlan(this.rejoinCount, YoutubeService.MAX_REJOIN, YoutubeService.REJOIN_DELAY_MS, this.failingSince, Date.now());
    const delay = plan.delay;
    this.rejoinCount += 1;
    const why = this.lastChatError ? ` 직전 오류: ${this.lastChatError}` : " (오류 문구 없음 — 응답 형식이 바뀐 경우)";
    this.log(plan.slow
      ? `채팅이 아직 안 붙습니다 — ${delay / 1000}초 뒤 다시 연결합니다. (${this.rejoinCount}번째, 방송이 끝난 게 확인되거나 30분이 지날 때까지 계속).${why}`
      : `채팅이 끊겼습니다(방송은 켜져 있음) — ${delay / 1000}초 뒤 다시 연결합니다. (${this.rejoinCount}/${YoutubeService.MAX_REJOIN}).${why}`);
    // 상태는 connecting 으로 둔다. disconnected 로 내리면 화면이 깜빡이고,
    // 사용자는 끊긴 줄 알고 다시 누른다(그러면 connect 가 겹친다).
    this.setStatus("connecting");
    if (this.chat) { try { this.chat.stop(); } catch { /* 이미 멈춤 */ } this.chat = null; }

    this.rejoinTimer = setTimeout(() => {
      this.rejoinTimer = null;
      void this.connect(input, true).catch((e) => {
        this.log(`다시 연결에 실패했습니다. (${String(e).slice(0, 80)})`);
        // connect 가 실패하면 그 안에서 상태를 error 로 세운다. 다음 end 는 오지 않으므로
        // 여기서 한 번 더 예약해 준다 — 안 그러면 한 번 실패하고 영영 멈춘다.
        if (!this.manualStop) void this.onChatEnd();
      });
    }, delay);
  }

  async disconnect(): Promise<void> {
    // 밖에서 끊은 것이므로 자동 되붙이기를 멈춘다. connect() 가 곧바로 되살린다.
    this.manualStop = true;
    this.gen++;
    if (this.rejoinTimer) { clearTimeout(this.rejoinTimer); this.rejoinTimer = null; }
    this.stopStallWatch();
    if (this.chat) { try { this.chat.stop(); } catch { /* 이미 멈춤 */ } this.chat = null; }
    this.emitViewers(null);
    this.connectedId = null;
    this.connectedName = null;
    if (this.status !== "idle") this.setStatus("disconnected");
  }
}

export const youtubeService = new YoutubeService();
