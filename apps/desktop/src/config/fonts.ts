// 오버레이용 Google Fonts 카탈로그 + font-family 유틸리티

export interface FontEntry {
  value: string;
  label: string;
  /** Google Fonts 외 외부 CSS URL (font-face 포함) */
  cdnUrl?: string;
}

export const LATIN_FONTS: FontEntry[] = [
  { value: "", label: "(기본값)" },   // label 은 번역 키 — 그리는 자리에서 t() 로 감싼다
  // 기본 폰트
  { value: "Open Sans",            label: "Open Sans" },
  { value: "Roboto",               label: "Roboto" },
  { value: "Lato",                 label: "Lato" },
  { value: "Source Sans 3",         label: "Source Sans 3" },
  { value: "Noto Sans",            label: "Noto Sans" },
  // 장식 폰트
  { value: "Macondo",              label: "Macondo" },
  { value: "Exo 2",                label: "Exo 2" },
  { value: "Koulen",               label: "Koulen" },
  { value: "Lacquer",              label: "Lacquer" },
  { value: "Sriracha",             label: "Sriracha" },
  { value: "Monoton",              label: "Monoton" },
  { value: "Major Mono Display",   label: "Major Mono Display" },
  // 재미있는 폰트
  { value: "Pacifico",             label: "Pacifico" },
  { value: "Chewy",                label: "Chewy" },
  { value: "Shrikhand",            label: "Shrikhand" },
  { value: "Syncopate",            label: "Syncopate" },
  { value: "Luckiest Guy",         label: "Luckiest Guy" },
  { value: "Bangers",              label: "Bangers" },
  // 손글씨
  { value: "Kalam",                label: "Kalam" },
  { value: "Permanent Marker",     label: "Permanent Marker" },
  { value: "Gloria Hallelujah",    label: "Gloria Hallelujah" },
  { value: "Sacramento",           label: "Sacramento" },
  { value: "Shadows Into Light",   label: "Shadows Into Light" },
  { value: "Indie Flower",         label: "Indie Flower" },
  // 디스플레이 & 아트
  { value: "Codystar",             label: "Codystar" },
  { value: "Geo",                  label: "Geo" },
  { value: "Cinzel Decorative",    label: "Cinzel Decorative" },
  { value: "DM Serif Display",     label: "DM Serif Display" },
  { value: "Mountains of Christmas", label: "Mountains of Christmas" },
  { value: "Fontdiner Swanky",     label: "Fontdiner Swanky" },
  { value: "Akronim",              label: "Akronim" },
  { value: "Caesar Dressing",      label: "Caesar Dressing" },
  { value: "Eater",                label: "Eater" },
  { value: "Faster One",           label: "Faster One" },
  // 모노스페이스
  { value: "Press Start 2P",       label: "Press Start 2P" },
];

const CDN = "https://cdn.jsdelivr.net/gh/projectnoonnu";

export const KOREAN_FONTS: FontEntry[] = [
  { value: "", label: "(기본값)" },
  // 기본 한국어
  { value: "Noto Sans KR",         label: "Noto Sans KR" },
  { value: "Pretendard",           label: "Pretendard",
    cdnUrl: "https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/static/pretendard.min.css" },
  { value: "Black Han Sans",        label: "Black Han Sans" },
  { value: "Gowun Dodum",          label: "Gowun Dodum" },
  { value: "Gowun Batang",         label: "Gowun Batang" },
  { value: "Nanum Gothic",         label: "Nanum Gothic" },
  { value: "Nanum Myeongjo",       label: "Nanum Myeongjo" },
  { value: "Nanum Pen Script",     label: "Nanum Pen Script" },
  { value: "Nanum Brush Script",   label: "Nanum Brush Script" },
  { value: "Bagel Fat One",        label: "Bagel Fat One" },
  // 카페24 전체 목록은 CAFE24_FONTS 참고 (한국어+영어 폰트 선택기)
  // KCC
  { value: "KCC-Ganpan",           label: "KCC 간판체",
    cdnUrl: `${CDN}/noonfonts_2107@1.1/KCCGanpanChe.css` },
  // 배달의민족
  { value: "Do Hyeon",             label: "배민 도현 (Do Hyeon)" },
  { value: "Jua",                  label: "배민 주아 (Jua)" },
  { value: "BMEuljiro",            label: "배민 을지로",
    cdnUrl: `${CDN}/noonfonts_nine@1.1/BMeuljiro.css` },
  { value: "BMEuljiro10yearslater", label: "배민 을지로 10년후",
    cdnUrl: `${CDN}/noonfonts_nine@1.1/BMeuljiro10yearslater.css` },
  { value: "BMEuljiroOld",         label: "배민 을지로오래오래",
    cdnUrl: `${CDN}/noonfonts_two@1.0/BMeuljiroold.css` },
  { value: "BM-HANNA_AIR",        label: "배민 한나 에어",
    cdnUrl: `${CDN}/noonfonts_2107@1.1/BM-HANNA_AIR.css` },
  { value: "BM-HANNA_Pro",        label: "배민 한나 프로",
    cdnUrl: `${CDN}/noonfonts_2107@1.1/BM-HANNA_Pro.css` },
  { value: "BM-HANNA_11yrs_old",  label: "배민 한나 11년",
    cdnUrl: `${CDN}/noonfonts_2107@1.1/BM-HANNA_11yrs_old.css` },
  { value: "BM-GIGYEO",           label: "배민 기경",
    cdnUrl: `${CDN}/noonfonts_2107@1.1/BM-GIGYEO.css` },
  { value: "BM-YEONSUNG",         label: "배민 연성",
    cdnUrl: `${CDN}/noonfonts_2107@1.1/BM-YEONSUNG.css` },
];

// ── 카페24 무료 폰트 (fonts.cafe24.com 전체폰트) ─────────────────────────
// 공식 웹폰트 CSS 2개가 전 폰트를 선언한다. 한글 폰트는 라틴 글리프도 포함해
// "한국어+영어" 한 벌로 쓸 수 있다. 라이선스 SIL OFL 1.1 (상업적 사용 가능).
export const CAFE24_CSS_KO = "https://img.cafe24.com/csdstatic/freefonts/data/1.0/fonts_ko.css";
export const CAFE24_CSS_EN = "https://img.cafe24.com/csdstatic/freefonts/data/1.0/fonts_en.css";

// 한글+영문 모두 지원 (본문용으로 이것을 우선 노출)
const CAFE24_KO: FontEntry[] = [
  { value: "cafe24Ssurround",        label: "카페24 써라운드" },
  { value: "cafe24SsurroundAir",     label: "카페24 써라운드 에어" },
  { value: "cafe24Ohsquare",         label: "카페24 아네모네" },
  { value: "cafe24OhsquareAir",      label: "카페24 아네모네 에어" },
  { value: "cafe24Classictype",      label: "카페24 클래식타입" },
  { value: "cafe24SupermagicRegular", label: "카페24 슈퍼매직" },
  { value: "cafe24SupermagicBold",   label: "카페24 슈퍼매직 Bold" },
  { value: "cafe24Moyamoya",         label: "카페24 모야모야" },
  { value: "cafe24MoyamoyaFace",     label: "카페24 모야모야 Face" },
  { value: "Cafe24ProSlimAir",       label: "카페24 PRO Slim Air" },
  { value: "Cafe24ProSlimFit",       label: "카페24 PRO Slim Fit" },
  { value: "Cafe24ProSlimMax",       label: "카페24 PRO Slim Max" },
  { value: "cafe24Proup",            label: "카페24 PRO UP" },
  { value: "cafe24Dongdong",         label: "카페24 동동" },
  { value: "cafe24DongdongLight",    label: "카페24 동동 라이트" },
  { value: "cafe24Ssukssuk",         label: "카페24 쑥쑥" },
  { value: "cafe24SsukssukLight",    label: "카페24 쑥쑥 라이트" },
  { value: "cafe24Syongsyong",       label: "카페24 숑숑" },
  { value: "cafe24Shiningstar",      label: "카페24 빛나는별" },
  { value: "cafe24Oneprettynight",   label: "카페24 고운밤" },
  { value: "cafe24Dangdanghae",      label: "카페24 당당해" },
  { value: "Cafe24Danjunghae",       label: "카페24 단정해" },
  { value: "cafe24Simplehae",        label: "카페24 심플해" },
].map((f) => ({ ...f, cdnUrl: CAFE24_CSS_KO }));

// 영문 전용 장식체 — 한글은 기본 폰트로 대체된다
const CAFE24_EN: FontEntry[] = [
  { value: "cafe24Angbanana",  label: "카페24 앙바나나 (영문)" },
  { value: "cafe24Behappy",    label: "카페24 비해피 (영문)" },
  { value: "cafe24NyangiB",    label: "카페24 냥이 Black (영문)" },
  { value: "cafe24NyangiW",    label: "카페24 냥이 White (영문)" },
  { value: "cafe24MeongiB",    label: "카페24 먼기 Black (영문)" },
  { value: "cafe24MeongiW",    label: "카페24 먼기 White (영문)" },
  { value: "cafe24Decobox",    label: "카페24 데코박스 (영문)" },
  { value: "cafe24Decoline",   label: "카페24 데코라인 (영문)" },
  { value: "cafe24Decomilk",   label: "카페24 데코밀크 (영문)" },
  { value: "cafe24Decoschool", label: "카페24 데코스쿨 (영문)" },
  { value: "cafe24Decoshadow", label: "카페24 데코섀도우 (영문)" },
  { value: "cafe24Decozoo",    label: "카페24 데코주 (영문)" },
  { value: "cafe24Lovingu",    label: "카페24 러빙유 (영문)" },
].map((f) => ({ ...f, cdnUrl: CAFE24_CSS_EN }));

// 한국어+영어를 한 폰트로 지정하는 선택기용 목록
export const CAFE24_FONTS: FontEntry[] = [
  { value: "", label: "(사용 안 함)" },
  ...CAFE24_KO,
  ...CAFE24_EN,
];

// 번역 자막 폰트 — 한글/영어를 한 폰트로 지정한다.
// 한글 폰트는 라틴 글리프도 포함해 양쪽이 같이 바뀐다. 영문 전용 폰트는 한글이 안 바뀌어
// 따로 라벨을 달아 맨 뒤에 둔다(라틴 전용 목록은 자막에서 제외).
export const SUBTITLE_FONTS: FontEntry[] = [
  { value: "", label: "(기본값)" },
  ...CAFE24_KO,
  ...KOREAN_FONTS.filter((f) => f.value),
  ...CAFE24_EN,
];

// ── Font provider 추상화 (나중에 로컬 번들로 교체 가능) ──────────────────

export interface FontProvider {
  getUrl(families: string[]): string;
}

export const GoogleFontsProvider: FontProvider = {
  getUrl(families: string[]): string {
    const cleaned = families.filter(Boolean);
    if (!cleaned.length) return "";
    return (
      "https://fonts.googleapis.com/css2?family=" +
      cleaned.map((f) => f.replace(/ /g, "+") + ":wght@400;700;900").join("&family=") +
      "&display=swap"
    );
  },
};

export const defaultFontProvider: FontProvider = GoogleFontsProvider;

// ── 유틸 ─────────────────────────────────────────────────────────────────

export function buildFontFamily(latin: string, korean: string): string {
  const parts: string[] = [];
  if (latin) parts.push(`"${latin}"`);
  // 한글 fallback 보장
  const ko = korean || "Noto Sans KR";
  parts.push(`"${ko}"`);
  parts.push("sans-serif");
  return parts.join(", ");
}

// 폰트명 → 전용 CSS URL. Google Fonts에 없는 폰트를 가려내는 기준이기도 하다.
const CDN_BY_FONT: Record<string, string> = Object.fromEntries(
  [...LATIN_FONTS, ...KOREAN_FONTS, ...CAFE24_FONTS]
    .filter((f) => f.value && f.cdnUrl)
    .map((f) => [f.value, f.cdnUrl as string]),
);

export function fontCdnUrl(name: string): string | undefined {
  return name ? CDN_BY_FONT[name] : undefined;
}

export function buildGoogleFontsUrl(latin: string, korean: string): string {
  const families: string[] = [];
  if (latin) families.push(latin);
  const ko = korean || "Noto Sans KR";
  if (ko) families.push(ko);
  // 전용 CDN 폰트는 제외 — css2는 모르는 family가 하나라도 있으면 400을 내며,
  // 그러면 같이 요청한 정상 폰트까지 통째로 로드되지 않는다.
  return defaultFontProvider.getUrl(families.filter((f) => !fontCdnUrl(f)));
}

// 선택된 폰트를 표시하는 데 필요한 스타일시트 URL 전부 (Google + 전용 CDN)
export function buildFontCssUrls(latin: string, korean: string): string[] {
  const urls: string[] = [];
  const google = buildGoogleFontsUrl(latin, korean);
  if (google) urls.push(google);
  for (const name of [latin, korean]) {
    const cdn = fontCdnUrl(name);
    if (cdn && !urls.includes(cdn)) urls.push(cdn);
  }
  return urls;
}

// 폰트 미리보기 문구 — 언어마다 자기 글자가 보여야 폰트를 고를 수 있다.
// 영어 사용자에게 한글 견본만 보여 주면 고를 근거가 없다.
export const FONT_PREVIEW_TEXT_BY_LANG: Record<string, string> = {
  ko: "Hello Tikke! 안녕하세요 틱케입니다! 1234567890",
  ja: "Hello Tikke! こんにちは ティッケです! 1234567890",
  en: "Hello Tikke! The quick brown fox 1234567890",
};
export const FONT_PREVIEW_TEXT = FONT_PREVIEW_TEXT_BY_LANG.ko;
/** 지금 앱 언어에 맞는 미리보기 문구 */
export function fontPreviewText(lang: string): string {
  return FONT_PREVIEW_TEXT_BY_LANG[lang] ?? FONT_PREVIEW_TEXT_BY_LANG.ko;
}
