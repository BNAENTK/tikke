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

type TikkeApi = {
  tiktokSessionStatus?: () => Promise<{ valid: boolean; reason?: string }>;
  settings?: { get: (key: string) => Promise<unknown> };
};

// 원격 스위치 — 배포 없이 게이트를 끌 수 있어야 한다. 실사용에서 잘못 잠기는 사례가
// 나오면 KV 값 하나로 전 사용자에게 즉시 해제된다.
// 조회 실패·워커 장애 시에는 켜진 것으로 본다(원래 동작 유지).
let remoteGateOn: boolean | null = null;
let remoteGateAt = 0;
// 영구 캐시하면 스위치를 내려도 이미 잠긴 사용자는 재시작 전까지 갇힌다 — 비상용인데 늦으면 소용없다.
const REMOTE_GATE_TTL_MS = 60 * 1000;
async function fetchRemoteGate(): Promise<boolean> {
  if (remoteGateOn !== null && Date.now() - remoteGateAt < REMOTE_GATE_TTL_MS) return remoteGateOn;
  remoteGateAt = Date.now();
  try {
    // 렌더러에서 직접 fetch 하면 CORS 로 막힌다(워커에 Access-Control-Allow-Origin 없음).
    // 그러면 catch 로 떨어져 항상 "켜짐" 이 되고 원격 스위치가 무력화된다 — main 을 거친다.
    const api = (window as unknown as { tikke?: { flags?: { get: () => Promise<{ tiktokGate: boolean }> } } }).tikke?.flags;
    if (!api) return true;
    const j = await api.get();
    remoteGateOn = j.tiktokGate !== false;
  } catch {
    remoteGateOn = true;
  }
  return remoteGateOn;
}

/**
 * 저장된 tiktokSessionId 는 **만료돼도 문자열이 그대로 남는다**. 값 유무만 보면
 * 만료된 사용자가 게이트를 그냥 통과해, 정작 안내가 필요한 사람을 못 잡는다.
 * 그래서 쿠키를 보는 session-status 로 판정한다(네트워크를 타지 않는다).
 */
async function readSession(): Promise<boolean> {
  try {
    const api = (window as unknown as { tikke?: TikkeApi }).tikke;
    if (!api?.tiktokSessionStatus) return true; // 브릿지가 없는 구버전이면 잠그지 않는다
    const r = await api.tiktokSessionStatus();
    // TikTok 로그인까지만 요구한다. 방송 시작 전에 미리 맞춰 둬야 하는 설정이 많아서,
    // 연결까지 강제하면 라이브를 켜기 전에는 앱을 아예 못 쓰게 된다.
    // 연결은 게이트가 아니라 말풍선 안내로 유도한다.
    return r.valid === true;
  } catch {
    // 판정 자체가 실패하면 잠그지 않는다 — 갇히는 쪽이 못 잡는 쪽보다 나쁘다
    return true;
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
