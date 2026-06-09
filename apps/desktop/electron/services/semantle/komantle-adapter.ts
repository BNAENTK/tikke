// 꼬맨틀(semantle-ko.newsjel.ly) 게임 어댑터 — GET /guess/<n>/<word>, 게임번호는 홈페이지에서 파싱
import type { GameAdapter, Fetcher, NormalizedGuess } from "./types";

const BASE = "https://semantle-ko.newsjel.ly";

export const komantleAdapter: GameAdapter = {
  id: "komantle",
  name: "꼬맨틀",

  async fetchGameNumber(fetcher: Fetcher): Promise<number> {
    // GET /today → { answer_id, 1st_score, 10th_score, 1000th_score, ... }. 게임번호 = answer_id.
    // (게임번호는 정적 HTML에 없고 JS가 /today로 동적 로드함.)
    const res = await fetcher(`${BASE}/today`);
    const data = (await res.json()) as { answer_id?: number };
    if (typeof data?.answer_id !== "number") throw new Error("꼬맨틀 게임번호(/today) 파싱 실패");
    return data.answer_id;
  },

  async guess(word: string, gameNumber: number, fetcher: Fetcher): Promise<NormalizedGuess> {
    const url = `${BASE}/guess/${gameNumber}/${encodeURIComponent(word)}`;
    const res = await fetcher(url);
    const data = (await res.json()) as { sim?: number; rank?: number | string; detail?: unknown };

    // 무효 단어: { detail: { type: "InvalidGuess", ... } }
    if (data?.detail !== undefined) {
      return { word, simRaw: 0, simPct: 0, rank: null, isAnswer: false, invalid: true };
    }

    const simRaw = typeof data.sim === "number" ? data.sim : 0;
    const rankNum = typeof data.rank === "number" ? data.rank : null;
    // 정답: rank === "정답!" (또는 sim 1.0)
    const isAnswer = data.rank === "정답!" || simRaw >= 0.9999;
    return {
      word,
      simRaw,
      simPct: Math.round(simRaw * 10000) / 100,
      rank: rankNum,
      isAnswer,
      invalid: false,
    };
  },
};
