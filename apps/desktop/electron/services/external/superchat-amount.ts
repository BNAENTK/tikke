// 유튜브 슈퍼챗 금액 문자열을 정수(원)로 바꾸는 유틸 — 소비자들이 전부 정수 비교를 하기 때문이다.
//
// 틱톡은 diamondCount 가 전 세계 동일한 정수라 그냥 쓰면 됐다. 유튜브 슈퍼챗은
// **문자열이고 시청자마다 통화가 다르다**(₩5,000 / US$2.00 / ¥500 / €1.50).
//
// ⚠ parseInt("5,000") 은 5 다. 이 코드베이스에서 이미 한 번 크게 터졌다
// (리그 컷 gap 전면 오염, 2026-07-13). 그래서 숫자만 남기고 파싱한다.

/** 통화별 대략 환율(원). 정확한 시세가 아니라 **구간 비교용 근사**다. */
const FALLBACK_KRW: Record<string, number> = {
  KRW: 1, USD: 1400, JPY: 9.5, EUR: 1500, GBP: 1750, TWD: 44,
  HKD: 180, SGD: 1040, AUD: 920, CAD: 1020, PHP: 24, THB: 39,
  VND: 0.055, IDR: 0.086, INR: 16.5, BRL: 250, MXN: 70, RUB: 15, CNY: 195,
  // 표에 없는 통화의 슈퍼챗은 **통째로 사라졌다**(출시 전 점검 2026-10-06 — 알림·장부 모두 없음).
  // 유튜브 슈퍼챗이 받는 나머지 통화를 USD 1,400원 기준 근사로 채운다(시세 확인 필요 — 구간 비교용).
  NZD: 830, CHF: 1570, MYR: 310, PLN: 350, ZAR: 77, SEK: 133, NOK: 130, DKK: 200,
  ILS: 380, TRY: 35, UAH: 34, CZK: 62, HUF: 3.9, RON: 305, BGN: 770, ISK: 10,
  AED: 380, SAR: 373, QAR: 385, KWD: 4550, BHD: 3700, OMR: 3640, JOD: 1970, EGP: 28,
  MAD: 140, NGN: 0.9, KES: 10.8, GHS: 95, PKR: 5, BDT: 11.5, LKR: 4.6, NPR: 10.4,
  KZT: 2.8, GEL: 515, AZN: 820, BYN: 430, RSD: 13, MKD: 24, ARS: 1.4, CLP: 1.5,
  COP: 0.35, PEN: 375, UYU: 35, BOB: 200, PYG: 0.18, CRC: 2.8, GTQ: 180, HNL: 56,
  NIO: 38, DOP: 23, JMD: 8.9,
};

/** 소수점이 없는 통화 — 점·쉼표는 늘 천 단위 구분이다. */
const ZERO_DECIMAL = new Set(["KRW", "JPY", "VND", "IDR", "CLP", "COP", "PYG", "ISK", "HUF", "UGX", "KZT"]);

// 기호/코드 → ISO 코드. 긴 것부터 봐야 "US$" 가 "$" 로 먼저 잡히지 않는다.
const SYMBOLS: Array<[string, string]> = [
  ["US$", "USD"], ["CA$", "CAD"], ["AU$", "AUD"], ["HK$", "HKD"], ["NT$", "TWD"], ["NZ$", "NZD"],
  ["SG$", "SGD"], ["R$", "BRL"], ["MX$", "MXN"], ["CN¥", "CNY"], ["JP¥", "JPY"],
  ["₩", "KRW"], ["¥", "JPY"], ["€", "EUR"], ["£", "GBP"], ["₱", "PHP"], ["฿", "THB"],
  ["₫", "VND"], ["₹", "INR"], ["Rp", "IDR"], ["₽", "RUB"], ["₪", "ILS"], ["₺", "TRY"], ["₴", "UAH"],
  ["₸", "KZT"], ["₡", "CRC"], ["zł", "PLN"], ["$", "USD"],
];

export interface ParsedAmount {
  /** 원화 정수 — 소비자(탑기프트·사운드룰·게임)가 쓰는 값 */
  krw: number;
  /** 원문에서 읽은 금액 그대로 */
  value: number;
  /** ISO 통화 코드. 못 알아보면 "" */
  currency: string;
  /** 원문 문자열 */
  raw: string;
}

/**
 * 슈퍼챗 금액 문자열 파싱.
 *
 * 못 알아보는 형식이면 krw 0 을 돌려준다 — **틀린 숫자를 만들어내지 않는다.**
 * 0 이면 소비자들이 "선물 아님"으로 다루므로 조용히 빠지지 잘못 켜지지 않는다.
 */
export function parseSuperChatAmount(
  raw: string | null | undefined,
  rates: Record<string, number> = FALLBACK_KRW,
): ParsedAmount {
  const s = String(raw ?? "").trim();
  if (!s) return { krw: 0, value: 0, currency: "", raw: s };

  // 1) 통화 알아내기 — 기호 우선, 없으면 3글자 코드
  let currency = "";
  for (const [sym, code] of SYMBOLS) {
    if (s.includes(sym)) { currency = code; break; }
  }
  if (!currency) {
    const m = /\b([A-Z]{3})\b/.exec(s.toUpperCase());
    if (m && rates[m[1]] !== undefined) currency = m[1];
  }

  // 2) 숫자만 남기기. 콤마는 천단위 구분, 마침표는 소수점으로 본다.
  //    유럽식(1.234,56)은 콤마가 소수점이라 뒤집어 해석한다.
  const numPart = s.replace(/[^\d.,]/g, "");
  if (!numPart) return { krw: 0, value: 0, currency, raw: s };

  //    둘 다 있으면 **뒤에 오는 쪽이 소수점**이고 앞의 것은 천단위 구분이다.
  //    하나만 있으면 그 뒤 자릿수로 가른다 — 딱 3자리면 천단위(5,000), 아니면 소수점(1,50).
  //    ⚠ "뒤에 오는 쪽이 소수점" 규칙을 하나만 있을 때도 적용하면 ₩5,000 이 5 가 된다.
  // 소수점을 안 쓰는 통화(원·엔·칠레 페소 등)는 "5.000" 의 점도 천 단위다(리뷰 2026-10-06 — 5원으로 읽혀 1/1000 로 들어갔다).
  if (ZERO_DECIMAL.has(currency) && /^\d{1,3}([.,]\d{3})+$/.test(numPart)) {
    const v = Number(numPart.replace(/[.,]/g, ""));
    const rate = rates[currency];
    return { krw: rate === undefined ? 0 : Math.round(v * rate), value: v, currency, raw: s };
  }
  const lastComma = numPart.lastIndexOf(",");
  const lastDot = numPart.lastIndexOf(".");
  const decimalSep =
    lastComma >= 0 && lastDot >= 0 ? (lastComma > lastDot ? "," : ".")
    : lastComma >= 0 ? (numPart.length - lastComma - 1 === 3 ? "" : ",")
    : lastDot >= 0 ? (numPart.length - lastDot - 1 === 3 && (numPart.match(/\./g) ?? []).length > 1 ? "" : ".")
    : "";
  let normalized: string;
  if (decimalSep === ",") normalized = numPart.replace(/\./g, "").replace(/,/g, ".");
  else if (decimalSep === ".") normalized = numPart.replace(/,/g, "");
  else normalized = numPart.replace(/[.,]/g, "");   // 전부 천단위 구분
  const value = Number.parseFloat(normalized);
  if (!Number.isFinite(value) || value < 0) return { krw: 0, value: 0, currency, raw: s };

  // 3) 원화로. 통화를 모르면 환산하지 않는다(0) — 잘못된 배수보다 누락이 낫다.
  const rate = currency ? rates[currency] : undefined;
  const krw = rate === undefined ? 0 : Math.round(value * rate);
  return { krw, value, currency, raw: s };
}
