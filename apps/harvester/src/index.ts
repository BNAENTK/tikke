// 상시 하베스터 진입점.
//
//   node dist/index.js                → 수집 상주 (발견/폴링 루프)
//   node dist/index.js --test-session → 이 호스트에서 TikTok 이 세션을 받아주는지 1회 검사
//
// --test-session 이 먼저다: 20003 은 쿠키 만료뿐 아니라 **호스트 IP 거부**로도 나온다
// (2026-09-07 실측 — 같은 쿠키가 집 IP 정상, Cloudflare IP 거부). 새 호스트에 올릴 땐
// 이 검사를 통과한 뒤에 상주를 시작한다.
import { loadConfig } from "./config";
import { SessionSource } from "./session";
import { CutoffHarvester } from "./harvester";
import { fetchClassRankRaw, fetchRoomSnapshot } from "./tiktok";

const HEARTBEAT_MS = 30 * 60 * 1000;

async function findLiveProbe(cfg: ReturnType<typeof loadConfig>, sessionId: string): Promise<{ roomId: string; anchorId: string; uniqueId: string } | null> {
  // env 로 직접 지정 가능 (라이브 방을 이미 알고 있을 때)
  const envRoom = (process.env.TEST_ROOM_ID ?? "").trim();
  const envAnchor = (process.env.TEST_ANCHOR_ID ?? "").trim();
  if (envRoom && envAnchor) return { roomId: envRoom, anchorId: envAnchor, uniqueId: "(env)" };

  // 순위표 상위(점수순) 시드에서 라이브인 사람을 찾는다 — 상위권이 방송 확률이 높다.
  const kst = (d: number): string => new Date(Date.now() + 9 * 3600 * 1000 + d * 86400000).toISOString().slice(0, 10);
  for (const day of [kst(0), kst(-1)]) {
    const res = await fetch(
      `${cfg.supabaseUrl}/rest/v1/broadcaster_rank_snapshots?snapshot_date=eq.${day}&region=eq.kr&display_id=neq.` +
      `&select=display_id,broadcaster_unique_id&order=score.desc&limit=30`,
      { headers: { apikey: cfg.supabaseKey, Authorization: `Bearer ${cfg.supabaseKey}` } },
    );
    if (!res.ok) continue;
    const rows = (await res.json()) as Array<{ display_id: string; broadcaster_unique_id: string }>;
    for (const r of rows) {
      const snap = await fetchRoomSnapshot(r.display_id, sessionId, cfg.ttTargetIdc);
      await new Promise((r2) => setTimeout(r2, 700));
      if (snap?.isLive && snap.roomId) return { roomId: snap.roomId, anchorId: String(r.broadcaster_unique_id), uniqueId: r.display_id };
    }
  }
  return null;
}

async function testSession(): Promise<never> {
  const cfg = loadConfig();
  const session = new SessionSource(cfg);
  await session.refresh();
  const sid = session.get();
  if (!sid) {
    console.error("세션 없음 — TIKTOK_SESSION_ID 또는 RANK_SESSION_SECRET 를 설정하세요.");
    process.exit(2);
  }
  console.log("라이브 프로브 대상을 찾는 중…");
  const probe = await findLiveProbe(cfg, sid);
  if (!probe) {
    console.error("라이브 방을 못 찾음 — TEST_ROOM_ID/TEST_ANCHOR_ID 로 직접 지정해 재시도하세요.");
    process.exit(3);
  }
  console.log(`프로브: @${probe.uniqueId} room=${probe.roomId}`);
  const { rankView, statusCode, httpStatus } = await fetchClassRankRaw(sid, probe.roomId, probe.anchorId);
  if (rankView) {
    console.log("✅ 정상 — 이 호스트의 IP·세션 모두 TikTok 이 받아줍니다. 상주 수집을 시작해도 됩니다.");
    process.exit(0);
  }
  if (statusCode === 20003) {
    console.error("❌ 20003 — 쿠키 만료 또는 이 호스트 IP 거부.");
    console.error("   같은 세션이 다른 곳(집 PC 등)에서 정상이면 IP 거부이므로 이 호스트는 못 씁니다.");
    process.exit(4);
  }
  console.error(`❌ 실패 — HTTP ${httpStatus}, status_code=${statusCode}`);
  process.exit(5);
}

async function main(): Promise<void> {
  if (process.argv.includes("--test-session")) await testSession();

  const cfg = loadConfig();
  const session = new SessionSource(cfg);
  await session.start();
  if (!session.get()) {
    console.error("[harvester] 세션 없음 — TIKTOK_SESSION_ID 또는 RANK_SESSION_SECRET 를 설정하세요.");
    process.exit(2);
  }

  const harvester = new CutoffHarvester(cfg, session);
  harvester.start();

  // 하트비트 — 상주 프로세스가 뭘 하고 있는지 로그만으로 알 수 있게.
  const heartbeat = setInterval(() => {
    const s = harvester.status();
    const age = harvester.lastSuccessAt ? `${Math.round((Date.now() - harvester.lastSuccessAt) / 60000)}분 전` : "아직 없음";
    console.log(`[harvester] heartbeat — 리그 ${s.leagues}개 / 앵커 ${s.anchors}명 추적, 마지막 성공 ${age}`);
  }, HEARTBEAT_MS);

  const shutdown = (): void => {
    console.log("[harvester] 종료 중…");
    clearInterval(heartbeat);
    harvester.stop();
    session.stop();
    process.exit(0);
  };
  process.on("SIGINT", shutdown);
  process.on("SIGTERM", shutdown);
}

void main();
