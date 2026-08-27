// 리그 컷오프 자체수집(tikke) vs 외부 기준 커버리지 % — 자체수집 성숙도 판단용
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
  // 자체수집 = 워커 크론('tikke') + 앱 사용자 실측('user'). 앱이 라벨을 나눠 쓰기 시작해서
  // 'tikke' 만 세면 사용자가 넣은 칸이 통째로 빠진다.
  const self = rows.filter((r) => r.source === "tikke" || r.source === "user");
  const userRow = rows.find((r) => r.source === "user") ?? { keys: 0, classes: 0 };
  const tikke = {
    keys: self.reduce((n, r) => n + (r.keys || 0), 0),
    classes: Math.max(0, ...self.map((r) => r.classes || 0)),
  };
  const ext = rows.find((r) => r.source === "ext-migration") ?? { keys: 0, classes: 0 };
  const pct = ext.keys ? Math.round((1000 * tikke.keys) / ext.keys) / 10 : 0;

  // 신선도 — 마지막 수집 시각. 커버리지만으론 "오늘 한 번이라도" vs "지금도 수집 중" 구분 불가 (409 사태 교훈)
  let lastCollectedAt: string | null = null, minutesAgo: number | null = null;
  try {
    const fres = await fetch(`${SB_URL}/rest/v1/league_cutoffs?select=created_at&order=created_at.desc&limit=1`, {
      headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
    });
    if (fres.ok) {
      const [row] = (await fres.json()) as { created_at: string }[];
      if (row?.created_at) {
        lastCollectedAt = row.created_at;
        minutesAgo = Math.round((Date.now() - new Date(row.created_at).getTime()) / 60000);
      }
    }
  } catch { /* 신선도 조회 실패해도 커버리지는 응답 */ }

  return J({
    date,
    coverage_pct: pct,
    last_collected_at: lastCollectedAt,
    minutes_ago: minutesAgo,
    stale: minutesAgo === null || minutesAgo > 30,
    tikke_keys: tikke.keys,
    ext_keys: ext.keys,
    tikke_classes: tikke.classes,
    // 그중 앱 사용자가 넣은 몫 — "사용자가 켜면 커버리지가 오르나" 를 숫자로 본다.
    user_keys: userRow.keys,
    user_classes: userRow.classes,
    ext_classes: ext.classes,
    hint: "tikke_keys가 ext_keys의 90%+ 며칠 유지되면 자체수집 성숙",
    rows,
  });
}
