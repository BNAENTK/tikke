// 로컬(가정 IP) 리그 컷 수집기 — 워커 runCutoffCron 을 그대로 이 PC 에서 돌린다.
//
// 왜: TikTok 이 워커(Cloudflare) IP 를 20003 으로 거부한다. 2026-10-08 확인 — 같은 KV 세션이
// 가정 IP 에서는 rank_view 를 정상으로 준다. 코드·세션은 그대로 두고 나가는 IP 만 바꾼다.
// 수집만 한다. 보존 정리·감시·Discord 알림은 운영 워커가 그대로 맡는다(중복 실행 방지).
import { runCutoffCron } from "../../apps/worker/src/lib/rank-cron";
import type { Env } from "../../apps/worker/src/lib/auth";

export default {
  async scheduled(_event: unknown, env: Env, ctx: { waitUntil(p: Promise<unknown>): void }) {
    ctx.waitUntil(runCutoffCron(env));
  },
  async fetch(): Promise<Response> {
    return new Response("tikke local cutoff collector");
  },
};
