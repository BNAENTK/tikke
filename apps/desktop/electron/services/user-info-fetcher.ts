// TikTok 시청자 프로필 페치 — public web profile API. 메모리 캐시 (24h TTL).
import { BrowserWindow, session, net } from "electron";

export interface UserProfile {
  uniqueId: string;
  secUid?: string;
  nickname?: string;
  avatarUrl?: string;
  signature?: string;
  region?: string;
  isVerified: boolean;
  followerCount?: number;
  followingCount?: number;
  videoCount?: number;
  heartCount?: number;
  fetchedAt: number;
}

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24h
const cache = new Map<string, UserProfile>();
const inflight = new Map<string, Promise<UserProfile | null>>();

const USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/136.0.0.0 Safari/537.36";

function parseProfile(uniqueId: string, json: Record<string, unknown>): UserProfile | null {
  const userInfo = (json?.userInfo ?? (json?.data as Record<string, unknown>)?.userInfo) as
    | { user?: Record<string, unknown>; stats?: Record<string, unknown>; statsV2?: Record<string, unknown> }
    | undefined;
  if (!userInfo?.user) return null;
  const u = userInfo.user;
  const stats = (userInfo.statsV2 ?? userInfo.stats ?? {}) as Record<string, unknown>;

  const followerCount = stats.followerCount != null ? Number(stats.followerCount) : undefined;
  const followingCount = stats.followingCount != null ? Number(stats.followingCount) : undefined;
  const videoCount = stats.videoCount != null ? Number(stats.videoCount) : undefined;
  const heartCount = stats.heartCount != null ? Number(stats.heartCount) : undefined;

  return {
    uniqueId,
    secUid: u.secUid as string | undefined,
    nickname: u.nickname as string | undefined,
    avatarUrl: (u.avatarLarger ?? u.avatarMedium ?? u.avatarThumb) as string | undefined,
    signature: u.signature as string | undefined,
    region: u.region as string | undefined,
    isVerified: !!u.verified,
    followerCount,
    followingCount,
    videoCount,
    heartCount,
    fetchedAt: Date.now(),
  };
}

async function fetchViaNet(uniqueId: string): Promise<UserProfile | null> {
  try {
    const url = `https://www.tiktok.com/api/user/detail/?aid=1988&uniqueId=${encodeURIComponent(uniqueId)}&secUid=&from_page=user`;
    const res = await net.fetch(url, {
      method: "GET",
      headers: {
        "User-Agent": USER_AGENT,
        Accept: "application/json, text/plain, */*",
        "Accept-Language": "ko-KR,ko;q=0.9,en;q=0.8",
        Referer: `https://www.tiktok.com/@${encodeURIComponent(uniqueId)}`,
      },
    });
    if (!res.ok) {
      console.warn(`[user-info] net HTTP ${res.status} for ${uniqueId}`);
      return null;
    }
    const json = (await res.json()) as Record<string, unknown>;
    const profile = parseProfile(uniqueId, json);
    if (profile) return profile;
    console.log(`[user-info] net empty for ${uniqueId} keys=${Object.keys(json).join(",")}`);
    return null;
  } catch (err) {
    console.warn(`[user-info] net error for ${uniqueId}:`, err);
    return null;
  }
}

async function fetchViaBrowser(uniqueId: string): Promise<UserProfile | null> {
  return new Promise((resolve) => {
    let win: BrowserWindow | null = null;
    let settled = false;
    const done = (r: UserProfile | null): void => {
      if (settled) return;
      settled = true;
      try { win?.close(); } catch {}
      win = null;
      resolve(r);
    };
    const timeout = setTimeout(() => done(null), 15000);

    try {
      win = new BrowserWindow({
        show: false,
        webPreferences: {
          nodeIntegration: false,
          contextIsolation: true,
          partition: "persist:tiktok-userinfo",
          webSecurity: false,
        },
      });

      const profileUrl = `https://www.tiktok.com/@${encodeURIComponent(uniqueId)}`;
      win.loadURL(profileUrl).catch(() => {});

      win.webContents.once("did-finish-load", async () => {
        try {
          const script = `
            (async () => {
              try {
                const u = ${JSON.stringify(uniqueId)};
                const url = '/api/user/detail/?aid=1988&uniqueId=' + encodeURIComponent(u) + '&secUid=&from_page=user';
                const res = await fetch(url, { credentials: 'include' });
                const json = await res.json();
                return JSON.stringify({ ok: true, data: json });
              } catch (e) {
                return JSON.stringify({ ok: false, error: String(e) });
              }
            })()
          `;
          const raw = (await win!.webContents.executeJavaScript(script)) as string;
          clearTimeout(timeout);
          const result = JSON.parse(raw) as { ok: boolean; data?: Record<string, unknown>; error?: string };
          if (!result.ok) {
            console.warn(`[user-info] BW fetch error: ${result.error}`);
            done(null);
            return;
          }
          done(parseProfile(uniqueId, result.data ?? {}));
        } catch (err) {
          clearTimeout(timeout);
          console.warn("[user-info] BW exec error:", err);
          done(null);
        }
      });
    } catch (err) {
      clearTimeout(timeout);
      console.warn("[user-info] BW setup error:", err);
      done(null);
    }
  });
}

export async function fetchUserProfile(uniqueId: string): Promise<UserProfile | null> {
  if (!uniqueId) return null;

  // 메모리 캐시 hit
  const cached = cache.get(uniqueId);
  if (cached && Date.now() - cached.fetchedAt < CACHE_TTL_MS) {
    return cached;
  }

  // 동일 uniqueId 동시 요청 합치기
  const existing = inflight.get(uniqueId);
  if (existing) return existing;

  const job = (async () => {
    // net.fetch 먼저 시도 (가볍고 빠름)
    let profile = await fetchViaNet(uniqueId);
    // 실패 시 히든 BrowserWindow 폴백 (쿠키 컨텍스트)
    if (!profile) profile = await fetchViaBrowser(uniqueId);
    if (profile) cache.set(uniqueId, profile);
    inflight.delete(uniqueId);
    return profile;
  })();

  inflight.set(uniqueId, job);
  return job;
}

export function getCachedProfile(uniqueId: string): UserProfile | null {
  const c = cache.get(uniqueId);
  if (!c) return null;
  if (Date.now() - c.fetchedAt >= CACHE_TTL_MS) {
    cache.delete(uniqueId);
    return null;
  }
  return c;
}

export function clearProfileCache(): void {
  cache.clear();
  inflight.clear();
}

// session 사용 안 함 보장 — lint 경고 방지
void session;
