// 오버레이용 Google Fonts 카탈로그 + font-family 유틸리티

export interface FontEntry {
  value: string;
  label: string;
  /** Google Fonts 외 외부 CSS URL (font-face 포함) */
  cdnUrl?: string;
}

export const LATIN_FONTS: FontEntry[] = [
  { value: "", label: "(기본값)" },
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
  // 카페24
  { value: "Cafe24 Dongdong",      label: "카페24 동동체" },
  { value: "Cafe24 Surround",      label: "카페24 서라운드" },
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

export function buildGoogleFontsUrl(latin: string, korean: string): string {
  const families: string[] = [];
  if (latin) families.push(latin);
  const ko = korean || "Noto Sans KR";
  if (ko) families.push(ko);
  return defaultFontProvider.getUrl(families);
}

export const FONT_PREVIEW_TEXT = "Hello Tikke! 안녕하세요 티케입니다! 1234567890";
