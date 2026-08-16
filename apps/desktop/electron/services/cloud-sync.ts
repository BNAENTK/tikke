import { getAllSettings, setSetting } from "./settings";
import { loadStoredTokens } from "./session-store";
import type { AppSettings } from "./settings";

const WORKER_URL = process.env.CLOUDFLARE_API_BASE_URL ?? "";

// Keys excluded from cloud sync (device-specific or sensitive)
const EXCLUDE_KEYS: Set<keyof AppSettings> = new Set([
  "overlayPort",
  "wsPort",
  "telegramBotToken",
  "telegramChatId",
  "cloudOverlayRoomKey", // 기기별 고유 키 — 공유 시 오버레이 이벤트 혼선 발생
  // 제품(Tikke/Yukke)이 정하는 값이다. 계정을 따라 동기화되면 Yukke 를 켠 뒤
  // Tikke 가 유튜브 모드로 뜬다(실제로 났다). 절대 올리지도 받지도 않는다.
  "platform",
  // 유튜브(yukke) 전용 설정 — tikke 계정에 섞이면 안 된다
  "toonationAlertUrl",
  "depositToken",
  "pointsConfig",
  "twitchChannel",
  "chzzkChannel",
  "soopChannel",
]);

function getToken(): string | null {
  return loadStoredTokens()?.accessToken ?? null;
}

export async function pushSettingsToCloud(): Promise<{ ok: boolean; error?: string }> {
  if (!WORKER_URL) return { ok: false, error: "CLOUDFLARE_API_BASE_URL이 설정되지 않았습니다." };
  const token = getToken();
  if (!token) return { ok: false, error: "로그인이 필요합니다." };

  const all = getAllSettings();
  const payload: Partial<AppSettings> = {};
  for (const key of Object.keys(all) as Array<keyof AppSettings>) {
    if (!EXCLUDE_KEYS.has(key)) {
      (payload as Record<string, unknown>)[key] = all[key];
    }
  }

  try {
    const res = await fetch(`${WORKER_URL}/settings`, {
      method: "PUT",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${token}`,
      },
      body: JSON.stringify(payload),
    });
    if (!res.ok) {
      const data = await res.json() as { error?: string };
      return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

// 설정 변경 후 디바운스 자동 push — 클라우드에 항상 최신 사본 유지(초기화 시 복구 소스).
// 미로그인/미설정이면 pushSettingsToCloud가 조용히 실패 반환하므로 무해.
const PUSH_DEBOUNCE_MS = 30_000;
let pushTimer: ReturnType<typeof setTimeout> | null = null;

export function schedulePushToCloud(): void {
  if (pushTimer) clearTimeout(pushTimer);
  pushTimer = setTimeout(() => {
    pushTimer = null;
    pushSettingsToCloud().catch(() => {});
  }, PUSH_DEBOUNCE_MS);
}

export async function pullSettingsFromCloud(directToken?: string): Promise<{ ok: boolean; error?: string; count?: number }> {
  if (!WORKER_URL) return { ok: false, error: "CLOUDFLARE_API_BASE_URL이 설정되지 않았습니다." };
  const token = directToken ?? getToken();
  if (!token) return { ok: false, error: "로그인이 필요합니다." };

  try {
    const res = await fetch(`${WORKER_URL}/settings`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) {
      const data = await res.json() as { error?: string };
      return { ok: false, error: data.error ?? `HTTP ${res.status}` };
    }

    const { settings } = await res.json() as { settings: Record<string, unknown> };
    let count = 0;

    for (const key of Object.keys(settings) as Array<keyof AppSettings>) {
      if (!EXCLUDE_KEYS.has(key)) {
        setSetting(key, settings[key] as never);
        count++;
      }
    }

    return { ok: true, count };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
