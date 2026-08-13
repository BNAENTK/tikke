// TikTok LIVE 연결 공용 로직 — IPC 핸들러와 백그라운드 감시기가 함께 사용
import { net } from "electron";
import { tikLiveService } from "./tiklive";
import { getSetting, setSetting } from "./settings";
import { setBroadcasterId as crmSetBroadcasterId } from "./crm-collector";
import { pingWorker } from "./ping";
import { youtubeLiveService } from "./youtube-live";

const IDC_LIST = ["alisg", "useast1a", "useast2a"];

// 활성 방 등록 전용 저권한 토큰. 클라이언트에 들어가는 값이라 관리자 시크릿과 분리돼 있고,
// 이 토큰으로는 방 등록 외에 아무것도 못 한다(워커 /admin/rank/update-room 만 허용).
// 예전에는 관리자 시크릿을 그대로 박아 뒀는데, 값이 맞지 않아 방 등록이 계속 403 으로 실패하고 있었다.
const ROOM_REPORT_TOKEN = "rr_4Yy6yvmEvL8u0IBG6AUI19ea";

/** 유튜브 연결 — 성공 시 틱톡과 똑같이 ping 을 보내 접속 알림이 나가게 한다. */
async function connectYoutube(input: string): Promise<{ ok: true } | { error: string }> {
  try {
    await youtubeLiveService.connect(input);
    setSetting("lastConnectedUsername", input);
    const connectedId = youtubeLiveService.getUsername() || input;
    crmSetBroadcasterId(connectedId);
    void pingWorker(undefined, connectedId);
    return { ok: true };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[live-connect] 유튜브 연결 실패:", msg);
    return { error: msg };
  }
}

export async function connectLive(username: string): Promise<{ ok: true } | { error: string }> {
  const clean = username.trim().replace(/^@/, "");
  if (!clean) return { error: "유효한 사용자 이름을 입력하세요." };

  // 유튜브(yukke)는 서명·IDC 순회가 없다. 채널 핸들이나 영상 URL 로 바로 붙는다.
  if (getSetting("platform") === "youtube") return connectYoutube(username.trim());

  try {
    // 시도 시작 시점에 대상 아이디 저장 — 연결이 실패해도 자동 감시(live-monitor)가
    // 마지막으로 "시도한" 아이디를 대상으로 하게. 성공 시에만 저장하면 새 아이디 연결
    // 실패 후 감시기가 계속 옛 아이디로 자동 연결하는 문제 발생.
    setSetting("lastConnectedUsername", clean);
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
        if (/rate limit|429|too many/i.test(lastErr.message)) break;
      }
    }
    if (!connected) throw lastErr;

    crmSetBroadcasterId(clean);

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
    return { error: koreanConnectError(err) };
  }
}

// 연결 실패 문구를 한국어로 — 라이브러리가 던지는 원문이 그대로 사용자에게 보였다.
// 원문은 로그로만 남기고 화면에는 이유와 다음 행동이 보이게 한다.
function koreanConnectError(err: unknown): string {
  // 메시지가 비는 경우가 있다(커넥터가 문자열로 reject 하거나 빈 Error 를 던진다).
  // 그때는 클래스 이름이 유일한 단서라 name 까지 합쳐서 본다.
  const e = err as { message?: unknown; name?: unknown } | null;
  const parts = [
    typeof e?.message === "string" ? e.message : "",
    // 이름이 그냥 Error/TypeError 면 단서가 아니라 잡음이라 버린다.
    typeof e?.name === "string" && !/^(Error|TypeError|Object)$/.test(e.name) ? e.name : "",
    err instanceof Error ? "" : String(err ?? ""),
  ].filter(Boolean);
  const raw = parts.join(" ").trim();
  const m = raw.toLowerCase();
  console.error("[live-connect] 연결 실패 원문:", raw.slice(0, 300));
  if (/isn'?t online|useroffline|user_not_found|not.*live/.test(m)) return "지금 방송 중이 아닙니다. 방송을 시작한 뒤 연결하세요.";
  // wsUrl 이 비어 쿼리스트링만 넘어온 경우 — 서명 서버가 주소를 안 준 것이라 잠시 뒤 풀린다.
  if (/invalid url/.test(m)) return "연결 주소를 받지 못했습니다(서명 서버 응답 문제). 잠시 후 자동으로 다시 시도합니다.";
  if (/rate limit|429|too many/.test(m)) return "서명 서버 요청 한도를 넘었습니다. 잠시 후 다시 시도하세요.";
  if (/unexpected server response: 200|ws200/.test(m)) return "방송 서버가 아직 준비되지 않았습니다. 곧 다시 시도합니다.";
  if (/sign|signature/.test(m)) return "서명 서버 오류로 연결하지 못했습니다. 잠시 후 다시 시도하세요.";
  if (/timeout|etimedout|network|enotfound|econnreset/.test(m)) return "네트워크 문제로 연결하지 못했습니다. 연결 상태를 확인하세요.";
  if (/user doesn'?t login|20003/.test(m)) return "TikTok 로그인이 필요합니다. 로그인 후 다시 연결하세요.";
  // 단서가 아예 없으면 콜론 뒤가 비어 이상하게 보인다 — 문구를 나눠 둔다.
  return raw ? `연결하지 못했습니다: ${raw.slice(0, 120)}` : "연결하지 못했습니다. 방송 중인지 확인하고 잠시 후 다시 시도하세요.";
}
