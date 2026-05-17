// 오버레이용 Google Fonts 카탈로그 + font-family 유틸리티

export interface FontEntry {
  value: string;
  label: string;
}

export const LATIN_FONTS: FontEntry[] = [
  { value: "", label: "(기본값)" },
  { value: "Bangers",              label: "Bangers" },
  { value: "Cinzel Decorative",    label: "Cinzel Decorative" },
  { value: "DM Serif Display",     label: "DM Serif Display" },
  { value: "Shadows Into Light",   label: "Shadows Into Light" },
  { value: "Indie Flower",         label: "Indie Flower" },
  { value: "Mountains of Christmas", label: "Mountains of Christmas" },
  { value: "Fontdiner Swanky",     label: "Fontdiner Swanky" },
  { value: "Akronim",              label: "Akronim" },
  { value: "Caesar Dressing",      label: "Caesar Dressing" },
  { value: "Eater",                label: "Eater" },
  { value: "Faster One",           label: "Faster One" },
  { value: "Press Start 2P",       label: "Press Start 2P" },
  { value: "Codystar",             label: "Codystar" },
  { value: "Geo",                  label: "Geo" },
  { value: "Lacquer",              label: "Lacquer" },
  { value: "Sriracha",             label: "Sriracha" },
  { value: "Monoton",              label: "Monoton" },
  { value: "Major Mono Display",   label: "Major Mono Display" },
  { value: "Chewy",                label: "Chewy" },
  { value: "Shrikhand",            label: "Shrikhand" },
  { value: "Syncopate",            label: "Syncopate" },
  { value: "Luckiest Guy",         label: "Luckiest Guy" },
  { value: "Koulen",               label: "Koulen" },
  { value: "Pacifico",             label: "Pacifico" },
  { value: "Kalam",                label: "Kalam" },
  { value: "Permanent Marker",     label: "Permanent Marker" },
  { value: "Gloria Hallelujah",    label: "Gloria Hallelujah" },
  { value: "Sacramento",           label: "Sacramento" },
];

export const KOREAN_FONTS: FontEntry[] = [
  { value: "", label: "(기본값)" },
  { value: "Noto Sans KR",         label: "Noto Sans KR" },
  { value: "Black Han Sans",        label: "Black Han Sans" },
  { value: "Do Hyeon",             label: "Do Hyeon" },
  { value: "Jua",                  label: "Jua" },
  { value: "Bagel Fat One",        label: "Bagel Fat One" },
  { value: "Gowun Dodum",          label: "Gowun Dodum" },
  { value: "Gowun Batang",         label: "Gowun Batang" },
  { value: "Nanum Gothic",         label: "Nanum Gothic" },
  { value: "Nanum Myeongjo",       label: "Nanum Myeongjo" },
  { value: "Nanum Pen Script",     label: "Nanum Pen Script" },
  { value: "Nanum Brush Script",   label: "Nanum Brush Script" },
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
