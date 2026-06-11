// 접속 알림(worker /ping) 전송 — 로그인 토큰 + 연결된 틱톡 아이디를 헤더로 보냄. IPC 핸들러와 연결 로직 공용.
import { net } from "electron";
import { isSupabaseConfigured, getSupabaseClient } from "./supabase";
import { tikLiveService } from "./tiklive";

// tiktokIdOverride: 호출자가 await 전에 캡처한 확정 tiktokId(틱톡 연결 직후 경로). 내부 getUsername() race 회피.
export async function pingWorker(token?: string | null, tiktokIdOverride?: string | null): Promise<void> {
  try {
    let accessToken = typeof token === "string" && token ? token : null;
    if (!accessToken && isSupabaseConfigured()) {
      const { data } = await getSupabaseClient().auth.getSession();
      accessToken = data.session?.access_token ?? null;
    }
    const headers: Record<string, string> = {};
    if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;
    const tiktokId = (typeof tiktokIdOverride === "string" ? tiktokIdOverride : null) ?? tikLiveService.getUsername();
    if (tiktokId) headers["X-Tikke-Tiktok-Id"] = tiktokId;
    // 네트워크 흔들림으로 알림이 조용히 누락되던 것 방지 — 실패 시 1회 재시도.
    try {
      const res = await net.fetch("https://api.tikke.kr/ping", { headers });
      if (res.ok) return;
    } catch { /* fall through to retry */ }
    await new Promise((r) => setTimeout(r, 3000));
    await net.fetch("https://api.tikke.kr/ping", { headers });
  } catch { /* 알림 실패 무시 */ }
}
