// TikTok 세션(tiktokSessionId) 보유 여부 — 로그인 전 사용자를 연결 화면에 묶어두는 게이트가 쓴다
import { useEffect, useState } from "react";

/** 로그인 성공 직후 사이드바 잠금이 바로 풀리도록 Connection 화면이 쏘는 이벤트 */
export const TIKTOK_SESSION_EVENT = "tikke:tiktok-session";

type SettingsApi = { get: (key: string) => Promise<unknown> };

async function readSession(): Promise<boolean> {
  try {
    const api = (window as unknown as { tikke?: { settings?: SettingsApi } }).tikke?.settings;
    const v = await api?.get("tiktokSessionId");
    return typeof v === "string" && v.trim().length > 0;
  } catch {
    return false;
  }
}

/**
 * `null` = 아직 확인 중. 확인 전에 false 로 잠그면 세션이 있는 사용자도 한순간 갇힌다
 * (세션은 main 이 앱 시작 시 쿠키에서 비동기로 채운다).
 */
export function useTikTokSession(): boolean | null {
  const [ready, setReady] = useState<boolean | null>(null);

  useEffect(() => {
    let dead = false;
    const sync = (): void => {
      void readSession().then((ok) => { if (!dead) setReady(ok); });
    };
    sync();
    // 로그인 창은 별도 BrowserWindow 라 포커스가 돌아올 때 다시 본다.
    window.addEventListener(TIKTOK_SESSION_EVENT, sync);
    window.addEventListener("focus", sync);
    // main 이 쿠키에서 세션을 늦게 채우는 경우가 있어 초반 몇 초는 짧게 다시 확인한다.
    const timers = [1000, 3000, 6000].map((ms) => setTimeout(sync, ms));
    return () => {
      dead = true;
      window.removeEventListener(TIKTOK_SESSION_EVENT, sync);
      window.removeEventListener("focus", sync);
      for (const t of timers) clearTimeout(t);
    };
  }, []);

  return ready;
}
