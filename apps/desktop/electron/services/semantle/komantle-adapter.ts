// 꼬맨틀(semantle-ko.newsjel.ly) 게임 어댑터 — 일일단어. GET /guess/<번호>/<word>
import type { GameAdapter, Fetcher, NormalizedGuess } from "./types";
import { jsonOrThrow } from "./types";

const BASE = "https://semantle-ko.newsjel.ly";

export const komantleAdapter: GameAdapter = {
  id: "komantle",
  name: "꼬맨틀",

  async startGame(fetcher: Fetcher): Promise<string> {
    // GET /today → { answer_id, ... }. 게임번호 = answer_id. (정적 HTML엔 없고 JS가 동적 로드.)
    const res = await fetcher(`${BASE}/today`);
    const data = (await jsonOrThrow(res, "꼬맨틀 /today")) as { answer_id?: number };
    if (typeof data?.answer_id !== "number") throw new Error("꼬맨틀 게임번호(/today) 파싱 실패");
    return String(data.answer_id);
  },

  async guess(word: string, gameKey: string, fetcher: Fetcher): Promise<NormalizedGuess> {
    const url = `${BASE}/guess/${gameKey}/${encodeURIComponent(word)}`;
    const res = await fetcher(url);
    // 서버 장애(5xx)는 던진다 — 무효 단어로 캐시되면 복구 후에도 그 단어가 계속 무효로 남는다.
    if (res.status >= 500) throw new Error(`꼬맨틀 /guess 서버 응답 ${res.status}`);
    const data = (await res.json()) as { sim?: number; rank?: number | string; detail?: unknown };

    // 무효 단어: { detail: { type: "InvalidGuess", ... } }
    if (data?.detail !== undefined) {
      return { word, simRaw: 0, simPct: 0, rank: null, isAnswer: false, invalid: true };
    }
    const simRaw = typeof data.sim === "number" ? data.sim : 0;
    const rankNum = typeof data.rank === "number" ? data.rank : null;
    const isAnswer = data.rank === "정답!" || simRaw >= 0.9999;
    return { word, simRaw, simPct: Math.round(simRaw * 10000) / 100, rank: rankNum, isAnswer, invalid: false };
  },
};
