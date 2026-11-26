// 유케 웹 후원자 집계로 틱톡 선물을 보낸다 (2026-11-26).
// 티케는 자체 서명이라 연결 한도가 없고, 방송인마다 본인 방 선물이 들어온다. 이 선물을 유케 후원자 랭킹
// (40레벨 이상 영구 보관·급상승)에 합친다. 받는 쪽은 Supabase RPC yukke_web_ingest_tikke_gifts 다.
//  - 토큰은 CRM 과 같은 "이 방송의 소유자로 확인된 로그인 토큰"만 쓴다. 로그인 안 했거나 남의 방송이면 보내지 않는다.
//  - 5초마다 최대 100건씩 묶어 보낸다. 실패하면 다음 주기에 다시 보낸다(메모리만, 앱을 끄면 남은 건 버린다).
//  - 같은 방에 유케 PC 수집기도 붙어 있으면 같은 msgId 가 간다. 서버 기본키로 한 번만 저장된다.
import { net } from "electron";
import { crmBroadcasterId, crmOwnerToken, crmSupabaseUrl, crmSupabaseAnonKey } from "./crm-collector";

export interface RelayGift {
  /** 선물 메시지 msgId (streak 끝 메시지) — 유케 수집기와 같은 값이라 중복이 걸러진다 */
  eventId: string;
  donorId: string;
  donorHandle?: string;
  donorName?: string;
  /** 후원자 프로필 사진(https) */
  donorAvatar?: string;
  /** diamondCount × repeatCount */
  amount: number;
  /** 후원 레벨(배지 badgeScene 8). 모르면 비운다 — 0 으로 보내지 않는다 */
  donorLevel?: number;
}

const MAX_QUEUE = 2000;
const BATCH = 100;
const queue: Array<RelayGift & { occurredAt: number; broadcaster: string }> = [];
let timer: ReturnType<typeof setInterval> | null = null;
let sending = false;
let lastError = "";

export function relayGift(gift: RelayGift): void {
  const broadcaster = crmBroadcasterId();
  if (!broadcaster || !/^\d{1,30}$/.test(gift.eventId) || !/^\d{1,30}$/.test(gift.donorId)) return;
  const amount = Math.round(gift.amount);
  if (!(amount >= 1 && amount <= 10_000_000)) return;
  queue.push({ ...gift, amount, occurredAt: Date.now(), broadcaster });
  // 오래 못 보내면 오래된 것부터 버린다 — 서버도 하루 지난 선물은 받지 않는다.
  if (queue.length > MAX_QUEUE) queue.splice(0, queue.length - MAX_QUEUE);
  if (!timer) timer = setInterval(() => void flush(), 5000);
}

async function flush(): Promise<void> {
  if (sending || !queue.length) return;
  sending = true;
  try {
    const token = await crmOwnerToken();
    // 소유 확인이 안 되면 보낼 수 없다. 방송이 바뀌었을 수 있으니 지금 방송 것만 남긴다.
    const current = crmBroadcasterId();
    for (let i = queue.length - 1; i >= 0; i--) if (queue[i].broadcaster !== current) queue.splice(i, 1);
    if (!token) return;
    while (queue.length) {
      const batch = queue.slice(0, BATCH);
      const res = await net.fetch(`${crmSupabaseUrl}/rest/v1/rpc/yukke_web_ingest_tikke_gifts`, {
        method: "POST",
        headers: { apikey: crmSupabaseAnonKey, Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          p_broadcaster: current,
          p_events: batch.map((g) => ({
            eventId: g.eventId,
            donorId: g.donorId,
            donorHandle: g.donorHandle,
            donorName: g.donorName?.slice(0, 100),
            donorAvatar: g.donorAvatar,
            amount: String(g.amount),
            occurredAt: String(g.occurredAt),
            donorLevel: g.donorLevel ? String(g.donorLevel) : undefined,
          })),
        }),
      });
      if (!res.ok) {
        const why = `HTTP ${res.status}`;
        if (why !== lastError) console.warn("[yukke-relay] 후원자 집계 전송 실패, 다음 주기에 재시도:", why);
        lastError = why;
        // 400(형식·소유 거부)은 다시 보내도 같다 — 그 묶음은 버린다.
        if (res.status === 400) queue.splice(0, batch.length);
        return;
      }
      lastError = "";
      queue.splice(0, batch.length);
    }
  } catch (err) {
    const why = String(err).slice(0, 120);
    if (why !== lastError) console.warn("[yukke-relay] 후원자 집계 전송 오류:", why);
    lastError = why;
  } finally {
    sending = false;
  }
}
