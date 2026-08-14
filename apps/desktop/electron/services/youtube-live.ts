// 유튜브 라이브 채팅을 TikkeEvent 로 바꾸는 어댑터 — tiklive.ts 의 유튜브판 자리.
//
// 소비자(오버레이·TTS·게임·사운드룰·CRM)는 전부 TikkeEvent 만 본다. 그래서 여기서 모양만
// 맞추면 앱의 나머지가 그대로 돈다. 틱톡과 달리 서명(EulerStream)도 API 키도 필요 없다.
import { randomUUID } from "crypto";
import type { TikkeEvent } from "@tikke/shared";
import { parseSuperChatAmount } from "./youtube-amount";

// youtubei.js 는 타입이 방대하고 런타임 모양이 자주 바뀐다. 필요한 것만 좁게 본다.
interface MessageRun {
  text?: string;
  emoji?: { emoji_id?: string; is_custom_emoji?: boolean; shortcuts?: string[] };
}
interface ChatText { toString(): string; runs?: MessageRun[] }

interface ChatItem {
  type: string;
  id?: string;
  author?: { id?: string; name?: string; thumbnails?: Array<{ url?: string }>; badges?: Array<{ tooltip?: string; label?: string; style?: string }> };
  message?: ChatText;
  purchase_amount?: string;
  header_primary_text?: { toString(): string };
  header_subtext?: { toString(): string };
  header_background_color?: number;
  background_color?: number;
  sticker?: unknown;
}
interface ChatAction { type: string; item?: ChatItem; [k: string]: unknown }

export type YoutubeEventSink = (event: TikkeEvent) => void;

/**
 * 채팅 본문을 사람이 읽을 문자열로.
 *
 * ⚠ `toString()` 을 그냥 쓰면 안 된다. 커스텀 이모지 run 의 text 가 내부 ID 라서
 * "엄선생님 안녕하세요UCkszU2WH9gy1mb0dV-11UJg/ssIfY..." 같은 게 나온다(실측).
 * 그대로 두면 TTS 가 그 ID 를 읽고 채팅 오버레이에도 찍힌다.
 * 유니코드 이모지는 그대로 두고, 커스텀 이모지는 :이름: 으로 바꾼다.
 */
export function messageText(msg: ChatText | undefined): string {
  if (!msg) return "";
  const runs = msg.runs;
  if (!Array.isArray(runs) || runs.length === 0) return msg.toString?.() ?? "";
  let out = "";
  for (const r of runs) {
    if (r.emoji) {
      const id = r.emoji.emoji_id ?? "";
      // 유니코드 이모지는 emoji_id 가 그 문자 자체다(짧다). 커스텀은 "UC…/…" 형태.
      if (r.emoji.is_custom_emoji || /[/]/.test(id) || id.length > 8) {
        const short = r.emoji.shortcuts?.[0];
        out += short ? short : "";      // 이름이 없으면 아예 뺀다 — ID 를 흘리지 않는다
      } else {
        out += id;
      }
      continue;
    }
    out += r.text ?? "";
  }
  return out.trim();
}

const authorOf = (item: ChatItem): TikkeEvent["user"] => ({
  userId: item.author?.id,
  uniqueId: item.author?.id,          // 유튜브는 채널 ID 가 불변 식별자다
  nickname: item.author?.name,
  profilePictureUrl: item.author?.thumbnails?.[0]?.url,
});

const badgeNames = (item: ChatItem): string[] =>
  (item.author?.badges ?? []).map((b) => b.tooltip ?? b.label ?? "").filter(Boolean);

/** 슈퍼챗 등급 색 → 오버레이가 쓸 16진 문자열. 유튜브는 선물 이미지가 없어 색이 등급 표시다. */
function tierColor(item: ChatItem): string | undefined {
  const n = item.header_background_color ?? item.background_color;
  if (typeof n !== "number") return undefined;
  return `#${(n >>> 0).toString(16).padStart(8, "0").slice(2)}`;
}

/**
 * youtubei.js 의 `chat-update` 액션 하나를 TikkeEvent 로 바꾼다.
 * 대응되는 게 없으면 null — 소비자에게 빈 이벤트를 흘리지 않는다.
 */
export function toTikkeEvent(action: ChatAction): TikkeEvent | null {
  const item = action.item;
  if (!item) return null;

  const base = { id: item.id ?? randomUUID(), timestamp: Date.now(), user: authorOf(item), raw: action };
  const badges = badgeNames(item);

  switch (item.type) {
    case "LiveChatTextMessage":
      return { ...base, type: "chat", message: messageText(item.message) } as TikkeEvent;

    // 슈퍼챗·슈퍼스티커 = 틱톡의 선물 자리. 금액을 원화 정수로 정규화해 넣는다.
    case "LiveChatPaidMessage":
    case "LiveChatPaidSticker": {
      const amt = parseSuperChatAmount(item.purchase_amount);
      const sticker = item.type === "LiveChatPaidSticker";
      return {
        ...base,
        type: "gift",
        giftName: sticker ? "슈퍼스티커" : "슈퍼챗",
        // 소비자는 정수 비교를 한다. 원화 정수를 다이아 자리에 넣는다.
        diamondCount: amt.krw,
        repeatCount: 1,
        isStreakEnd: true,
        // 유튜브는 선물 이미지가 없다 — 오버레이가 색 배지로 폴백한다.
        giftPictureUrl: undefined,
        message: messageText(item.message),
        ytAmountRaw: amt.raw,
        // 표식이 없으면 포인트 환산이 이 값을 다이아 개수로 본다(원화인데). 반드시 붙인다.
        ytPlatform: "youtube",
        ytCurrency: amt.currency,
        ytTierColor: tierColor(item),
        ytIsSticker: sticker,
      } as unknown as TikkeEvent;
    }

    // 멤버십 가입·갱신·선물 = 구독 자리
    case "LiveChatMembershipItem":
    case "LiveChatSponsorshipsGiftPurchaseAnnouncement":
    case "LiveChatSponsorshipsGiftRedemptionAnnouncement":
      return {
        ...base,
        type: "subscribe",
        message: item.header_primary_text?.toString() ?? item.header_subtext?.toString() ?? "",
        ytBadges: badges,
      } as unknown as TikkeEvent;

    default:
      return null;   // 배너·투표·시스템 메시지 등은 흘리지 않는다
  }
}

/** 시청자 수 갱신 → roomUser. 문자열("620 watching now")이 와서 숫자만 뽑는다. */
export function viewersToEvent(text: string | number | null | undefined): TikkeEvent | null {
  if (text === null || text === undefined) return null;
  const n = typeof text === "number" ? text : Number(String(text).replace(/[^\d]/g, ""));
  if (!Number.isFinite(n) || n < 0) return null;
  return { id: randomUUID(), type: "roomUser", timestamp: Date.now(), viewerCount: n } as unknown as TikkeEvent;
}

// ── 연결 서비스 ────────────────────────────────────────────────────────────
// tiklive.ts 와 같은 계약(연결/해제/상태/이벤트)을 제공해 live-connect 가 둘을 바꿔 낄 수 있게 한다.

import { Innertube } from "youtubei.js";

export type YoutubeStatus = "idle" | "connecting" | "connected" | "disconnected" | "error";
type StatusHandler = (status: YoutubeStatus, error?: string) => void;

/** 입력 문자열에서 유튜브 영상 ID 를 뽑는다. 없으면 null(= 채널 핸들로 취급). */
export function extractVideoId(input: string): string | null {
  const s = input.trim();
  if (/^[\w-]{11}$/.test(s)) return s;                       // 영상 ID 그대로
  const m =
    /[?&]v=([\w-]{11})/.exec(s) ??                            // watch?v=
    /youtu\.be\/([\w-]{11})/.exec(s) ??                       // 단축 URL
    /\/live\/([\w-]{11})/.exec(s) ??                          // /live/
    /\/shorts\/([\w-]{11})/.exec(s);                          // /shorts/
  return m ? m[1] : null;
}

/** 채널 핸들 정규화 — "@handle", "youtube.com/@handle", "handle" 전부 "@handle" 로. */
export function normalizeHandle(input: string): string {
  const s = input.trim().replace(/^https?:\/\/(www\.)?youtube\.com\//i, "").replace(/\/.*$/, "");
  return s.startsWith("@") ? s : `@${s}`;
}

// 검색·채널 결과의 항목 타입이 여러 가지라(LockupView 등) 좁게 훑어 라이브 영상 ID 만 꺼낸다.
function pickLive(list: unknown): string | null {
  if (!Array.isArray(list)) return null;
  for (const v of list as Array<Record<string, unknown>>) {
    const id = typeof v?.id === "string" ? v.id : undefined;
    if (id && v?.is_live === true) return id;
  }
  return null;
}

class YoutubeLiveService {
  private yt: InstanceType<typeof Innertube> | null = null;
  private chat: { start(): void; stop(): void; on(t: string, cb: (...a: unknown[]) => void): void } | null = null;
  private status: YoutubeStatus = "idle";
  private connectedId: string | null = null;    // 채널 핸들 또는 영상 ID — 화면·알림 표시용
  private statusHandlers = new Set<StatusHandler>();
  private eventHandlers = new Set<YoutubeEventSink>();

  onStatus(h: StatusHandler): () => void { this.statusHandlers.add(h); return () => this.statusHandlers.delete(h); }
  onEvent(h: YoutubeEventSink): () => void { this.eventHandlers.add(h); return () => this.eventHandlers.delete(h); }
  getStatus(): YoutubeStatus { return this.status; }
  getUsername(): string | null { return this.connectedId; }

  private setStatus(status: YoutubeStatus, error?: string): void {
    this.status = status;
    for (const h of this.statusHandlers) { try { h(status, error); } catch { /* 구독자 예외는 삼킨다 */ } }
  }
  private emit(event: TikkeEvent): void {
    for (const h of this.eventHandlers) { try { h(event); } catch { /* 구독자 예외는 삼킨다 */ } }
  }

  private async client(): Promise<InstanceType<typeof Innertube>> {
    if (!this.yt) this.yt = await Innertube.create({ generate_session_locally: true, lang: "ko", location: "KR" });
    return this.yt;
  }

  /** 채널 핸들로 지금 켜져 있는 라이브의 영상 ID 를 찾는다. 없으면 null. */
  async findLiveVideoId(handleOrId: string): Promise<string | null> {
    const direct = extractVideoId(handleOrId);
    if (direct) return direct;
    const yt = await this.client();
    const handle = normalizeHandle(handleOrId);
    try {
      const ch = await yt.resolveURL(`https://www.youtube.com/${handle}`);
      const id = ch?.payload?.browseId as string | undefined;
      if (!id) return null;
      const channel = await yt.getChannel(id);
      // 라이브 탭이 있으면 거기서, 없으면 검색으로 보조
      const live = await channel.getLiveStreams().catch(() => null);
      const first = pickLive(live?.videos);
      if (first) return first;
    } catch { /* 아래 검색 폴백 */ }
    try {
      const res = await yt.search(handle.replace(/^@/, ""), { type: "video" });
      return pickLive(res.videos);
    } catch { return null; }
  }

  async connect(handleOrId: string): Promise<void> {
    await this.disconnect();
    this.setStatus("connecting");
    const yt = await this.client();
    const videoId = await this.findLiveVideoId(handleOrId);
    if (!videoId) {
      this.setStatus("error", "라이브를 찾을 수 없습니다. 방송이 시작된 뒤에 연결하세요.");
      throw new Error("라이브를 찾을 수 없습니다.");
    }
    const info = await yt.getInfo(videoId);
    if (!info.basic_info.is_live) {
      this.setStatus("error", "지금 라이브 중이 아닙니다.");
      throw new Error("지금 라이브 중이 아닙니다.");
    }

    // 표시용 식별자는 채널 핸들을 우선한다(영상 ID 는 방송마다 바뀐다).
    this.connectedId = extractVideoId(handleOrId) ? videoId : normalizeHandle(handleOrId);

    const chat = info.getLiveChat() as unknown as NonNullable<typeof this.chat>;
    this.chat = chat;
    chat.on("chat-update", (action: unknown) => {
      const e = toTikkeEvent(action as ChatAction);
      if (e) this.emit(e);
    });
    chat.on("metadata-update", (meta: unknown) => {
      const m = meta as { views?: { view_count?: { text?: string }; original_view_count?: number } };
      const e = viewersToEvent(m.views?.view_count?.text ?? m.views?.original_view_count);
      if (e) this.emit(e);
    });
    chat.on("end", () => {
      this.setStatus("disconnected");
      this.emit({ id: randomUUID(), type: "streamEnd", timestamp: Date.now() } as TikkeEvent);
    });
    // 파싱 경고는 흔하다(유튜브가 새 노드를 계속 추가한다). 연결을 끊지는 않는다.
    chat.on("error", (err: unknown) => console.warn("[youtube-live] chat error:", String(err).slice(0, 160)));

    chat.start();
    this.setStatus("connected");
  }

  async disconnect(): Promise<void> {
    if (this.chat) { try { this.chat.stop(); } catch { /* 이미 멈춤 */ } this.chat = null; }
    this.connectedId = null;
    if (this.status !== "idle") this.setStatus("disconnected");
  }
}

export const youtubeLiveService = new YoutubeLiveService();
