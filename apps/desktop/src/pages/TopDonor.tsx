// 최고 후원자 (Type A/B) 설정 — 일별 누적 최고 후원자 TikTok LIVE Studio 오버레이
import React, { useCallback, useEffect, useRef, useState } from "react";
import { t, useLang } from "../i18n";
import { FONT_OPTIONS as MENU_FONT_OPTIONS } from "../stores/menuBoardStore";
import { KOREAN_FONTS } from "../config/fonts";
import { FontSelect } from "../components/FontSelect";
import { NumberInput } from "../components/NumberInput";
import { useTikfinityGiftStore } from "../stores/tikfinityGiftStore";
import { useGiftImageStore } from "../stores/giftImageStore";
import { TIKTOK_GIFTS } from "../data/tiktokGifts";
import { TOP_DONOR_A_DEFAULTS } from "@tikke/shared";
import { encodeShareCode, decodeShareCode } from "../lib/overlayShareCode";
import { PreviewDock, DOCK_DEFAULT, type DockState } from "../components/PreviewDock";

const WORKER_BASE = "https://api.tikke.kr";
const LOCAL_BASE = "http://localhost:18181";

type DonorType = "a" | "b";
export type TabKind = "a" | "b" | "anim" | "card" | "c" | "d" | "e" | "f" | "g" | "h" | "i" | "j";
// 저장된 탭 값을 검증할 때 쓴다 (타입만으로는 런타임 확인이 안 된다)
export const TAB_KINDS: TabKind[] = ["a", "b", "anim", "card", "c", "d", "e", "f", "g", "h", "i", "j"];
type AllSettingsKey = TabKind;

// 미리보기 박스에 맞추는 고정 배율 — 실제 오버레이 크기(settings.scale)와 곱해져 미리보기에 표시됨
const PREVIEW_FIT: Record<TabKind, number> = { a: 0.55, b: 0.55, anim: 0.22, card: 0.35, c: 0.45, d: 0.35, e: 0.45, f: 0.35, g: 0.45, h: 0.55, i: 0.45, j: 1.2 };

type AnimationKind =
  | "none" | "bounce" | "spin" | "glitch" | "flip3d" | "pulse" | "shake" | "zoom";

type TextEffect = "none" | "rainbow" | "aurora" | "neon" | "gold" | "fire" | "gradient";
type WaveSpeed = "slow" | "normal" | "fast";

interface DonorSettings {
  scale?: number;
  titleText: string;
  titleColor: string;
  titleSize: number;
  titleYOffset: number;
  titleXOffset: number;
  titleStrokeColor: string;
  titleStrokeWidth: number;
  titleGlow: boolean;
  titleWave: "none" | "wave";
  hideUsername: boolean;
  usernameColor: string;
  usernameSize: number;
  usernameYOffset: number;
  usernameXOffset: number;
  usernameStrokeColor: string;
  usernameStrokeWidth: number;
  usernameGlow: boolean;
  counterColor: string;
  counterSize: number;
  counterYOffset: number;
  counterXOffset: number;
  counterStrokeColor: string;
  counterStrokeWidth: number;
  showGiftValue: boolean;
  // 멀티 탑기프트 — 1등 1명만 보여주던 것을 상위 N명 리스트로 전환. 기본형·수직(a)과 애니(anim)에만 노출.
  multiGift?: boolean;
  multiGiftCount?: number;      // 1~5
  multiGiftShowRank?: boolean;  // 순위 숫자 표시 (기본형·수직 전용)
  multiGiftIntervalMs?: number; // 순환 전환 간격 (애니 전용 — 단일 카드라 리스트 대신 순환)
  // 배치 6종 (기본형·수직 전용). conveyor는 무한 흐름, transition은 1명씩 교체.
  multiGiftLayout?: "list" | "vstack" | "hstack" | "conveyor-h" | "conveyor-v" | "transition" | "cycle" | "row" | "column";
  multiGiftConveyorDirection?: "normal" | "reverse";
  multiGiftConveyorSpeed?: number;   // px/s, 10~200
  multiGiftTransition?: "none" | "fade" | "slide_left" | "slide_right" | "slide_up" | "slide_down" | "glitch" | "flip" | "zoom";
  multiGiftTransitionMs?: number;    // 전환 주기 1000~10000
  multiGiftTitleMode?: "first" | "all" | "none"; // 제목을 첫 카드만/전부/없음 (카드형 배치)
  multiGiftCardScale?: number;  // 카드 전체 배율 % (20~300). 글자·썸네일 실제 크기에 곱해진다
  coinsAlias: string;
  giftEnabled: boolean;
  giftDisplayMode: "max_gift";
  giftOpacity: number;
  giftYOffset: number;
  giftXOffset: number;
  giftSize: number;
  enableBorder: boolean;
  borderColor: string;
  bgColor: string;
  strokeColor: string;
  strokeWidth: number;
  fontFamily: string;
  motionAnimation: AnimationKind;
  motionSpeed: number;
  // 왕관 장식 (anim 탭 전용 — top-gift-ani 오버레이)
  crownEnabled?: boolean;
  crownStyle?: CrownStyle;
  // 선물 이미지 전용 모션 (anim 탭 전용 — 텍스트 모션과 분리)
  giftMotionAnimation?: AnimationKind;
  giftMotionSpeed?: number;
  // Text Effects (optional — a/b/anim 변형에서 사용)
  titleEffect?: TextEffect;
  titleGrad2?: string;
  titleWaveSpeed?: WaveSpeed;
  usernameEffect?: TextEffect;
  usernameWave?: "none" | "wave";
  usernameGrad2?: string;
  usernameWaveSpeed?: WaveSpeed;
  showCoins?: boolean;
}

interface ThemePreset {
  id: number;
  label: string;
  titleColor: string;
  usernameColor: string;
  counterColor: string;
  borderColor: string;
  bgColor: string;
  strokeColor: string;
  strokeWidth: number;
  fontFamily: string;
}

// Tikke 톤으로 재해석한 8개 테마
const THEMES: ThemePreset[] = [
  { id: 1, label: "Cyan Neon",     titleColor: "#00E5FF", usernameColor: "#FFFFFF", counterColor: "#00E5FF", borderColor: "#00E5FF", bgColor: "rgba(8,8,20,0.85)", strokeColor: "#001a26", strokeWidth: 2, fontFamily: "Black Han Sans, Noto Sans KR, sans-serif" },
  { id: 2, label: "Magenta Glow",  titleColor: "#FF2D87", usernameColor: "#FFFFFF", counterColor: "#FFD700", borderColor: "#FF2D87", bgColor: "rgba(20,4,16,0.85)", strokeColor: "#1a0010", strokeWidth: 2, fontFamily: "Jua, Noto Sans KR, sans-serif" },
  { id: 3, label: "Gold Rush",     titleColor: "#FBBF24", usernameColor: "#FFF8DC", counterColor: "#FFD700", borderColor: "#FBBF24", bgColor: "rgba(18,12,2,0.88)", strokeColor: "#000000", strokeWidth: 2, fontFamily: "Black Han Sans, Noto Sans KR, sans-serif" },
  { id: 4, label: "Aurora",        titleColor: "#10B981", usernameColor: "#E0F2FE", counterColor: "#7DD3FC", borderColor: "#10B981", bgColor: "rgba(4,18,16,0.85)", strokeColor: "#012018", strokeWidth: 2, fontFamily: "Do Hyeon, Noto Sans KR, sans-serif" },
  { id: 5, label: "Sunset",        titleColor: "#FB923C", usernameColor: "#FFF1E6", counterColor: "#FBBF24", borderColor: "#F97316", bgColor: "rgba(22,10,4,0.85)", strokeColor: "#220a00", strokeWidth: 2, fontFamily: "Jua, Noto Sans KR, sans-serif" },
  { id: 6, label: "Mono Dark",     titleColor: "#E5E7EB", usernameColor: "#FFFFFF", counterColor: "#9CA3AF", borderColor: "#374151", bgColor: "rgba(2,2,4,0.92)", strokeColor: "#000000", strokeWidth: 2, fontFamily: "Noto Sans KR, sans-serif" },
  { id: 7, label: "Lavender",      titleColor: "#A78BFA", usernameColor: "#EDE9FE", counterColor: "#C084FC", borderColor: "#7C3AED", bgColor: "rgba(14,8,28,0.85)", strokeColor: "#1a0833", strokeWidth: 2, fontFamily: "Gowun Dodum, Noto Sans KR, sans-serif" },
  { id: 8, label: "Crystal",       titleColor: "#7DD3FC", usernameColor: "#F0F9FF", counterColor: "#E0F2FE", borderColor: "#38BDF8", bgColor: "rgba(4,14,22,0.85)", strokeColor: "#001a2e", strokeWidth: 2, fontFamily: "Gugi, Noto Sans KR, sans-serif" },
];

// 선물 브라우저 메뉴판과 동일한 폰트 카탈로그 사용
const FONT_OPTIONS = MENU_FONT_OPTIONS;

// 폰트 동적 로더 — fontFamily 문자열에서 추출한 패밀리명에 대해 Google Fonts 또는 CDN 링크를 head에 주입
const CDN_FONT_MAP = new Map(KOREAN_FONTS.filter((f) => f.cdnUrl).map((f) => [f.value, f.cdnUrl!]));

function ensureFontLoaded(fontFamily: string | undefined): void {
  try {
    if (!fontFamily || typeof fontFamily !== "string") return;
    const matches = fontFamily.match(/"([^"]+)"/g);
    if (!matches) return;
    const families = matches.map((m) => m.replace(/"/g, "").trim()).filter(Boolean);
    for (const fam of families) {
      const cdn = CDN_FONT_MAP.get(fam);
      if (cdn) {
        const id = `td-font-cdn-${fam.replace(/[^a-zA-Z0-9_-]/g, "")}`;
        if (document.getElementById(id)) continue;
        const link = document.createElement("link");
        link.id = id;
        link.rel = "stylesheet";
        link.href = cdn;
        document.head.appendChild(link);
      } else if (fam !== "sans-serif" && fam !== "serif" && fam !== "monospace" && fam !== "Malgun Gothic" && fam !== "Apple SD Gothic Neo" && fam !== "Pretendard") {
        const id = `td-font-g-${fam.replace(/[^a-zA-Z0-9_-]/g, "")}`;
        if (document.getElementById(id)) continue;
        const link = document.createElement("link");
        link.id = id;
        link.rel = "stylesheet";
        link.href = `https://fonts.googleapis.com/css2?family=${fam.replace(/ /g, "+")}:wght@400;700;900&display=swap`;
        document.head.appendChild(link);
      }
    }
  } catch (err) {
    console.error("[top-donor] ensureFontLoaded:", err);
  }
}

const ANIMATIONS: { value: AnimationKind; label: string; emoji: string }[] = [
  { value: "none",   label: "없음",     emoji: "⭕" },
  { value: "bounce", label: "바운스",   emoji: "🏀" },
  { value: "pulse",  label: "펄스",     emoji: "💓" },
  { value: "zoom",   label: "줌인",     emoji: "🔍" },
  { value: "spin",   label: "스핀",     emoji: "🔄" },
  { value: "glitch", label: "글리치",   emoji: "⚡" },
  { value: "flip3d", label: "3D플립",   emoji: "🎲" },
  { value: "shake",  label: "쉐이크",   emoji: "📳" },
];

// 왕관 장식 디자인 (anim 탭 — top-gift-ani 오버레이 상단)
type CrownStyle = "crystal" | "gold" | "star" | "heart" | "diamond" | "trophy";
const CROWN_STYLES: { value: CrownStyle; label: string; emoji: string }[] = [
  { value: "crystal", label: "크리스탈", emoji: "🔮" },
  { value: "gold",    label: "골드 왕관", emoji: "👑" },
  { value: "star",    label: "별",       emoji: "⭐" },
  { value: "heart",   label: "하트",     emoji: "💖" },
  { value: "diamond", label: "다이아",   emoji: "💎" },
  { value: "trophy",  label: "트로피",   emoji: "🏆" },
];

function defaultsA(): DonorSettings {
  return {
    titleText: "TOP GIFT",
    titleColor: "#00E5FF",
    titleSize: 28,
    titleYOffset: -139,
    titleXOffset: 0,
    titleStrokeColor: "#001a26",
    titleStrokeWidth: 2,
    titleGlow: true,
    titleWave: "none",
    hideUsername: false,
    usernameColor: "#FFFFFF",
    usernameSize: 30,
    usernameYOffset: 3,
    usernameXOffset: 0,
    usernameStrokeColor: "#001a26",
    usernameStrokeWidth: 2,
    usernameGlow: false,
    counterColor: "#00E5FF",
    counterSize: 40,
    counterYOffset: 39,
    counterXOffset: 29,
    counterStrokeColor: "#001a26",
    counterStrokeWidth: 2,
    showGiftValue: true,
    multiGift: false,
    multiGiftCount: 3,
    multiGiftShowRank: false,
    multiGiftLayout: "list",
    multiGiftConveyorDirection: "normal",
    multiGiftConveyorSpeed: 50,
    multiGiftTransition: "fade",
    multiGiftTransitionMs: 3000,
    multiGiftTitleMode: "all",
    multiGiftCardScale: 100,
    coinsAlias: "💕",
    giftEnabled: true,
    giftDisplayMode: "max_gift",
    giftOpacity: 100,
    giftYOffset: 139,
    giftXOffset: 0,
    giftSize: 170,
    enableBorder: false,
    borderColor: "#00E5FF",
    bgColor: "rgba(8,8,20,0.85)",
    strokeColor: "#001a26",
    strokeWidth: 2,
    fontFamily: "Black Han Sans, Noto Sans KR, sans-serif",
    motionAnimation: "none",
    motionSpeed: 1,
  };
}

// Type A 전용 기본값 — 공유 단일 출처(@tikke/shared)에서 가져옴. main 1회 마이그레이션과 동일 값 보장.
// 베이스 defaultsA()는 B~J가 공유하므로 건드리지 않고, 누락 필드 방지로 그 위에 스냅샷을 덮어씀.
function defaultsTypeA(): DonorSettings {
  return { ...defaultsA(), ...(TOP_DONOR_A_DEFAULTS as Partial<DonorSettings>) };
}

function defaultsB(): DonorSettings {
  return {
    ...defaultsA(),
    titleText: "TOP DONOR",
    titleColor: "#00E5FF",
    titleSize: 30,
    titleYOffset: 12,
    titleXOffset: 0,
    titleStrokeColor: "#000000",
    titleStrokeWidth: 2,
    titleGlow: true,
    hideUsername: false,
    usernameColor: "#FFFFFF",
    usernameSize: 37,
    usernameYOffset: 10,
    usernameXOffset: 0,
    usernameStrokeColor: "#000000",
    usernameStrokeWidth: 2,
    usernameGlow: true,
    counterColor: "#FFD700",
    counterSize: 36,
    counterYOffset: -10,
    counterXOffset: 0,
    counterStrokeColor: "#000000",
    counterStrokeWidth: 2,
    coinsAlias: "💎",
    giftYOffset: 66,
    giftXOffset: 51,
    giftSize: 300,
    enableBorder: true,
    borderColor: "#00E5FF",
    bgColor: "rgba(8,8,20,0.85)",
    strokeColor: "#000000",
    strokeWidth: 1.5,
    fontFamily: "Jua, Noto Sans KR, sans-serif",
    motionAnimation: "none",
  };
}

function defaultsC(): DonorSettings {
  return {
    ...defaultsA(),
    titleText: "최고 후원자",
    titleColor: "#FF0050",
    titleSize: 13,
    titleYOffset: 0,
    titleXOffset: 0,
    titleStrokeColor: "#000000",
    titleStrokeWidth: 0,
    titleGlow: true,
    usernameColor: "#FFFFFF",
    usernameSize: 30,
    usernameYOffset: 0,
    usernameXOffset: 0,
    usernameStrokeColor: "#000000",
    usernameStrokeWidth: 0,
    usernameGlow: true,
    counterColor: "#FFD700",
    counterSize: 28,
    counterYOffset: 0,
    counterXOffset: 0,
    counterStrokeColor: "#000000",
    counterStrokeWidth: 0,
    coinsAlias: "💎",
    showGiftValue: true,
    giftEnabled: true,
    giftOpacity: 100,
    giftSize: 96,
    giftYOffset: 0,
    giftXOffset: 0,
    enableBorder: true,
    borderColor: "#00F2EA",
    bgColor: "rgba(8,6,18,0.92)",
    strokeColor: "#000000",
    strokeWidth: 0,
    fontFamily: "Black Han Sans, Noto Sans KR, sans-serif",
    motionAnimation: "none",
    motionSpeed: 1,
  };
}

// 애니메이션(anim) 탭 전용 기본값 — top-gift-ani 오버레이
function defaultsAnim(): DonorSettings {
  return {
    ...defaultsA(),
    titleText: "TOP GIFT",
    titleColor: "#00E5FF",
    titleSize: 21,
    titleYOffset: 12,
    titleXOffset: 0,
    titleStrokeColor: "#001a26",
    titleStrokeWidth: 2,
    titleGlow: true,
    usernameColor: "#FFFFFF",
    usernameSize: 22,
    usernameYOffset: 3,
    usernameXOffset: 0,
    usernameStrokeColor: "#001a26",
    usernameStrokeWidth: 2,
    usernameGlow: false,
    counterColor: "#00E5FF",
    counterSize: 30,
    counterYOffset: 39,
    counterXOffset: 29,
    counterStrokeColor: "#001a26",
    counterStrokeWidth: 2,
    coinsAlias: "💎",
    showGiftValue: true,
    multiGift: false,
    multiGiftCount: 3,
    multiGiftShowRank: true,
    multiGiftLayout: "cycle",
    giftEnabled: true,
    giftOpacity: 100,
    giftSize: 128,
    giftYOffset: -18,
    giftXOffset: 0,
    enableBorder: false,
    borderColor: "#00E5FF",
    bgColor: "rgba(8,8,20,0.85)",
    strokeColor: "#001a26",
    strokeWidth: 2,
    fontFamily: "Black Han Sans, Noto Sans KR, sans-serif",
    motionAnimation: "none",
    motionSpeed: 1,
    crownEnabled: true,
    crownStyle: "crystal",
    giftMotionAnimation: "none",
    giftMotionSpeed: 1,
  };
}

function defaultsD(): DonorSettings {
  return {
    ...defaultsA(),
    titleText: "최고 후원자",
    titleColor: "#00F2EA",
    titleSize: 11,
    titleYOffset: 0,
    titleXOffset: 0,
    titleStrokeColor: "#000000",
    titleStrokeWidth: 0,
    titleGlow: true,
    usernameColor: "#FFFFFF",
    usernameSize: 32,
    usernameYOffset: 0,
    usernameXOffset: 0,
    usernameStrokeColor: "#000000",
    usernameStrokeWidth: 0,
    usernameGlow: true,
    counterColor: "#FFD700",
    counterSize: 36,
    counterYOffset: 0,
    counterXOffset: 0,
    counterStrokeColor: "#000000",
    counterStrokeWidth: 0,
    coinsAlias: "💎",
    showGiftValue: true,
    giftEnabled: true,
    giftOpacity: 100,
    giftSize: 120,
    giftYOffset: 0,
    giftXOffset: 0,
    enableBorder: true,
    borderColor: "#00F2EA",
    bgColor: "rgba(7,5,16,0.93)",
    strokeColor: "#000000",
    strokeWidth: 0,
    fontFamily: "Black Han Sans, Noto Sans KR, sans-serif",
    motionAnimation: "none",
    motionSpeed: 1,
  };
}

function defaultsE(): DonorSettings {
  return { ...defaultsC(), titleColor: "#FF0050", usernameColor: "#00F2EA", usernameSize: 32, counterSize: 30, giftSize: 90, bgColor: "#080010", borderColor: "#FF0050" };
}
function defaultsF(): DonorSettings {
  return { ...defaultsD(), titleColor: "#FF8C00", usernameColor: "#FFD700", counterSize: 36, coinsAlias: "🔥", giftSize: 114, bgColor: "#0a0200", borderColor: "#FF4500" };
}
function defaultsG(): DonorSettings {
  return { ...defaultsC(), titleColor: "#DAA520", titleSize: 10, usernameColor: "#FFD700", usernameSize: 30, counterSize: 28, coinsAlias: "💰", giftSize: 92, bgColor: "#080601", borderColor: "#FFD700" };
}
function defaultsH(): DonorSettings {
  return { ...defaultsC(), titleColor: "#A78BFA", titleSize: 10, usernameColor: "#C4B5FD", usernameSize: 20, counterSize: 20, coinsAlias: "💎", giftSize: 64, bgColor: "#08001A", borderColor: "#7C3AED" };
}
function defaultsI(): DonorSettings {
  return { ...defaultsC(), titleColor: "#67E8F9", titleSize: 10, usernameColor: "#A5F3FC", usernameSize: 18, counterSize: 16, coinsAlias: "💎", giftSize: 64, bgColor: "#060614", borderColor: "#00BFFF" };
}
function defaultsJ(): DonorSettings {
  return { ...defaultsC(), scale: 0.7, titleColor: "#FCA5A5", titleSize: 9, usernameColor: "#FECDD3", usernameSize: 20, counterSize: 17, coinsAlias: "💕", giftSize: 60, bgColor: "#0e0010", borderColor: "#FF6B9D" };
}

// 오버레이 종류별 기본값 — 공유 코드가 "무엇이 이 디자인에 속하는가"를 정하는 허용 목록이다.
// 여기 없는 키는 코드에 담기지도, 코드에서 받아들여지지도 않는다(API 키 등이 섞여 나가지 않게).
export function defaultsOf(kind: TabKind): DonorSettings {
  useLang();   // 언어를 구독해야 바꿨을 때 다시 그려진다
  switch (kind) {
    case "a": return defaultsTypeA();
    case "b": return defaultsB();
    case "anim": return defaultsAnim();
    case "card": return defaultsD();
    case "c": return defaultsC();
    case "d": return defaultsD();
    case "e": return defaultsE();
    case "f": return defaultsF();
    case "g": return defaultsG();
    case "h": return defaultsH();
    case "i": return defaultsI();
    case "j": return defaultsJ();
    default: return defaultsA();
  }
}

type TopDonorIpc = {
  getSettings: (type: TabKind) => Promise<{ settings?: DonorSettings | null; error?: string }>;
  setSettings: (type: TabKind, settings: DonorSettings) => Promise<{ ok?: boolean; error?: string }>;
  reset: () => Promise<{ ok?: boolean; error?: string }>;
  getTop: () => Promise<{ top: unknown }>;
  getLeaderboard: (limit?: number) => Promise<{ leaderboard: unknown[] }>;
  rolloverInfo: () => Promise<{ savedDay: string; today: string; rolledOver: boolean; hasData: boolean }>;
  keepDay: () => Promise<{ ok: boolean }>;
};

function getIpc(): TopDonorIpc | null {
  return (window as unknown as { tikke?: { topDonor?: TopDonorIpc } }).tikke?.topDonor ?? null;
}

// ── Field UI ─────────────────────────────────────────────────────────────────

function Section({ title, children }: { title: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)", letterSpacing: "0.04em", textTransform: "uppercase" }}>{title}</div>
      {children}
    </div>
  );
}

function Row({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div style={{ display: "grid", gridTemplateColumns: "110px 1fr", alignItems: "center", gap: 10 }}>
      <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{label}</div>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>{children}</div>
    </div>
  );
}

function ColorInput({ value, onChange }: { value: string; onChange: (v: string) => void }): React.ReactElement {
  return (
    <>
      <input type="color" value={value.length === 7 ? value : "#000000"} onChange={(e) => onChange(e.target.value)} style={{ width: 32, height: 28, border: "1px solid var(--border)", borderRadius: 5, cursor: "pointer", padding: 0, background: "transparent" }} />
      <input type="text" value={value} onChange={(e) => onChange(e.target.value)} style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }} />
    </>
  );
}

function NumInput({ value, onChange, min, max, step = 1, suffix }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; suffix?: string }): React.ReactElement {
  // 슬라이더 범위: offset류는 ±200, size류는 min~max, 그 외는 ±100
  const sliderMin = min !== undefined ? min : -200;
  const sliderMax = max !== undefined ? max : 200;

  return (
    <>
      <NumberInput value={value} min={min} max={max} step={step}
        onChangeNum={onChange}
        style={{ width: 64, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }} />
      {suffix && <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 18 }}>{suffix}</span>}
      <input
        type="range"
        value={value}
        min={sliderMin}
        max={sliderMax}
        step={step}
        onChange={(e) => { const v = parseFloat(e.target.value); if (!isNaN(v)) onChange(v); }}
        style={{
          flex: 1, minWidth: 60, height: 4,
          accentColor: "#00E5FF",
          cursor: "pointer",
        }}
      />
    </>
  );
}

function GiftPreviewPicker({ gifts, value, onChange }: {
  gifts: { id: number; name: string; diamondCount: number; imageUrl: string }[];
  value: number | null;
  onChange: (id: number | null) => void;
}): React.ReactElement {
  const selected = value !== null ? gifts.find((g) => g.id === value) : null;
  const sorted = [...gifts].sort((a, b) => a.diamondCount - b.diamondCount);
  return (
    <>
      {selected && (
        <img src={selected.imageUrl} alt="" style={{ width: 24, height: 24, objectFit: "contain", borderRadius: 4, background: "var(--surface-2)" }} />
      )}
      <select
        value={value ?? ""}
        onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))}
        style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}
      >
        <option value="">{t("(없음)")}</option>
        {sorted.map((g) => (
          <option key={g.id} value={g.id}>
            {g.name} · {g.diamondCount}💎
          </option>
        ))}
      </select>
    </>
  );
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }): React.ReactElement {
  return (
    <button
      type="button"
      onClick={() => onChange(!value)}
      style={{
        width: 42, height: 22, borderRadius: 11,
        background: value ? "var(--primary)" : "var(--border)",
        border: "none", cursor: "pointer", position: "relative",
        transition: "background 0.2s",
      }}
    >
      <span style={{
        position: "absolute", top: 2, left: value ? 22 : 2,
        width: 18, height: 18, borderRadius: "50%",
        background: "#fff",
        transition: "left 0.2s",
      }} />
    </button>
  );
}

// ── Text Effects 옵션 ────────────────────────────────────────────────────────
const EFFECT_OPTS: { v: TextEffect; l: string }[] = [
  { v: "none", l: "없음" }, { v: "rainbow", l: "무지개" }, { v: "aurora", l: "오로라" },
  { v: "neon", l: "네온" }, { v: "gold", l: "골드" }, { v: "fire", l: "불꽃" }, { v: "gradient", l: "그라데이션" },
];
const WAVE_OPTS: { v: WaveSpeed; l: string }[] = [
  { v: "slow", l: "느림" }, { v: "normal", l: "보통" }, { v: "fast", l: "빠름" },
];
const FX_SELECT_STYLE: React.CSSProperties = {
  flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)",
  borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12,
};

// ── Settings Tab Panel ───────────────────────────────────────────────────────

function SettingsPanel({ settings, update, type, tabKind, gifts, previewGiftId, setPreviewGiftId }: {
  settings: DonorSettings;
  update: (patch: Partial<DonorSettings>) => void;
  type: DonorType;
  tabKind: TabKind;
  gifts: { id: number; name: string; diamondCount: number; imageUrl: string }[];
  previewGiftId: number | null;
  setPreviewGiftId: (id: number | null) => void;
}): React.ReactElement {
  const isTopGift = tabKind === "anim" || tabKind === "card";
  // top-gift-card는 오프셋 미지원. a/b/anim은 모두 지원.
  const showOffsets = tabKind !== "card";
  const showStrokes = !isTopGift;
  const showWave = !isTopGift;
  const showGiftImageSection = true; // a/b/anim 모두 선물 이미지 선택 가능
  const showCoinsAliasAndValue = !isTopGift;
  const showBg = tabKind === "card" || type === "b";
  const showTitleGlow = tabKind !== "card"; // card는 글로우 미연결
  const showUsernameGlow = !isTopGift;
  const showTextFx = tabKind === "a" || tabKind === "b" || tabKind === "anim"; // Text Effects 지원 변형
  // 멀티 탑기프트는 기본형·수직(a)과 애니메이션(anim) 두 종류만 지원 — 나머지 변형은 레이아웃이 1명 전용
  const showMultiGift = tabKind === "a" || tabKind === "anim";
  const [shareCode, setShareCode] = useState("");
  const [shareMsg, setShareMsg] = useState<string | null>(null);
  function applyTheme(t: ThemePreset): void {
    update({
      titleColor: t.titleColor,
      usernameColor: t.usernameColor,
      counterColor: t.counterColor,
      titleStrokeColor: t.strokeColor,
      titleStrokeWidth: t.strokeWidth,
      usernameStrokeColor: t.strokeColor,
      usernameStrokeWidth: t.strokeWidth,
      counterStrokeColor: t.strokeColor,
      counterStrokeWidth: t.strokeWidth,
      strokeColor: t.strokeColor,
      strokeWidth: t.strokeWidth,
      borderColor: t.borderColor,
      bgColor: t.bgColor,
      // 폰트는 프리셋이 건드리지 않음 — 사용자가 고른 폰트 유지
    });
  }

  return (
    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12, padding: 16 }}>
      {/* 좌측: 멀티 + 폰트 + 효과 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        {showMultiGift && (
          <Section title={t("🏅 멀티 탑기프트")}>
            <p style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.6, marginBottom: 8 }}>
              {t("끄면 1등 한 명만 표시합니다. 켜면 상위 여러 명을 순위 리스트로 보여줍니다. 값은 각자 보낸")}{" "}
              <strong>{t("단일 선물 최고가")}</strong>{t("이고, 같은 선물을 여러 번 보내면 ×N으로 표기됩니다.")}
            </p>
            <Row label={t("사용")}><Toggle value={settings.multiGift === true} onChange={(v) => update({ multiGift: v })} /></Row>
            {settings.multiGift && (
              <>
                <Row label={t("표시 인원")}>
                  <NumInput value={settings.multiGiftCount ?? 3} onChange={(v) => update({ multiGiftCount: v })} min={1} max={5} step={1} suffix="명" />
                </Row>
                {tabKind === "a" && (
                  <>
                    <Row label={t("배치")}>
                      <select value={settings.multiGiftLayout ?? "list"}
                        onChange={(e) => update({ multiGiftLayout: e.target.value as DonorSettings["multiGiftLayout"] })}
                        style={{ width: 168, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
                        <option value="list">{t("랭킹 리스트")}</option>
                        <option value="vstack">{t("카드 · 세로 N개")}</option>
                        <option value="hstack">{t("카드 · 가로 N개")}</option>
                        <option value="conveyor-h">{t("가로 컨베이어 ➡️")}</option>
                        <option value="conveyor-v">{t("세로 컨베이어 ⬇️")}</option>
                        <option value="transition">{t("전환 효과 ✨")}</option>
                      </select>
                    </Row>
                    <Row label={t("순위 숫자")}>
                      <Toggle value={settings.multiGiftShowRank === true} onChange={(v) => update({ multiGiftShowRank: v })} />
                    </Row>
                    {settings.multiGiftLayout !== "list" && (
                      <Row label={t("카드 크기")}>
                        <NumInput value={settings.multiGiftCardScale ?? 100} onChange={(v) => update({ multiGiftCardScale: v })} min={20} max={300} step={5} suffix="%" />
                      </Row>
                    )}
                    {settings.multiGiftLayout !== "list" && (
                      <Row label={t("제목 표시")}>
                        <select value={settings.multiGiftTitleMode ?? "all"}
                          onChange={(e) => update({ multiGiftTitleMode: e.target.value as DonorSettings["multiGiftTitleMode"] })}
                          style={{ width: 168, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
                          <option value="first">{t("첫 항목만")}</option>
                          <option value="all">{t("모든 항목")}</option>
                          <option value="none">{t("표기 안 함")}</option>
                        </select>
                      </Row>
                    )}
                    {(settings.multiGiftLayout === "conveyor-h" || settings.multiGiftLayout === "conveyor-v") && (
                      <>
                        <Row label={t("흐름 방향")}>
                          <select value={settings.multiGiftConveyorDirection ?? "normal"}
                            onChange={(e) => update({ multiGiftConveyorDirection: e.target.value as "normal" | "reverse" })}
                            style={{ width: 168, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
                            {settings.multiGiftLayout === "conveyor-h"
                              ? <><option value="normal">{t("← 왼쪽으로 흐름")}</option><option value="reverse">{t("→ 오른쪽으로 흐름")}</option></>
                              : <><option value="normal">{t("↑ 위로 흐름")}</option><option value="reverse">{t("↓ 아래로 흐름")}</option></>}
                          </select>
                        </Row>
                        <Row label={t("흐름 속도")}>
                          <NumInput value={settings.multiGiftConveyorSpeed ?? 50} onChange={(v) => update({ multiGiftConveyorSpeed: v })} min={10} max={200} step={5} suffix="px/s" />
                        </Row>
                      </>
                    )}
                    {settings.multiGiftLayout === "transition" && (
                      <>
                        <Row label={t("전환 효과")}>
                          <select value={settings.multiGiftTransition ?? "fade"}
                            onChange={(e) => update({ multiGiftTransition: e.target.value as DonorSettings["multiGiftTransition"] })}
                            style={{ width: 168, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
                            <option value="none">{t("없음 (고정)")}</option>
                            <option value="fade">{t("페이드")}</option>
                            <option value="slide_left">{t("슬라이드 ← 왼쪽")}</option>
                            <option value="slide_right">{t("슬라이드 → 오른쪽")}</option>
                            <option value="slide_up">{t("슬라이드 ↑ 위")}</option>
                            <option value="slide_down">{t("슬라이드 ↓ 아래")}</option>
                            <option value="glitch">{t("글리치 ⚡")}</option>
                            <option value="flip">{t("3D 뒤집기")}</option>
                            <option value="zoom">{t("줌 인/아웃")}</option>
                          </select>
                        </Row>
                        <Row label={t("전환 주기")}>
                          <NumInput value={settings.multiGiftTransitionMs ?? 3000} onChange={(v) => update({ multiGiftTransitionMs: v })} min={1000} max={10000} step={500} suffix="ms" />
                        </Row>
                      </>
                    )}
                  </>
                )}
                {tabKind === "anim" && (
                  <>
                    <Row label={t("배치")}>
                      <select value={settings.multiGiftLayout ?? "cycle"}
                        onChange={(e) => update({ multiGiftLayout: e.target.value as DonorSettings["multiGiftLayout"] })}
                        style={{ width: 168, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}>
                        <option value="cycle">{t("순환 (한 명씩 번갈아)")}</option>
                        <option value="column">{t("세로 나열 (1위만 왕관)")}</option>
                      </select>
                    </Row>
                    {(settings.multiGiftLayout ?? "cycle") === "cycle" && (
                      <Row label={t("전환 간격")}>
                        <NumInput value={settings.multiGiftIntervalMs ?? 3000} onChange={(v) => update({ multiGiftIntervalMs: v })} min={1000} max={15000} step={500} suffix="ms" />
                      </Row>
                    )}
                  </>
                )}
              </>
            )}
          </Section>
        )}

        <Section title={t("🔤 폰트")}>
          <Row label={t("패밀리")}>
            <FontSelect
              value={settings.fontFamily}
              entries={FONT_OPTIONS}
              valueIsFontFamily
              onChange={(v) => update({ fontFamily: v })}
            />
          </Row>
        </Section>

        <Section title={tabKind === "anim" ? "✨ 모션 효과 (타이틀·닉네임·왕관)" : t("✨ 모션 효과")}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
            {ANIMATIONS.map((a) => {
              const active = settings.motionAnimation === a.value;
              return (
                <button
                  key={a.value}
                  onClick={() => update({ motionAnimation: a.value })}
                  title={t(a.label)}
                  style={{
                    padding: "8px 4px",
                    borderRadius: 6,
                    border: `1px solid ${active ? "var(--primary)" : "var(--border)"}`,
                    background: active ? "rgba(0,229,255,0.12)" : "var(--surface-2)",
                    color: active ? "var(--primary)" : "var(--text-muted)",
                    cursor: "pointer",
                    fontSize: 11,
                    fontWeight: 600,
                    display: "flex",
                    flexDirection: "column",
                    alignItems: "center",
                    gap: 2,
                  }}
                >
                  <span style={{ fontSize: 16 }}>{a.emoji}</span>
                  <span>{t(a.label)}</span>
                </button>
              );
            })}
          </div>
          <Row label={`${t("속도")} ${(settings.motionSpeed ?? 1).toFixed(2)}x`}>
            <NumInput value={settings.motionSpeed ?? 1} onChange={(v) => update({ motionSpeed: v })} min={0.25} max={3} step={0.05} suffix="x" />
          </Row>
        </Section>

        {tabKind === "anim" && (
          <Section title={t("👑 왕관 장식")}>
            <Row label={t("표시")}><Toggle value={settings.crownEnabled !== false} onChange={(v) => update({ crownEnabled: v })} /></Row>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, opacity: settings.crownEnabled !== false ? 1 : 0.4 }}>
              {CROWN_STYLES.map((c) => {
                const active = (settings.crownStyle ?? "crystal") === c.value;
                return (
                  <button
                    key={c.value}
                    onClick={() => update({ crownStyle: c.value })}
                    disabled={settings.crownEnabled === false}
                    title={c.label}
                    style={{
                      padding: "8px 4px",
                      borderRadius: 6,
                      border: `1px solid ${active ? "var(--primary)" : "var(--border)"}`,
                      background: active ? "rgba(0,229,255,0.12)" : "var(--surface-2)",
                      color: active ? "var(--primary)" : "var(--text-muted)",
                      cursor: settings.crownEnabled === false ? "default" : "pointer",
                      fontSize: 11,
                      fontWeight: 600,
                      display: "flex",
                      flexDirection: "column",
                      alignItems: "center",
                      gap: 2,
                    }}
                  >
                    <span style={{ fontSize: 16 }}>{c.emoji}</span>
                    <span>{c.label}</span>
                  </button>
                );
              })}
            </div>
          </Section>
        )}

        {showBg && (
          <Section title={t("🖼️ 카드 배경")}>
            <Row label={t("배경색")}>
              <input
                type="text"
                value={settings.bgColor}
                onChange={(e) => update({ bgColor: e.target.value })}
                placeholder="rgba(8,8,20,0.85)"
                style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12, fontFamily: "monospace" }}
              />
            </Row>
          </Section>
        )}

        <Section title={t("🟦 테두리")}>
          <Row label={t("활성화")}><Toggle value={settings.enableBorder} onChange={(v) => update({ enableBorder: v })} /></Row>
          <Row label={t("색상")}><ColorInput value={settings.borderColor} onChange={(v) => update({ borderColor: v })} /></Row>
        </Section>

        {showGiftImageSection && (
          <Section title={t("🎁 선물 이미지")}>
            <Row label={t("표시")}><Toggle value={settings.giftEnabled} onChange={(v) => update({ giftEnabled: v })} /></Row>
            <Row label={t("투명도")}><NumInput value={settings.giftOpacity} onChange={(v) => update({ giftOpacity: v })} min={0} max={100} suffix="%" /></Row>
            {tabKind !== "card" && (
              <>
                <Row label={t("세로 위치")}><NumInput value={settings.giftYOffset} onChange={(v) => update({ giftYOffset: v })} suffix="px" /></Row>
                <Row label={t("가로 위치")}><NumInput value={settings.giftXOffset ?? 0} onChange={(v) => update({ giftXOffset: v })} suffix="px" /></Row>
              </>
            )}
            <Row label={t("크기")}><NumInput value={settings.giftSize ?? 100} onChange={(v) => update({ giftSize: v })} min={20} max={300} suffix="%" /></Row>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", marginTop: 6 }}>{t("선물 모션 효과 (선물 이미지만)")}</div>
                <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 6 }}>
                  {ANIMATIONS.map((a) => {
                    const active = (settings.giftMotionAnimation ?? "none") === a.value;
                    return (
                      <button
                        key={a.value}
                        onClick={() => update({ giftMotionAnimation: a.value })}
                        title={t(a.label)}
                        style={{
                          padding: "8px 4px",
                          borderRadius: 6,
                          border: `1px solid ${active ? "var(--primary)" : "var(--border)"}`,
                          background: active ? "rgba(0,229,255,0.12)" : "var(--surface-2)",
                          color: active ? "var(--primary)" : "var(--text-muted)",
                          cursor: "pointer",
                          fontSize: 11,
                          fontWeight: 600,
                          display: "flex",
                          flexDirection: "column",
                          alignItems: "center",
                          gap: 2,
                        }}
                      >
                        <span style={{ fontSize: 16 }}>{a.emoji}</span>
                        <span>{t(a.label)}</span>
                      </button>
                    );
                  })}
                </div>
            <Row label={`${t("속도")} ${(settings.giftMotionSpeed ?? 1).toFixed(2)}x`}>
              <NumInput value={settings.giftMotionSpeed ?? 1} onChange={(v) => update({ giftMotionSpeed: v })} min={0.25} max={3} step={0.05} suffix="x" />
            </Row>
            <Row label={t("미리보기 선물")}>
              <GiftPreviewPicker gifts={gifts} value={previewGiftId} onChange={setPreviewGiftId} />
            </Row>
          </Section>
        )}
      </div>

      {/* 우측: 텍스트 필드 + 테마 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
        <Section title={t("🏷 타이틀")}>
          <Row label={t("텍스트")}>
            <input type="text" value={settings.titleText} onChange={(e) => update({ titleText: e.target.value })}
              style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }} />
          </Row>
          <Row label="색상"><ColorInput value={settings.titleColor} onChange={(v) => update({ titleColor: v })} /></Row>
          <Row label="크기"><NumInput value={settings.titleSize} onChange={(v) => update({ titleSize: v })} min={10} max={120} suffix="px" /></Row>
          {showOffsets && (
            <Row label="세로 위치"><NumInput value={settings.titleYOffset} onChange={(v) => update({ titleYOffset: v })} suffix="px" /></Row>
          )}
          {showOffsets && (
            <Row label="가로 위치"><NumInput value={settings.titleXOffset ?? 0} onChange={(v) => update({ titleXOffset: v })} suffix="px" /></Row>
          )}
          {showStrokes && (
            <>
              <Row label={t("외곽선")}><ColorInput value={settings.titleStrokeColor} onChange={(v) => update({ titleStrokeColor: v })} /></Row>
              <Row label={t("외곽 두께")}><NumInput value={settings.titleStrokeWidth} onChange={(v) => update({ titleStrokeWidth: v })} min={0} max={10} step={0.5} suffix="px" /></Row>
            </>
          )}
          {showTitleGlow && (
            <Row label={t("발광")}><Toggle value={settings.titleGlow} onChange={(v) => update({ titleGlow: v })} /></Row>
          )}
          {showTextFx && (
            <>
              <Row label={t("텍스트 효과")}>
                <select value={settings.titleEffect ?? "none"} onChange={(e) => update({ titleEffect: e.target.value as TextEffect })} style={FX_SELECT_STYLE}>
                  {EFFECT_OPTS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </select>
              </Row>
              {settings.titleEffect === "gradient" && (
                <Row label={t("효과 색2")}><ColorInput value={settings.titleGrad2 ?? settings.titleColor} onChange={(v) => update({ titleGrad2: v })} /></Row>
              )}
              <Row label={t("웨이브")}>
                <Toggle value={settings.titleWave === "wave"} onChange={(v) => update({ titleWave: v ? "wave" : "none" })} />
              </Row>
              {settings.titleWave === "wave" && (
                <Row label={t("웨이브 속도")}>
                  <select value={settings.titleWaveSpeed ?? "normal"} onChange={(e) => update({ titleWaveSpeed: e.target.value as WaveSpeed })} style={FX_SELECT_STYLE}>
                    {WAVE_OPTS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                  </select>
                </Row>
              )}
            </>
          )}
        </Section>

        <Section title={t("👤 닉네임")}>
          <Row label={t("숨기기")}><Toggle value={settings.hideUsername} onChange={(v) => update({ hideUsername: v })} /></Row>
          <Row label="색상"><ColorInput value={settings.usernameColor} onChange={(v) => update({ usernameColor: v })} /></Row>
          <Row label="크기"><NumInput value={settings.usernameSize} onChange={(v) => update({ usernameSize: v })} min={10} max={120} suffix="px" /></Row>
          {showOffsets && (
            <Row label="세로 위치"><NumInput value={settings.usernameYOffset} onChange={(v) => update({ usernameYOffset: v })} suffix="px" /></Row>
          )}
          {showOffsets && (
            <Row label="가로 위치"><NumInput value={settings.usernameXOffset ?? 0} onChange={(v) => update({ usernameXOffset: v })} suffix="px" /></Row>
          )}
          {showStrokes && (
            <>
              <Row label="외곽선"><ColorInput value={settings.usernameStrokeColor} onChange={(v) => update({ usernameStrokeColor: v })} /></Row>
              <Row label="외곽 두께"><NumInput value={settings.usernameStrokeWidth} onChange={(v) => update({ usernameStrokeWidth: v })} min={0} max={10} step={0.5} suffix="px" /></Row>
            </>
          )}
          {showUsernameGlow && (
            <Row label="발광"><Toggle value={settings.usernameGlow} onChange={(v) => update({ usernameGlow: v })} /></Row>
          )}
          {showTextFx && (
            <>
              <Row label="텍스트 효과">
                <select value={settings.usernameEffect ?? "none"} onChange={(e) => update({ usernameEffect: e.target.value as TextEffect })} style={FX_SELECT_STYLE}>
                  {EFFECT_OPTS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                </select>
              </Row>
              {settings.usernameEffect === "gradient" && (
                <Row label="효과 색2"><ColorInput value={settings.usernameGrad2 ?? settings.usernameColor} onChange={(v) => update({ usernameGrad2: v })} /></Row>
              )}
              <Row label="웨이브">
                <Toggle value={settings.usernameWave === "wave"} onChange={(v) => update({ usernameWave: v ? "wave" : "none" })} />
              </Row>
              {settings.usernameWave === "wave" && (
                <Row label="웨이브 속도">
                  <select value={settings.usernameWaveSpeed ?? "normal"} onChange={(e) => update({ usernameWaveSpeed: e.target.value as WaveSpeed })} style={FX_SELECT_STYLE}>
                    {WAVE_OPTS.map((o) => <option key={o.v} value={o.v}>{o.l}</option>)}
                  </select>
                </Row>
              )}
            </>
          )}
        </Section>

        <Section title={t("💎 카운터")}>
          <Row label="색상"><ColorInput value={settings.counterColor} onChange={(v) => update({ counterColor: v })} /></Row>
          <Row label="크기"><NumInput value={settings.counterSize} onChange={(v) => update({ counterSize: v })} min={10} max={120} suffix="px" /></Row>
          {showOffsets && (
            <>
              <Row label="세로 위치"><NumInput value={settings.counterYOffset} onChange={(v) => update({ counterYOffset: v })} suffix="px" /></Row>
              <Row label="가로 위치"><NumInput value={settings.counterXOffset} onChange={(v) => update({ counterXOffset: v })} suffix="px" /></Row>
            </>
          )}
          {showStrokes && (
            <>
              <Row label="외곽선"><ColorInput value={settings.counterStrokeColor} onChange={(v) => update({ counterStrokeColor: v })} /></Row>
              <Row label="외곽 두께"><NumInput value={settings.counterStrokeWidth} onChange={(v) => update({ counterStrokeWidth: v })} min={0} max={10} step={0.5} suffix="px" /></Row>
            </>
          )}
          <Row label={t("별칭")}>
            <input type="text" value={settings.coinsAlias} onChange={(e) => update({ coinsAlias: e.target.value })}
              placeholder={t("없음")} maxLength={6}
              style={{ width: 80, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }} />
          </Row>
          <Row label={t("값 표시")}><Toggle value={settings.showGiftValue} onChange={(v) => update({ showGiftValue: v })} /></Row>
          {showTextFx && (
            <Row label={t("코인 표시")}><Toggle value={settings.showCoins !== false} onChange={(v) => update({ showCoins: v })} /></Row>
          )}
        </Section>

        <Section title={t("🔗 디자인 공유")}>
          <p style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.6, marginBottom: 8 }}>
            {t("지금 설정을 코드로 만들어 다른 방송인에게 넘기거나, 받은 코드를 붙여넣어 그대로 가져옵니다.")}
            <strong>{t("디자인 값만")}</strong> {t("담기며 계정·키 정보는 포함되지 않습니다.")}
          </p>
          <div style={{ display: "flex", gap: 6, marginBottom: 6 }}>
            <button
              onClick={() => {
                const code = encodeShareCode(tabKind, settings as unknown as Record<string, unknown>,
                  defaultsOf(tabKind) as unknown as Record<string, unknown>);
                void navigator.clipboard.writeText(code)
                  .then(() => setShareMsg("복사했습니다"))
                  .catch(() => setShareMsg("복사 실패 — 아래 칸에서 직접 복사하세요"));
                setShareCode(code);
                setTimeout(() => setShareMsg(null), 2500);
              }}
              style={{ flex: 1, padding: "7px 0", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
                background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.35)", color: "#00F2EA" }}>
              {t("📋 공유 코드 만들기")}
            </button>
            <button
              onClick={() => {
                const r = decodeShareCode(shareCode, tabKind, defaultsOf(tabKind) as unknown as Record<string, unknown>);
                if (!r.ok) { setShareMsg(r.error); setTimeout(() => setShareMsg(null), 4000); return; }
                // 기본값 위에 병합 — 빠진 키가 undefined 로 남아 렌더가 죽는 것을 막는다
                update({ ...(defaultsOf(tabKind) as object), ...r.values } as Partial<DonorSettings>);
                setShareMsg(r.skipped ? `적용했습니다 (알 수 없는 값 ${r.skipped}개 무시)` : "적용했습니다");
                setTimeout(() => setShareMsg(null), 3000);
              }}
              style={{ flex: 1, padding: "7px 0", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
                background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)" }}>
              {t("📥 코드 적용")}
            </button>
          </div>
          <textarea
            value={shareCode}
            onChange={(e) => setShareCode(e.target.value)}
            placeholder={t("TIKKE-1-... 코드를 붙여넣으세요")}
            spellCheck={false}
            style={{ width: "100%", height: 54, resize: "vertical", fontSize: 11, fontFamily: "monospace",
              background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6,
              color: "var(--text)", padding: 6, outline: "none" }} />
          {shareMsg && <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>{shareMsg}</div>}
        </Section>

        <Section title={t("🎨 테마 프리셋")}>
          <div style={{ display: "grid", gridTemplateColumns: "repeat(2, 1fr)", gap: 8 }}>
            {THEMES.map((t) => (
              <button
                key={t.id}
                onClick={() => applyTheme(t)}
                style={{
                  padding: "10px 8px",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  background: t.bgColor,
                  color: t.titleColor,
                  cursor: "pointer",
                  fontSize: 12,
                  fontWeight: 700,
                  fontFamily: t.fontFamily,
                  textShadow: `0 0 6px ${t.borderColor}`,
                  transition: "transform 0.15s",
                }}
                onMouseEnter={(e) => (e.currentTarget.style.transform = "scale(1.04)")}
                onMouseLeave={(e) => (e.currentTarget.style.transform = "scale(1)")}
              >
                {t.label}
              </button>
            ))}
          </div>
        </Section>
      </div>
    </div>
  );
}

// ── Main Page ────────────────────────────────────────────────────────────────

export function TopDonor(): React.ReactElement {
  // 선택한 탭을 기억한다. 예전엔 항상 "a"로 돌아가서, 애니메이션 탭에서 멀티 탑기프트를 켜고
  // 다른 메뉴에 다녀오면 기본형 탭이 열리고 그 탭의 멀티는 꺼져 있어 "설정이 풀렸다"로 보였다
  // (오버레이는 애니 설정대로 멀티로 잘 나오는데 앱 토글만 off로 보이던 증상).
  const [tab, setTab] = useState<TabKind>(() => {
    try {
      const saved = localStorage.getItem("tikke.topDonor.tab");
      return saved && TAB_KINDS.includes(saved as TabKind) ? (saved as TabKind) : "a";
    } catch { return "a"; }
  });
  useEffect(() => {
    try { localStorage.setItem("tikke.topDonor.tab", tab); } catch { /* 저장소 차단 시 무시 */ }
  }, [tab]);
  const type: DonorType = tab === "a" || tab === "b" ? tab : "a";
  const isDonorTab = tab === "a" || tab === "b";
  const [settingsA, setSettingsA] = useState<DonorSettings>(defaultsTypeA());
  const [settingsB, setSettingsB] = useState<DonorSettings>(defaultsB());
  const [settingsAnim, setSettingsAnim] = useState<DonorSettings>(defaultsAnim());
  const [settingsCard, setSettingsCard] = useState<DonorSettings>(defaultsB());
  const [settingsC, setSettingsC] = useState<DonorSettings>(defaultsC());
  const [settingsD, setSettingsD] = useState<DonorSettings>(defaultsD());
  const [settingsE, setSettingsE] = useState<DonorSettings>(defaultsE());
  const [settingsF, setSettingsF] = useState<DonorSettings>(defaultsF());
  const [settingsG, setSettingsG] = useState<DonorSettings>(defaultsG());
  const [settingsH, setSettingsH] = useState<DonorSettings>(defaultsH());
  const [settingsI, setSettingsI] = useState<DonorSettings>(defaultsI());
  const [settingsJ, setSettingsJ] = useState<DonorSettings>(defaultsJ());
  const [loading, setLoading] = useState(true);

  // 언마운트 시 flush용 ref (debounce 취소 방지)
  const settingsARef = useRef(settingsA);
  const settingsBRef = useRef(settingsB);
  const settingsAnimRef = useRef(settingsAnim);
  const settingsCardRef = useRef(settingsCard);
  const settingsCRef = useRef(settingsC);
  const settingsDRef = useRef(settingsD);
  const settingsERef = useRef(settingsE);
  const settingsFRef = useRef(settingsF);
  const settingsGRef = useRef(settingsG);
  const settingsHRef = useRef(settingsH);
  const settingsIRef = useRef(settingsI);
  const settingsJRef = useRef(settingsJ);
  const loadingRef = useRef(loading);
  useEffect(() => { settingsARef.current = settingsA; }, [settingsA]);
  useEffect(() => { settingsBRef.current = settingsB; }, [settingsB]);
  useEffect(() => { settingsAnimRef.current = settingsAnim; }, [settingsAnim]);
  useEffect(() => { settingsCardRef.current = settingsCard; }, [settingsCard]);
  useEffect(() => { settingsCRef.current = settingsC; }, [settingsC]);
  useEffect(() => { settingsDRef.current = settingsD; }, [settingsD]);
  useEffect(() => { settingsERef.current = settingsE; }, [settingsE]);
  useEffect(() => { settingsFRef.current = settingsF; }, [settingsF]);
  useEffect(() => { settingsGRef.current = settingsG; }, [settingsG]);
  useEffect(() => { settingsHRef.current = settingsH; }, [settingsH]);
  useEffect(() => { settingsIRef.current = settingsI; }, [settingsI]);
  useEffect(() => { settingsJRef.current = settingsJ; }, [settingsJ]);
  useEffect(() => { loadingRef.current = loading; }, [loading]);

  // 언마운트 시 미저장 설정 즉시 flush
  useEffect(() => {
    return () => {
      if (loadingRef.current) return;
      const ipc = getIpc();
      if (!ipc) return;
      void ipc.setSettings("a", settingsARef.current);
      void ipc.setSettings("b", settingsBRef.current);
      void ipc.setSettings("anim", settingsAnimRef.current);
      void ipc.setSettings("card", settingsCardRef.current);
      void ipc.setSettings("c", settingsCRef.current);
      void ipc.setSettings("d", settingsDRef.current);
      void ipc.setSettings("e", settingsERef.current);
      void ipc.setSettings("f", settingsFRef.current);
      void ipc.setSettings("g", settingsGRef.current);
      void ipc.setSettings("h", settingsHRef.current);
      void ipc.setSettings("i", settingsIRef.current);
      void ipc.setSettings("j", settingsJRef.current);
    };
  }, []);
  const [status, setStatus] = useState<string | null>(null);
  const [roomKey, setRoomKey] = useState<string>("");
  const [previewResetTick, setPreviewResetTick] = useState(0);
  const [currentTop, setCurrentTop] = useState<unknown>(null);
  // KST 자정 넘김 → 초기화 여부 팝업
  const [rolloverAsk, setRolloverAsk] = useState<{ savedDay: string; today: string } | null>(null);

  // 페이지 열려있는 동안 KST 자정 경계 감지 (마운트 + 60초 폴링) → 데이터 있으면 팝업 1회
  useEffect(() => {
    let asked = false;
    const check = (): void => {
      const ipc = getIpc(); if (!ipc || asked) return;
      void ipc.rolloverInfo().then((r) => {
        if (r.rolledOver && r.hasData && !asked) { asked = true; setRolloverAsk({ savedDay: r.savedDay, today: r.today }); }
      }).catch(() => {});
    };
    check();
    const h = setInterval(check, 60000);
    return () => clearInterval(h);
  }, []);

  const handleRolloverReset = useCallback(async (): Promise<void> => {
    const ipc = getIpc(); setRolloverAsk(null);
    if (!ipc) return;
    const r = await ipc.reset();
    if (r.error) { setStatus(`오류: ${r.error}`); return; }
    setCurrentTop(null); setPreviewResetTick((n) => n + 1);
    setStatus("새 날짜로 초기화 완료");
    setTimeout(() => setStatus(null), 2500);
  }, []);

  const handleRolloverKeep = useCallback(async (): Promise<void> => {
    const ipc = getIpc(); setRolloverAsk(null);
    await ipc?.keepDay();
    setStatus("이전 누적 유지");
    setTimeout(() => setStatus(null), 2000);
  }, []);
  const [previewGiftId, setPreviewGiftId] = useState<number | null>(null);
  // 미리보기 도킹 상태 — 위치·크기를 기억한다. 매번 다시 옮기게 하지 않기 위해.
  // 저장 실패는 무시한다(기억이 안 될 뿐 기능은 그대로).
  const [dock, setDockState] = useState<DockState>(() => {
    try {
      const raw = localStorage.getItem("tikke.topDonor.dock");
      // 구버전/손상 값이 섞여도 기본값 위에 병합해 undefined 가 남지 않게 한다
      return raw ? { ...DOCK_DEFAULT, ...(JSON.parse(raw) as Partial<DockState>) } : DOCK_DEFAULT;
    } catch { return DOCK_DEFAULT; }
  });
  const setDock = useCallback((next: DockState) => {
    setDockState(next);
    try { localStorage.setItem("tikke.topDonor.dock", JSON.stringify(next)); } catch { /* 기억만 실패 */ }
  }, []);
  const tikfinityGifts = useTikfinityGiftStore((s) => s.gifts);
  const runtimeImages = useGiftImageStore((s) => s.images);

  // 정적 카탈로그 + TikFinity 파싱 + 런타임 이미지 병합 (선물 브라우저와 동일 로직)
  const allGifts = React.useMemo(() => {
    const tikfinityMap = new Map(tikfinityGifts.map((g) => [g.id, g]));
    const base: { id: number; name: string; diamondCount: number; imageUrl: string }[] = TIKTOK_GIFTS.map((g) => {
      const tf = tikfinityMap.get(g.id);
      return tf ? { id: g.id, name: tf.name, diamondCount: tf.diamondCount, imageUrl: tf.imageUrl }
                : { id: g.id, name: g.name, diamondCount: g.diamondCount, imageUrl: g.image };
    });
    const baseIds = new Set(base.map((g) => g.id));
    for (const tf of tikfinityGifts) {
      if (!baseIds.has(tf.id)) base.push({ id: tf.id, name: tf.name, diamondCount: tf.diamondCount, imageUrl: tf.imageUrl });
    }
    // 런타임 이미지로 덮어쓰기 (실제 라이브에서 보이는 최신 이미지)
    for (const [id, image] of runtimeImages.entries()) {
      const found = base.find((g) => g.id === id);
      if (found) found.imageUrl = image;
      else base.push({ id, name: `Gift ${id}`, diamondCount: 0, imageUrl: image });
    }
    return base;
  }, [tikfinityGifts, runtimeImages]);

  const previewGiftUrl = previewGiftId !== null
    ? (allGifts.find((g) => g.id === previewGiftId)?.imageUrl ?? "")
    : "";

  const load = useCallback(async () => {
    const ipc = getIpc();
    if (!ipc) { setLoading(false); return; }
    try {
      const tikke = (window as unknown as { tikke?: { cloudOverlay?: { getRoomKey: () => Promise<string> } } }).tikke;
      const [a, b, an, card, cRes, dRes, eRes, fRes, gRes, hRes, iRes, jRes, key, topRes] = await Promise.all([
        ipc.getSettings("a"),
        ipc.getSettings("b"),
        ipc.getSettings("anim"),
        ipc.getSettings("card"),
        ipc.getSettings("c"),
        ipc.getSettings("d"),
        ipc.getSettings("e"),
        ipc.getSettings("f"),
        ipc.getSettings("g"),
        ipc.getSettings("h"),
        ipc.getSettings("i"),
        ipc.getSettings("j"),
        tikke?.cloudOverlay?.getRoomKey() ?? Promise.resolve(""),
        ipc.getTop(),
      ]);
      if (a.settings) setSettingsA({ ...defaultsTypeA(), ...a.settings });
      if (b.settings) setSettingsB({ ...defaultsB(), ...b.settings });
      if (an.settings) setSettingsAnim({ ...defaultsAnim(), ...an.settings });
      if (card.settings) setSettingsCard({ ...defaultsB(), ...card.settings });
      if (cRes.settings) setSettingsC({ ...defaultsC(), ...cRes.settings });
      if (dRes.settings) setSettingsD({ ...defaultsD(), ...dRes.settings });
      if (eRes.settings) setSettingsE({ ...defaultsE(), ...eRes.settings });
      if (fRes.settings) setSettingsF({ ...defaultsF(), ...fRes.settings });
      if (gRes.settings) setSettingsG({ ...defaultsG(), ...gRes.settings });
      if (hRes.settings) setSettingsH({ ...defaultsH(), ...hRes.settings });
      if (iRes.settings) setSettingsI({ ...defaultsI(), ...iRes.settings });
      if (jRes.settings) setSettingsJ({ ...defaultsJ(), ...jRes.settings });
      if (key) setRoomKey(key);
      if (topRes.top) setCurrentTop(topRes.top);
    } catch (err) {
      console.error("[top-donor] load:", err);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { void load(); }, [load]);

  // Debounced save — 300ms 후 IPC 호출 + 오버레이에 settings 푸시
  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => {
      const ipc = getIpc();
      if (!ipc) return;
      void ipc.setSettings("a", settingsA);
    }, 60);
    return () => clearTimeout(handle);
  }, [settingsA, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => {
      const ipc = getIpc();
      if (!ipc) return;
      void ipc.setSettings("b", settingsB);
    }, 60);
    return () => clearTimeout(handle);
  }, [settingsB, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => {
      const ipc = getIpc();
      if (!ipc) return;
      void ipc.setSettings("anim", settingsAnim);
    }, 60);
    return () => clearTimeout(handle);
  }, [settingsAnim, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => {
      const ipc = getIpc();
      if (!ipc) return;
      void ipc.setSettings("card", settingsCard);
    }, 60);
    return () => clearTimeout(handle);
  }, [settingsCard, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => {
      const ipc = getIpc();
      if (!ipc) return;
      void ipc.setSettings("c", settingsC);
    }, 60);
    return () => clearTimeout(handle);
  }, [settingsC, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => {
      const ipc = getIpc();
      if (!ipc) return;
      void ipc.setSettings("d", settingsD);
    }, 60);
    return () => clearTimeout(handle);
  }, [settingsD, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => { const ipc = getIpc(); if (!ipc) return; void ipc.setSettings("e", settingsE); }, 60);
    return () => clearTimeout(handle);
  }, [settingsE, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => { const ipc = getIpc(); if (!ipc) return; void ipc.setSettings("f", settingsF); }, 60);
    return () => clearTimeout(handle);
  }, [settingsF, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => { const ipc = getIpc(); if (!ipc) return; void ipc.setSettings("g", settingsG); }, 60);
    return () => clearTimeout(handle);
  }, [settingsG, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => { const ipc = getIpc(); if (!ipc) return; void ipc.setSettings("h", settingsH); }, 60);
    return () => clearTimeout(handle);
  }, [settingsH, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => { const ipc = getIpc(); if (!ipc) return; void ipc.setSettings("i", settingsI); }, 60);
    return () => clearTimeout(handle);
  }, [settingsI, loading]);

  useEffect(() => {
    if (loading) return;
    const handle = setTimeout(() => { const ipc = getIpc(); if (!ipc) return; void ipc.setSettings("j", settingsJ); }, 60);
    return () => clearTimeout(handle);
  }, [settingsJ, loading]);

  function updateA(patch: Partial<DonorSettings>): void { setSettingsA((s) => ({ ...s, ...patch })); }
  function updateB(patch: Partial<DonorSettings>): void { setSettingsB((s) => ({ ...s, ...patch })); }
  function updateAnim(patch: Partial<DonorSettings>): void { setSettingsAnim((s) => ({ ...s, ...patch })); }
  function updateCard(patch: Partial<DonorSettings>): void { setSettingsCard((s) => ({ ...s, ...patch })); }
  function updateC(patch: Partial<DonorSettings>): void { setSettingsC((s) => ({ ...s, ...patch })); }
  function updateD(patch: Partial<DonorSettings>): void { setSettingsD((s) => ({ ...s, ...patch })); }
  function updateE(patch: Partial<DonorSettings>): void { setSettingsE((s) => ({ ...s, ...patch })); }
  function updateF(patch: Partial<DonorSettings>): void { setSettingsF((s) => ({ ...s, ...patch })); }
  function updateG(patch: Partial<DonorSettings>): void { setSettingsG((s) => ({ ...s, ...patch })); }
  function updateH(patch: Partial<DonorSettings>): void { setSettingsH((s) => ({ ...s, ...patch })); }
  function updateI(patch: Partial<DonorSettings>): void { setSettingsI((s) => ({ ...s, ...patch })); }
  function updateJ(patch: Partial<DonorSettings>): void { setSettingsJ((s) => ({ ...s, ...patch })); }

  async function handleReset(): Promise<void> {
    if (!confirm("일별 누적 데이터를 초기화하시겠습니까? (양쪽 오버레이 모두 초기화)")) return;
    const ipc = getIpc();
    if (!ipc) return;
    const r = await ipc.reset();
    if (r.error) { setStatus(`오류: ${r.error}`); return; }
    setCurrentTop(null);
    setPreviewResetTick((n) => n + 1);
    setStatus(t("초기화 완료"));
    setTimeout(() => setStatus(null), 2500);
  }

  const TAB_LABEL: Record<TabKind, string> = {
    a: t("기본형"), b: t("카드 가로형"), anim: t("애니메이션"), card: "TOP GIFT 카드",
    c: t("홀로 카드"), d: t("홀로 세로"), e: t("네온 사인"), f: t("불꽃 스테이지"),
    g: t("럭셔리 골드"), h: t("오브 서클"), i: t("다이아몬드"), j: t("리본 배너"),
  };

  function handleResetSettings(t: TabKind): void {
    if (!confirm(`[${TAB_LABEL[t]}] 설정을 기본값으로 초기화하시겠습니까?`)) return;
    if (t === "a") { setSettingsA(defaultsTypeA()); }
    else if (t === "b") { setSettingsB(defaultsB()); }
    else if (t === "anim") { setSettingsAnim(defaultsAnim()); }
    else if (t === "c") { setSettingsC(defaultsC()); }
    else if (t === "d") { setSettingsD(defaultsD()); }
    else if (t === "e") { setSettingsE(defaultsE()); }
    else if (t === "f") { setSettingsF(defaultsF()); }
    else if (t === "g") { setSettingsG(defaultsG()); }
    else if (t === "h") { setSettingsH(defaultsH()); }
    else if (t === "i") { setSettingsI(defaultsI()); }
    else if (t === "j") { setSettingsJ(defaultsJ()); }
    else { setSettingsCard(defaultsB()); }
    setStatus("설정 초기화됨");
    setTimeout(() => setStatus(null), 1800);
  }

  function overlaySlug(t: TabKind): string {
    if (t === "a") return "top-donor-a";
    if (t === "b") return "top-donor-b";
    if (t === "c") return "top-donor-c";
    if (t === "d") return "top-donor-d";
    if (t === "e") return "top-donor-e";
    if (t === "f") return "top-donor-f";
    if (t === "g") return "top-donor-g";
    if (t === "h") return "top-donor-h";
    if (t === "i") return "top-donor-i";
    if (t === "j") return "top-donor-j";
    return "top-gift-ani"; // anim/card
  }
  function cloudUrl(kind: TabKind): string {   // 인자명이 t 면 번역 함수를 가린다
    return roomKey ? `${WORKER_BASE}/overlay/${overlaySlug(kind)}?room=${roomKey}` : t("(룸 키 미설정)");
  }

  async function copyUrl(url: string): Promise<void> {
    if (!url || url === "(룸 키 미설정)") { setStatus("룸 키를 먼저 설정하세요"); setTimeout(() => setStatus(null), 2000); return; }
    const tikke = (window as unknown as { tikke?: { clipboard?: { write: (t: string) => Promise<void> } } }).tikke;
    try {
      await tikke?.clipboard?.write(url);
      setStatus("URL 복사됨");
    } catch {
      try { await navigator.clipboard.writeText(url); setStatus("URL 복사됨"); } catch { setStatus("복사 실패"); }
    }
    setTimeout(() => setStatus(null), 1500);
  }

  const active: DonorSettings = (() => {
    if (tab === "a") return settingsA;
    if (tab === "b") return settingsB;
    if (tab === "anim") return settingsAnim;
    if (tab === "c") return settingsC;
    if (tab === "d") return settingsD;
    if (tab === "e") return settingsE;
    if (tab === "f") return settingsF;
    if (tab === "g") return settingsG;
    if (tab === "h") return settingsH;
    if (tab === "i") return settingsI;
    if (tab === "j") return settingsJ;
    return settingsCard;
  })();
  // 멀티 탑기프트는 네이티브 미리보기(PreviewStage)에 구현이 없다 → 실제 오버레이 iframe으로 대체
  const multiPreview = (tab === "a" || tab === "anim") && active.multiGift === true;
  const updater: (patch: Partial<DonorSettings>) => void = (() => {
    if (tab === "a") return updateA;
    if (tab === "b") return updateB;
    if (tab === "anim") return updateAnim;
    if (tab === "c") return updateC;
    if (tab === "d") return updateD;
    if (tab === "e") return updateE;
    if (tab === "f") return updateF;
    if (tab === "g") return updateG;
    if (tab === "h") return updateH;
    if (tab === "i") return updateI;
    if (tab === "j") return updateJ;
    return updateCard;
  })();

  // 미리보기에서 폰트 즉시 사용 가능하도록 동적 로드 (지연 로딩으로 초기 마운트 부담 감소)
  // — early return 전에 호출 필수 (hook 순서 유지)
  useEffect(() => {
    const timer = setTimeout(() => ensureFontLoaded(active.fontFamily), 100);   // t 는 번역 함수라 이름을 피한다
    return () => clearTimeout(timer);
  }, [active.fontFamily]);

  // 모든 탭: 선택한 미리보기 선물 → 실제 TikTok LIVE Studio 오버레이로 즉시 푸시
  useEffect(() => {
    const w = window as unknown as { tikke?: { overlay?: { send: (msg: unknown) => Promise<unknown> } } };
    const sender = w.tikke?.overlay?.send;
    if (!sender) return;
    // 미리보기 선물 미선택(빈 url) 시 전송 안 함 — 빈 url 보내면 TikTok LIVE Studio의 실제 수신 선물 이미지가 지워짐
    if (!previewGiftUrl) return;
    const overlayType =
      tab === "a"    ? "top-donor-a" :
      tab === "b"    ? "top-donor-b" :
      tab === "anim" ? "top-gift"    :
      tab === "c"    ? "top-donor-c" :
      tab === "d"    ? "top-donor-d" :
      tab === "e"    ? "top-donor-e" :
      tab === "f"    ? "top-donor-f" :
      tab === "g"    ? "top-donor-g" :
      tab === "h"    ? "top-donor-h" :
      tab === "i"    ? "top-donor-i" :
      tab === "j"    ? "top-donor-j" :
                       "top-gift-card";
    void sender({ type: overlayType, action: "preview-gift", data: { url: previewGiftUrl } });
  }, [previewGiftUrl, tab]);

  if (loading) {
    return <div style={{ padding: 40, color: "var(--text-muted)", fontSize: 13 }}>{t("로딩 중...")}</div>;
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0, overflow: "hidden" }}>
      {/* KST 자정 넘김 초기화 확인 팝업 */}
      {rolloverAsk && (
        <div style={{ position: "fixed", inset: 0, zIndex: 1000, display: "flex", alignItems: "center", justifyContent: "center", background: "rgba(0,0,0,0.6)" }}>
          <div style={{ width: 380, maxWidth: "90vw", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 14, padding: 24, boxShadow: "0 12px 40px rgba(0,0,0,0.5)" }}>
            <div style={{ fontSize: 16, fontWeight: 800, color: "var(--text)", marginBottom: 8 }}>{t("📅 날짜가 바뀌었습니다")}</div>
            <div style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6, marginBottom: 20 }}>
              {t("한국 시간(KST) 자정이 지났습니다.")}<br/>
              {t("최고 후원자 누적을")} <b style={{ color: "var(--text)" }}>{t("초기화")}</b>{t("하시겠습니까?")}<br/>
              <span style={{ fontSize: 11 }}>(집계 시작 {rolloverAsk.savedDay} → 오늘 {rolloverAsk.today})</span>
            </div>
            <div style={{ display: "flex", gap: 10, justifyContent: "flex-end" }}>
              <button onClick={() => void handleRolloverKeep()}
                style={{ padding: "8px 18px", fontSize: 13, fontWeight: 700, borderRadius: 8, cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
                {t("아니오 (유지)")}
              </button>
              <button onClick={() => void handleRolloverReset()}
                style={{ padding: "8px 18px", fontSize: 13, fontWeight: 800, borderRadius: 8, cursor: "pointer", background: "#FF0050", border: "none", color: "#fff" }}>
                {t("초기화")}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* 헤더 */}
      {/* 좁은 창(세로형 모니터)에서 헤더가 한 줄로 강제돼 우측 버튼이 잘려 나갔다 → 줄바꿈 허용 */}
      <div style={{ padding: "10px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
        <h1 style={{ fontSize: 15, fontWeight: 700, marginRight: 8 }}>{t("👑 최고 후원자")}</h1>
        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{t("방송 시작 ~ 종료 (일별) 누적 최고 후원자 오버레이")}</span>
        <div style={{ flex: 1, minWidth: 0 }} />
        {status && <span style={{ fontSize: 11, color: "var(--primary)", padding: "3px 8px", background: "rgba(0,229,255,0.1)", borderRadius: 5 }}>{status}</span>}
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap", alignItems: "center" }}>
          {([
            { id: "a", label: "A" },
            { id: "b", label: "B" },
            { id: "anim", label: "애니" },
            { id: "c", label: "C" },
            { id: "d", label: "D" },
            { id: "e", label: "E" },
            { id: "f", label: "F" },
            { id: "g", label: "G" },
            { id: "h", label: "H" },
            { id: "i", label: "I" },
            { id: "j", label: "J" },
          ] as const).map((tab) => (   // 인자명이 t 면 번역 함수를 가린다
            <button
              key={tab.id}
              onClick={() => handleResetSettings(tab.id)}
              title={t("{name} 탭 설정 기본값으로 초기화", { name: t(tab.label) })}
              style={{ padding: "5px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", background: "rgba(0,229,255,0.06)", border: "1px solid rgba(0,229,255,0.2)", color: "var(--text-muted)" }}
            >
              ↺ {t(tab.label)}
            </button>
          ))}
        </div>
        <button
          onClick={() => void handleReset()}
          style={{ padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.3)", color: "#FF0050" }}
        >
          {t("🔄 일별 데이터 초기화")}
        </button>
      </div>

      {/* 탭 */}
      <div style={{ display: "flex", padding: "10px 16px 0", borderBottom: "1px solid var(--border)", flexShrink: 0, gap: 4, flexWrap: "wrap" }}>
        {([
          { id: "a", label: t("기본형 · 수직") },
          { id: "anim", label: t("🏆 애니메이션") },
          { id: "b", label: t("카드 가로형") },
          { id: "c", label: t("✨ 홀로 카드") },
          { id: "d", label: t("✨ 홀로 세로") },
          { id: "e", label: t("⚡ 네온 사인") },
          { id: "f", label: t("🔥 불꽃 스테이지") },
          { id: "g", label: t("👑 럭셔리 골드") },
          { id: "h", label: t("🔮 오브 서클") },
          { id: "i", label: t("💠 다이아몬드") },
          { id: "j", label: t("🎀 리본 배너") },
        ] as const).map((t) => {
          const active = tab === t.id;
          return (
            <button
              key={t.id}
              onClick={() => setTab(t.id)}
              style={{
                padding: "8px 18px",
                fontSize: 13, fontWeight: 700,
                borderRadius: "8px 8px 0 0",
                cursor: "pointer",
                background: active ? "rgba(0,229,255,0.12)" : "transparent",
                borderTop: `1px solid ${active ? "rgba(0,229,255,0.4)" : "transparent"}`,
                borderLeft: `1px solid ${active ? "rgba(0,229,255,0.4)" : "transparent"}`,
                borderRight: `1px solid ${active ? "rgba(0,229,255,0.4)" : "transparent"}`,
                borderBottom: "none",
                color: active ? "var(--primary)" : "var(--text-muted)",
              }}
            >
              {t.label}
            </button>
          );
        })}
        <div style={{ flex: 1 }} />
      </div>

      {/* URL 영역 */}
      <div style={{ padding: "10px 16px", display: "flex", flexDirection: "column", gap: 6, borderBottom: "1px solid var(--border)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ fontSize: 11, color: "var(--text-muted)", width: 60 }}>{t("클라우드")}</span>
          <code style={{ flex: 1, padding: "5px 10px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, fontSize: 11, color: "var(--text)", fontFamily: "monospace" }}>
            {cloudUrl(tab)}
          </code>
          <button onClick={() => void copyUrl(cloudUrl(tab))} style={{ padding: "5px 10px", fontSize: 11, fontWeight: 600, borderRadius: 5, cursor: "pointer", background: "rgba(0,229,255,0.1)", border: "1px solid rgba(0,229,255,0.3)", color: "var(--primary)" }}>{t("복사")}</button>
        </div>
      </div>

      {/* 미리보기 — Donor 탭은 네이티브 React, TOP GIFT 탭은 iframe.
          띄우기(PiP)로 보내면 아래 설정이 화면 전체 높이를 쓴다. 어느 모드에서도 미리보기는 사라지지 않는다. */}
      <div style={{ padding: "12px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        <PreviewDock state={dock} onChange={setDock} title={<>
          <span>{t("🎬 미리보기")}</span>
          <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{t("(테스트 데이터)")}</span>
          {!dock.floating && <>
            <div style={{ flex: 1 }} />
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{t("크기")} {(active.scale ?? 1).toFixed(2)}x</span>
            <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{t("(소스 적용)")}</span>
            <input
              type="range" min={0.3} max={2.5} step={0.05} value={active.scale ?? 1}
              onChange={(e) => updater({ scale: parseFloat(e.target.value) })}
              style={{ width: 140, accentColor: "#00E5FF", cursor: "pointer" }}
            />
            <button
              onClick={() => updater({ scale: 1 })}
              style={{ padding: "3px 8px", fontSize: 10, fontWeight: 600, borderRadius: 4, cursor: "pointer", background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)" }}
            >
              {t("리셋")}
            </button>
          </>}
        </>}>
        {isDonorTab && !multiPreview ? (
          <PreviewStage settings={active} type={type} previewGiftUrl={previewGiftUrl} scale={PREVIEW_FIT[tab] * (active.scale ?? 1)} />
        ) : (
          <TopGiftPreview
            slug={overlaySlug(tab)}
            // 멀티는 실제 오버레이 HTML을 그대로 띄운다 — 배율은 오버레이 자체 맞춤 축소에 맡긴다
            scale={multiPreview ? 1 : PREVIEW_FIT[tab]}
            // 미리보기 칸 높이는 어떤 설정에서도 고정이다. 멀티일 때만 키웠더니
            // 칸이 아래 설정을 밀어내 정작 만지려는 항목이 화면 밖으로 나갔다.
            // 카드가 세로로 쌓여 작아 보이는 건 오버레이 자체 맞춤 축소에 맡긴다.
            settings={active}
            previewGiftUrl={previewGiftUrl}
            resetTick={previewResetTick}
          />
        )}
        {multiPreview && !dock.floating && (
          <p style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 6, lineHeight: 1.5 }}>
            {t("멀티는 실제 오버레이를 그대로 띄웁니다. 미리보기 칸에 맞춰 자동으로 줄어들므로 카드 크기 %는 여기서 변화가 거의 안 보입니다 — 실제 소스에서는 그대로 적용됩니다.")}
          </p>
        )}
        </PreviewDock>
      </div>

      {/* 설정 패널 — 모든 탭 동일 (TOP GIFT 탭은 적용 가능 필드만 오버레이에 반영됨) */}
      <div style={{ flex: 1, overflowY: "auto" }}>
        <div style={{ display: "flex", justifyContent: "flex-end", padding: "8px 16px 0" }}>
          <button
            onClick={() => handleResetSettings(tab)}
            style={{ padding: "5px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", background: "rgba(255,200,0,0.07)", border: "1px solid rgba(255,200,0,0.25)", color: "#FFD700" }}
          >
            {t("↺ 기본값으로 초기화")}
          </button>
        </div>
        <SettingsPanel settings={active} update={updater} type={tab === "card" ? "b" : "a"} tabKind={tab} gifts={allGifts} previewGiftId={previewGiftId} setPreviewGiftId={setPreviewGiftId} />
      </div>
    </div>
  );
}

function TopGiftPreview({ slug, scale, settings, previewGiftUrl, resetTick }: { slug: string; scale: number; settings: DonorSettings; previewGiftUrl: string; resetTick?: number }): React.ReactElement {
  // 미리보기 창 높이 — a/b(PreviewStage)와 동일하게 220px 고정. 콘텐츠가 크면 배율로 조절.
  const iframeRef = useRef<HTMLIFrameElement | null>(null);
  const [loadedTick, setLoadedTick] = useState(0);
  const containerH = 220;

  // settings 변경 즉시 iframe에 postMessage — RAF로 합치고 motion 변경시만 무거운 작업 트리거
  useEffect(() => {
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    const rafId = requestAnimationFrame(() => {
      try {
        win.postMessage({ type: slug, action: "settings", data: settings }, "*");
      } catch {}
    });
    return () => cancelAnimationFrame(rafId);
  }, [settings, slug, loadedTick]);

  // iframe 미리보기는 항상 mock 데이터 표시 (실제 DB top donor 사용 안 함)
  useEffect(() => {
    if (!loadedTick) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    // 값이 0이면 미리보기가 "--- / 0 💎"로 떠서 설정을 바꿔도 결과를 가늠할 수 없다.
    // 실제로 쓰일 자리마다 표본값을 넣어 글자 크기·자릿수까지 보이게 한다.
    const mockTop = {
      nickname: t("테스트유저"),
      uniqueId: "test_user",
      profilePictureUrl: "",
      totalCoins: 12345,
      maxGiftCoins: 1999,
      maxGiftName: "유니버스",
      maxGiftPictureUrl: previewGiftUrl || "",
      topFreqGiftName: "장미",
      topFreqGiftPictureUrl: previewGiftUrl || "",
      lastGiftName: "장미",
      lastGiftPictureUrl: previewGiftUrl || "",
      // 멀티 탑기프트 배치를 미리보기에서도 그대로 확인할 수 있게 한다
      entries: [
        { nickname: `${t("테스트유저")}1`, uniqueId: "t1", profilePictureUrl: "", coins: 1999, giftName: "유니버스", giftPictureUrl: previewGiftUrl || "", count: 1 },
        { nickname: `${t("테스트유저")}2`, uniqueId: "t2", profilePictureUrl: "", coins: 500, giftName: "머니건", giftPictureUrl: previewGiftUrl || "", count: 2 },
        { nickname: `${t("테스트유저")}3`, uniqueId: "t3", profilePictureUrl: "", coins: 99, giftName: "하트", giftPictureUrl: previewGiftUrl || "", count: 5 },
        { nickname: `${t("테스트유저")}4`, uniqueId: "t4", profilePictureUrl: "", coins: 30, giftName: "도넛", giftPictureUrl: previewGiftUrl || "", count: 3 },
        { nickname: `${t("테스트유저")}5`, uniqueId: "t5", profilePictureUrl: "", coins: 10, giftName: "로사", giftPictureUrl: previewGiftUrl || "", count: 7 },
      ],
    };
    const timer = setTimeout(() => {   // t 는 번역 함수라 이름을 피한다
      try { win.postMessage({ type: slug, action: "update", data: mockTop }, "*"); } catch {}
    }, 80);
    return () => clearTimeout(timer);
  }, [loadedTick, slug, previewGiftUrl]);

  // 일별 데이터 초기화 시 iframe에 직접 reset 전송
  useEffect(() => {
    if (!resetTick) return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try { win.postMessage({ type: slug, action: "reset" }, "*"); } catch {}
  }, [resetTick, slug]);

  // 카드 탭만: 미리보기 선물 URL 즉시 푸시
  useEffect(() => {
    if (slug !== "top-gift-card") return;
    const win = iframeRef.current?.contentWindow;
    if (!win) return;
    try {
      win.postMessage({ type: "top-gift-card", action: "preview-gift", data: { url: previewGiftUrl } }, "*");
    } catch {}
  }, [previewGiftUrl, slug, loadedTick]);

  return (
    <div style={{
      position: "relative",
      width: "100%",
      height: containerH,
      background: "repeating-conic-gradient(rgba(255,255,255,0.04) 0% 25%, rgba(0,0,0,0.0) 0% 50%) 50% / 20px 20px, #0a0a14",
      border: "1px solid var(--border)",
      borderRadius: 10,
      overflow: "hidden",
    }}>
      <iframe
        ref={iframeRef}
        onLoad={() => setLoadedTick((n) => n + 1)}
        src={`${LOCAL_BASE}/overlay/${slug}.html?test=1&scale=${scale}`}
        sandbox="allow-scripts allow-same-origin"
        style={{ width: "100%", height: "100%", border: "none", background: "transparent" }}
        title={slug}
      />
    </div>
  );
}

// ── 네이티브 미리보기 ─────────────────────────────────────────────────────────

// 발광 브리딩 키프레임 — 모듈 로드 시 1회 주입
(function injectGlowKeyframes() {
  if (typeof document === "undefined") return;
  if (document.getElementById("td-glow-keyframes")) return;
  const style = document.createElement("style");
  style.id = "td-glow-keyframes";
  style.textContent = `
    @keyframes tdGlowBreathe {
      0%, 100% { filter: drop-shadow(0 0 4px var(--td-glow-color, #fff)); }
      50%      { filter: drop-shadow(0 0 14px var(--td-glow-color, #fff)) drop-shadow(0 0 22px var(--td-glow-color, #fff)); }
    }
    @keyframes tdWave {
      0%, 100% { transform: translateY(0); }
      50%      { transform: translateY(-6px); }
    }
    @keyframes tdFx { to { background-position: 200% center; } }
  `;
  document.head.appendChild(style);
})();

// 미리보기용 텍스트 효과 그라데이션 — 오버레이 HTML과 동일 색상
function fxImagePreview(effect?: TextEffect, c1?: string, c2?: string): string {
  switch (effect) {
    case "rainbow":  return "linear-gradient(90deg,#ff004c,#ff8a00,#ffe600,#27d300,#00b3ff,#a200ff,#ff004c)";
    case "aurora":   return "linear-gradient(90deg,#00ffc6,#37a3ff,#b14bff,#00ffc6)";
    case "neon":     return "linear-gradient(90deg,#00fff0,#ff00e6,#00fff0)";
    case "gold":     return "linear-gradient(90deg,#fff3b0,#ffd700,#a9791c,#ffd700,#fff3b0)";
    case "fire":     return "linear-gradient(90deg,#ffee00,#ff8a00,#ff1e00,#ff8a00,#ffee00)";
    case "gradient": return `linear-gradient(90deg,${c1 || "#fff"},${c2 || "#fff"})`;
    default:         return "";
  }
}
const WAVE_DUR_PREVIEW: Record<string, string> = { slow: "2.2s", normal: "1.4s", fast: "0.8s" };
// 웨이브는 글자마다 지연을 줘야 물결이 된다. 미리보기 4곳(제목·닉네임 × 두 미리보기)이 같은 규칙을 쓴다.
// 닉네임 쪽엔 아예 없어서 웨이브를 켜도 미리보기가 그대로였고, 제목은 속도 설정을 무시하고 1.4s 고정이었다.
function waveLettersPreview(text: string, speed?: WaveSpeed): React.ReactNode {
  const dur = WAVE_DUR_PREVIEW[speed ?? "normal"] ?? "1.4s";
  // 렌더 경로에서 던지면 앱 전체가 하얘진다 — 저장된 설정에 titleText 가 없을 수도 있으니 방어한다.
  return String(text ?? "").split("").map((ch, i) => (
    <span key={i} style={{ display: "inline-block", animation: `tdWave ${dur} ease-in-out infinite`, animationDelay: `${i * 0.08}s` }}>
      {ch === " " ? " " : ch}
    </span>
  ));
}
function fxStylePreview(effect?: TextEffect, c1?: string, c2?: string): React.CSSProperties {
  const img = fxImagePreview(effect, c1, c2);
  if (!img) return {};
  const spd = effect === "aurora" ? "6s" : effect === "fire" ? "2s" : "3s";
  return {
    backgroundImage: img,
    backgroundSize: "200% auto",
    WebkitBackgroundClip: "text",
    backgroundClip: "text",
    WebkitTextFillColor: "transparent",
    animation: `tdFx ${spd} linear infinite`,
  };
}

const MOCK = {
  nickname: "테스트유저",
  totalCoins: 0,
  maxGiftCoins: 0,
  lastGiftPictureUrl: "",
  profilePictureUrl: "",
};

// WAAPI 키프레임 정의 — 오버레이 HTML과 동기화. speed는 duration scale (0.5x=2배 느림, 2x=2배 빠름)
function getAnimation(kind: AnimationKind, scale: number, speed: number): { kf: Keyframe[]; opts: KeyframeAnimationOptions } | null {
  const s = scale;
  const sp = Math.max(0.1, speed || 1);
  const dur = (ms: number): number => Math.round(ms / sp);
  switch (kind) {
    case "bounce":
      return {
        kf: [
          { transform: `scale(${s}) translateY(0)` },
          { transform: `scale(${s * 1.15}) translateY(-12px)`, offset: 0.3 },
          { transform: `scale(${s * 0.95}) translateY(4px)`, offset: 0.6 },
          { transform: `scale(${s}) translateY(0)` },
        ],
        opts: { duration: dur(600), easing: "cubic-bezier(0.34, 1.56, 0.64, 1)", iterations: Infinity },
      };
    case "spin":
      return {
        kf: [
          { transform: `scale(${s}) rotate(0deg)` },
          { transform: `scale(${s}) rotate(360deg)` },
        ],
        opts: { duration: dur(700), easing: "ease-out", iterations: Infinity },
      };
    case "glitch":
      return {
        kf: [
          { transform: `scale(${s}) translate(0,0)` },
          { transform: `scale(${s}) translate(-3px,2px)`, offset: 0.2 },
          { transform: `scale(${s}) translate(3px,-2px)`, offset: 0.4 },
          { transform: `scale(${s}) translate(-2px,-3px)`, offset: 0.6 },
          { transform: `scale(${s}) translate(2px,3px)`, offset: 0.8 },
          { transform: `scale(${s}) translate(0,0)` },
        ],
        opts: { duration: dur(500), easing: "steps(6)", iterations: Infinity },
      };
    case "flip3d":
      return {
        kf: [
          { transform: `scale(${s}) rotateY(0deg)` },
          { transform: `scale(${s}) rotateY(360deg)` },
        ],
        opts: { duration: dur(700), easing: "ease-out", iterations: Infinity },
      };
    case "pulse":
      return {
        kf: [
          { transform: `scale(${s})` },
          { transform: `scale(${s * 1.2})`, offset: 0.5 },
          { transform: `scale(${s})` },
        ],
        opts: { duration: dur(600), easing: "ease-out", iterations: Infinity },
      };
    case "shake":
      return {
        kf: [
          { transform: `scale(${s}) translateX(0)` },
          { transform: `scale(${s}) translateX(-8px)`, offset: 0.25 },
          { transform: `scale(${s}) translateX(8px)`, offset: 0.75 },
          { transform: `scale(${s}) translateX(0)` },
        ],
        opts: { duration: dur(500), easing: "ease-in-out", iterations: Infinity },
      };
    case "zoom":
      return {
        kf: [
          { transform: `scale(0)`, opacity: 0 },
          { transform: `scale(${s})`, opacity: 1 },
        ],
        opts: { duration: dur(600), easing: "cubic-bezier(0.34, 1.56, 0.64, 1)", iterations: Infinity },
      };
    case "none":
    default:
      return null;
  }
}

// 선물 이미지 전용 모션 래퍼 — 미리보기에서 giftMotionAnimation/giftMotionSpeed 재생
function GiftMotionWrap({ kind, speed, children }: { kind?: AnimationKind; speed?: number; children: React.ReactNode }): React.ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      el.getAnimations().forEach((a) => a.cancel());
      const anim = getAnimation(kind ?? "none", 1, speed ?? 1);
      if (anim) el.animate(anim.kf, anim.opts);
    } catch (err) {
      console.error("[top-donor] gift motion:", err);
    }
  }, [kind, speed]);
  return <div ref={ref} style={{ width: "100%", height: "100%" }}>{children}</div>;
}

// 이중 적용 방지 — 기본 모션과 선물 모션이 동시 활성이면 기본 모션을 비선물 콘텐츠에만 재생
function MainMotionWrap({ kind, speed, active, style, children }: { kind?: AnimationKind; speed?: number; active: boolean; style?: React.CSSProperties; children: React.ReactNode }): React.ReactElement {
  const ref = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    try {
      el.getAnimations().forEach((a) => a.cancel());
      if (!active) return;
      const anim = getAnimation(kind ?? "none", 1, speed ?? 1);
      if (anim) el.animate(anim.kf, anim.opts);
    } catch (err) {
      console.error("[top-donor] main motion:", err);
    }
  }, [kind, speed, active]);
  return <div ref={ref} style={style}>{children}</div>;
}

function isDualMotion(s: DonorSettings): boolean {
  return s.motionAnimation !== "none" && (s.giftMotionAnimation ?? "none") !== "none";
}

function PreviewStage({ settings, type, previewGiftUrl, scale }: { settings: DonorSettings; type: DonorType; previewGiftUrl: string; scale: number }): React.ReactElement {
  const STAGE_HEIGHT = 220;
  const SCALE = scale;
  const bgPattern = "repeating-conic-gradient(rgba(255,255,255,0.04) 0% 25%, rgba(0,0,0,0.0) 0% 50%) 50% / 20px 20px, #0a0a14";

  const cardRef = useRef<HTMLDivElement | null>(null);

  // motionAnimation 변경 시 WAAPI로 재생. type 전환 시도 재생. 지연 적용으로 마운트 부담 감소.
  useEffect(() => {
    const el = cardRef.current;
    if (!el) return;
    const t = setTimeout(() => {
      try {
        el.getAnimations().forEach((a) => a.cancel());
        // 선물 모션과 동시 활성이면 카드 전체 모션은 끄고 MainMotionWrap이 비선물 콘텐츠만 재생
        const anim = getAnimation(isDualMotion(settings) ? "none" : settings.motionAnimation, SCALE, settings.motionSpeed ?? 1);
        if (!anim) {
          el.style.transform = `scale(${SCALE})`;
          el.style.opacity = "1";
          return;
        }
        el.animate(anim.kf, anim.opts);
      } catch (err) {
        console.error("[top-donor] animation:", err);
      }
    }, 50);
    return () => clearTimeout(t);
  }, [settings.motionAnimation, settings.motionSpeed, settings.giftMotionAnimation, type]);

  return (
    <div style={{
      position: "relative",
      width: "100%",
      height: STAGE_HEIGHT,
      background: bgPattern,
      border: "1px solid var(--border)",
      borderRadius: 10,
      overflow: "hidden",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
    }}>
      <div ref={cardRef} style={{ transform: `scale(${SCALE})`, transformOrigin: "center center" }}>
        {type === "a" ? <PreviewA settings={settings} giftImageUrl={previewGiftUrl} /> : <PreviewB settings={settings} giftImageUrl={previewGiftUrl} />}
      </div>
    </div>
  );
}

function PreviewA({ settings: s, giftImageUrl }: { settings: DonorSettings; giftImageUrl?: string }): React.ReactElement {
  const coinsText = s.showGiftValue
    ? `${MOCK.totalCoins.toLocaleString("ko-KR")} ${s.coinsAlias || "💎"}`
    : `${MOCK.totalCoins.toLocaleString("ko-KR")}`;

  const titleFilter = s.titleGlow
    ? undefined
    : "drop-shadow(0 2px 6px rgba(0,0,0,0.4))";
  const nameFilter = s.usernameGlow
    ? undefined
    : "drop-shadow(0 2px 6px rgba(0,0,0,0.4))";

  return (
    <div style={{
      width: 380, height: 280,
      position: "relative",
      display: "flex",
      flexDirection: "column",
      alignItems: "center",
      justifyContent: "center",
      fontFamily: s.fontFamily,
      border: s.enableBorder ? `4px solid ${s.borderColor}` : "none",
      borderRadius: 24,
    }}>
      <MainMotionWrap kind={s.motionAnimation} speed={s.motionSpeed} active={isDualMotion(s)} style={{ position: "absolute", inset: 0 }}>
      <div style={{
        position: "absolute", left: "50%", top: "50%",
        transform: `translateX(calc(-50% + ${s.titleXOffset ?? 0}px)) translateY(${s.titleYOffset}px)`,
        whiteSpace: "nowrap",
        fontSize: s.titleSize, fontWeight: 900,
        color: s.titleColor,
        WebkitTextStroke: `${s.titleStrokeWidth}px ${s.titleStrokeColor}`,
        filter: titleFilter,
        animation: s.titleGlow ? "tdGlowBreathe 2.2s ease-in-out infinite" : undefined,
        ["--td-glow-color" as string]: s.titleColor,
        ...fxStylePreview(s.titleEffect, s.titleColor, s.titleGrad2),
      } as React.CSSProperties}>
        {s.titleWave === "wave" ? waveLettersPreview(s.titleText, s.titleWaveSpeed) : s.titleText}
      </div>
      {!s.hideUsername && (
        <div style={{
          position: "absolute", left: "50%", top: "50%",
          transform: `translateX(calc(-50% + ${s.usernameXOffset ?? 0}px)) translateY(${s.usernameYOffset}px)`,
          whiteSpace: "nowrap",
          fontSize: s.usernameSize, fontWeight: 900,
          color: s.usernameColor,
          WebkitTextStroke: `${s.usernameStrokeWidth}px ${s.usernameStrokeColor}`,
          filter: nameFilter,
          animation: s.usernameGlow ? "tdGlowBreathe 2.2s ease-in-out infinite" : undefined,
          ["--td-glow-color" as string]: s.usernameColor,
          maxWidth: 360, overflow: "hidden", textOverflow: "ellipsis",
          ...fxStylePreview(s.usernameEffect, s.usernameColor, s.usernameGrad2),
        } as React.CSSProperties}>
          {s.usernameWave === "wave" ? waveLettersPreview(MOCK.nickname, s.usernameWaveSpeed) : MOCK.nickname}
        </div>
      )}
      <div style={{
        position: "absolute", left: "50%", top: "50%",
        transform: `translate(calc(-50% + ${s.counterXOffset}px), ${s.counterYOffset}px)`,
        whiteSpace: "nowrap",
        fontSize: s.counterSize, fontWeight: 900,
        color: s.counterColor,
        WebkitTextStroke: `${s.counterStrokeWidth}px ${s.counterStrokeColor}`,
        textShadow: "0 2px 6px rgba(0,0,0,0.4)",
        display: s.showCoins === false ? "none" : undefined,
      }}>
        {coinsText}
      </div>
      </MainMotionWrap>
      {s.giftEnabled && giftImageUrl && (
        <div style={{
          position: "absolute", left: "50%", bottom: `${s.giftYOffset}px`,
          transform: "translateX(-50%)",
          width: 56 * ((s.giftSize ?? 100) / 100),
          height: 56 * ((s.giftSize ?? 100) / 100),
        }}>
          <GiftMotionWrap kind={s.giftMotionAnimation} speed={s.giftMotionSpeed}>
            <img
              src={giftImageUrl}
              alt=""
              style={{
                width: "100%",
                height: "100%",
                objectFit: "contain",
                opacity: (s.giftOpacity ?? 100) / 100,
                filter: "drop-shadow(0 4px 12px rgba(0,0,0,0.4))",
              }}
            />
          </GiftMotionWrap>
        </div>
      )}
    </div>
  );
}

function PreviewB({ settings: s, giftImageUrl }: { settings: DonorSettings; giftImageUrl?: string }): React.ReactElement {
  return (
    <div style={{
      display: "flex", alignItems: "center",
      gap: 18,
      width: 460, height: 150,
      padding: "16px 22px",
      background: s.bgColor,
      borderRadius: 18,
      border: s.enableBorder ? `2px solid ${s.borderColor}` : "none",
      boxShadow: s.enableBorder ? `0 0 24px -4px ${s.borderColor}` : "none",
      fontFamily: s.fontFamily,
      position: "relative",
    }}>
      <MainMotionWrap kind={s.motionAnimation} speed={s.motionSpeed} active={isDualMotion(s)} style={{ display: "flex", alignItems: "center", gap: 18, flex: 1, minWidth: 0 }}>
      {/* 아바타 */}
      <div style={{
        flexShrink: 0,
        width: 110, height: 110,
        borderRadius: "50%",
        background: "linear-gradient(135deg, #00E5FF, #FF2D87)",
        padding: 3,
        position: "relative",
      }}>
        <div style={{
          width: "100%", height: "100%",
          borderRadius: "50%",
          background: "#1a1a2e",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 48, color: s.usernameColor, fontWeight: 900,
          position: "relative", zIndex: 1,
        }}>
          {MOCK.nickname.charAt(0).toUpperCase()}
        </div>
      </div>

      {/* 정보 */}
      <div style={{ display: "flex", flexDirection: "column", justifyContent: "center", gap: 4, flex: 1, minWidth: 0 }}>
        <div style={{
          display: "flex", alignItems: "center", gap: 8,
          fontSize: s.titleSize, color: s.titleColor, fontWeight: 700, letterSpacing: "0.04em",
          WebkitTextStroke: `${s.strokeWidth}px ${s.strokeColor}`,
          animation: s.titleGlow ? "tdGlowBreathe 2.2s ease-in-out infinite" : undefined,
          ["--td-glow-color" as string]: s.titleColor,
          transform: `translate(${s.titleXOffset ?? 0}px, ${s.titleYOffset ?? 0}px)`,
          ...fxStylePreview(s.titleEffect, s.titleColor, s.titleGrad2),
        } as React.CSSProperties}>
          <span style={{ fontSize: s.titleSize * 1.1 }}>👑</span>
          {s.titleWave === "wave" ? waveLettersPreview(s.titleText, s.titleWaveSpeed) : s.titleText}
        </div>
        {!s.hideUsername && (
          <div style={{
            fontSize: s.usernameSize, color: s.usernameColor, fontWeight: 900,
            whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis",
            WebkitTextStroke: `${s.strokeWidth}px ${s.strokeColor}`,
            animation: s.usernameGlow ? "tdGlowBreathe 2.2s ease-in-out infinite" : undefined,
            ["--td-glow-color" as string]: s.usernameColor,
            transform: `translate(${s.usernameXOffset ?? 0}px, ${s.usernameYOffset ?? 0}px)`,
            ...fxStylePreview(s.usernameEffect, s.usernameColor, s.usernameGrad2),
          } as React.CSSProperties}>
            {s.usernameWave === "wave" ? waveLettersPreview(MOCK.nickname, s.usernameWaveSpeed) : MOCK.nickname}
          </div>
        )}
        {s.showGiftValue !== false && s.showCoins !== false && (
          <div style={{
            fontSize: s.counterSize, color: s.counterColor, fontWeight: 900,
            display: "flex", alignItems: "baseline", gap: 6,
            WebkitTextStroke: `${s.counterStrokeWidth ?? s.strokeWidth}px ${s.counterStrokeColor ?? s.strokeColor}`,
            transform: `translate(${s.counterXOffset ?? 0}px, ${s.counterYOffset ?? 0}px)`,
          }}>
            <span>{MOCK.maxGiftCoins.toLocaleString("ko-KR")}</span>
            <span style={{ fontSize: s.counterSize * 0.75 }}>{s.coinsAlias || "💎"}</span>
          </div>
        )}
      </div>
      </MainMotionWrap>

      {/* 선물 배지 (우상단) — Type A와 동일하게 opacity/yOffset/size 반영 */}
      {s.giftEnabled && giftImageUrl && (
        <div style={{
          position: "absolute",
          top: -8 - s.giftYOffset, right: -8 - (s.giftXOffset ?? 0),
          width: 44 * ((s.giftSize ?? 100) / 100),
          height: 44 * ((s.giftSize ?? 100) / 100),
          background: "#fff",
          borderRadius: "50%",
          padding: 4,
          opacity: (s.giftOpacity ?? 100) / 100,
          boxShadow: "0 4px 12px rgba(0,0,0,0.4)",
        }}>
          <GiftMotionWrap kind={s.giftMotionAnimation} speed={s.giftMotionSpeed}>
            <img src={giftImageUrl} alt="" style={{ width: "100%", height: "100%", objectFit: "contain" }} />
          </GiftMotionWrap>
        </div>
      )}
    </div>
  );
}
