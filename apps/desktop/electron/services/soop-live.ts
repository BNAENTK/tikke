// SOOP(구 아프리카TV) 채팅 어댑터 — 통합 채팅용 보조 소스. yukke 전용.
//
// 문서가 없어 실측으로 맞춘 프로토콜이다.
//   1) player_live_api.php 로 채팅 서버 주소(CHDOMAIN/CHPT)와 방 번호(CHATNO)를 받고
//   2) wss://{CHDOMAIN}:{CHPT+1}/Websocket/{bid} 에 서브프로토콜 "chat" 으로 붙은 뒤
//   3) 0001(로그인) → 0002(입장) 순으로 보낸다.
//
// 패킷 = ESC(\x1b\t) + 명령 4자리 + 본문 바이트수 6자리 + "00" + 본문.
// 본문은 \x0c 로 감싸고 필드도 \x0c 로 나눈다. 길이는 **바이트 수**다(한글이 섞이면 글자 수와 다르다).
import { randomUUID } from "crypto";
import WebSocket from "ws";
import type { TikkeEvent } from "@tikke/shared";

const ESC = "\x1b\t";
const F = "\x0c";
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

// 실측으로 확인한 명령 번호. 0004/0127 은 초당 여러 번 오는 잡음이라 버린다.
// 핑은 안 보낸다 — 240초 관찰 동안 핑 없이 연결이 유지됐고, 형식이 확인 안 된 패킷을
// 보냈다가 거부당하면 재연결 루프에 가려져 "가끔 끊기는" 증상이 된다.
const CMD = { LOGIN: "0001", JOIN: "0002", CHAT: "0005", BALLOON: "0018", ADBALLOON: "0087" } as const;

export type SoopSink = (event: TikkeEvent) => void;

/** 패킷 한 개를 만든다. 길이는 본문 바이트 수. */
export function pack(cmd: string, fields: string[]): Buffer {
  const body = F + fields.join(F) + F;
  const len = String(Buffer.byteLength(body, "utf8")).padStart(6, "0");
  return Buffer.from(ESC + cmd.padStart(4, "0") + len + "00" + body, "utf8");
}

/** 받은 프레임에서 명령 번호와 필드 배열을 뽑는다. */
export function unpack(raw: string): { cmd: string; fields: string[] } {
  return { cmd: raw.slice(2, 6), fields: raw.slice(14).split(F) };
}

/**
 * 채팅 패킷(0005) → TikkeEvent.
 * 필드 배치(실측): 1=메시지, 2=아이디, 6=닉네임. 나머지는 색/등급이라 안 쓴다.
 */
export function chatToEvent(fields: string[]): TikkeEvent | null {
  const message = fields[1] ?? "";
  const userId = fields[2] ?? "";
  const nickname = fields[6] || userId || "익명";
  // 운영 메시지(아이디 없음)와 빈 줄은 버린다.
  if (!message.trim() || !userId) return null;
  return {
    id: randomUUID(), type: "chat", timestamp: Date.now(),
    user: { userId, uniqueId: userId, nickname, profilePictureUrl: undefined },
    message,
    ytPlatform: "soop",
    raw: { platform: "soop" },
  } as unknown as TikkeEvent;
}

function giftEvent(userId: string, nickname: string, name: string, count: number): TikkeEvent | null {
  if (!userId || !Number.isFinite(count) || count <= 0) return null;
  return {
    id: randomUUID(), type: "gift", timestamp: Date.now(),
    user: { userId, uniqueId: userId, nickname: nickname || userId, profilePictureUrl: undefined },
    giftName: name,
    diamondCount: count * 100,     // 별풍선·애드벌룬 모두 1개 = 100원
    repeatCount: count, isStreakEnd: true,
    message: "",
    ytAmountRaw: `${name} ${count}개`,
    ytPlatform: "soop",
    raw: { platform: "soop" },
  } as unknown as TikkeEvent;
}

/**
 * 별풍선 패킷(0018) → TikkeEvent(gift).
 * 필드 배치(실측): 1=BJ 아이디, 2=후원자 아이디, 3=후원자 닉네임, 4=개수.
 * 1번이 BJ 라 후원자로 착각하면 안 된다.
 */
export function balloonToEvent(fields: string[]): TikkeEvent | null {
  return giftEvent(fields[2] ?? "", fields[3] ?? "", "별풍선", Number(fields[4]));
}

/**
 * 애드벌룬 패킷(0087) → TikkeEvent(gift).
 * 필드 배치(실측): 2=BJ, 3=후원자 아이디, 4=닉네임, 5="애드벌룬 N개 선물!".
 * 개수 칸이 따로 있지만 자리 확신이 낮아 문구에서 뽑는다 — 표본이 한 건뿐이라 문구가 더 안전하다.
 */
export function adBalloonToEvent(fields: string[]): TikkeEvent | null {
  const n = /(\d+)\s*개/.exec(fields[5] ?? "")?.[1];
  return giftEvent(fields[3] ?? "", fields[4] ?? "", "애드벌룬", Number(n));
}

interface Channel { domain: string; port: number; chatNo: string; }

/** BJ 아이디로 지금 방송의 채팅 서버를 찾는다. 방송 중이 아니면 null. */
export async function resolveSoop(input: string): Promise<Channel | null> {
  const bid = input.trim().replace(/^https?:\/\/(play|ch)\.sooplive\.co\.kr\//i, "").split(/[/?]/)[0].toLowerCase();
  if (!/^[a-z0-9_-]{3,20}$/.test(bid)) return null;
  try {
    const body = new URLSearchParams({
      bid, type: "live", player_type: "html5", mode: "landing", from_api: "0", stream_type: "common",
    });
    const r = await fetch(`https://live.sooplive.co.kr/afreeca/player_live_api.php?bjid=${bid}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        "User-Agent": UA,
        Origin: "https://play.sooplive.co.kr",
        Referer: `https://play.sooplive.co.kr/${bid}`,
      },
      body,
    });
    if (!r.ok) return null;
    const j = (await r.json()) as { CHANNEL?: { RESULT?: number; CHDOMAIN?: string; CHPT?: string; CHATNO?: string } };
    const c = j.CHANNEL;
    if (!c || c.RESULT !== 1 || !c.CHDOMAIN || !c.CHPT || !c.CHATNO) return null;
    // 채팅 포트는 응답에 온 값 +1 이다(응답 값은 평문 포트).
    return { domain: c.CHDOMAIN, port: Number(c.CHPT) + 1, chatNo: c.CHATNO };
  } catch { return null; }
}

class SoopLiveService {
  private ws: WebSocket | null = null;
  private bid: string | null = null;
  private sinks = new Set<SoopSink>();
  private retry: NodeJS.Timeout | null = null;
  private closing = false;
  // 연결 세대. open() 이 await 중일 때 disconnect/connect 가 끼어들면
  // 뒤늦게 깨어난 open() 이 WS 를 또 만들어 이벤트가 두 번 들어온다(선물 이중 집계).
  private gen = 0;

  onEvent(h: SoopSink): () => void { this.sinks.add(h); return () => this.sinks.delete(h); }
  getChannel(): string | null { return this.bid; }
  private emit(e: TikkeEvent): void { for (const h of this.sinks) { try { h(e); } catch { /* 구독자 예외는 삼킨다 */ } } }

  async connect(input: string): Promise<boolean> {
    this.disconnect();
    this.closing = false;
    this.gen++;
    this.bid = input.trim().replace(/^https?:\/\/(play|ch)\.sooplive\.co\.kr\//i, "").split(/[/?]/)[0].toLowerCase();
    return this.open();
  }

  private async open(): Promise<boolean> {
    if (!this.bid) return false;
    const gen = this.gen;
    const ch = await resolveSoop(this.bid);
    // 기다리는 사이 끊겼거나 다른 채널로 다시 연결됐다 — 이 open 은 버린다.
    if (gen !== this.gen) return false;
    if (!ch) { this.scheduleRetry(); return false; }

    // 이전 소켓이 남아 있으면 먼저 닫는다 — 둘이 같이 살면 이벤트가 두 번 들어온다.
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    let ws: WebSocket;
    try {
      ws = new WebSocket(`wss://${ch.domain}:${ch.port}/Websocket/${this.bid}`, ["chat"], {
        headers: { Origin: "https://play.sooplive.co.kr", "User-Agent": UA },
      });
    } catch { this.scheduleRetry(); return false; }
    this.ws = ws;

    ws.on("open", () => {
      // 세 번째 필드 "16" 이 빠지거나 앞 빈 필드가 하나만이면 서버가 패킷을 거부한다.
      try { ws.send(pack(CMD.LOGIN, ["", "", "16"])); } catch { /* 곧 재연결 */ }
    });
    ws.on("message", (raw) => {
      if (gen !== this.gen) { try { ws.close(); } catch { /* 이미 닫힘 */ } return; }
      const { cmd, fields } = unpack(String(raw));
      if (cmd === CMD.LOGIN) {
        try { ws.send(pack(CMD.JOIN, [ch.chatNo, "", "0", "", "", "", "", "", "", "", ""])); } catch { /* 곧 재연결 */ }
        return;
      }
      if (cmd === CMD.CHAT) { const e = chatToEvent(fields); if (e) this.emit(e); return; }
      if (cmd === CMD.BALLOON) { const e = balloonToEvent(fields); if (e) this.emit(e); return; }
      if (cmd === CMD.ADBALLOON) { const e = adBalloonToEvent(fields); if (e) this.emit(e); }
    });
    ws.on("close", () => {
      if (this.ws !== ws) return;   // 이미 대체된 옛 소켓 — 재시도를 걸면 안 된다
      this.ws = null;
      if (!this.closing) this.scheduleRetry();
    });
    ws.on("error", (err) => {
      console.warn("[soop-live] 오류:", String(err).slice(0, 120));
      try { ws.close(); } catch { /* 이미 닫힘 */ }
    });

    return true;
  }

  private scheduleRetry(): void {
    if (this.retry || this.closing) return;
    const gen = this.gen;
    this.retry = setTimeout(() => { this.retry = null; if (gen === this.gen) void this.open(); }, 15000);
  }

  disconnect(): void {
    this.closing = true;
    this.gen++;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    this.bid = null;
  }
}

export const soopLiveService = new SoopLiveService();
