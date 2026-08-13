// 트위치 채팅 어댑터 — 통합 채팅용 보조 소스. yukke 전용.
//
// 트위치 IRC 는 익명(justinfan)으로 붙을 수 있어 로그인·API 키·서명이 전부 필요 없다.
// 유튜브 어댑터와 마찬가지로 TikkeEvent 로 바꿔 같은 파이프라인에 넣는다.
import { randomUUID } from "crypto";
import WebSocket from "ws";
import type { TikkeEvent } from "@tikke/shared";

const IRC_URL = "wss://irc-ws.chat.twitch.tv:443";

export type TwitchSink = (event: TikkeEvent) => void;

/** IRC 태그 문자열(`a=1;b=2`)을 객체로. 값이 없으면 빈 문자열. */
export function parseTags(raw: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const kv of raw.split(";")) {
    if (!kv) continue;
    const i = kv.indexOf("=");
    const k = i < 0 ? kv : kv.slice(0, i);
    // IRC 태그는 공백·세미콜론을 이스케이프한다. 안 풀면 닉네임에 \s 가 그대로 남는다.
    out[k] = (i < 0 ? "" : kv.slice(i + 1))
      .replace(/\\s/g, " ").replace(/\\:/g, ";").replace(/\\\\/g, "\\").replace(/\\r|\\n/g, "");
  }
  return out;
}

/** PRIVMSG 한 줄을 TikkeEvent 로. 채팅이 아니면 null. */
export function lineToEvent(line: string): TikkeEvent | null {
  const m = /^(?:@(\S+) )?:(\w+)!\S+ PRIVMSG #(\S+) :(.*)$/.exec(line);
  if (!m) return null;
  const tags = parseTags(m[1] ?? "");
  const nickname = tags["display-name"] || m[2];
  const base = {
    id: tags.id || randomUUID(),
    timestamp: Date.now(),
    user: {
      userId: tags["user-id"] || m[2],
      uniqueId: m[2],
      nickname,
      profilePictureUrl: undefined,
    },
    raw: { platform: "twitch", line },
  };

  // 비트(응원)는 후원으로 넘긴다 — 1비트 ≈ 1센트라 원화 근사로 환산한다.
  const bits = Number(tags.bits || 0);
  if (bits > 0) {
    return {
      ...base, type: "gift",
      giftName: "비트",
      diamondCount: Math.round(bits * 14),   // 1비트 ≒ 0.01 USD ≒ 14원
      repeatCount: 1, isStreakEnd: true,
      message: m[4],
      ytAmountRaw: `${bits} bits`,
      ytPlatform: "twitch",
    } as unknown as TikkeEvent;
  }
  return { ...base, type: "chat", message: m[4], ytPlatform: "twitch" } as unknown as TikkeEvent;
}

class TwitchLiveService {
  private ws: WebSocket | null = null;
  private channel: string | null = null;
  private sinks = new Set<TwitchSink>();
  private retry: NodeJS.Timeout | null = null;
  private closing = false;

  onEvent(h: TwitchSink): () => void { this.sinks.add(h); return () => this.sinks.delete(h); }
  getChannel(): string | null { return this.channel; }
  private emit(e: TikkeEvent): void { for (const h of this.sinks) { try { h(e); } catch { /* 구독자 예외는 삼킨다 */ } } }

  connect(channel: string): void {
    const ch = channel.trim().replace(/^#/, "").replace(/^https?:\/\/(www\.)?twitch\.tv\//i, "").split("/")[0].toLowerCase();
    if (!ch) return;
    this.disconnect();
    this.closing = false;
    this.channel = ch;
    this.open();
  }

  private open(): void {
    const ch = this.channel;
    if (!ch) return;
    let ws: WebSocket;
    try { ws = new WebSocket(IRC_URL); } catch { this.scheduleRetry(); return; }
    this.ws = ws;

    ws.on("open", () => {
      ws.send("CAP REQ :twitch.tv/tags twitch.tv/commands");
      // 익명 접속 — 로그인 없이 읽기만 한다.
      ws.send(`NICK justinfan${Math.floor(Math.random() * 90000 + 10000)}`);
      ws.send(`JOIN #${ch}`);
    });
    ws.on("message", (raw) => {
      for (const line of String(raw).split("\r\n")) {
        if (!line) continue;
        // PING 에 답하지 않으면 서버가 끊는다.
        if (line.startsWith("PING")) { try { ws.send("PONG :tmi.twitch.tv"); } catch { /* 곧 재연결 */ } continue; }
        const e = lineToEvent(line);
        if (e) this.emit(e);
      }
    });
    ws.on("close", () => { this.ws = null; if (!this.closing) this.scheduleRetry(); });
    ws.on("error", (err) => {
      console.warn("[twitch-live] 오류:", String(err).slice(0, 120));
      try { ws.close(); } catch { /* 이미 닫힘 */ }
    });
  }

  private scheduleRetry(): void {
    if (this.retry || this.closing) return;
    this.retry = setTimeout(() => { this.retry = null; this.open(); }, 5000);
  }

  disconnect(): void {
    this.closing = true;
    if (this.retry) { clearTimeout(this.retry); this.retry = null; }
    if (this.ws) { try { this.ws.close(); } catch { /* 이미 닫힘 */ } this.ws = null; }
    this.channel = null;
  }
}

export const twitchLiveService = new TwitchLiveService();
