// 뉴맨틀(newmantle.kr) 게임 어댑터 — 일일단어(날짜 기반). GET api/v2/quizzes/<YYYY-MM-DD>/guess/<word> + 헤더 x-guest-id
import type { GameAdapter, Fetcher, NormalizedGuess } from "./types";
import { randomUUID } from "node:crypto";

const API = "https://api.newmantle.kr/v2/quizzes";

// 게스트 식별자 — 등록 불필요, 아무 uuid나 200(실측 2026-09). 없으면 401. 세션 동안 고정.
const GUEST_HEADERS = { "x-guest-id": randomUUID() };

// KST(UTC+9, DST 없음) 기준 오늘 날짜 YYYY-MM-DD — 자정(KST)마다 정답 교체.
// UTC epoch 에 +9h 후 UTC getter(toISOString)만 사용 → 로컬 TZ/DST 무관. (db-watch.ts 와 동일 관용구)
function kstToday(): string {
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

export const newmantleAdapter: GameAdapter = {
  id: "newmantle",
  name: "뉴맨틀",

  async startGame(_fetcher: Fetcher): Promise<string> {
    // 일일단어 — 네트워크 불필요. gameKey = 오늘 날짜(KST).
    return kstToday();
  },

  async guess(word: string, gameKey: string, fetcher: Fetcher): Promise<NormalizedGuess> {
    const url = `${API}/${gameKey}/guess/${encodeURIComponent(word)}`;
    const res = await fetcher(url, { headers: GUEST_HEADERS });
    // 서버 장애(5xx)는 던진다 — 무효 단어로 캐시되면 복구 후에도 그 단어가 계속 무효로 남는다.
    if (res.status >= 500) throw new Error(`뉴맨틀 /guess 서버 응답 ${res.status}`);
    const data = (await res.json()) as {
      correct?: boolean;
      rank?: number | null;
      score?: number | null;
      detail?: unknown;
    };

    // 정답: { correct:true, score:null, rank:null, answer:{...} }.
    // score 가 null 이라 무효 판정보다 반드시 먼저 검사한다(순서 바뀌면 정답이 무효로 버려짐).
    if (data?.correct === true) {
      return { word, simRaw: 1, simPct: 100, rank: null, isAnswer: true, invalid: false };
    }

    // 무효 단어: 404 { detail:"Invalid guess request" } / score 가 숫자가 아님.
    if (res.status === 404 || data?.detail !== undefined || typeof data?.score !== "number") {
      return { word, simRaw: 0, simPct: 0, rank: null, isAnswer: false, invalid: true };
    }

    // 일반: { correct:false, rank:-1, score:61.71 }. score 는 이미 ×100, rank -1=미순위.
    const simPct = data.score;
    const rank = typeof data.rank === "number" && data.rank >= 0 ? data.rank : null;
    return { word, simRaw: simPct / 100, simPct: Math.round(simPct * 100) / 100, rank, isAnswer: false, invalid: false };
  },

  async giveUp(gameKey: string, fetcher: Fetcher): Promise<string | null> {
    // GET /<YYYY-MM-DD>/give-up → { word, tag, description } (실측 확인). 정답 단어만 사용.
    try {
      const res = await fetcher(`${API}/${gameKey}/give-up`, { headers: GUEST_HEADERS });
      const data = (await res.json()) as { word?: string };
      return typeof data?.word === "string" && data.word ? data.word : null;
    } catch {
      return null;
    }
  },
};
