// 시맨틀류 게임 어댑터 공통 인터페이스 + 정규화 응답 형태
// 게임마다 API/응답이 다르므로 각 어댑터가 자기 게임 응답을 NormalizedGuess로 변환한다.

export interface NormalizedGuess {
  word: string;
  simRaw: number;      // 코사인 유사도 raw (-1..1)
  simPct: number;      // 표기용 ×100 (소수 2자리)
  rank: number | null; // 상위 N위 안이면 숫자, 아니면 null
  isAnswer: boolean;   // 정답 단어
  invalid: boolean;    // 사전에 없는 단어 등 처리 불가
}

// browserFetch(ipc.ts) 주입용 최소 인터페이스. extra.headers로 커스텀 헤더 전달 가능(병합됨).
// Electron net.fetch Response가 구조적으로 만족한다.
export type Fetcher = (
  url: string,
  extra?: { headers?: Record<string, string> },
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export interface GameAdapter {
  id: string;   // "komantle"
  name: string; // "꼬맨틀"
  // 게임 키 획득/생성. 일일단어형은 오늘 식별자(번호/날짜), 세션형은 새 세션ID를 반환.
  // gameKey는 문자열(꼬맨틀=번호, 꼬오맨틀=세션ID, 뉴맨틀=날짜).
  startGame(fetcher: Fetcher): Promise<string>;
  // 단어 추측 → 정규화 결과
  guess(word: string, gameKey: string, fetcher: Fetcher): Promise<NormalizedGuess>;
  // 포기하고 정답 공개 (지원하는 게임만). 반환: 정답 단어 또는 null(실패/미지원)
  giveUp?(gameKey: string, fetcher: Fetcher): Promise<string | null>;
}

// 외부 게임 서버 장애를 "파싱 실패"로 오해하지 않게 상태코드와 본문 앞부분을 그대로 남긴다.
// (실측 2026-08-28: koo.bfy.kr 이 Cloudflare 522 + 본문 "error code: 522" 를 주는데,
//  이걸 그냥 res.json() 하면 SyntaxError 가 나서 우리 코드 버그처럼 보인다.)
export async function jsonOrThrow(
  res: { ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> },
  label: string,
): Promise<unknown> {
  if (!res.ok) {
    const body = await res.text().catch(() => "");
    throw new Error(`${label} 서버 응답 ${res.status}${body ? ` — ${body.slice(0, 80)}` : ""}`);
  }
  try {
    return await res.json();
  } catch {
    throw new Error(`${label} 응답이 JSON 이 아니다 (상태 ${res.status})`);
  }
}
