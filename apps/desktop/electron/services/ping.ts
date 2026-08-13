// 접속 알림(worker /ping) 전송 — 로그인 토큰 + 연결된 틱톡 아이디를 헤더로 보냄. IPC 핸들러와 연결 로직 공용.
import { net } from "electron";
import { isSupabaseConfigured, getSupabaseClient, restoreSession } from "./supabase";
import { loadStoredTokens, saveSession } from "./session-store";
import { tikLiveService } from "./tiklive";
import { getSetting } from "./settings";
import { youtubeLiveService } from "./youtube-live";

/** 지금 연결된 방송 아이디 — 플랫폼에 맞는 서비스에서 읽는다. 유튜브면 채널 핸들. */
function currentBroadcastId(): string | null {
  return getSetting("platform") === "youtube"
    ? youtubeLiveService.getUsername()
    : tikLiveService.getUsername();
}

// tiktokIdOverride: 호출자가 await 전에 캡처한 확정 tiktokId(틱톡 연결 직후 경로). 내부 getUsername() race 회피.
// heartbeat: true면 worker가 presence만 갱신하고 Discord 알림은 스킵.
export async function pingWorker(token?: string | null, tiktokIdOverride?: string | null, heartbeat?: boolean): Promise<void> {
  try {
    let accessToken = typeof token === "string" && token ? token : null;
    if (!accessToken && isSupabaseConfigured()) {
      const { data } = await getSupabaseClient().auth.getSession();
      accessToken = data.session?.access_token ?? null;
      // 메인 프로세스 세션이 비어 있을 수 있다. 시작 시 restoreSession 이 네트워크 오류로 한 번 실패하면
      // 그 실행 내내 비어 있는데, 렌더러는 자기 세션으로 계속 로그인 상태를 보여줘서 아무도 눈치채지 못한다.
      // 그대로 보내면 접속 알림에 이름·이메일이 통째로 빠진다(틱톡 아이디만 오는 알림의 정체).
      // 여기서 저장 토큰으로 한 번 복원한 뒤 **보내기 전에** 채운다 — 보내고 나서 재시도하면
      // 워커의 dedup 키가 userId(sub) 기준이라 IP 키로 한 번, sub 키로 또 한 번 알림이 나간다.
      if (!accessToken) {
        try {
          const stored = loadStoredTokens();
          if (stored) {
            const s = await restoreSession(stored.accessToken, stored.refreshToken);
            accessToken = s?.access_token ?? null;
            // 복원 과정에서 토큰이 회전됐을 수 있다 — 저장해 두지 않으면 다음 실행이 옛 refresh 토큰으로 또 실패한다.
            if (s) saveSession(s);
            if (accessToken) console.log("[ping] 메인 세션이 비어 있어 저장 토큰으로 복원했다");
          }
        } catch (e) { console.error("[ping] 세션 복원 실패:", String(e).slice(0, 120)); }
      }
    }
    const headers: Record<string, string> = {};
    if (accessToken) headers["Authorization"] = `Bearer ${accessToken}`;
    const tiktokId = (typeof tiktokIdOverride === "string" ? tiktokIdOverride : null) ?? currentBroadcastId();
    if (tiktokId) headers["X-Tikke-Tiktok-Id"] = tiktokId;
    if (heartbeat) headers["X-Tikke-Heartbeat"] = "1";
    // 어느 플랫폼 연결인지 — 워커가 알림 문구를 가른다(유튜브 연결이 "틱톡 연결"로 뜨던 것 방지).
    const platform = String(getSetting("platform") ?? "tiktok");
    if (platform !== "tiktok") headers["X-Tikke-Platform"] = platform;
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
    // 유튜브 연결 중에도 presence 가 유지돼야 한다 — 예전엔 틱톡만 봐서 yukke 는 온라인 목록에서 빠졌다.
    const id = currentBroadcastId();
    if (id) void pingWorker(undefined, id, true);
  }, 5 * 60_000);
}
