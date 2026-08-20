// 시청자 선물 롤업 수집 — 일별/선물별/닉네임 이력을 가산 upsert (원본 이벤트는 저장하지 않음)
import { net } from "electron";
import { getSupabaseClient } from "./supabase";

const TIKKE_SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const TIKKE_SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

interface RollupItem {
  unique_id: string;
  gift_id: number;
  gift_name?: string;
  cnt: number;
  coin: number;
  nickname?: string;
}

// 한 번에 보내는 항목 수 상한. RPC 쪽도 500에서 통째로 거부하므로 그 아래로 끊는다.
const MAX_BATCH = 400;
const FLUSH_MS = 5_000;

const pending = new Map<string, RollupItem>();
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let _broadcasterId = "";

export function setBroadcasterId(id: string): void {
  _broadcasterId = id.toLowerCase().trim();
}

export function recordGift(
  uniqueId: string,
  giftId: number,
  giftName: string,
  count: number,
  coin: number,
  nickname?: string,
): void {
  if (!uniqueId || !_broadcasterId) return;
  if (count <= 0 && coin <= 0) return;

  const key = `${uniqueId}\u0000${giftId}`;
  const cur = pending.get(key);
  if (cur) {
    cur.cnt += count;
    cur.coin += coin;
    if (giftName) cur.gift_name = giftName;
    if (nickname) cur.nickname = nickname;
  } else {
    pending.set(key, {
      unique_id: uniqueId,
      gift_id: giftId,
      gift_name: giftName || undefined,
      cnt: count,
      coin,
      nickname: nickname || undefined,
    });
  }
  scheduleFlush();
}

function scheduleFlush(): void {
  if (flushTimer) return;
  flushTimer = setTimeout(() => {
    flushTimer = null;
    void flush();
  }, FLUSH_MS);
}

// 로그인한 사용자 토큰으로만 보낸다.
// 예전엔 세션이 없으면 anon 키로 폴백했다. anon 키는 설치본에 들어 있어 사실상 공개값이라,
// 누구나 남의 집계를 올릴 수 있었다. DB 에서도 anon 실행 권한을 회수했다.
// 토큰이 없으면 보내지 않고 큐에 남겨 둔다 — 로그인되면 그때 올라간다.
async function accessToken(): Promise<string | null> {
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    return data.session?.access_token ?? null;
  } catch {
    return null;
  }
}

async function flush(): Promise<void> {
  if (pending.size === 0 || !_broadcasterId) return;

  // 로그인 전에는 보내지 않는다. 큐는 그대로 두고 다음 기회에 올린다.
  const token = await accessToken();
  if (!token) { scheduleFlush(); return; }

  const batch = Array.from(pending.values()).slice(0, MAX_BATCH);
  for (const it of batch) pending.delete(`${it.unique_id}\u0000${it.gift_id}`);

  try {
    const res = await net.fetch(`${TIKKE_SB_URL}/rest/v1/rpc/fn_viewer_rollup_bump`, {
      method: "POST",
      headers: {
        apikey: TIKKE_SB_KEY,
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ p_broadcaster: _broadcasterId, p_items: batch }),
    });
    if (!res.ok) {
      console.error("[viewer-rollup] bump 실패:", res.status, await res.text());
      requeue(batch);
    }
  } catch (err) {
    console.error("[viewer-rollup] flush error:", err);
    requeue(batch);
  }

  // 상한에 걸려 남은 항목이 있으면 이어서 보낸다
  if (pending.size > 0) scheduleFlush();
}

// 실패분은 되돌린다 — 그냥 버리면 방송 중 네트워크가 잠깐 끊길 때마다 그 구간 후원이 통째로 빠진다
function requeue(batch: RollupItem[]): void {
  for (const it of batch) {
    const key = `${it.unique_id}\u0000${it.gift_id}`;
    const cur = pending.get(key);
    if (!cur) {
      pending.set(key, it);
      continue;
    }
    cur.cnt += it.cnt;
    cur.coin += it.coin;
    cur.gift_name = cur.gift_name ?? it.gift_name;
    cur.nickname = cur.nickname ?? it.nickname;
  }
  scheduleFlush();
}

// 연결이 끊길 때 남은 증분을 먼저 보낸다
export function resetSession(): void {
  if (flushTimer) {
    clearTimeout(flushTimer);
    flushTimer = null;
  }
  void flush();
}
