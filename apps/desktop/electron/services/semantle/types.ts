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

// browserFetch(ipc.ts) 주입용 최소 인터페이스. Electron net.fetch Response가 구조적으로 만족한다.
export type Fetcher = (
  url: string,
  extra?: Record<string, unknown>,
) => Promise<{ ok: boolean; status: number; json(): Promise<unknown>; text(): Promise<string> }>;

export interface GameAdapter {
  id: string;   // "komantle"
  name: string; // "꼬맨틀"
  // 오늘의 퍼즐 번호 조회
  fetchGameNumber(fetcher: Fetcher): Promise<number>;
  // 단어 추측 → 정규화 결과
  guess(word: string, gameNumber: number, fetcher: Fetcher): Promise<NormalizedGuess>;
}
