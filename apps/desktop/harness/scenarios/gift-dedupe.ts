// 선물 중복 제거/연타 차분 로직 검증 — 단발 선물 연속, 연타 누적, 중복 전달, 실제 로그 리플레이

import { readFileSync } from "fs";
import { resolve } from "path";
import { resolveGiftEmit, type GiftSeenState } from "../../electron/services/gift-dedupe";

const TTL = 60_000;
let failed = 0;

function check(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` — 기대 ${JSON.stringify(expected)} / 실제 ${JSON.stringify(actual)}`}`);
}

function emitCounts(
  events: { msgId: string; userKey: string; giftId?: number; groupId?: string; repeatCount: number; at: number }[]
): number[] {
  const seen = new Map<string, GiftSeenState>();
  const out: number[] = [];
  for (const e of events) {
    const d = resolveGiftEmit(seen, e, e.at, TTL);
    if (!d.skip) out.push(d.repeat);
  }
  return out;
}

// 1) 같은 유저가 단발 선물(groupId "0") 을 시간차로 두 번 — 둘 다 나와야 한다
check("단발 선물 2회 (예전 버그: 두 번째가 통째로 사라짐)", emitCounts([
  { msgId: "m1", userKey: "u1", groupId: "0", repeatCount: 1, at: 1000 },
  { msgId: "m2", userKey: "u1", groupId: "0", repeatCount: 1, at: 21000 },
]), [1, 1]);

// 2) 서로 다른 단발 선물이 연달아 (groupId 가 둘 다 "0")
check("다른 단발 선물 3연속", emitCounts([
  { msgId: "a", userKey: "u1", groupId: "0", repeatCount: 1, at: 0 },
  { msgId: "b", userKey: "u1", groupId: "0", repeatCount: 5, at: 3000 },
  { msgId: "c", userKey: "u1", groupId: "0", repeatCount: 1, at: 6000 },
]), [1, 5, 1]);

// 3) 연타 — repeatCount 누적값에서 차분만
check("연타 1,2,5 → 차분 1,1,3", emitCounts([
  { msgId: "s1", userKey: "u1", groupId: "g100", repeatCount: 1, at: 0 },
  { msgId: "s2", userKey: "u1", groupId: "g100", repeatCount: 2, at: 500 },
  { msgId: "s3", userKey: "u1", groupId: "g100", repeatCount: 5, at: 1200 },
]), [1, 1, 3]);

// 4) 같은 이벤트가 2회 도착 (WS + 폴링) — msgId 로 차단
check("동일 msgId 중복 전달", emitCounts([
  { msgId: "dup", userKey: "u1", groupId: "0", repeatCount: 1, at: 0 },
  { msgId: "dup", userKey: "u1", groupId: "0", repeatCount: 1, at: 200 },
]), [1]);

// 5) 연타 역행 이벤트가 와도 누적값이 낮아지면 안 된다
check("연타 1,3,2(역행),4 → 1,2,skip,1", emitCounts([
  { msgId: "r1", userKey: "u1", groupId: "g7", repeatCount: 1, at: 0 },
  { msgId: "r2", userKey: "u1", groupId: "g7", repeatCount: 3, at: 300 },
  { msgId: "r3", userKey: "u1", groupId: "g7", repeatCount: 2, at: 600 },
  { msgId: "r4", userKey: "u1", groupId: "g7", repeatCount: 4, at: 900 },
]), [1, 2, 1]);

// 6) 다른 유저의 같은 groupId 는 서로 간섭하지 않는다
check("유저별 분리", emitCounts([
  { msgId: "x1", userKey: "u1", groupId: "g9", repeatCount: 1, at: 0 },
  { msgId: "x2", userKey: "u2", groupId: "g9", repeatCount: 1, at: 100 },
]), [1, 1]);

// 7) msgId 가 protobuf 기본값 "0" 으로 오는 연결 — 서로 다른 선물이 다 살아야 한다
check("msgId=\"0\" 인 선물 3연속", emitCounts([
  { msgId: "0", userKey: "u1", giftId: 100, groupId: "0", repeatCount: 1, at: 0 },
  { msgId: "0", userKey: "u1", giftId: 200, groupId: "0", repeatCount: 1, at: 5000 },
  { msgId: "0", userKey: "u1", giftId: 300, groupId: "0", repeatCount: 1, at: 9000 },
]), [1, 1, 1]);

// 8) msgId 없음 + 같은 내용이 순식간에 두 번 = 이중 도착 → 한 번만
check("msgId 없는 이중 도착 (0.2초 간격)", emitCounts([
  { msgId: "", userKey: "u1", giftId: 100, groupId: "0", repeatCount: 1, at: 0 },
  { msgId: "", userKey: "u1", giftId: 100, groupId: "0", repeatCount: 1, at: 200 },
]), [1]);

// 9) msgId 없음 + 같은 선물을 시간차로 다시 보냄 → 둘 다 나온다
check("msgId 없는 재전송 (2초 간격)", emitCounts([
  { msgId: "", userKey: "u1", giftId: 100, groupId: "0", repeatCount: 1, at: 0 },
  { msgId: "", userKey: "u1", giftId: 100, groupId: "0", repeatCount: 1, at: 2000 },
]), [1, 1]);

// 10) dup: 키는 짧은 TTL 로 정리된다 — 60초 뒤에도 맵에 남지 않는다
{
  const seenMap = new Map<string, GiftSeenState>();
  resolveGiftEmit(seenMap, { msgId: "", userKey: "u1", giftId: 1, groupId: "0", repeatCount: 1 }, 0, TTL);
  resolveGiftEmit(seenMap, { msgId: "", userKey: "u2", giftId: 2, groupId: "0", repeatCount: 1 }, 30000, TTL);
  check("dup 키 조기 정리", [...seenMap.keys()].filter((k) => k.startsWith("dup:")).length, 1);
}

// 11) 실제 방송 로그 리플레이
const logPath = resolve(__dirname, "../mock-events/gift-log-replay.json");
const log = JSON.parse(readFileSync(logPath, "utf-8")) as {
  ts: number; msgId: string; userKey: string; groupId?: string; repeatCount: number; giftName?: string;
}[];
// 연타 그룹은 로그에 이미 차분 보정된 값(repeatCount=effective)이 저장돼 재투입 대상이 아니다.
// 이번 버그의 대상인 단발 선물(groupId "0")만 검사한다.
const single = log.filter((e) => !e.groupId || e.groupId === "0");
const seen = new Map<string, GiftSeenState>();
let emitted = 0;
const dropped: string[] = [];
for (const e of single) {
  const d = resolveGiftEmit(seen, e, e.ts, TTL);
  if (d.skip) dropped.push(`${e.giftName}(${d.reason})`); else emitted++;
}
console.log(`\n실제 로그 단발 ${single.length}건 → 통과 ${emitted} / 버림 ${dropped.length}`);
if (dropped.length) console.log("  버려진 것:", dropped.slice(0, 10).join(", "));
check("실제 로그 단발 선물 전량 통과", emitted, single.length);

console.log(failed ? `\n실패 ${failed}건` : "\n전부 통과");
process.exit(failed ? 1 : 0);
