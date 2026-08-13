// 어느 방송 플랫폼에 붙는 빌드인지 — yukke(유튜브)와 tikke(틱톡)가 한 코드베이스를 쓴다.
// 연결 화면 문구와 사이드바 게이팅이 이 값 하나로 갈린다.
import { useEffect, useState } from "react";

export type Platform = "tiktok" | "youtube";

type TikkeWindow = { tikke?: { settings?: { get: (k: string) => Promise<unknown> } } };

let cached: Platform | null = null;

/**
 * 저장된 platform 설정. 처음 한 번만 읽고 이후엔 캐시를 쓴다
 * (방송 중에 바뀌는 값이 아니고, 화면마다 IPC 를 왕복할 이유가 없다).
 */
export function usePlatform(): Platform {
  const [platform, setPlatform] = useState<Platform>(cached ?? "tiktok");
  useEffect(() => {
    if (cached) return;
    const api = (window as unknown as TikkeWindow).tikke?.settings;
    if (!api) return;
    let alive = true;
    void api.get("platform").then((v) => {
      const p: Platform = v === "youtube" ? "youtube" : "tiktok";
      cached = p;
      if (alive) setPlatform(p);
    }).catch(() => { /* 못 읽으면 틱톡으로 둔다 */ });
    return () => { alive = false; };
  }, []);
  return platform;
}

/** 연결 입력칸 문구 — 틱톡은 아이디, 유튜브는 채널 핸들/영상 주소. */
export const CONNECT_LABEL: Record<Platform, string> = {
  tiktok: "TikTok 사용자 이름",
  youtube: "유튜브 채널 또는 라이브 주소",
};

export const CONNECT_HINT: Record<Platform, string> = {
  tiktok: "⚠ @ 없이 아이디만 입력 (예: tiktoklive123)",
  youtube: "⚠ 채널 핸들(@채널명) 또는 라이브 영상 주소를 넣으세요",
};

/** 유튜브(yukke) 전용 화면 — tikke 빌드에서는 숨긴다. */
export const YOUTUBE_ONLY_PAGES = ["ledboard", "endingcredits", "bingo", "scoreboard", "avatarchat"] as const;

/** 틱톡 전용 화면 — 유튜브 빌드에서는 숨긴다(빈 화면은 버그로 보인다). */
export const TIKTOK_ONLY_PAGES = ["leaguecutoffs", "leagueranking", "roomobserver", "autolike"] as const;
