// TikTok LIVE 연결 공용 로직 — IPC 핸들러와 백그라운드 감시기가 함께 사용
import { net } from "electron";
import { tikLiveService } from "./tiklive";
import { getSetting, setSetting } from "./settings";
import { setBroadcasterId as crmSetBroadcasterId } from "./crm-collector";

const IDC_LIST = ["alisg", "useast1a", "useast2a"];

export async function connectLive(username: string): Promise<{ ok: true } | { error: string }> {
  const clean = username.trim().replace(/^@/, "");
  if (!clean) return { error: "유효한 사용자 이름을 입력하세요." };

  try {
    // 시도 시작 시점에 대상 아이디 저장 — 연결이 실패해도 자동 감시(live-monitor)가
    // 마지막으로 "시도한" 아이디를 대상으로 하게. 성공 시에만 저장하면 새 아이디 연결
    // 실패 후 감시기가 계속 옛 아이디로 자동 연결하는 문제 발생.
    setSetting("lastConnectedUsername", clean);
    const sessionId = getSetting("tiktokSessionId") ?? undefined;
    let lastErr: Error | null = null;
    let connected = false;
    // sessionId 없으면 ttTargetIdc가 연결 옵션에 안 들어가 IDC 3회가 전부 동일 시도 —
    // 서명 요청만 3배로 낭비돼 429를 가속함. 이 경우 1회만 시도.
    const idcList = sessionId ? IDC_LIST : IDC_LIST.slice(0, 1);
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

    // Worker KV에 활성 room 저장 — Cron이 읽어서 전수 수집
    const roomInfo = tikLiveService.getLastRoomInfo();
    if (roomInfo) {
      void net.fetch("https://api.tikke.kr/admin/rank/update-room", {
        method: "POST",
        headers: { "Content-Type": "application/json", "x-admin-secret": "tikke-admin-2024" },
        body: JSON.stringify(roomInfo),
      }).catch((e) => console.error("[live-connect] update-room failed:", e));
    }
    return { ok: true };
  } catch (err) {
    return { error: err instanceof Error ? err.message : String(err) };
  }
}
