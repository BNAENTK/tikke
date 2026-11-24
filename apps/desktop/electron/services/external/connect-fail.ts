// 연결 실패 문구를 한 가지 모양으로 만드는 도우미.
//
// 설치본에는 개발자 도구가 없다. `console.warn` 으로 남긴 원인은 방송인에게 안 보인다.
// 그래서 "왜 실패했는지" 를 **문구 자체**에 실어 상태 메시지로 화면까지 보낸다.
// 모양: `[YT-410] 라이브를 찾을 수 없습니다.` + 줄바꿈 뒤에 단계별 결과.
//
// 코드는 `<플랫폼 2글자>-<번호>` 다.
//   1xx 입력이 잘못됨 · 4xx 대상을 못 찾음(방송 안 켬 등) · 5xx 통신·서버 문제
// 플랫폼 — YT 유튜브 · TK 틱톡 · SP 숲 · CZ 치지직 · TW 트위치 · TN 투네이션 · RN 레드노트 · PD 팬더티비 · AP 알리페이

/** 실패 문구 만들기. `detail` 의 빈 값은 버린다. */
export function fail(code: string, message: string, detail: Array<string | undefined | null> = []): string {
  const parts = detail.filter((d): d is string => !!d && d.trim().length > 0);
  return parts.length ? `[${code}] ${message}\n· ${parts.join("\n· ")}` : `[${code}] ${message}`;
}

/**
 * JSON 으로 바꿔 본다. 순환 참조 등으로 실패하면 빈 문자열.
 * 안에 든 Error 는 그냥 두면 `{}` 로 굳는다(속성이 열거되지 않는다) — 이름·메시지만 꺼낸다.
 */
function safeJson(v: unknown): string {
  try {
    return JSON.stringify(v, (_k, val) =>
      val instanceof Error ? { name: val.name, message: val.message } : (val as unknown)) ?? "";
  } catch { return ""; }
}

/**
 * 예외에서 사람이 읽을 단서를 뽑는다.
 *
 * `String(err)` 은 메시지 없는 Error 에서 "Error" 만 내놓고, 객체면 "[object Object]" 가 된다
 * (틱톡 라이브러리가 실제로 그렇다). 그러면 오류 문구에 아무 단서가 안 남는다.
 * 그래서 스택만 빼고 **자기 속성을 훑어** 남긴다.
 */
export function describeError(err: unknown): string {
  if (err instanceof Error) {
    // 쓸 만한 메시지가 있으면 그것만 쓴다 — 속성을 다 늘어놓으면 화면이 지저분해지고
    // 정작 읽어야 할 한 줄이 묻힌다. 메시지가 빈 예외에서만 속성을 훑는다.
    if (err.message && err.message.trim()) return err.message;
    const parts: string[] = [];
    for (const k of Object.getOwnPropertyNames(err)) {
      if (k === "stack") continue;
      const v = (err as unknown as Record<string, unknown>)[k];
      if (v === null || v === undefined || typeof v === "function") continue;
      const text = typeof v === "object" ? safeJson(v) : String(v);
      if (!text || text === "{}" || text === '""') continue;
      parts.push(`${k}=${text.slice(0, 240)}`);
    }
    return parts.length ? parts.join(" ") : (err.name || "Error");
  }
  if (typeof err === "string") return err;
  return safeJson(err).slice(0, 300) || String(err);
}
