// 선물 이벤트 중복 제거 + 연타(streak) 차분 계산 — 몇 번 재생/집계할지 정한다

export interface GiftSeenState {
  repeat: number;
  ts: number;
}

export interface GiftEmitInput {
  msgId: string;
  userKey: string;
  groupId?: string;
  repeatCount: number;
}

export type GiftEmitDecision =
  | { skip: true; reason: string }
  | { skip: false; repeat: number };

/**
 * 선물 이벤트를 내보낼지, 몇 번으로 칠지 결정한다.
 *
 * - 같은 선물이 2~4회 도착하는 건(WebSocket + 폴링 동시 연결) msgId 로 막는다.
 * - 연타 중간 이벤트는 repeatCount 가 누적값이라 groupId 별 차분만 내보낸다.
 * - 연타가 아닌 단발 선물은 groupId 가 "0" 으로 고정돼 온다. 예전엔 이걸 그룹 키로 써서
 *   같은 유저가 60초 안에 보낸 두 번째 선물이 차분 0 이 되어 통째로 버려졌다.
 */
export function resolveGiftEmit(
  seen: Map<string, GiftSeenState>,
  input: GiftEmitInput,
  now: number,
  ttlMs: number
): GiftEmitDecision {
  for (const [k, v] of seen) {
    if (now - v.ts > ttlMs) seen.delete(k);
  }

  if (input.msgId) {
    const dupKey = `msg:${input.msgId}`;
    if (seen.has(dupKey)) return { skip: true, reason: `msgId=${input.msgId}` };
    seen.set(dupKey, { repeat: 0, ts: now });
  }

  const groupId = input.groupId && input.groupId !== "0" ? input.groupId : null;
  if (!groupId) return { skip: false, repeat: input.repeatCount };

  const streakKey = `streak:${input.userKey}:${groupId}`;
  const prev = seen.get(streakKey);
  // 역행/중복 이벤트에서는 누적값을 낮추지 않는다. 낮추면 다음 이벤트의 차분이 부풀어 중복 재생된다.
  const diff = prev ? input.repeatCount - prev.repeat : input.repeatCount;
  if (diff <= 0) return { skip: true, reason: `streak=${streakKey} repeat=${input.repeatCount} prev=${prev?.repeat}` };
  seen.set(streakKey, { repeat: input.repeatCount, ts: now });
  return { skip: false, repeat: diff };
}
