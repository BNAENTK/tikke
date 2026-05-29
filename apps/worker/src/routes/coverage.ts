// 리그 컷오프 자체수집(tikke) vs tikdo 커버리지 % — tikdo sync cron 종료 판단용
import { CORS_HEADERS } from "../lib/cors";

const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

const J = (body: unknown, status = 200): Response =>
  new Response(JSON.stringify(body, null, 2), {
    status,
    headers: { ...CORS_HEADERS, "Content-Type": "application/json" },
  });

export async function handleCutoffCoverage(url: URL): Promise<Response> {
  const date = url.searchParams.get("date") || new Date().toISOString().slice(0, 10);
  const res = await fetch(`${SB_URL}/rest/v1/rpc/cutoff_coverage`, {
    method: "POST",
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ d: date }),
  });
  if (!res.ok) return J({ error: `rpc ${res.status}`, detail: (await res.text()).slice(0, 200) }, 500);

  const rows = (await res.json()) as { source: string; keys: number; classes: number }[];
  const tikke = rows.find((r) => r.source === "tikke") ?? { keys: 0, classes: 0 };
  const tikdo = rows.find((r) => r.source === "tikdo-migration") ?? { keys: 0, classes: 0 };
  const pct = tikdo.keys ? Math.round((1000 * tikke.keys) / tikdo.keys) / 10 : 0;

  return J({
    date,
    coverage_pct: pct,
    tikke_keys: tikke.keys,
    tikdo_keys: tikdo.keys,
    tikke_classes: tikke.classes,
    tikdo_classes: tikdo.classes,
    hint: "tikke_keys가 tikdo_keys의 90%+ 며칠 유지되면 tikdo cron 종료 가능",
    rows,
  });
}
