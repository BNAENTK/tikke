// TikTok 세션(tiktokSessionId) 보유 여부 — 로그인 전 사용자를 연결 화면에 묶어두는 게이트가 쓴다
import { useEffect, useState } from "react";

/** 로그인 성공 직후 사이드바 잠금이 바로 풀리도록 Connection 화면이 쏘는 이벤트 */
export const TIKTOK_SESSION_EVENT = "tikke:tiktok-session";

// 안전장치 — 세션 판정이 틀리면 사용자는 앱 전체를 못 쓴다. 잠금은 안내용이지
// 사용자를 가두는 장치가 아니므로, 스스로 빠져나갈 문을 항상 남겨 둔다.
// 이번 실행 동안만 유효하다(앱을 다시 켜면 다시 안내한다).
let bypassed = false;
export function bypassTikTokGate(): void {
  bypassed = true;
  window.dispatchEvent(new Event(TIKTOK_SESSION_EVENT));
}
export function isTikTokGateBypassed(): boolean { return bypassed; }

type SettingsApi = { get: (key: string) => Promise<unknown> };

// 원격 스위치 — 배포 없이 게이트를 끌 수 있어야 한다. 실사용에서 잘못 잠기는 사례가
// 나오면 KV 값 하나로 전 사용자에게 즉시 해제된다.
// 조회 실패·워커 장애 시에는 켜진 것으로 본다(원래 동작 유지).
let remoteGateOn: boolean | null = null;
async function fetchRemoteGate(): Promise<boolean> {
  if (remoteGateOn !== null) return remoteGateOn;
  try {
    const res = await fetch("https://api.tikke.kr/flags");
    if (!res.ok) return true;
    const j = (await res.json()) as { tiktokGate?: boolean };
    remoteGateOn = j.tiktokGate !== false;
  } catch {
    remoteGateOn = true;
  }
  return remoteGateOn;
}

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
      if (bypassed) { if (!dead) setReady(true); return; }
      void fetchRemoteGate().then((gateOn) => {
        if (dead) return;
        // 원격에서 껐으면 게이트 자체를 없앤 것처럼 통과시킨다
        if (!gateOn) { setReady(true); return; }
        void readSession().then((ok) => { if (!dead) setReady(ok); });
      });
      return;
      void readSession().then((ok) => { if (!dead) setReady(ok); });
    };
    sync();
    // 로그인 창은 별도 BrowserWindow 라 포커스가 돌아올 때 다시 본다.
    window.addEventListener(TIKTOK_SESSION_EVENT, sync);
    window.addEventListener("focus", sync);
    // main 이 쿠키에서 세션을 늦게 채운다. 초반 재시도만 두면 그 뒤에 채워졌을 때
    // 이벤트가 없는 한 영영 잠긴 채로 남는다 — 잠금이 걸린 동안에는 계속 확인한다.
    const timers = [1000, 3000, 6000].map((ms) => setTimeout(sync, ms));
    // ready 를 조건으로 걸면 deps 에 넣어야 하고, 그때마다 리스너가 재등록되며 이벤트를 놓친다.
    // 5초 폴링은 설정 조회 한 번이라 그냥 항상 돌린다(세션이 사라진 경우도 이걸로 잡힌다).
    const poll = setInterval(sync, 5000);
    return () => {
      dead = true;
      window.removeEventListener(TIKTOK_SESSION_EVENT, sync);
      window.removeEventListener("focus", sync);
      for (const t of timers) clearTimeout(t);
      clearInterval(poll);
    };
  }, []);

  return ready;
}
