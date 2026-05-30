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
    const sessionId = getSetting("tiktokSessionId") ?? undefined;
    let lastErr: Error | null = null;
    let connected = false;
    for (const idc of IDC_LIST) {
      try {
        tikLiveService.setTargetIdc(idc);
        await tikLiveService.connect(clean, sessionId || undefined);
        setSetting("tiktokTargetIdc", idc);
        connected = true;
        break;
      } catch (e) {
        lastErr = e instanceof Error ? e : new Error(String(e));
      }
    }
    if (!connected) throw lastErr;

    crmSetBroadcasterId(clean);
    setSetting("lastConnectedUsername", clean);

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
