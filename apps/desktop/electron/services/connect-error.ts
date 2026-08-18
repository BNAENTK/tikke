// 틱톡 연결 실패 문구를 한국어로 바꾸는 공용 변환기 — live-connect(IPC 반환)와 tiklive(상태 방송)가 함께 쓴다.
//
// 예전엔 번역기가 두 벌이었다. live-connect 의 koreanConnectError 는 IPC 반환값에만 적용됐고,
// tiklive 는 자체 mapTikLiveError 로 상태를 먼저 방송했는데 거기엔 규칙이 적어 원문이 그대로 화면에 떴다
// (실측: "Invalid URL: ?version_code=180800&aid=1988..." 이 사용자 화면에 노출).
// 상태 방송이 IPC 반환보다 먼저 도착하므로, 두 경로가 같은 문구를 쓰지 않으면 번역이 소용없다.

/**
 * 서명 서버 요청 한도(429)인지 판정한다.
 * 원문(영어)과 번역된 한국어 문구를 모두 본다 — 예전엔 호출부가 번역된 문자열을 영어 정규식으로
 * 검사해 항상 false 가 나왔고, 그래서 429 인데도 "일시적" 으로 분류돼 10초마다 재시도했다.
 */
export function isRateLimitError(input: unknown): boolean {
  const e = input as { message?: unknown } | null;
  const raw = typeof input === "string"
    ? input
    : [typeof e?.message === "string" ? e.message : "", input instanceof Error ? "" : String(input ?? "")].join(" ");
  return /rate limit|429|too many|요청 한도/i.test(raw);
}

/** 연결 실패 원인을 한국어 안내로. 모르는 원인은 원문을 잘라 덧붙인다. */
export function koreanConnectError(err: unknown): string {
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
  console.error("[connect-error] 연결 실패 원문:", raw.slice(0, 300));
  return koreanConnectMessage(raw);
}

/** 이미 문자열로 들고 있는 원문을 번역할 때(상태 방송 경로). */
export function koreanConnectMessage(raw: string): string {
  const m = (raw ?? "").toLowerCase();
  if (!m) return "연결하지 못했습니다. 방송 중인지 확인하고 잠시 후 다시 시도하세요.";
  if (/isn'?t online|useroffline|user_not_found|not.*live|missing cursor/.test(m)) {
    return "지금 방송 중이 아닙니다. 방송을 시작한 뒤 연결하세요.";
  }
  // wsUrl 이 비어 쿼리스트링만 넘어온 경우 — 서명 서버가 주소를 안 준 것이라 잠시 뒤 풀린다.
  // 커넥터가 `${wsUrl}?${params}` 로 조립해서 주소 없이 "?version_code=..." 가 그대로 URL 이 된다.
  if (/invalid url/.test(m)) return "연결 주소를 받지 못했습니다(서명 서버 응답 문제). 잠시 후 자동으로 다시 시도합니다.";
  if (/rate limit|429|too many/.test(m)) return "서명 서버 요청 한도를 넘었습니다. 연결 페이지에서 '서명 API 키'를 입력하면 한도가 크게 늘어납니다(eulerstream.com 무료 발급). 키 없이 쓰면 IP 공용 한도라 자주 막힙니다.";
  if (/unexpected server response: 200|ws200/.test(m)) return "방송 서버가 아직 준비되지 않았습니다. 곧 다시 시도합니다.";
  if (/sessionid|websocket upgrade/.test(m)) return "TikTok Session ID가 필요합니다. 연결 페이지에서 sessionid 쿠키 값을 입력하세요.";
  if (/sign server|socket disconnected before secure tls/.test(m)) {
    return "TikTok 서명 서버 연결 실패. 방화벽/보안 프로그램이 연결을 차단하고 있습니다. VPN을 끄거나 보안 소프트웨어 설정을 확인하세요.";
  }
  if (/sign|signature/.test(m)) return "서명 서버 오류로 연결하지 못했습니다. 잠시 후 다시 시도하세요.";
  if (/not found|404/.test(m)) return "존재하지 않는 아이디입니다.";
  if (/timeout|timed out|etimedout|network|enotfound|getaddrinfo|econnreset/.test(m)) {
    return "네트워크 문제로 연결하지 못했습니다. 연결 상태를 확인하세요.";
  }
  if (/user doesn'?t login|20003/.test(m)) return "TikTok 로그인이 필요합니다. 로그인 후 다시 연결하세요.";
  // 단서가 아예 없으면 콜론 뒤가 비어 이상하게 보인다 — 문구를 나눠 둔다.
  return `연결하지 못했습니다: ${raw.slice(0, 120)}`;
}
