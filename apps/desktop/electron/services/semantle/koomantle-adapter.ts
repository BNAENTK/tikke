// 꼬오맨틀(koo.bfy.kr) 게임 어댑터 — 세션형(랜덤 정답, 무제한). GET /start → sess, GET /guess?word= + 헤더 word-sess
import type { GameAdapter, Fetcher, NormalizedGuess } from "./types";

const BASE = "https://koo.bfy.kr";

export const koomantleAdapter: GameAdapter = {
  id: "koomantle",
  name: "꼬오맨틀",

  async startGame(fetcher: Fetcher): Promise<string> {
    // GET /start → { sess }. 세션마다 랜덤 정답 생성(12h 만료).
    const res = await fetcher(`${BASE}/start`, { headers: { Referer: `${BASE}/static/single.html` } });
    const data = (await res.json()) as { sess?: string };
    if (!data?.sess) throw new Error("꼬오맨틀 세션(/start) 생성 실패");
    return data.sess;
  },

  async guess(word: string, gameKey: string, fetcher: Fetcher): Promise<NormalizedGuess> {
    const url = `${BASE}/guess?word=${encodeURIComponent(word)}`;
    const res = await fetcher(url, { headers: { "word-sess": gameKey, Referer: `${BASE}/static/single.html` } });
    const data = (await res.json()) as { sim?: number; rank?: number | string; detail?: unknown };

    // 무효 단어: sim 없음 / detail 존재 (꼬맨틀과 동일 엔진)
    if (data?.detail !== undefined || typeof data?.sim !== "number") {
      return { word, simRaw: 0, simPct: 0, rank: null, isAnswer: false, invalid: true };
    }
    const simRaw = data.sim;
    const rankNum = typeof data.rank === "number" ? data.rank : null;
    const isAnswer = (typeof data.rank === "string" && data.rank.includes("정답")) || simRaw >= 0.9999;
    return { word, simRaw, simPct: Math.round(simRaw * 10000) / 100, rank: rankNum, isAnswer, invalid: false };
  },

  async giveUp(gameKey: string, fetcher: Fetcher): Promise<string | null> {
    // GET /giveup + word-sess → { word: 정답 } (실측 확인)
    try {
      const res = await fetcher(`${BASE}/giveup`, { headers: { "word-sess": gameKey, Referer: `${BASE}/static/single.html` } });
      const data = (await res.json()) as { word?: string };
      return typeof data?.word === "string" && data.word ? data.word : null;
    } catch { return null; }
  },
};
