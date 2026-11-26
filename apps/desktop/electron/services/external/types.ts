// 외부 플랫폼(유튜브·치지직·투네이션·펀네이션) 이벤트 모양 — 유케 services/types.ts 에서 tikke 가 쓰는 부분만 옮겼다.
//
// 어댑터는 이 모양으로 내보내고, ./index.ts 가 TikkeEvent 로 바꿔 TikTok 과 같은 파이프라인에 넣는다.

/** 후원·채팅이 어디서 왔는지. */
export type Source = "youtube" | "chzzk" | "toonation" | "funnation";

export interface User {
  /** 소스 안에서 고유한 값. */
  id: string;
  nickname: string;
  avatarUrl?: string;
  /** 투네이션 칭호("블루 다이아" 등). 없으면 비운다. */
  gradeText?: string;
}

interface Base {
  id: string;
  source: Source;
  timestamp: number;
  user: User;
}

/** 채팅에 섞여 온 그림 이모지(유튜브 멤버십 이모지 등). 본문에는 `:이름:` 으로 남는다. */
export interface Emote {
  code: string;
  url: string;
}

export interface ChatEvent extends Base {
  type: "chat";
  message: string;
  emotes?: Emote[];
}

/** 후원 한 건. `amount` 는 소스 단위 그대로(원). 코인 환산은 ./index.ts 가 한다. */
export interface DonationEvent extends Base {
  type: "donation";
  amount: number;
  unit: "krw";
  /** 화면에 그대로 보여줄 원문 표기 ("₩10,000", "5,000원") */
  raw: string;
  /** 후원 종류 이름 (슈퍼챗 / 슈퍼스티커 / 치즈 / 투네이션 / 펀네이션) */
  kind: string;
  message?: string;
  emotes?: Emote[];
}

export type ExtEvent = ChatEvent | DonationEvent;

/** 표시 문자열에서 수량을 뽑는다. `parseInt("5,000")` 은 5 가 된다 — 콤마를 먼저 지운다. */
export function parseAmount(v: unknown, allowDecimal = false): number {
  if (typeof v === "number") return Number.isFinite(v) ? v : 0;
  if (typeof v !== "string") return 0;
  const cleaned = v.replace(/[,\s]/g, "");
  // 음수는 후원이 아니다.
  if (/^-/.test(cleaned)) return 0;
  // 지수 표기("1e5")는 숫자로 통째로 읽는다.
  if (/^\+?\d+(?:\.\d+)?e[+-]?\d+$/i.test(cleaned)) {
    const n = Number(cleaned);
    return Number.isFinite(n) && n > 0 ? (allowDecimal ? n : Math.trunc(n)) : 0;
  }
  const m = (allowDecimal ? /\d+(?:\.\d+)?/ : /\d+/).exec(cleaned);
  if (!m) return 0;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : 0;
}
