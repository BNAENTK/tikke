// 클라우드 릴레이 퍼블리셔 — TikTok LIVE 이벤트를 Cloudflare Worker로 전송
// writerToken은 이 파일 내부에서만 사용. 오버레이 URL에 절대 포함하지 않음.
import { getSetting, setSetting } from "./settings";

const WORKER_ROOMS_ENDPOINT = "/api/relay/rooms";
const WORKER_PUBLISH_ENDPOINT = "/api/relay/publish";

export interface RelayStatus {
  relayUrl: string;
  roomId: string;
  hasToken: boolean;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastError: string | null;
  sending: boolean;
}

let _status: RelayStatus = {
  relayUrl: "",
  roomId: "",
  hasToken: false,
  lastSuccessAt: null,
  lastErrorAt: null,
  lastError: null,
  sending: false,
};

// ── 초기화 ─────────────────────────────────────────────────────────────────

export async function initCloudRelay(): Promise<void> {
  console.log("[relay] initCloudRelay 시작");
  const relayUrl = getSetting("cloudRelayUrl");
  let roomId = getSetting("cloudRelayRoomId");
  let writerToken = getSetting("cloudRelayWriterToken");
  console.log("[relay] relayUrl:", relayUrl, "roomId:", roomId || "(없음)");

  // roomId/writerToken 없으면 Worker에서 자동 생성
  if (!roomId || !writerToken) {
    try {
      console.log("[relay] callWorker 호출...");
      const result = await callWorker("POST", `${relayUrl}${WORKER_ROOMS_ENDPOINT}`, null, {});
      console.log("[relay] callWorker 결과:", JSON.stringify(result).slice(0, 80));
      if (result.ok && result.data) {
        const data = result.data as { roomId: string; writerToken: string };
        roomId = data.roomId;
        writerToken = data.writerToken;
        setSetting("cloudRelayRoomId", roomId);
        setSetting("cloudRelayWriterToken", writerToken);
        console.log(`[relay] 새 roomId 생성: ${roomId}`);
      } else {
        console.error("[relay] roomId 자동 생성 실패:", result.error);
      }
    } catch (e) {
      console.error("[relay] Worker 연결 실패:", e);
    }
  }

  _status = {
    relayUrl,
    roomId,
    hasToken: !!writerToken,
    lastSuccessAt: null,
    lastErrorAt: null,
    lastError: null,
    sending: false,
  };
}

export function getRelayStatus(): RelayStatus {
  return { ..._status };
}

// ── 이벤트 발행 ─────────────────────────────────────────────────────────────

export async function publishEvent(type: string, payload: unknown): Promise<{ ok: boolean; error?: string }> {
  const relayUrl = getSetting("cloudRelayUrl");
  const writerToken = getSetting("cloudRelayWriterToken");

  if (!relayUrl) {
    const err = "relayUrl 미설정";
    _status.lastError = err; _status.lastErrorAt = Date.now();
    return { ok: false, error: err };
  }
  if (!writerToken) {
    const err = "writerToken 없음 — 릴레이 초기화 필요";
    _status.lastError = err; _status.lastErrorAt = Date.now();
    return { ok: false, error: err };
  }

  _status.sending = true;
  try {
    const result = await callWorker(
      "POST",
      `${relayUrl}${WORKER_PUBLISH_ENDPOINT}`,
      writerToken,
      { type, payload, timestamp: Date.now() },
    );

    if (result.ok) {
      _status.lastSuccessAt = Date.now();
      _status.lastError = null;
      _status.sending = false;
      return { ok: true };
    } else {
      _status.lastError = result.error ?? "알 수 없는 오류";
      _status.lastErrorAt = Date.now();
      _status.sending = false;
      return { ok: false, error: _status.lastError };
    }
  } catch (e) {
    const err = String(e);
    _status.lastError = err;
    _status.lastErrorAt = Date.now();
    _status.sending = false;
    console.error("[relay] publishEvent 실패:", e);
    return { ok: false, error: err };
  }
}

// ── 타입별 편의 메서드 ────────────────────────────────────────────────────

export const publishGift   = (data: unknown) => publishEvent("gift", data);
export const publishChat   = (data: unknown) => publishEvent("chat", data);
export const publishLike   = (data: unknown) => publishEvent("like", data);
export const publishFollow = (data: unknown) => publishEvent("follow", data);
export const publishShare  = (data: unknown) => publishEvent("share", data);
export const publishMember = (data: unknown) => publishEvent("member", data);

// ── 테스트 이벤트 ─────────────────────────────────────────────────────────

export function testGift() {
  return publishGift({
    nickname: "테스트 시청자",
    uniqueId: "test_user_001",
    giftName: "장미",
    giftId: 5655,
    diamondCount: 1,
    repeatCount: 1,
    profilePictureUrl: "",
    timestamp: Date.now(),
  });
}

export function testChat() {
  return publishChat({
    nickname: "테스트 시청자",
    uniqueId: "test_user_001",
    message: "안녕하세요! 테스트 채팅입니다 🎉",
    profilePictureUrl: "",
    timestamp: Date.now(),
  });
}

// ── roomId 재생성 ─────────────────────────────────────────────────────────

export async function regenerateRoom(): Promise<{ ok: boolean; roomId?: string; error?: string }> {
  const relayUrl = getSetting("cloudRelayUrl");
  if (!relayUrl) return { ok: false, error: "relayUrl 미설정" };

  // 기존 토큰 폐기
  const oldToken = getSetting("cloudRelayWriterToken");
  if (oldToken) {
    try {
      await callWorker("DELETE", `${relayUrl}${WORKER_ROOMS_ENDPOINT}`, oldToken, null);
    } catch {}
  }

  // 새 room 생성
  const result = await callWorker("POST", `${relayUrl}${WORKER_ROOMS_ENDPOINT}`, null, {});
  if (result.ok && result.data) {
    const data = result.data as { roomId: string; writerToken: string };
    setSetting("cloudRelayRoomId", data.roomId);
    setSetting("cloudRelayWriterToken", data.writerToken);
    _status.roomId = data.roomId;
    _status.hasToken = true;
    return { ok: true, roomId: data.roomId };
  }
  return { ok: false, error: result.error };
}

// ── 연결 확인 ─────────────────────────────────────────────────────────────

export async function checkRelayConnection(): Promise<{ ok: boolean; clientCount?: number; error?: string }> {
  const relayUrl = getSetting("cloudRelayUrl");
  const roomId   = getSetting("cloudRelayRoomId");
  const token    = getSetting("cloudRelayWriterToken");
  if (!relayUrl || !roomId || !token) return { ok: false, error: "릴레이 미설정" };

  const result = await callWorker("GET", `${relayUrl}/api/relay/rooms/${roomId}/info`, token, null);
  if (result.ok && result.data) {
    const data = result.data as { clientCount: number };
    return { ok: true, clientCount: data.clientCount };
  }
  return { ok: false, error: result.error };
}

// ── HTTP 헬퍼 ─────────────────────────────────────────────────────────────

// cloudOverlayService와 동일한 패턴 — bare fetch + 항상 JSON body
async function callWorker(
  method: string,
  url: string,
  token: string | null,
  body: unknown,
): Promise<{ ok: boolean; data?: unknown; error?: string }> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "Tikke-Desktop/1.0",
  };
  if (token) headers["Authorization"] = `Bearer ${token}`;
  const bodyStr = JSON.stringify(body ?? {});

  try {
    const res = await fetch(url, { method, headers, body: bodyStr });
    const text = await res.text();
    let data: unknown;
    try { data = JSON.parse(text); } catch { data = text; }
    if (!res.ok) {
      return { ok: false, error: (data as { error?: string })?.error ?? `HTTP ${res.status}` };
    }
    return { ok: true, data };
  } catch (e) {
    return { ok: false, error: String(e) };
  }
}
