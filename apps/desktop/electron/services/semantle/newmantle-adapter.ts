// 뉴맨틀(newmantle.kr) 게임 어댑터 — 일일단어(날짜 기반). GET api.newmantle.kr/v2/quizzes/<날짜>/guess/<word>
import { randomUUID } from "crypto";
import type { GameAdapter, Fetcher, NormalizedGuess } from "./types";

const API = "https://api.newmantle.kr";
const SITE = "https://www.newmantle.kr";
// 게스트 식별자 — 앱 실행마다 고정 UUID(서버 추적용, 인증 아님)
const GUEST_ID = randomUUID();

function todayKST(): string {
  // KST(UTC+9) 기준 오늘 날짜 YYYY-MM-DD. (자정 KST에 단어 변경)
  return new Date(Date.now() + 9 * 3600 * 1000).toISOString().slice(0, 10);
}

const HEADERS = { "x-guest-id": GUEST_ID, Origin: SITE, Referer: `${SITE}/` };

export const newmantleAdapter: GameAdapter = {
  id: "newmantle",
  name: "뉴맨틀",

  async startGame(_fetcher: Fetcher): Promise<string> {
    // 날짜 기반 — 네트워크 불필요. 오늘(KST) 날짜가 게임 키.
    return todayKST();
  },

  async guess(word: string, gameKey: string, fetcher: Fetcher): Promise<NormalizedGuess> {
    const url = `${API}/v2/quizzes/${gameKey}/guess/${encodeURIComponent(word)}`;
    const res = await fetcher(url, { headers: HEADERS });
    if (!res.ok) {
      return { word, simRaw: 0, simPct: 0, rank: null, isAnswer: false, invalid: true };
    }
    const data = (await res.json()) as { correct?: boolean; rank?: number; score?: number; answer?: string | null };
    if (typeof data?.score !== "number") {
      return { word, simRaw: 0, simPct: 0, rank: null, isAnswer: false, invalid: true };
    }
    // score는 이미 ×100(%). rank -1 = 1000위 밖. correct = 정답.
    const simPct = data.score;
    const rank = typeof data.rank === "number" && data.rank >= 0 ? data.rank : null;
    return {
      word,
      simRaw: simPct / 100,
      simPct: Math.round(simPct * 100) / 100,
      rank,
      isAnswer: data.correct === true,
      invalid: false,
    };
  },
};
