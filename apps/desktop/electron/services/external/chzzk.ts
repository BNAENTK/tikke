// 치지직 채팅·후원 어댑터. 로그인·API 키 없이 익명 READ 로 붙는다.
//
// 순서: live-detail 로 채팅 채널 id → access-token → WebSocket.
// 유케 services/chzzk.ts(1.8.803 기준)에서 옮겼다. 시청자수 조회는 tikke 에 받는 곳이 없어 뺐다.
// 사용자 id 에 cz: 를 붙인다 — TikTok uniqueId 와 섞이지 않게(유튜브 yt:, 펀네이션 fn: 과 같은 규칙).
import { randomUUID } from "crypto";
import WebSocket from "ws";
import { LiveSource } from "./live-source";
import { fail } from "./connect-fail";
import type { ExtEvent } from "./types";
import { nodeFetch } from "./node-fetch";

const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";
const WS_URL = "wss://kr-ss1.chat.naver.com/chat";

// 관찰된 명령 번호. 문서가 없어 값 그대로 쓴다.
const CMD = { PING: 0, PONG: 10000, CONNECT: 100, CHAT: 93101, DONATION: 93102 } as const;

interface ChatBody {
  uid?: string; msg?: string; profile?: string; extras?: string; msgTime?: number;
}

/** 치지직 메시지 한 건 → ExtEvent. 후원이면 donation, 아니면 chat. */
export function chzzkToEvent(m: ChatBody, isDonation: boolean): ExtEvent | null {
  if (!m || typeof m !== "object") return null;   // 묶음에 null 이 섞여 와도 터지지 않게(출시 전 점검 2026-10-06)
  let profile: { nickname?: string; userIdHash?: string; profileImageUrl?: string } = {};
  let extras: { payAmount?: number } = {};
  // profile/extras 는 JSON **문자열**로 온다. 익명 후원은 profile 이 null 이라 파싱이 실패한다.
  try { profile = JSON.parse(m.profile || "{}") ?? {}; } catch { /* 익명 */ }
  try { extras = JSON.parse(m.extras || "{}") ?? {}; } catch { /* 없음 */ }

  const text = String(m.msg ?? "");
  const base = {
    id: randomUUID(),
    source: "chzzk" as const,
    timestamp: m.msgTime || Date.now(),
    user: {
      // 익명 후원은 uid·profile 이 둘 다 없다. 빈 값이면 순위 집계 키가 undefined 가 된다.
      id: `cz:${m.uid || profile.userIdHash || "anon"}`,
      nickname: profile.nickname || "익명",
      avatarUrl: profile.profileImageUrl,
    },
  };

  const pay = Number(extras.payAmount ?? 0);
  if (isDonation && pay > 0) {
    return {
      ...base, type: "donation",
      amount: pay, unit: "krw",          // 치즈는 원화와 1:1
      raw: `${pay.toLocaleString()}원`,
      kind: "치즈",
      message: text || undefined,
    };
  }
  if (!text.trim()) return null;
  return { ...base, type: "chat", message: text };
}

async function getJson(url: string, diag?: string[]): Promise<Record<string, unknown> | null> {
  try {
    const r = await nodeFetch(url, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) { diag?.push(`HTTP ${r.status}`); return null; }
    return (await r.json()) as Record<string, unknown>;
  } catch (e) {
    diag?.push(`통신 실패(${(e as Error)?.message ?? "알 수 없음"})`);
    return null;
  }
}

/** 채널 주소나 id 32자에서 채널 id 만 뽑는다. */
export function normalizeChzzk(input: string): string {
  return input.trim().replace(/^https?:\/\/chzzk\.naver\.com\/(live\/)?/i, "").split(/[/?]/)[0];
}

/**
 * 채널 id 로 지금 방송의 채팅 채널 id 와 접속 토큰을 얻는다. 방송 중이 아니면 null.
 * 왜 실패했는지는 `diag` 에 남긴다 — 설치본에서는 이 값이 유일한 단서다.
 */
export async function resolveChzzk(
  input: string,
  diag?: string[],
): Promise<{ chatChannelId: string; accessToken: string; channelName?: string } | null> {
  const id = normalizeChzzk(input);
  if (!/^[0-9a-f]{32}$/i.test(id)) { diag?.push("채널 id 형식 아님"); return null; }

  const detail = await getJson(`https://api.chzzk.naver.com/service/v2/channels/${id}/live-detail`, diag);
  const content = detail?.content as {
    chatChannelId?: string; status?: string;
    // 콘솔에 보여 줄 채널 이름(K 2026-09-21) — 채널 id 는 32자리 해시라 사람이 못 알아본다.
    channel?: { channelName?: string };
  } | undefined;
  if (!detail) { diag?.push("방송정보=응답 없음"); return null; }
  if (!content) { diag?.push("방송정보=채널 없음"); return null; }
  if (content.status !== "OPEN") { diag?.push(`방송정보=status ${content.status ?? "없음"}(방송 중 아님)`); return null; }
  if (!content.chatChannelId) { diag?.push("방송정보=채팅 채널 없음"); return null; }

  const tok = await getJson(
    `https://comm-api.game.naver.com/nng_main/v1/chats/access-token?channelId=${content.chatChannelId}&chatType=STREAMING`,
    diag,
  );
  const accessToken = (tok?.content as { accessToken?: string } | undefined)?.accessToken;
  if (!accessToken) { diag?.push("접속토큰=못 받음"); return null; }
  return { chatChannelId: content.chatChannelId, accessToken, channelName: String(content.channel?.channelName ?? "").trim() || undefined };
}

class ChzzkService extends LiveSource {
  private ws: WebSocket | null = null;
  private retry: NodeJS.Timeout | null = null;
  private closing = false;
  /** 마지막 조회의 단계별 결과. 실패 문구에 붙여 화면까지 보낸다. */
  private lastLookup: string[] = [];
  // 연결 세대. open() 이 await 중일 때 disconnect/connect 가 끼어들면
  // 뒤늦게 깨어난 open() 이 WS 를 또 만들어 이벤트가 두 번 들어온다(후원 이중 집계).
  private gen = 0;
  /** 조용한 연결 감시(K 2026-10-10) — 소리 없이 끊긴 소켓을 알아보고 바로 다시 붙는다. */
  private guard: { touch(): void; stop(): void } | null = null;
  /** 서버가 주기적으로 PING 을 보낸다(답하지 않으면 끊는다) — 조용한 방송에서도 프레임이 흐르니 90초 무소식이면 죽은 소켓이다.
   *  우리 쪽에서 PING 을 먼저 보내지는 않는다 — 형식이 확인 안 된 패킷이 거절되면 재연결 고리가 된다. */
  static SILENT_MS = 90_000;
  private stopGuard(): void { this.guard?.stop(); this.guard = null; }

  async connect(input: string): Promise<void> {
    // 앞 연결을 닫는 사이(disconnect 가 gen 을 하나 올린다)에 또 끄거나 다시 연결하면 이 연결은 버린다 —
    // 안 거르면 끈 뒤에 뒤늦게 붙어 유령 연결이 됐다(리뷰 2026-11-27).
    const before = this.gen;
    await this.disconnect();
    if (this.gen !== before + 1) return;
    this.closing = false;
    this.gen++;
    const id = normalizeChzzk(input);
    if (!/^[0-9a-f]{32}$/i.test(id)) {
      const why = fail("CZ-100", "치지직 채널 주소나 32자리 채널 id 를 넣으세요.", [`입력 "${input}"`]);
      this.setStatus("error", why);
      throw new Error(why);
    }
    this.connectedId = id;
    this.setStatus("connecting");
    const gen = this.gen;
    const ok = await this.open();
    // 조회 중에 끄거나 다른 채널로 다시 연결했다 — 이 연결은 버려진 것이라 오류로 남기지 않는다(리뷰 2026-11-27).
    // 안 거르면 끈 카드에 "방송 중이 아니거나…" 오류가 남았다.
    if (gen !== this.gen) return;
    if (!ok) {
      const why = fail("CZ-410", "방송 중이 아니거나 채널을 찾을 수 없습니다.", [`채널 ${id}`, ...this.lastLookup]);
      this.setStatus("error", why);
      throw new Error(why);
    }
  }

  private async open(): Promise<boolean> {
    const channel = this.connectedId;
    if (!channel) return false;
    const gen = this.gen;
    this.lastLookup = [];
    const info = await resolveChzzk(channel, this.lastLookup);
    // 기다리는 사이 끊겼거나 다른 채널로 다시 연결됐다 — 이 open 은 버린다.
    if (gen !== this.gen) return false;
    if (!info) { this.scheduleRetry(); return false; }
    // 콘솔에는 채널 이름을 보여 준다(K 2026-09-21) — 32자리 채널 id 는 사람이 못 알아본다.
    this.connectedName = info.channelName ?? this.connectedName;

    // 이전 소켓이 남아 있으면 먼저 닫는다 — 둘이 같이 살면 이벤트가 두 번 들어온다.
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    let ws: WebSocket;
    try {
      ws = new WebSocket(WS_URL, { headers: { Origin: "https://chzzk.naver.com", "User-Agent": UA } });
    } catch { this.scheduleRetry(); return false; }
    this.ws = ws;
    this.stopGuard();
    const guard = this.silenceGuard(ChzzkService.SILENT_MS, (q) => {
      if (this.ws !== ws || gen !== this.gen || this.closing) return;
      this.log(`채팅 연결이 ${Math.round(q / 1000)}초 동안 아무것도 안 와서(소리 없이 끊김) 바로 다시 붙습니다.`);
      this.ws = null;
      try { ws.terminate(); } catch { /* 이미 닫힘 */ }
      this.setStatus("connecting");
      void this.open();
    });
    this.guard = guard;

    ws.on("open", () => {
      ws.send(JSON.stringify({
        ver: "2", svcid: "game", cid: info.chatChannelId, cmd: CMD.CONNECT, tid: 1,
        bdy: { uid: null, devType: 2001, accTkn: info.accessToken, auth: "READ" },
      }));
      this.setStatus("connected");
    });
    ws.on("message", (raw) => {
      if (gen !== this.gen) { try { ws.close(); } catch { /* 이미 닫힘 */ } return; }
      guard.touch();
      let d: { cmd?: number; bdy?: unknown };
      try { d = JSON.parse(String(raw)); } catch { return; }
      // PING 에 답하지 않으면 서버가 끊는다.
      if (d.cmd === CMD.PING) { try { ws.send(JSON.stringify({ ver: "2", cmd: CMD.PONG })); } catch { /* 곧 재연결 */ } return; }
      if (d.cmd !== CMD.CHAT && d.cmd !== CMD.DONATION) return;
      const list = Array.isArray(d.bdy) ? (d.bdy as ChatBody[]) : [];
      for (const m of list) {
        // 이상한 한 건(null 등)이 묶음 뒤쪽 후원까지 날리지 않게 한 건씩 막는다(출시 전 점검 2026-10-06).
        if (!m || typeof m !== "object") continue;
        let e: ExtEvent | null = null;
        try { e = chzzkToEvent(m, d.cmd === CMD.DONATION); } catch (err) { console.warn("[chzzk] 메시지 한 건을 못 읽어 건너뜀:", String(err).slice(0, 120)); }
        if (e) this.emit(e);
      }
    });
    ws.on("close", () => {
      guard.stop();
      if (this.ws !== ws) return;   // 이미 대체된 옛 소켓 — 재시도를 걸면 안 된다
      this.ws = null;
      if (!this.closing) { this.setStatus("connecting"); this.scheduleRetry(); }
    });
    ws.on("error", (err) => {
      console.warn("[chzzk] 오류:", String(err).slice(0, 120));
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

  async disconnect(): Promise<void> {
    this.closing = true;
    this.gen++;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    this.stopGuard();
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    this.connectedId = null;
    this.connectedName = null;
    if (this.status !== "idle") this.setStatus("disconnected");
  }
}

export const chzzkService = new ChzzkService();
