// 퀴즈 단어 공급 — 서버에서 몇 개씩 받아 쓴다. 단어 목록은 앱에 두지 않는다.
// 앱에 실어 보내면 asar를 풀고 문자열 배열만 디코드해도 전량이 빠져나가기 때문이다.
import { getSetting } from "./settings";

const WORKER_BASE = "https://api.tikke.kr";
const BATCH = 5;              // 한 번에 받아둘 개수. 잠깐 끊겨도 라운드가 멈추지 않는다
const REFILL_AT = 2;          // 남은 게 이만큼 이하면 미리 채운다

let categoriesCache: string[] = [];
let categoriesAt = 0;
const buffers = new Map<string, string[]>();   // 카테고리별 선입 버퍼
const inflight = new Map<string, Promise<void>>();

/** 클라우드 오버레이 룸 키를 신원으로 쓴다 — 쿼터가 이 키에 기록된다. */
function roomKey(): string {
  return String(getSetting("cloudOverlayRoomKey") ?? "").trim();
}

async function get(path: string): Promise<Record<string, unknown> | null> {
  try {
    const res = await fetch(`${WORKER_BASE}${path}`);
    if (!res.ok) return null;
    return (await res.json()) as Record<string, unknown>;
  } catch {
    return null;   // 네트워크 실패 — 호출부가 빈 결과로 처리한다
  }
}

/** 카테고리 이름. UI 표시용이라 실패 시 마지막 성공값을 계속 쓴다. */
export async function listCategories(): Promise<string[]> {
  if (categoriesCache.length && Date.now() - categoriesAt < 6 * 60 * 60 * 1000) return categoriesCache;
  const body = await get("/game/words?list=1");
  const cats = Array.isArray(body?.categories) ? (body!.categories as string[]) : [];
  if (cats.length) { categoriesCache = cats; categoriesAt = Date.now(); }
  return categoriesCache;
}

export function knownCategory(cat: string): boolean {
  // 아직 목록을 못 받았으면 막지 않는다 — 첫 실행에서 카테고리 변경이 실패하는 걸 피한다
  return categoriesCache.length === 0 || categoriesCache.includes(cat);
}

async function refill(category: string, used: Set<string>): Promise<void> {
  const key = roomKey();
  if (!key) return;
  const exclude = [...used].slice(-60).join(",");   // URL이 무한정 길어지지 않게 최근 것만
  const body = await get(
    `/game/words?key=${encodeURIComponent(key)}&category=${encodeURIComponent(category)}&n=${BATCH}&exclude=${encodeURIComponent(exclude)}`,
  );
  const words = Array.isArray(body?.words) ? (body!.words as string[]) : [];
  if (!words.length) return;
  const buf = buffers.get(category) ?? [];
  for (const w of words) if (!buf.includes(w)) buf.push(w);
  buffers.set(category, buf);
}

/** 다음 단어. 못 받으면 null — 호출부가 사용자에게 알린다. */
export async function nextWord(category: string, used: Set<string>): Promise<string | null> {
  const buf = buffers.get(category) ?? [];
  if (buf.length <= REFILL_AT) {
    // 같은 카테고리로 동시에 여러 번 채우지 않게 한 번만 돈다
    const k = `f:${category}`;
    if (!inflight.has(k)) inflight.set(k, refill(category, used).finally(() => inflight.delete(k)));
    if (buf.length === 0) await inflight.get(k);
  }
  const cur = buffers.get(category) ?? [];
  while (cur.length) {
    const w = cur.shift()!;
    if (!used.has(w)) { buffers.set(category, cur); return w; }
  }
  buffers.set(category, cur);
  return null;
}
