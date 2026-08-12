// 접속 알림(worker /ping) 전송 — 로그인 토큰 + 연결된 틱톡 아이디를 헤더로 보냄. IPC 핸들러와 연결 로직 공용.
import { net } from "electron";
import { isSupabaseConfigured, getSupabaseClient } from "./supabase";
import { tikLiveService } from "./tiklive";

// tiktokIdOverride: 호출자가 await 전에 캡처한 확정 tiktokId(틱톡 연결 직후 경로). 내부 getUsername() race 회피.
// heartbeat: true면 worker가 presence만 갱신하고 Discord 알림은 스킵.
export async function pingWorker(token?: string | null, tiktokIdOverride?: string | null, heartbeat?: boolean): Promise<void> {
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
    if (heartbeat) headers["X-Tikke-Heartbeat"] = "1";
    // 결과를 남긴다 — 예전엔 성공/실패가 흔적 없이 사라져 "알림이 안 온다"를 만났을 때
    // 앱이 안 보낸 건지 워커가 못 받은 건지 가릴 수가 없었다.
    const tag = `[ping] tiktokId=${tiktokId || "(없음)"} token=${accessToken ? "O" : "X"} heartbeat=${heartbeat ? "1" : "0"}`;
    // 네트워크 흔들림으로 알림이 조용히 누락되던 것 방지 — 실패 시 1회 재시도.
    try {
      const res = await net.fetch("https://api.tikke.kr/ping", { headers });
      if (res.ok) { if (!heartbeat) console.log(`${tag} → ${res.status}`); return; }
      console.error(`${tag} → ${res.status} (재시도)`);
    } catch (e) { console.error(`${tag} → 실패 (재시도):`, String(e).slice(0, 120)); }
    await new Promise((r) => setTimeout(r, 3000));
    const res2 = await net.fetch("https://api.tikke.kr/ping", { headers });
    if (!res2.ok) console.error(`${tag} → 재시도도 ${res2.status}`);
  } catch (e) { console.error("[ping] 전송 실패:", String(e).slice(0, 160)); }
}

// 온라인 사용자 presence 하트비트 — 틱톡 연결 중일 때만 5분마다 /ping 재전송.
// worker가 presence:{userId} KV(TTL 12분)를 갱신해 /admin/online 목록에 유지.
let heartbeatTimer: NodeJS.Timeout | null = null;
export function startPingHeartbeat(): void {
  if (heartbeatTimer) return;
  heartbeatTimer = setInterval(() => {
    const tiktokId = tikLiveService.getUsername();
    if (tiktokId) void pingWorker(undefined, tiktokId, true);
  }, 5 * 60_000);
}
