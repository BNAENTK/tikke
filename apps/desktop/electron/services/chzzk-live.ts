// 치지직 채팅 어댑터 — 통합 채팅용 보조 소스. yukke 전용.
//
// 공개 API 세 번으로 붙는다: 라이브 상세 → 채팅 채널 id → 접속 토큰 → WebSocket.
// 로그인·API 키가 필요 없고, 익명 READ 권한으로 채팅과 후원을 다 받는다.
import { randomUUID } from "crypto";
import WebSocket from "ws";
import type { TikkeEvent } from "@tikke/shared";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const WS_URL = "wss://kr-ss1.chat.naver.com/chat";

// 관찰된 명령 번호. 문서가 없어 값 그대로 쓴다.
const CMD = { PING: 0, PONG: 10000, CONNECT: 100, CONNECTED: 10100, CHAT: 93101, DONATION: 93102 } as const;

export type ChzzkSink = (event: TikkeEvent) => void;

interface ChatBody {
  uid?: string; msg?: string; profile?: string; extras?: string; msgTime?: number;
}

/** 치지직 메시지 한 건 → TikkeEvent. 후원이면 gift, 아니면 chat. */
export function chzzkToEvent(m: ChatBody, isDonation: boolean): TikkeEvent | null {
  let profile: { nickname?: string; userIdHash?: string; profileImageUrl?: string } = {};
  let extras: { payAmount?: number; donationType?: string } = {};
  // profile/extras 는 JSON **문자열**로 온다. 익명 후원은 profile 이 null 이라 파싱이 실패한다.
  try { profile = JSON.parse(m.profile || "{}") ?? {}; } catch { /* 익명 */ }
  try { extras = JSON.parse(m.extras || "{}") ?? {}; } catch { /* 없음 */ }

  const text = String(m.msg ?? "");
  const base = {
    id: randomUUID(),
    timestamp: m.msgTime || Date.now(),
    user: {
      // 익명 후원은 uid·profile 이 둘 다 없다. 빈 값이면 집계(탑기프트/CRM)에서 키가 undefined 가 된다.
      userId: m.uid || profile.userIdHash || "anon",
      uniqueId: m.uid || profile.userIdHash || "anon",
      nickname: profile.nickname || "익명",
      profilePictureUrl: profile.profileImageUrl,
    },
    raw: { platform: "chzzk" },
  };

  const pay = Number(extras.payAmount ?? 0);
  if (isDonation && pay > 0) {
    return {
      ...base, type: "gift",
      giftName: "치즈",              // 치지직 후원 단위
      diamondCount: pay,             // 치즈는 원화와 1:1 이라 그대로 쓴다
      repeatCount: 1, isStreakEnd: true,
      message: text,
      ytAmountRaw: `${pay.toLocaleString()}원`,
      ytPlatform: "chzzk",
    } as unknown as TikkeEvent;
  }
  if (!text.trim()) return null;
  return { ...base, type: "chat", message: text, ytPlatform: "chzzk" } as unknown as TikkeEvent;
}

async function getJson(url: string): Promise<Record<string, unknown> | null> {
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) return null;
    return (await r.json()) as Record<string, unknown>;
  } catch { return null; }
}

/** 채널 id(또는 치지직 주소)로 지금 방송의 채팅 채널 id 와 접속 토큰을 얻는다. */
export async function resolveChzzk(input: string): Promise<{ chatChannelId: string; accessToken: string } | null> {
  const id = input.trim().replace(/^https?:\/\/chzzk\.naver\.com\/(live\/)?/i, "").split(/[/?]/)[0];
  if (!/^[0-9a-f]{32}$/i.test(id)) return null;

  const detail = await getJson(`https://api.chzzk.naver.com/service/v2/channels/${id}/live-detail`);
  const content = detail?.content as { chatChannelId?: string; status?: string } | undefined;
  if (!content?.chatChannelId || content.status !== "OPEN") return null;

  const tok = await getJson(
    `https://comm-api.game.naver.com/nng_main/v1/chats/access-token?channelId=${content.chatChannelId}&chatType=STREAMING`,
  );
  const accessToken = (tok?.content as { accessToken?: string } | undefined)?.accessToken;
  if (!accessToken) return null;
  return { chatChannelId: content.chatChannelId, accessToken };
}

class ChzzkLiveService {
  private ws: WebSocket | null = null;
  private channel: string | null = null;
  private sinks = new Set<ChzzkSink>();
  private retry: NodeJS.Timeout | null = null;
  private closing = false;
  // 연결 세대. open() 이 await 중일 때 disconnect/connect 가 끼어들면
  // 뒤늦게 깨어난 open() 이 WS 를 또 만들어 이벤트가 두 번 들어온다(선물 이중 집계).
  private gen = 0;

  onEvent(h: ChzzkSink): () => void { this.sinks.add(h); return () => this.sinks.delete(h); }
  getChannel(): string | null { return this.channel; }
  private emit(e: TikkeEvent): void { for (const h of this.sinks) { try { h(e); } catch { /* 구독자 예외는 삼킨다 */ } } }

  async connect(input: string): Promise<boolean> {
    this.disconnect();
    this.closing = false;
    this.gen++;
    const id = input.trim().replace(/^https?:\/\/chzzk\.naver\.com\/(live\/)?/i, "").split(/[/?]/)[0];
    this.channel = id;
    return this.open();
  }

  private async open(): Promise<boolean> {
    if (!this.channel) return false;
    const gen = this.gen;
    const info = await resolveChzzk(this.channel);
    // 기다리는 사이 끊겼거나 다른 채널로 다시 연결됐다 — 이 open 은 버린다.
    if (gen !== this.gen) return false;
    if (!info) {
      // 방송 전이거나 잘못된 채널 — 재시도는 걸어 둔다(방송이 곧 시작될 수 있다).
      this.scheduleRetry();
      return false;
    }
    // 이전 소켓이 남아 있으면 먼저 닫는다 — 둘이 같이 살면 이벤트가 두 번 들어온다.
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL, { headers: { Origin: "https://chzzk.naver.com", "User-Agent": UA } });
    } catch { this.scheduleRetry(); return false; }
    this.ws = ws;

    ws.on("open", () => {
      ws.send(JSON.stringify({
        ver: "2", svcid: "game", cid: info.chatChannelId, cmd: CMD.CONNECT, tid: 1,
        bdy: { uid: null, devType: 2001, accTkn: info.accessToken, auth: "READ" },
      }));
    });
    ws.on("message", (raw) => {
      if (gen !== this.gen) { try { ws.close(); } catch { /* 이미 닫힘 */ } return; }
      let d: { cmd?: number; bdy?: unknown };
      try { d = JSON.parse(String(raw)); } catch { return; }
      // PING 에 답하지 않으면 서버가 끊는다.
      if (d.cmd === CMD.PING) { try { ws.send(JSON.stringify({ ver: "2", cmd: CMD.PONG })); } catch { /* 곧 재연결 */ } return; }
      if (d.cmd !== CMD.CHAT && d.cmd !== CMD.DONATION) return;
      const list = Array.isArray(d.bdy) ? (d.bdy as ChatBody[]) : [];
      for (const m of list) {
        const e = chzzkToEvent(m, d.cmd === CMD.DONATION);
        if (e) this.emit(e);
      }
    });
    ws.on("close", () => {
      if (this.ws !== ws) return;   // 이미 대체된 옛 소켓 — 재시도를 걸면 안 된다
      this.ws = null;
      if (!this.closing) this.scheduleRetry();
    });
    ws.on("error", (err) => {
      console.warn("[chzzk-live] 오류:", String(err).slice(0, 120));
      try { ws.close(); } catch { /* 이미 닫힘 */ }
    });
    return true;
  }

  private scheduleRetry(): void {
    if (this.retry || this.closing) return;
    // 방송 시작을 기다리는 경우가 많아 넉넉히 둔다. 공개 API 라 쿼터 걱정은 없다.
    const gen = this.gen;
    this.retry = setTimeout(() => { this.retry = null; if (gen === this.gen) void this.open(); }, 15000);
  }

  disconnect(): void {
    this.closing = true;
    this.gen++;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    this.channel = null;
  }
}

export const chzzkLiveService = new ChzzkLiveService();
