// TikTok LIVE 연결 공용 로직 — IPC 핸들러와 백그라운드 감시기가 함께 사용
import { net } from "electron";
import { tikLiveService } from "./tiklive";
import { getSetting, setSetting } from "./settings";
import { setBroadcasterId as crmSetBroadcasterId } from "./crm-collector";
import { setBroadcasterId as rollupSetBroadcasterId } from "./viewer-rollup";
import { pingWorker } from "./ping";
import { koreanConnectError, isRateLimitError } from "./connect-error";

const IDC_LIST = ["alisg", "useast1a", "useast2a"];

// 활성 방 등록 전용 저권한 토큰. 클라이언트에 들어가는 값이라 관리자 시크릿과 분리돼 있고,
// 이 토큰으로는 방 등록 외에 아무것도 못 한다(워커 /admin/rank/update-room 만 허용).
// 예전에는 관리자 시크릿을 그대로 박아 뒀는데, 값이 맞지 않아 방 등록이 계속 403 으로 실패하고 있었다.
const ROOM_REPORT_TOKEN = "rr_4Yy6yvmEvL8u0IBG6AUI19ea";

export async function connectLive(username: string): Promise<{ ok: true } | { error: string; rateLimited: boolean }> {
  const clean = username.trim().replace(/^@/, "");
  if (!clean) return { error: "유효한 사용자 이름을 입력하세요.", rateLimited: false };

  try {
    // 시도 시작 시점에 대상 아이디 저장 — 연결이 실패해도 자동 감시(live-monitor)가
    // 마지막으로 "시도한" 아이디를 대상으로 하게. 성공 시에만 저장하면 새 아이디 연결
    // 실패 후 감시기가 계속 옛 아이디로 자동 연결하는 문제 발생.
    setSetting("lastConnectedUsername", clean);
    // 수집 대상은 **연결 전에** 정한다. 연결 성공 후에 설정하면 그 사이 들어온 선물·입장을
    // CRM/롤업이 broadcasterId 없다고 버린다(방송 시작 직후가 가장 붐빈다).
    crmSetBroadcasterId(clean);
    rollupSetBroadcasterId(clean);
    const sessionId = getSetting("tiktokSessionId") ?? undefined;
    let lastErr: Error | null = null;
    let connected = false;
    // 서명(EulerStream) 분당 한도(익명 5/min)를 아끼는 게 핵심 — connectLive 1회가
    // IDC를 여러 개 순회하면 시도마다 서명을 써서 한도를 금방 태움.
    // 1) sessionId 없으면 ttTargetIdc가 옵션에 안 들어가 순회가 전부 동일 시도 → 1개만.
    // 2) 이미 성공한 적 있어 저장된 idc가 있으면 그것 1개만 → 평소 재연결은 서명 1회.
    //    저장된 idc가 없을 때(최초 연결)만 IDC_LIST 전체 순회로 올바른 지역 탐색.
    const savedIdc = String(getSetting("tiktokTargetIdc") ?? "").trim();
    let idcList: string[];
    if (!sessionId) idcList = IDC_LIST.slice(0, 1);
    else if (savedIdc) idcList = [savedIdc];
    else idcList = IDC_LIST;
    // 서명 응답에 ws 주소가 빠져 나오는 일이 있다. 그러면 커넥터가 주소 없이
    // `?version_code=...` 만으로 WebSocket 을 만들어 "Invalid URL: ?version_code=..." 로 죽는다
    // (근거: tiktok-live-connector dist/lib/ws/lib/ws-client.js 가 `${wsUrl}?${params}` 로 조립한다).
    // 방송은 멀쩡한데 한 번의 서명 응답이 부실했을 뿐이라 잠시 뒤 다시 부르면 대개 붙는다.
    // 사용자에게 에러를 던지기 전에 여기서 조용히 다시 시도한다.
    const transient = (msg: string): boolean =>
      /invalid url|unexpected server response: 200/i.test(msg);
    for (let attempt = 0; attempt < 3 && !connected; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 3000));
      for (const idc of idcList) {
        try {
          tikLiveService.setTargetIdc(idc);
          await tikLiveService.connect(clean, sessionId || undefined);
          setSetting("tiktokTargetIdc", idc);
          connected = true;
          break;
        } catch (e) {
          lastErr = e instanceof Error ? e : new Error(String(e));
          // rate limit이면 다른 idc 재시도해도 같은 서명 서버에 막힘 — 즉시 중단해 429 악화 방지
          if (isRateLimitError(lastErr)) break;
        }
      }
      // 일시적 실패가 아니면(방송 중 아님·로그인 필요 등) 더 시도해도 같은 답이라 그만둔다.
      if (!connected && !transient(lastErr?.message ?? "")) break;
      if (!connected) console.warn(`[live-connect] 일시 실패로 재시도 ${attempt + 1}/3:`, lastErr?.message?.slice(0, 120));
    }
    if (!connected) throw lastErr;

    // 최초 연결 성공을 남긴다 — 초기 설정 게이트(로그인→연결)를 여는 조건이다.
    // 연결은 라이브 중에만 되므로 "지금 연결됨" 을 조건으로 걸면 비방송 시간에 앱을 못 쓴다.
    setSetting("tiktokConnectedOnce", true);

    // 접속 알림(Discord) — 수동(IPC)·자동(live-monitor) 연결 모두 여기서 전송.
    // 자동 연결 경로가 ping을 안 거쳐 틱톡 연결 알림이 누락되던 문제 방지.
    // tiktokId를 연결 직후 캡처해 넘김(getUsername() race 회피). 중복은 워커가 30분 dedup.
    // getUsername() 이 비면 워커는 tiktokId 없는 ping 으로 보고 "구글 로그인" 분기로 샌다.
    // 그 분기는 1시간 dedup 이라, 직전에 로그인 알림이 나갔으면 틱톡 연결이 통째로 침묵한다.
    // 연결에 성공한 아이디는 clean 으로 이미 갖고 있으므로 그걸 폴백으로 쓴다.
    const connectedId = tikLiveService.getUsername() || clean;
    void pingWorker(undefined, connectedId);

    // Worker KV에 활성 room 저장 — Cron이 읽어서 전수 수집
    const roomInfo = tikLiveService.getLastRoomInfo();
    if (roomInfo) {
      void net.fetch("https://api.tikke.kr/admin/rank/update-room", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-secret": ROOM_REPORT_TOKEN },
        body: JSON.stringify(roomInfo),
      }).catch((e) => console.error("[live-connect] update-room failed:", e));
    }
    return { ok: true };
  } catch (err) {
    // 호출부(live-monitor)가 번역된 문구를 다시 파싱하지 않도록 원문 기준 분류를 같이 준다
    return { error: koreanConnectError(err), rateLimited: isRateLimitError(err) };
  }
}
