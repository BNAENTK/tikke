// 앱 기능 원격 스위치 — 배포 없이 KV 값 하나로 끄고 켠다
import type { Env } from "../lib/auth";

/**
 * KV 키 하나당 기능 하나. 값이 "off" 면 끈다(그 외 값·없음은 켜짐).
 *
 * 기본값을 "켜짐"으로 두는 이유: 워커가 죽거나 KV 조회가 실패해도 앱이 원래 동작을
 * 유지해야 한다. 스위치는 문제가 났을 때 내리는 비상용이지, 기능의 전제가 아니다.
 */
const FLAG_KEYS = ["tiktokGate"] as const;

export async function handleFlags(env: Env): Promise<Response> {
  const flags: Record<string, boolean> = {};
  for (const key of FLAG_KEYS) {
    let on = true;
    try {
      const v = await env.TIKKE_SETTINGS.get(`flag:${key}`);
      on = String(v ?? "").trim().toLowerCase() !== "off";
    } catch {
      on = true; // 조회 실패 = 원래 동작 유지
    }
    flags[key] = on;
  }
  return new Response(JSON.stringify(flags), {
    headers: {
      "Content-Type": "application/json",
      // 끄는 결정이 너무 늦게 퍼지지 않도록 짧게. 앱도 자체 캐시를 둔다.
      "Cache-Control": "public, max-age=60",
    },
  });
}
