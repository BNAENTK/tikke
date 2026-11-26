// 치지직 연동 시뮬레이션 — 실제 소켓이 보내는 모양의 메시지를 어댑터 변환 → TikkeEvent 변환까지 흘려 본다.
//
// 1) 채팅·치즈 후원·익명 후원·이상한 묶음(null·깨진 JSON)을 chzzkToEvent 로
// 2) 그 결과를 toTikkeEvent 로 — 파이프라인(TTS·오버레이·사운드·룰)이 받는 모양인지
// 3) 채널 주소 입력 정리(normalizeChzzk)
// 실제 방송 연결은 `--live` 를 붙이면 인기 방송 하나에 60초 붙어 본다(네트워크 필요).
import { chzzkToEvent, normalizeChzzk, chzzkService } from "../../electron/services/external/chzzk";
import { toTikkeEvent, krwToCoins } from "../../electron/services/external/index";

let failed = 0;
function check(name: string, actual: unknown, expected: unknown): void {
  const ok = JSON.stringify(actual) === JSON.stringify(expected);
  if (!ok) failed++;
  console.log(`${ok ? "PASS" : "FAIL"} ${name}${ok ? "" : ` — 기대 ${JSON.stringify(expected)} / 실제 ${JSON.stringify(actual)}`}`);
}

const profile = (nick: string, hash: string): string => JSON.stringify({ nickname: nick, userIdHash: hash, profileImageUrl: "https://img/p.png" });

// ── 1. 채팅 ──
const chat = chzzkToEvent({ uid: "abc123", msg: "안녕하세요", profile: profile("시청자1", "abc123"), msgTime: 1700000000000 }, false);
check("채팅 → chat", chat?.type, "chat");
check("채팅 id 에 cz: 접두", chat?.user.id, "cz:abc123");
check("채팅 닉네임", chat?.user.nickname, "시청자1");
check("빈 채팅은 버림", chzzkToEvent({ uid: "a", msg: "   ", profile: profile("x", "a") }, false), null);

// ── 2. 치즈 후원 ──
const don = chzzkToEvent({ uid: "def456", msg: "치즈 갑니다", profile: profile("후원자", "def456"), extras: JSON.stringify({ payAmount: 10000 }) }, true);
check("후원 → donation", don?.type, "donation");
check("후원 금액", don && don.type === "donation" ? [don.amount, don.unit, don.kind, don.raw] : null, [10000, "krw", "치즈", "10,000원"]);

// 익명 후원 — profile 이 null 로 온다
const anon = chzzkToEvent({ msg: "익명이요", profile: "null", extras: JSON.stringify({ payAmount: 1000 }) }, true);
check("익명 후원 id·닉", [anon?.user.id, anon?.user.nickname], ["cz:anon", "익명"]);

// 후원 명령인데 금액이 없으면 채팅으로
const zero = chzzkToEvent({ uid: "z", msg: "금액 없음", profile: profile("z", "z"), extras: "{}" }, true);
check("금액 없는 후원 → chat", zero?.type, "chat");

// 깨진 profile·extras 도 터지지 않는다
const broken = chzzkToEvent({ uid: "b", msg: "깨짐", profile: "{not json", extras: "{also" }, false);
check("깨진 JSON → 익명 채팅", [broken?.type, broken?.user.nickname], ["chat", "익명"]);
check("null 한 건 → null", chzzkToEvent(null as never, false), null);

// ── 3. 파이프라인 모양(TikkeEvent) ──
const tChat = chat ? toTikkeEvent(chat, 7) : null;
check("TikkeEvent 채팅", tChat ? [tChat.type, tChat.platform, tChat.user?.uniqueId, (tChat as { message?: string }).message] : null,
  ["chat", "chzzk", "cz:abc123", "안녕하세요"]);
check("채팅 raw.msgId = 원본 id(중복 거름 키)", tChat ? (tChat.raw as { msgId?: string }).msgId === chat!.id : false, true);

const tGift = don ? toTikkeEvent(don, 7) : null;
const g = tGift as unknown as { type: string; platform: string; giftId?: number; giftName: string; repeatCount: number; isStreakEnd: boolean; diamondCount: number; donationAmount: number; donationMessage?: string };
check("TikkeEvent 후원 → gift", [g?.type, g?.platform], ["gift", "chzzk"]);
check("후원 giftId 비움(TOP GIFT 한 칸 합침 방지)", g?.giftId, undefined);
check("후원 이름·연타", [g?.giftName, g?.repeatCount, g?.isStreakEnd], ["치즈 10,000원", 1, true]);
check("10,000원 ÷ 7원 = 코인 1429", g?.diamondCount, 1429);
check("원본 금액·메시지 보존", [g?.donationAmount, g?.donationMessage], [10000, "치즈 갑니다"]);
check("환산 0원이면 코인 0", krwToCoins(10000, 0), 0);
check("1000원 ÷ 7원 = 143", krwToCoins(1000, 7), 143);

// ── 4. 입력 정리 ──
const id = "0123456789abcdef0123456789abcdef";
check("live 주소", normalizeChzzk(`https://chzzk.naver.com/live/${id}`), id);
check("채널 주소", normalizeChzzk(`https://chzzk.naver.com/${id}?tab=home`), id);
check("id 그대로", normalizeChzzk(`  ${id} `), id);

async function live(): Promise<void> {
  const r = await fetch("https://api.chzzk.naver.com/service/v1/lives?size=5&sortType=POPULAR", { headers: { "User-Agent": "Mozilla/5.0" } });
  const j = await r.json() as { content?: { data?: Array<{ channel?: { channelId?: string; channelName?: string } }> } };
  const ch = j.content?.data?.[0]?.channel;
  if (!ch?.channelId) { failed++; console.log("FAIL 실방송 — 라이브 목록 못 받음"); return; }
  let chats = 0, dons = 0, bad = 0;
  chzzkService.onEvent((e) => {
    const t = toTikkeEvent(e, 7);
    if (t.platform !== "chzzk" || !t.user?.uniqueId?.startsWith("cz:")) bad++;
    if (e.type === "chat") chats++;
    else { dons++; console.log(`  후원 ${e.amount.toLocaleString()}원 → ${(t as { diamondCount?: number }).diamondCount}코인`); }
  });
  await chzzkService.connect(`https://chzzk.naver.com/live/${ch.channelId}`);
  await new Promise((res) => setTimeout(res, 60_000));
  await chzzkService.disconnect();
  console.log(`  실방송 60초(${ch.channelName}): 채팅 ${chats}, 후원 ${dons}`);
  check("실방송 채팅 수신", chats > 0, true);
  check("실방송 이벤트 모양", bad, 0);
  check("해제 뒤 상태", chzzkService.getStatus(), "disconnected");

  // 연결 조회 중에 끄면 오류가 남지 않아야 한다(리뷰 지적).
  const statuses: string[] = [];
  const off = chzzkService.onStatus((s) => statuses.push(s));
  const url = `https://chzzk.naver.com/live/${ch.channelId}`;
  const settle = (p: Promise<void>): Promise<string> => p.then(() => "ok", (e: unknown) => `throw ${String(e).slice(0, 60)}`);
  // ① 방송 조회(connecting) 중에 끈다
  let pending = settle(chzzkService.connect(url));
  for (let i = 0; i < 200 && !statuses.includes("connecting"); i++) await new Promise((r) => setTimeout(r, 1));
  await chzzkService.disconnect();
  check("조회 중 해제 → 예외 없음", await pending, "ok");
  check("조회 중 해제 → 오류·연결 안 남음", [statuses.includes("error"), chzzkService.getStatus()], [false, "disconnected"]);
  // ② 연결을 누르자마자(앞 연결을 닫는 중) 끈다
  statuses.length = 0;
  pending = settle(chzzkService.connect(url));
  await chzzkService.disconnect();
  check("곧바로 해제 → 예외 없음", await pending, "ok");
  await new Promise((r) => setTimeout(r, 3000));
  check("곧바로 해제 → 유령 연결 없음", [statuses.includes("connected"), chzzkService.getStatus()], [false, "disconnected"]);
  off?.();
}

(async () => {
  if (process.argv.includes("--live")) await live();
  console.log(failed ? `\n${failed}건 실패` : "\n전부 통과");
  process.exit(failed ? 1 : 0);
})();
