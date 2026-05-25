// 이벤트 오버레이 갤러리 — 미리보기 + URL 복사 + 테스트 + 설정
import React, { useState, useEffect, useRef, useCallback } from "react";
import { LATIN_FONTS, KOREAN_FONTS, buildFontFamily, buildGoogleFontsUrl, FONT_PREVIEW_TEXT } from "../config/fonts";
import { FontSelect } from "../components/FontSelect";

type TikkeWindow = {
  tikke?: {
    overlay?: {
      getStatus: () => Promise<{ running: boolean; httpPort: number }>;
      send: (msg: unknown) => Promise<void>;
    };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (text: string) => Promise<void> };
    settings?: {
      getAll: () => Promise<Record<string, unknown>>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    overlayRules?: {
      list: () => Promise<unknown[]>;
      add: (rule: unknown) => Promise<{ error?: string }>;
      delete: (id: string) => Promise<void>;
      toggle: (id: string, enabled: boolean) => Promise<void>;
      newId: () => Promise<string>;
    };
  };
};

interface OverlayVariant {
  id: string;
  label: string;
  path: string;
  testQuery?: string;
  testActions?: TestAction[];
}

interface OverlayCard {
  id: string;
  name: string;
  description: string;
  path: string;
  testQuery?: string;
  tags: string[];
  testActions?: TestAction[];
  variants?: OverlayVariant[]; // 복수 변형 지원
}

interface TestAction {
  label: string;
  color: string;
  send: unknown;
}

// 오버레이별 duration 설정 키 + 기본값 (marquee 제외 — 무조건 무한 반복)
const DURATION_CONFIG: Record<string, { key: string; label: string; default: number }> = {
  chat:      { key: "overlayChatDurationMs",      label: "표시 시간 (0=자동 유지)", default: 0    },
  gift:      { key: "overlayGiftDurationMs",       label: "팝업 유지 시간 (0=무제한)", default: 0    },
  fireworks: { key: "overlayFireworksDurationMs",  label: "불꽃 지속 시간",          default: 3000 },
};

const MARQUEE_FONTS = [
  { label: "맑은 고딕 (기본)", value: "'Malgun Gothic','Apple SD Gothic Neo',sans-serif" },
  { label: "Pretendard", value: "Pretendard,sans-serif" },
  { label: "Segoe UI", value: "'Segoe UI',sans-serif" },
  { label: "Impact", value: "Impact,'Arial Black',sans-serif" },
  { label: "Arial Black", value: "'Arial Black',sans-serif" },
  { label: "나눔고딕", value: "'Nanum Gothic',sans-serif" },
];

interface RouletteItem {
  id: string;
  name: string;
  bgColor: string;
  textColor: string;
  weight: number;
  trigger: string;
}

const DEFAULT_ROULETTE_ITEMS: RouletteItem[] = [
  { id: "r1", name: "당첨 1", bgColor: "", textColor: "", weight: 10, trigger: "" },
  { id: "r2", name: "당첨 2", bgColor: "", textColor: "", weight: 20, trigger: "" },
  { id: "r3", name: "당첨 3", bgColor: "", textColor: "", weight: 30, trigger: "" },
  { id: "r4", name: "꽝",     bgColor: "", textColor: "", weight: 30, trigger: "" },
  { id: "r5", name: "한번 더", bgColor: "", textColor: "", weight: 10, trigger: "" },
];

// 미리보기 없이 카드만 표시할 오버레이
const NO_PREVIEW = new Set(["chat", "translation", "menu-board", "timer"]);

// Live Studio 권장 브라우저 소스 크기
const RECOMMENDED_SIZE: Record<string, string> = {
  "chat":         "500 × 700",
  "gift":         "600 × 200",
  "marquee":      "1920 × 120",
  "fireworks":    "1920 × 1080",
  "timer":        "500 × 200",
  "translation":  "1920 × 180",
  "menu-board":   "900 × 400",
  "dbmeter":        "280 × 600",
  "video":          "900 × 600",
  "top-gift-ani":   "600 × 700",
  "roulette":       "800 × 480",
  "roulette-circular": "800 × 480",
  "coinjar":         "1920 × 1080",
  "coinjar-bounce":  "1920 × 1080",
  "coinjar-neon":    "1920 × 1080",
  "coinjar-loop":    "1920 × 1080",
  "coinjar-explode": "1920 × 1080",
  "coinjar-tube":    "1920 × 1080",
  "coinjar-funnel":      "1920 × 1080",
};

const OVERLAYS: OverlayCard[] = [
  {
    id: "coinjar",
    name: "🪣 코인 항아리",
    description: "선물 수신 시 선물 이미지가 물리 엔진으로 컨테이너 안에 쌓이는 오버레이.",
    path: "/overlay/coinjar",
    testQuery: "?scale=0.38&test=1",
    tags: ["선물", "효과"],
    testActions: [
      { label: "Rose ×10 투척", color: "#FFDD31", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 10, giftName: "Rose", user: { nickname: "테스터" } } },
      { label: "초기화", color: "#94A3B8", send: { type: "reset" } },
    ],
    variants: [
      { id: "coinjar",         label: "🪣 기본 항아리",  path: "/overlay/coinjar",         testQuery: "?scale=0.38&test=1", testActions: [{ label: "Rose ×10", color: "#FFDD31", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 10, giftName: "Rose", user: { nickname: "테스터" } } }, { label: "초기화", color: "#94A3B8", send: { type: "reset" } }] },
      { id: "coinjar-bounce",  label: "🎾 탄성",         path: "/overlay/coinjar-bounce",  testQuery: "?scale=0.38&test=1", testActions: [{ label: "Rose ×10", color: "#00FF88", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 10, giftName: "Rose", user: { nickname: "테스터" } } }, { label: "초기화", color: "#94A3B8", send: { type: "reset" } }] },
      { id: "coinjar-neon",    label: "⚡ 네온",           path: "/overlay/coinjar-neon",    testQuery: "?scale=0.38&test=1", testActions: [{ label: "Rose ×10", color: "#ff00ff", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 10, giftName: "Rose", user: { nickname: "테스터" } } }, { label: "초기화", color: "#94A3B8", send: { type: "reset" } }] },
      { id: "coinjar-loop",    label: "♾️ 루프",          path: "/overlay/coinjar-loop",    testQuery: "?scale=0.38&test=1", testActions: [{ label: "Rose ×10", color: "#00f2ea", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 10, giftName: "Rose", user: { nickname: "테스터" } } }, { label: "초기화", color: "#94A3B8", send: { type: "reset" } }] },
      { id: "coinjar-explode", label: "💥 폭발",          path: "/overlay/coinjar-explode", testQuery: "?scale=0.38&test=1", testActions: [{ label: "Rose ×10", color: "#FF6600", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 10, giftName: "Rose", user: { nickname: "테스터" } } }, { label: "초기화", color: "#94A3B8", send: { type: "reset" } }] },
      { id: "coinjar-tube",    label: "🧪 시험관",        path: "/overlay/coinjar-tube",    testQuery: "?scale=0.38&test=1", testActions: [{ label: "Rose ×10", color: "#80cfff", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 10, giftName: "Rose", user: { nickname: "테스터" } } }, { label: "초기화", color: "#94A3B8", send: { type: "reset" } }] },
      { id: "coinjar-funnel",  label: "🌀 깔때기",        path: "/overlay/coinjar-funnel",  testQuery: "?scale=0.38&test=1", testActions: [{ label: "Rose ×10", color: "#80cfff", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 10, giftName: "Rose", user: { nickname: "테스터" } } }, { label: "초기화", color: "#94A3B8", send: { type: "reset" } }] },
    ],
  },
  // TOP GIFT 애니메이션/카드형 = 최고 후원자 탭으로 이동됨
  {
    id: "fireworks",
    name: "🎆 불꽃 효과",
    description: "구독·선물 등 특별 이벤트 시 불꽃 파티클 연출.",
    path: "/overlay/fireworks",
    testQuery: "?scale=0.4",
    tags: ["효과"],
    testActions: [
      { label: "불꽃 발사", color: "#FB923C", send: { type: "fireworks", intensity: 5, durationMs: 4000, user: { nickname: "테스트 시청자", uniqueId: "tester", profilePictureUrl: "" } } },
    ],
  },
  {
    id: "roulette",
    name: "🎰 벌칙 머신 (드럼)",
    description: "세로 드럼 룰렛. 화이트/퍼플·블랙/네온 등 다중 테마. 항목·확률·트리거 설정 가능.",
    path: "/overlay/roulette",
    testQuery: "?theme=1&scale=0.5&test=1",
    tags: ["게임", "인터랙티브"],
    testActions: [
      { label: "스핀", color: "#A78BFA", send: { type: "roulette" } },
    ],
  },
  {
    id: "roulette-circular",
    name: "🎡 룰렛 휠 (원형)",
    description: "Tikke 네온 디자인 원형 룰렛. 참여자 수에 따라 segment 자동. mechanical tick + fanfare 효과음.",
    path: "/overlay/roulette-circular",
    testQuery: "?scale=0.5",
    tags: ["게임", "인터랙티브"],
    testActions: [
      { label: "스핀", color: "#00F2EA", send: { type: "roulette" } },
    ],
  },
  {
    id: "gift",
    name: "🎁 선물 오버레이",
    description: "선물 수신 시 팝업 알림 표시.",
    path: "/overlay/gift",
    testQuery: "?scale=0.55",
    tags: ["선물"],
    testActions: [
      { label: "선물 표시", color: "#FF0050", send: { type: "gift", payload: { user: { nickname: "테스터", uniqueId: "tester" }, giftName: "장미", repeatCount: 10, diamondCount: 1, type: "gift", id: "tg1", timestamp: 1000000 } } },
    ],
  },
  {
    id: "chat",
    name: "💬 채팅 오버레이",
    description: "실시간 채팅 메시지를 OBS 화면에 표시.",
    path: "/overlay/chat",
    tags: ["채팅"],
    testActions: [
      { label: "채팅 전송", color: "#00F2EA", send: { type: "chat", payload: { user: { nickname: "테스터", uniqueId: "tester" }, message: "안녕하세요! 테스트 채팅입니다 💬", type: "chat", id: "tc1", timestamp: 1000000 } } },
    ],
  },
  {
    id: "translation",
    name: "🌐 번역 자막",
    description: "STT로 실시간 음성 인식 후 번역 자막 표시.",
    path: "/overlay/translation",
    tags: ["번역", "자막"],
    testActions: [
      { label: "자막 표시", color: "#34D399", send: { type: "translation", payload: { subtitle: { original: "안녕하세요 테스트입니다", translations: { en: "Hello, this is a test." } } } } },
    ],
  },
  {
    id: "menu-board",
    name: "🎛 메뉴판",
    description: "선물 수신 시 해당 셀 하이라이트되는 인터랙티브 그리드.",
    path: "/overlay/menu-board",
    tags: ["선물", "게임"],
    testActions: [
      { label: "보드 표시", color: "#A78BFA", send: { type: "menu_board_sync", payload: { rows: 2, cols: 3, cellSize: 100, cells: [
        { row: 0, col: 0, title: "선물 1", giftId: 1, backgroundColor: "rgba(255,0,80,0.35)", textColor: "#fff", fontSize: 13 },
        { row: 0, col: 1, title: "선물 2", giftId: 2, backgroundColor: "rgba(0,242,234,0.35)", textColor: "#fff", fontSize: 13 },
        { row: 0, col: 2, title: "선물 3", giftId: 3, backgroundColor: "rgba(167,139,250,0.35)", textColor: "#fff", fontSize: 13 },
        { row: 1, col: 0, title: "선물 4", giftId: 4, backgroundColor: "rgba(251,191,36,0.35)", textColor: "#fff", fontSize: 13 },
        { row: 1, col: 1, title: "선물 5", giftId: 5, backgroundColor: "rgba(52,211,153,0.35)", textColor: "#fff", fontSize: 13 },
        { row: 1, col: 2, title: "선물 6", giftId: 6, backgroundColor: "rgba(96,165,250,0.35)", textColor: "#fff", fontSize: 13 },
      ] } } },
      { label: "셀 하이라이트", color: "#FBBF24", send: { type: "gift", payload: { giftId: 1 } } },
    ],
  },
  {
    id: "timer",
    name: "⏱ 타이머",
    description: "카운트다운/스톱워치 오버레이.",
    path: "/overlay/timer",
    tags: ["유틸"],
    testActions: [
      { label: "60초 카운트다운", color: "#FBBF24", send: { type: "timer_sync", payload: { mode: "countdown", targetMs: 60000, elapsedMs: 0, isRunning: true, color: "#00F2EA", fontSize: 80, bgOpacity: 0, bgColor: "#000000", align: "center", showMs: false } } },
    ],
  },
];

const TAG_COLOR: Record<string, string> = {
  선물: "#FF0050", 채팅: "#00F2EA", 게임: "#A78BFA",
  효과: "#FB923C", 텍스트: "#60A5FA", 번역: "#34D399",
  자막: "#34D399", 인터랙티브: "#FBBF24", 유틸: "#94A3B8",
};


export function EventOverlay(): React.ReactElement {
  const [cloudUrls, setCloudUrls] = useState<Record<string, string>>({});
  const [httpPort, setHttpPort] = useState(18181);
  const [copied, setCopied] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  // variant 선택 상태 (cardId → variantId)
  const [selectedVariants, setSelectedVariants] = useState<Record<string, string>>({});
  const [settingsOpen, setSettingsOpen] = useState<string | null>(null);
  const [config, setConfig] = useState<Record<string, unknown>>({});
  const [previewScales, setPreviewScales] = useState<Record<string, number>>({});
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const pendingActionRef = useRef<Record<string, TestAction | null>>({});

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.cloudOverlay?.getUrls().then(setCloudUrls).catch(() => {});
    tikke?.overlay?.getStatus().then((s) => setHttpPort(s.httpPort ?? 18181)).catch(() => {});
    tikke?.settings?.getAll().then((cfg) => {
      setConfig(cfg);
      // 저장된 variant 선택 복원
      try {
        const saved = cfg.overlaySelectedVariants;
        if (saved && typeof saved === "string") {
          setSelectedVariants(JSON.parse(saved));
        }
      } catch {}
    }).catch(() => {});
  }, []);

  const saveSetting = useCallback(async (key: string, value: unknown) => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    await tikke?.settings?.set(key, value);
    setConfig(prev => ({ ...prev, [key]: value }));
    setSavedKey(key);
    setTimeout(() => setSavedKey(null), 1500);
  }, []);

  const ID_TO_LABEL: Record<string, string> = {
    "chat": "채팅", "gift": "선물", "marquee": "자막 롤",
    "fireworks": "불꽃", "translation": "번역 자막",
    "menu-board": "메뉴판", "timer": "타이머", "video": "영상",
    "top-gift-ani": "TOP GIFT",
    "roulette": "벌칙 머신",
    "coinjar": "코인 항아리",
    "coinjar-bounce":  "탄성 항아리",
    "coinjar-neon":    "네온 항아리",
    "coinjar-loop":    "루프 항아리",
    "coinjar-explode": "폭발 항아리",
    "coinjar-tube":    "시험관",
    "coinjar-funnel":  "깔때기",
  };

  function getBaseCloudUrl(card: OverlayCard): string {
    const v = activeVariant(card);
    const effectiveId = v ? v.id : card.id;
    const label = ID_TO_LABEL[effectiveId] ?? ID_TO_LABEL[card.id];
    if (label && cloudUrls[label]) return cloudUrls[label];
    const anyUrl = Object.values(cloudUrls)[0] ?? "";
    const roomMatch = anyUrl.match(/[?&]room=([^&]+)/);
    if (roomMatch) return `https://api.tikke.kr/overlay/${effectiveId}?room=${roomMatch[1]}`;
    return Object.keys(cloudUrls).length === 0 ? "로딩 중..." : "URL 없음";
  }

  function buildShadowCss(preset: string, color: string): string {
    if (preset === "none") return "none";
    if (preset === "glow") return `0 0 8px ${color}, 0 0 20px ${color}`;
    if (preset === "heavy") return `0 0 0 2px ${color}, 0 2px 4px ${color}`;
    return `0 1px 4px ${color}, 0 2px 6px rgba(0,0,0,.6)`;
  }

  function cloudUrl(card: OverlayCard): string {
    const base = getBaseCloudUrl(card);
    if (base === "로딩 중..." || base === "URL 없음") return base;
    // 네온 항아리: 선택 색상 추가
    if (card.id === "coinjar" && activeVariant(card)?.id === "coinjar-neon") {
      const color = String(config.coinjarNeonColor ?? "purple");
      return base.includes("color=") ? base.replace(/color=[^&]+/, `color=${color}`) : `${base}&color=${color}`;
    }
    if (card.id === "marquee") {
      const p = new URLSearchParams();
      const font = String(config.marqueeFont ?? "").trim();
      const fontSize = Number(config.marqueeFontSize ?? 20);
      const speed = Number(config.marqueeSpeed ?? 80);
      const color = String(config.marqueeColor ?? "#ffffff");
      const shadowPreset = String(config.marqueeShadowPreset ?? "basic");
      const shadowColor = String(config.marqueeShadowColor ?? "#000000");
      const strokeWidth = Number(config.marqueeStrokeWidth ?? 0);
      const strokeColor = String(config.marqueeStrokeColor ?? "#000000");
      if (font) p.set("font", font);
      if (fontSize !== 20) p.set("fontSize", String(fontSize));
      if (speed !== 80) p.set("speed", String(speed));
      if (color !== "#ffffff") p.set("color", color);
      const shadow = buildShadowCss(shadowPreset, shadowColor);
      if (shadow && shadow !== "0 1px 4px rgba(0,0,0,.8)") p.set("shadow", shadow);
      if (strokeWidth > 0) p.set("stroke", `${strokeWidth}px ${strokeColor}`);
      const animFontLatin  = String(config.fontAnimLatin  ?? "");
      const animFontKorean = String(config.fontAnimKorean ?? "");
      if (animFontLatin)  p.set("fontLatin",  animFontLatin);
      if (animFontKorean) p.set("fontKorean", animFontKorean);
      const qs = p.toString();
      return qs ? `${base}&${qs}` : base;
    }
    if (card.id === "menu-board") {
      const p = new URLSearchParams();
      const menuFontLatin  = String(config.fontMenuLatin  ?? "");
      const menuFontKorean = String(config.fontMenuKorean ?? "");
      if (menuFontLatin)  p.set("fontLatin",  menuFontLatin);
      if (menuFontKorean) p.set("fontKorean", menuFontKorean);
      const qs = p.toString();
      return qs ? `${base}&${qs}` : base;
    }
    if (card.id === "roulette") {
      const theme = Number(config.rouletteTheme ?? 1);
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}theme=${theme}`;
    }
    if (card.id === "roulette-circular") {
      const p = new URLSearchParams();
      if (config.rouletteCircularShowPanel  === false || config.rouletteCircularShowPanel  === "false") p.set("panel", "0");
      if (config.rouletteCircularShowWinner === false || config.rouletteCircularShowWinner === "false") p.set("winner", "0");
      if (config.rouletteCircularShowCount  === false || config.rouletteCircularShowCount  === "false") p.set("count", "0");
      if (config.rouletteCircularShowStatus === false || config.rouletteCircularShowStatus === "false") p.set("status", "0");
      const lw = String(config.rouletteCircularLabelWinner ?? "당첨자");
      const lc = String(config.rouletteCircularLabelCount  ?? "참여 인원");
      const ls = String(config.rouletteCircularLabelStatus ?? "상태");
      if (lw !== "당첨자") p.set("labelWinner", lw);
      if (lc !== "참여 인원") p.set("labelCount", lc);
      if (ls !== "상태") p.set("labelStatus", ls);
      const op = Number(config.rouletteCircularPanelOpacity ?? 1);
      if (op !== 1) p.set("panelOpacity", String(op));
      const pos = String(config.rouletteCircularPanelPosition ?? "right");
      if (pos !== "right") p.set("panelPosition", pos);
      const qs = p.toString();
      const sep = base.includes("?") ? "&" : "?";
      return qs ? `${base}${sep}${qs}` : base;
    }
    const dc = DURATION_CONFIG[card.id];
    if (!dc) return base;
    const ms = Number(config[dc.key] ?? dc.default);
    if (ms <= 0 && card.id !== "chat") return base;
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}duration=${ms}`;
  }

  // variant가 있으면 선택된 variant 반환
  function activeVariant(card: OverlayCard): OverlayVariant | null {
    if (!card.variants?.length) return null;
    const vid = selectedVariants[card.id] ?? card.variants[0].id;
    return card.variants.find(v => v.id === vid) ?? card.variants[0];
  }
  function activeCard(card: OverlayCard): { path: string; testQuery?: string; testActions?: TestAction[] } {
    const v = activeVariant(card);
    return v ?? card;
  }

  function previewUrl(card: OverlayCard): string {
    const ac = activeCard(card);
    const base = `http://localhost:${httpPort}${ac.path}`;
    const scale = previewScales[card.id];
    const params = new URLSearchParams();
    const tq = ac.testQuery;
    params.set("mute", "1");
    if (tq) {
      const existing = new URLSearchParams(tq.replace(/^\?/, ""));
      for (const [k, v] of existing.entries()) {
        if (k !== "scale" && k !== "mute") params.set(k, v);
      }
    }
    if (scale !== undefined) params.set("scale", String(scale));
    else if (tq) {
      const existing = new URLSearchParams(tq.replace(/^\?/, ""));
      const s = existing.get("scale");
      if (s) params.set("scale", s);
    }
    // 네온 항아리: 선택된 색상 동적 주입
    if (card.id === "coinjar" && activeVariant(card)?.id === "coinjar-neon") {
      params.set("color", String(config.coinjarNeonColor ?? "purple"));
    }
    return `${base}?${params.toString()}`;
  }

  function copyUrl(card: OverlayCard): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    const url = cloudUrl(card);
    if (url === "로딩 중...") return;
    tikke?.clipboard?.write(url).then(() => {
      setCopied(card.id);
      setTimeout(() => setCopied(null), 1800);
    }).catch(() => {});
  }

  // 카드별 저장된 설정을 send 페이로드에 반영
  function buildSend(card: OverlayCard, action: TestAction): unknown {
    if (card.id === "roulette" || card.id === "roulette-circular") {
      const isCircular = card.id === "roulette-circular";
      const itemsKey = isCircular ? "rouletteCircularItems" : "rouletteItems";
      const durKey = isCircular ? "rouletteCircularSpinDuration" : "rouletteSpinDuration";
      let items: RouletteItem[] = DEFAULT_ROULETTE_ITEMS;
      try { items = JSON.parse(String(config[itemsKey] ?? "null")) || DEFAULT_ROULETTE_ITEMS; } catch {}
      const totalW = items.reduce((s, it) => s + it.weight, 0);
      const r = Math.random() * totalW;
      let cum = 0; let idx = 0;
      for (let i = 0; i < items.length; i++) { cum += items[i].weight; if (r < cum) { idx = i; break; } }
      return { ...(action.send as object), items: items.map(it => ({ ...it })), selectedIndex: idx, spinDuration: Number(config[durKey] ?? 4500) };
    }
    if (card.id === "marquee") {
      const text = String(config.marqueeText ?? "테스트 자막입니다! 🎉").trim();
      const shadowPreset = String(config.marqueeShadowPreset ?? "basic");
      const shadowColor = String(config.marqueeShadowColor ?? "#000000");
      const strokeWidth = Number(config.marqueeStrokeWidth ?? 0);
      const style: Record<string, unknown> = {};
      const font = String(config.marqueeFont ?? ""); if (font) style.font = font;
      const fontSize = Number(config.marqueeFontSize ?? 20); if (fontSize !== 20) style.fontSize = fontSize;
      const speed = Number(config.marqueeSpeed ?? 80); if (speed !== 80) style.speed = speed;
      const color = String(config.marqueeColor ?? "#ffffff"); if (color !== "#ffffff") style.color = color;
      const shadow = buildShadowCss(shadowPreset, shadowColor); style.shadow = shadow;
      if (strokeWidth > 0) style.stroke = `${strokeWidth}px ${String(config.marqueeStrokeColor ?? "#000000")}`;
      const extra: Record<string, unknown> = { durationMs: 0, style };
      if (text) extra.text = text;
      return { ...(action.send as object), ...extra };
    }
    return action.send;
  }

  function sendTest(cardId: string, action: TestAction): void {
    const send = buildSend(OVERLAYS.find(c => c.id === cardId)!, action);
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.overlay?.send(send);
    const iframe = iframeRefs.current[cardId];
    if (iframe?.contentWindow) {
      iframe.contentWindow.postMessage(send, "*");
    } else {
      pendingActionRef.current[cardId] = { ...action, send };
    }
  }

  const baseInput: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "5px 8px", color: "var(--text)",
    fontSize: 12, outline: "none", width: "100%",
  };

  const urlInput: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "4px 8px", color: "var(--text-muted)",
    fontSize: 11, outline: "none", flex: 1, overflow: "hidden",
    textOverflow: "ellipsis", whiteSpace: "nowrap",
  };

  function renderSettingsPanel(card: OverlayCard): React.ReactElement | null {

    const dc = DURATION_CONFIG[card.id];

    return (
      <div style={{ borderTop: "1px solid var(--border)", padding: "12px 16px", background: "rgba(0,0,0,0.2)", display: "flex", flexDirection: "column", gap: 10 }}>
        {/* Duration 설정 (chat/gift/marquee/fireworks) */}
        {dc && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 11, color: "var(--text-muted)" }}>{dc.label} (ms)</label>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <input
                type="number"
                min={0}
                step={500}
                value={Number(config[dc.key] ?? dc.default)}
                onChange={(e) => setConfig(prev => ({ ...prev, [dc.key]: Number(e.target.value) }))}
                onBlur={(e) => void saveSetting(dc.key, Number(e.target.value))}
                style={{ ...baseInput, width: 100 }}
              />
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>ms</span>
              {savedKey === dc.key && <span style={{ fontSize: 11, color: "#34D399" }}>✓ 저장됨</span>}
            </div>
            {card.id === "chat" && <span style={{ fontSize: 10, color: "var(--text-dim)" }}>0 = 자동 숨김 없음</span>}
          </div>
        )}

        {/* 자막 롤 설정 */}
        {card.id === "marquee" && (
          <>
            {/* 텍스트 */}
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 11, color: "var(--text-muted)" }}>자막 텍스트</label>
              <input type="text" value={String(config.marqueeText ?? "테스트 자막입니다! 🎉")}
                onChange={(e) => setConfig(prev => ({ ...prev, marqueeText: e.target.value }))}
                onBlur={(e) => void saveSetting("marqueeText", e.target.value)}
                style={baseInput} placeholder="테스트 자막입니다! 🎉" />
              {savedKey === "marqueeText" && <span style={{ fontSize: 11, color: "#34D399" }}>✓ 저장됨</span>}
            </div>
            {/* 폰트 + 크기 */}
            <div style={{ display: "flex", gap: 8 }}>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>폰트</label>
                <FontSelect
                  value={String(config.marqueeFont ?? MARQUEE_FONTS[0].value)}
                  entries={MARQUEE_FONTS}
                  valueIsFontFamily
                  onChange={(v) => { setConfig(prev => ({ ...prev, marqueeFont: v })); void saveSetting("marqueeFont", v); }}
                />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>크기(px)</label>
                <input type="number" min={10} max={120} step={2}
                  value={Number(config.marqueeFontSize ?? 20)}
                  onChange={(e) => setConfig(prev => ({ ...prev, marqueeFontSize: Number(e.target.value) }))}
                  onBlur={(e) => void saveSetting("marqueeFontSize", Number(e.target.value))}
                  style={{ ...baseInput, width: 70 }} />
              </div>
            </div>
            {/* 속도 + 색상 */}
            <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>속도 (높을수록 빠름)</label>
                <input type="range" min={20} max={300} step={10}
                  value={Number(config.marqueeSpeed ?? 80)}
                  onChange={(e) => { setConfig(prev => ({ ...prev, marqueeSpeed: Number(e.target.value) })); void saveSetting("marqueeSpeed", Number(e.target.value)); }}
                  style={{ width: "100%" }} />
                <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{Number(config.marqueeSpeed ?? 80)}</span>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>텍스트 색상</label>
                <input type="color" value={String(config.marqueeColor ?? "#ffffff")}
                  onChange={(e) => setConfig(prev => ({ ...prev, marqueeColor: e.target.value }))}
                  onBlur={(e) => void saveSetting("marqueeColor", e.target.value)}
                  style={{ width: 48, height: 32, border: "none", background: "none", cursor: "pointer", padding: 0 }} />
              </div>
            </div>
            {/* 그림자 */}
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 11, color: "var(--text-muted)" }}>그림자</label>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <select value={String(config.marqueeShadowPreset ?? "basic")}
                  onChange={(e) => { setConfig(prev => ({ ...prev, marqueeShadowPreset: e.target.value })); void saveSetting("marqueeShadowPreset", e.target.value); }}
                  style={{ ...baseInput, flex: 1, cursor: "pointer" }}>
                  <option value="none">없음</option>
                  <option value="basic">기본 (검정 드롭섀도)</option>
                  <option value="glow">글로우</option>
                  <option value="heavy">진한 윤곽</option>
                </select>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, alignItems: "center" }}>
                  <label style={{ fontSize: 10, color: "var(--text-muted)" }}>그림자색</label>
                  <input type="color" value={String(config.marqueeShadowColor ?? "#000000")}
                    onChange={(e) => setConfig(prev => ({ ...prev, marqueeShadowColor: e.target.value }))}
                    onBlur={(e) => void saveSetting("marqueeShadowColor", e.target.value)}
                    style={{ width: 40, height: 28, border: "none", background: "none", cursor: "pointer", padding: 0 }} />
                </div>
              </div>
            </div>
            {/* 외곽선 */}
            <div style={{ display: "flex", gap: 8, alignItems: "flex-end" }}>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>외곽선 두께(px)</label>
                <input type="number" min={0} max={10} step={1}
                  value={Number(config.marqueeStrokeWidth ?? 0)}
                  onChange={(e) => setConfig(prev => ({ ...prev, marqueeStrokeWidth: Number(e.target.value) }))}
                  onBlur={(e) => void saveSetting("marqueeStrokeWidth", Number(e.target.value))}
                  style={{ ...baseInput }} />
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>외곽선 색상</label>
                <input type="color" value={String(config.marqueeStrokeColor ?? "#000000")}
                  onChange={(e) => setConfig(prev => ({ ...prev, marqueeStrokeColor: e.target.value }))}
                  onBlur={(e) => void saveSetting("marqueeStrokeColor", e.target.value)}
                  style={{ width: 48, height: 32, border: "none", background: "none", cursor: "pointer", padding: 0 }} />
              </div>
            </div>
            {/* 애니메이션 폰트 */}
            <FontPickerSection
              label="오버레이 폰트"
              latinKey="fontAnimLatin" koreanKey="fontAnimKorean"
              config={config} saveSetting={saveSetting} setConfig={setConfig}
            />
            <span style={{ fontSize: 10, color: "var(--text-dim)" }}>무한 반복 스크롤. URL 복사 후 Live Studio에 적용.</span>
          </>
        )}


        {/* 룰렛 설정 (드럼 + 원형 공통) */}
        {(card.id === "roulette" || card.id === "roulette-circular") && (() => {
          const isCircular = card.id === "roulette-circular";
          const itemsKey = isCircular ? "rouletteCircularItems" : "rouletteItems";
          const durKey = isCircular ? "rouletteCircularSpinDuration" : "rouletteSpinDuration";
          const fontKey = isCircular ? "rouletteCircularFontSize" : "rouletteFontSize";
          const nameKey = isCircular ? "rouletteCircularName" : "rouletteName";
          const defaultDur = isCircular ? 4500 : 4200;

          let rItems: RouletteItem[] = DEFAULT_ROULETTE_ITEMS;
          try { rItems = JSON.parse(String(config[itemsKey] ?? "null")) || DEFAULT_ROULETTE_ITEMS; } catch {}
          const totalW = rItems.reduce((s, it) => s + it.weight, 0);

          const pushConfigToPreview = (overrideItems?: RouletteItem[]) => {
            const items = overrideItems ?? rItems;
            const msg: Record<string, unknown> = {
              type: "roulette-config",
              items: items.map(it => ({ ...it })),
              spinDuration: Number(config[durKey] ?? defaultDur),
            };
            if (!isCircular) msg.fontSize = Number(config[fontKey] ?? 40);
            iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
          };
          const saveItems = (next: RouletteItem[]) => {
            const json = JSON.stringify(next);
            setConfig(prev => ({ ...prev, [itemsKey]: json }));
            void saveSetting(itemsKey, json);
            pushConfigToPreview(next);
          };
          const addItem = () => saveItems([...rItems, { id: `r${Date.now()}`, name: `항목 ${rItems.length + 1}`, bgColor: "#4B9EFF", textColor: "#ffffff", weight: 10, trigger: "" }]);
          const removeItem = (id: string) => saveItems(rItems.filter(it => it.id !== id));
          const updateItem = (id: string, field: keyof RouletteItem, value: unknown) =>
            saveItems(rItems.map(it => it.id === id ? { ...it, [field]: value } : it));

          const rouletteCloudUrl = cloudUrl(card);

          const rowGrid: React.CSSProperties = {
            display: "grid",
            gridTemplateColumns: "26px 1fr 30px 96px 1fr",
            gap: 4,
            alignItems: "center",
          };
          const colorInput: React.CSSProperties = {
            width: 28, height: 28, border: "none", background: "none",
            cursor: "pointer", padding: 0, borderRadius: 4,
          };
          const btnDelete: React.CSSProperties = {
            width: 22, height: 22, borderRadius: 4, border: "none",
            background: "rgba(239,68,68,0.15)", color: "#EF4444",
            cursor: "pointer", fontSize: 11, display: "flex",
            alignItems: "center", justifyContent: "center",
          };

          return (
            <>
              {/* 이름 + URL 복사 */}
              <div style={{ display: "flex", gap: 8 }}>
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
                  <label style={{ fontSize: 11, color: "var(--text-muted)" }}>룰렛 이름</label>
                  <input type="text" value={String(config[nameKey] ?? "")}
                    onChange={(e) => setConfig(prev => ({ ...prev, [nameKey]: e.target.value }))}
                    onBlur={(e) => void saveSetting(nameKey, e.target.value)}
                    style={baseInput} placeholder="룰렛 이름" />
                </div>
                <div style={{ flex: 2, display: "flex", flexDirection: "column", gap: 4 }}>
                  <label style={{ fontSize: 11, color: "var(--text-muted)" }}>URL 복사</label>
                  <button
                    onClick={() => {
                      const tikke = (window as unknown as TikkeWindow).tikke;
                      void tikke?.clipboard?.write(rouletteCloudUrl).then(() => { setSavedKey("rouletteUrl"); setTimeout(() => setSavedKey(null), 1500); });
                    }}
                    style={{ ...urlInput as React.CSSProperties, cursor: "pointer", display: "flex", gap: 6, alignItems: "center", border: "1px solid var(--border)", borderRadius: 5, padding: "4px 10px" }}>
                    🔗 {rouletteCloudUrl.replace(`http://localhost:${httpPort}`, "")}
                    {savedKey === "rouletteUrl" && <span style={{ color: "#34D399", marginLeft: 4 }}>✓</span>}
                  </button>
                </div>
              </div>

              {/* 테마 + 회전시간 + 폰트 */}
              <div style={{ display: "flex", gap: 10, flexWrap: "wrap", alignItems: "flex-end" }}>
                {!isCircular && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <label style={{ fontSize: 11, color: "var(--text-muted)" }}>테마</label>
                    <select value={String(config.rouletteTheme ?? "1")}
                      onChange={(e) => {
                        const t = Number(e.target.value);
                        setConfig(prev => ({ ...prev, rouletteTheme: t }));
                        void saveSetting("rouletteTheme", t);
                        iframeRefs.current[card.id]?.contentWindow?.postMessage({ type: "roulette-theme", theme: t }, "*");
                      }}
                      style={{ ...baseInput, width: 150 }}>
                      <option value="1">☁️ 화이트/퍼플</option>
                      <option value="2">⚡ 블랙/네온옐로우</option>
                      <option value="3">🌊 블랙/시안</option>
                      <option value="4">💜 블랙/핑크</option>
                      <option value="5">🌿 블랙/그린</option>
                      <option value="6">🔴 블랙/레드</option>
                    </select>
                  </div>
                )}
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <label style={{ fontSize: 11, color: "var(--text-muted)" }}>회전 시간(MS)</label>
                  <input type="number" min={1000} max={15000} step={500}
                    value={Number(config[durKey] ?? defaultDur)}
                    onChange={(e) => setConfig(prev => ({ ...prev, [durKey]: Number(e.target.value) }))}
                    onBlur={(e) => { void saveSetting(durKey, Number(e.target.value)); pushConfigToPreview(); }}
                    style={{ ...baseInput, width: 110 }} />
                </div>
                {!isCircular && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                    <label style={{ fontSize: 11, color: "var(--text-muted)" }}>항목 폰트(PX)</label>
                    <input type="number" min={12} max={80} step={2}
                      value={Number(config[fontKey] ?? 40)}
                      onChange={(e) => setConfig(prev => ({ ...prev, [fontKey]: Number(e.target.value) }))}
                      onBlur={(e) => { void saveSetting(fontKey, Number(e.target.value)); pushConfigToPreview(); }}
                      style={{ ...baseInput, width: 90 }} />
                  </div>
                )}
              </div>

              {/* 항목 관리 */}
              <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", marginBottom: 8 }}>항목 관리</div>
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 6 }}>
                  <span style={{ fontSize: 11, color: "var(--text-muted)" }}>총 {rItems.length}개</span>
                  <button onClick={addItem}
                    style={{ padding: "5px 12px", fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(96,165,250,0.15)", border: "1px solid rgba(96,165,250,0.4)", color: "#60A5FA" }}>
                    + 항목 추가
                  </button>
                </div>

                {/* 헤더 */}
                <div style={{ ...rowGrid, paddingBottom: 4, borderBottom: "1px solid var(--border)", marginBottom: 4 }}>
                  <span />
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>이름</span>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>글자</span>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>확률</span>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>트리거</span>
                </div>

                {/* 아이템 행 */}
                {rItems.map((item) => {
                  const pct = totalW > 0 ? ((item.weight / totalW) * 100).toFixed(1) : "0.0";
                  return (
                    <div key={item.id} style={{ ...rowGrid, marginBottom: 4 }}>
                      <button onClick={() => removeItem(item.id)} style={btnDelete}>🗑</button>
                      <input type="text" value={item.name}
                        onChange={(e) => updateItem(item.id, "name", e.target.value)}
                        onBlur={() => saveItems(rItems)}
                        style={{ ...baseInput, fontSize: 12 }} />
                      <input type="color" value={item.textColor}
                        onChange={(e) => updateItem(item.id, "textColor", e.target.value)}
                        style={colorInput} />
                      <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                        <input type="number" min={1} value={item.weight}
                          onChange={(e) => updateItem(item.id, "weight", Math.max(1, Number(e.target.value)))}
                          style={{ ...baseInput, width: 52, fontSize: 12 }} />
                        <span style={{ fontSize: 10, color: "var(--text-dim)", whiteSpace: "nowrap" }}>({pct}%)</span>
                      </div>
                      <input type="text" value={item.trigger ?? ""}
                        onChange={(e) => updateItem(item.id, "trigger", e.target.value)}
                        onBlur={() => saveItems(rItems)}
                        style={{ ...baseInput, fontSize: 12 }}
                        placeholder="트리거" />
                    </div>
                  );
                })}
              </div>

              {/* 원형 룰렛 패널 옵션 */}
              {isCircular && (() => {
                const showPanel  = config.rouletteCircularShowPanel  !== false && config.rouletteCircularShowPanel  !== "false";
                const showWinner = config.rouletteCircularShowWinner !== false && config.rouletteCircularShowWinner !== "false";
                const showCount  = config.rouletteCircularShowCount  !== false && config.rouletteCircularShowCount  !== "false";
                const showStatus = config.rouletteCircularShowStatus !== false && config.rouletteCircularShowStatus !== "false";
                const labelWinner = String(config.rouletteCircularLabelWinner ?? "당첨자");
                const labelCount  = String(config.rouletteCircularLabelCount  ?? "참여 인원");
                const labelStatus = String(config.rouletteCircularLabelStatus ?? "상태");
                const panelOpacity = Number(config.rouletteCircularPanelOpacity ?? 1);
                const panelPosition = String(config.rouletteCircularPanelPosition ?? "right");

                const sendStyle = (patch: Record<string, unknown>) => {
                  iframeRefs.current[card.id]?.contentWindow?.postMessage({ type: "roulette-style", ...patch }, "*");
                };
                const toggleSetting = (key: string, current: boolean, msgPatch: Record<string, unknown>) => {
                  const next = !current;
                  setConfig(prev => ({ ...prev, [key]: next }));
                  void saveSetting(key, next);
                  sendStyle(msgPatch);
                };

                const checkboxStyle: React.CSSProperties = { display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text)", cursor: "pointer", userSelect: "none" };

                return (
                  <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
                    <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>우측 패널 설정</div>

                    <label style={checkboxStyle}>
                      <input type="checkbox" checked={showPanel}
                        onChange={() => toggleSetting("rouletteCircularShowPanel", showPanel, { panel: !showPanel })} />
                      패널 전체 표시
                    </label>

                    <div style={{ display: "flex", gap: 14, flexWrap: "wrap", paddingLeft: 12, opacity: showPanel ? 1 : 0.4 }}>
                      <label style={checkboxStyle}>
                        <input type="checkbox" checked={showWinner} disabled={!showPanel}
                          onChange={() => toggleSetting("rouletteCircularShowWinner", showWinner, { winner: !showWinner })} />
                        당첨자
                      </label>
                      <label style={checkboxStyle}>
                        <input type="checkbox" checked={showCount} disabled={!showPanel}
                          onChange={() => toggleSetting("rouletteCircularShowCount", showCount, { count: !showCount })} />
                        참여 인원
                      </label>
                      <label style={checkboxStyle}>
                        <input type="checkbox" checked={showStatus} disabled={!showPanel}
                          onChange={() => toggleSetting("rouletteCircularShowStatus", showStatus, { status: !showStatus })} />
                        상태
                      </label>
                    </div>

                    <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, paddingLeft: 12, opacity: showPanel ? 1 : 0.4 }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        <label style={{ fontSize: 10, color: "var(--text-dim)" }}>당첨자 라벨</label>
                        <input type="text" value={labelWinner} disabled={!showPanel}
                          onChange={(e) => setConfig(prev => ({ ...prev, rouletteCircularLabelWinner: e.target.value }))}
                          onBlur={(e) => { void saveSetting("rouletteCircularLabelWinner", e.target.value); sendStyle({ labels: { winner: e.target.value } }); }}
                          style={{ ...baseInput, fontSize: 12 }} />
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        <label style={{ fontSize: 10, color: "var(--text-dim)" }}>참여인원 라벨</label>
                        <input type="text" value={labelCount} disabled={!showPanel}
                          onChange={(e) => setConfig(prev => ({ ...prev, rouletteCircularLabelCount: e.target.value }))}
                          onBlur={(e) => { void saveSetting("rouletteCircularLabelCount", e.target.value); sendStyle({ labels: { count: e.target.value } }); }}
                          style={{ ...baseInput, fontSize: 12 }} />
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        <label style={{ fontSize: 10, color: "var(--text-dim)" }}>상태 라벨</label>
                        <input type="text" value={labelStatus} disabled={!showPanel}
                          onChange={(e) => setConfig(prev => ({ ...prev, rouletteCircularLabelStatus: e.target.value }))}
                          onBlur={(e) => { void saveSetting("rouletteCircularLabelStatus", e.target.value); sendStyle({ labels: { status: e.target.value } }); }}
                          style={{ ...baseInput, fontSize: 12 }} />
                      </div>
                    </div>

                    <div style={{ display: "flex", gap: 12, alignItems: "flex-end", paddingLeft: 12, opacity: showPanel ? 1 : 0.4 }}>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        <label style={{ fontSize: 10, color: "var(--text-dim)" }}>패널 위치</label>
                        <select value={panelPosition} disabled={!showPanel}
                          onChange={(e) => { setConfig(prev => ({ ...prev, rouletteCircularPanelPosition: e.target.value })); void saveSetting("rouletteCircularPanelPosition", e.target.value); sendStyle({ panelPosition: e.target.value }); }}
                          style={{ ...baseInput, width: 110, fontSize: 12 }}>
                          <option value="right">우측</option>
                          <option value="left">좌측</option>
                        </select>
                      </div>
                      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                        <label style={{ fontSize: 10, color: "var(--text-dim)" }}>투명도 ({Math.round(panelOpacity * 100)}%)</label>
                        <input type="range" min={0} max={1} step={0.05} value={panelOpacity} disabled={!showPanel}
                          onChange={(e) => { const v = Number(e.target.value); setConfig(prev => ({ ...prev, rouletteCircularPanelOpacity: v })); sendStyle({ panelOpacity: v }); }}
                          onMouseUp={(e) => void saveSetting("rouletteCircularPanelOpacity", Number((e.target as HTMLInputElement).value))}
                          style={{ width: 130 }} />
                      </div>
                    </div>
                  </div>
                );
              })()}

              {/* 미리보기 적용 */}
              <button
                onClick={() => {
                  const msg: Record<string, unknown> = { type: "roulette-config", items: rItems.map(it => ({ ...it })), spinDuration: Number(config[durKey] ?? defaultDur) };
                  if (!isCircular) msg.fontSize = Number(config[fontKey] ?? 40);
                  iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
                  if (isCircular) {
                    const showPanel = config.rouletteCircularShowPanel !== false && config.rouletteCircularShowPanel !== "false";
                    iframeRefs.current[card.id]?.contentWindow?.postMessage({
                      type: "roulette-style",
                      panel: showPanel,
                      winner: config.rouletteCircularShowWinner !== false && config.rouletteCircularShowWinner !== "false",
                      count: config.rouletteCircularShowCount !== false && config.rouletteCircularShowCount !== "false",
                      status: config.rouletteCircularShowStatus !== false && config.rouletteCircularShowStatus !== "false",
                      labels: {
                        winner: String(config.rouletteCircularLabelWinner ?? "당첨자"),
                        count:  String(config.rouletteCircularLabelCount  ?? "참여 인원"),
                        status: String(config.rouletteCircularLabelStatus ?? "상태"),
                      },
                      panelOpacity: Number(config.rouletteCircularPanelOpacity ?? 1),
                      panelPosition: String(config.rouletteCircularPanelPosition ?? "right"),
                    }, "*");
                  }
                }}
                style={{ padding: "7px 16px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(167,139,250,0.1)", border: "1px solid rgba(167,139,250,0.3)", color: "#A78BFA", alignSelf: "flex-start" }}>
                ▷ 미리보기 적용
              </button>
            </>
          );
        })()}

        {/* 불꽃 효과 — 자동 트리거 (최소 다이아 + 강도/지속) */}
        {card.id === "fireworks" && (() => {
          const minDia = Number(config.fireworksMinDiamondsAuto ?? 0);
          const intensity = Number(config.fireworksAutoIntensity ?? 5);
          const durationMs = Number(config.fireworksAutoDurationMs ?? 4000);
          const RULE_ID = "auto:fireworks:minDiamonds";

          const applyRule = async () => {
            const tikke = (window as unknown as TikkeWindow).tikke;
            if (!tikke?.overlayRules) return;
            try { await tikke.overlayRules.delete(RULE_ID); } catch {}
            if (minDia < 1) return; // 1 미만이면 룰 제거 후 종료
            const rule = {
              id: RULE_ID,
              triggerType: "gift",
              overlayType: "fireworks" as const,
              condition: { minDiamonds: minDia }, // ≥ N 다이아 모든 선물
              config: { intensity, durationMs },
              enabled: true,
              createdAt: Date.now(),
            };
            await tikke.overlayRules.add(rule);
            setSavedKey("fwAuto"); setTimeout(() => setSavedKey(null), 1500);
          };

          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 };

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🎯 자동 트리거</div>
              <div style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.5 }}>
                다이아 ≥ N 모든 선물 자동 발사. 0이면 룰 제거.<br/>
                <span style={{ color: "var(--text-muted)" }}>강도 = 연속 폭죽 발사 횟수 (1=1발, 5=5발 연속 / 최대 5).</span>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>최소 다이아 (코인 ≥)</label>
                  <input type="number" min={0} value={minDia}
                    onChange={(e) => setConfig(prev => ({ ...prev, fireworksMinDiamondsAuto: Number(e.target.value) }))}
                    onBlur={(e) => void saveSetting("fireworksMinDiamondsAuto", Number(e.target.value))}
                    placeholder="100"
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }} title="연속 폭죽 발사 횟수 (1~5, 280ms 간격)">강도 (1~5)</label>
                  <input type="number" min={1} max={5} value={intensity}
                    onChange={(e) => setConfig(prev => ({ ...prev, fireworksAutoIntensity: Number(e.target.value) }))}
                    onBlur={(e) => void saveSetting("fireworksAutoIntensity", Number(e.target.value))}
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>지속 시간 (ms)</label>
                  <input type="number" min={500} max={20000} step={500} value={durationMs}
                    onChange={(e) => setConfig(prev => ({ ...prev, fireworksAutoDurationMs: Number(e.target.value) }))}
                    onBlur={(e) => void saveSetting("fireworksAutoDurationMs", Number(e.target.value))}
                    style={baseInput} />
                </div>
              </div>
              <button onClick={() => void applyRule()}
                style={{ padding: "7px 14px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(251,146,60,0.12)", border: "1px solid rgba(251,146,60,0.4)", color: "#FB923C", alignSelf: "flex-start" }}>
                {savedKey === "fwAuto" ? "✓ 룰 저장됨" : "💾 자동 룰 적용"}
              </button>
            </div>
          );
        })()}

        {/* 메뉴판 폰트 */}
        {card.id === "menu-board" && (
          <FontPickerSection
            label="메뉴판 폰트"
            latinKey="fontMenuLatin" koreanKey="fontMenuKorean"
            config={config} saveSetting={saveSetting} setConfig={setConfig}
          />
        )}

        {/* 설정 없는 오버레이 */}
        {!dc && card.id !== "menu-board" && card.id !== "roulette" && card.id !== "roulette-circular" && card.id !== "fireworks" && (
          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0, lineHeight: 1.6 }}>
            {card.id === "translation" && "번역 자막 페이지에서 세부 설정을 변경할 수 있습니다."}
            {card.id === "menu-board" && "선물 브라우저 → 메뉴판 탭에서 설정합니다."}
            {card.id === "timer" && "타이머 탭에서 설정합니다."}
          </p>
        )}
      </div>
    );
  }

  return (
    <div style={{ padding: 24, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700 }}>이벤트 오버레이</h1>
      </div>


      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 16 }}>
        {OVERLAYS.map((card) => {
          const isPreviewing = previewing === card.id;
          const hasPreview = !NO_PREVIEW.has(card.id);
          return (
            <div
              key={card.id}
              style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 14,
                overflow: "hidden",
                display: "flex",
                flexDirection: "column",
                transition: "border-color 0.15s",
              }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(0,242,234,0.3)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; }}
            >
              {/* 미리보기 영역 (일부 카드만) */}
              {hasPreview && (
              <div style={{
                height: 280, background: "rgba(0,0,0,0.6)", position: "relative",
                overflow: "hidden",
              }}>
                <iframe
                  ref={(el) => { iframeRefs.current[card.id] = el; }}
                  src={previewUrl(card)}
                  style={{ width: "100%", height: "100%", border: "none", background: "transparent" }}
                  title={card.name}
                  onLoad={() => {
                    const cw = iframeRefs.current[card.id]?.contentWindow;
                    if (!cw) return;
                    const pending = pendingActionRef.current[card.id];
                    if (pending) {
                      pendingActionRef.current[card.id] = null;
                      setTimeout(() => cw.postMessage(pending.send, "*"), 300);
                      return;
                    }
                    // 정적 표시 의도 카드만 onLoad 자동 send (텍스트/선물 등 한 번 보여주고 끝).
                    // 발사형·회전형·누적형(불꽃/룰렛/코인항아리/타이머/탑기프트 등) 제외 — 매번 reload마다 자기 혼자 동작 방지.
                    const AUTO_LOAD_CARDS = new Set(["marquee", "chat", "gift", "translation", "menu-board"]);
                    if (
                      AUTO_LOAD_CARDS.has(card.id) &&
                      (activeCard(card).testActions ?? card.testActions)?.[0] &&
                      !(activeCard(card).testQuery ?? card.testQuery)?.includes("test=")
                    ) {
                      const send = buildSend(card, (activeCard(card).testActions ?? card.testActions)![0]);
                      const delay = card.id === "marquee" ? 1200 : 500;
                      setTimeout(() => cw.postMessage(send, "*"), delay);
                    }
                  }}
                />
                <div style={{
                  position: "absolute", top: 8, right: 8, padding: "2px 8px", borderRadius: 4,
                  background: "rgba(0,242,234,0.15)", border: "1px solid rgba(0,242,234,0.3)",
                  color: "var(--primary)", fontSize: 10, fontWeight: 700,
                }}>LIVE</div>
              </div>
              )}

              {/* 카드별 미리보기 배율 슬라이더 */}
              {hasPreview && (
                <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 12px", borderBottom: "1px solid var(--border)", background: "var(--surface-2)" }}>
                  <span style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>배율</span>
                  <input
                    type="range" min={0.1} max={1.0} step={0.05}
                    value={previewScales[card.id] ?? (() => {
                      const existing = card.testQuery ? new URLSearchParams(card.testQuery.replace(/^\?/,"")).get("scale") : null;
                      return existing ? parseFloat(existing) : 0.3;
                    })()}
                    onChange={(e) => {
                      const v = parseFloat(e.target.value);
                      setPreviewScales(prev => ({ ...prev, [card.id]: v }));
                    }}
                    style={{ flex: 1, accentColor: "var(--primary)", height: 3 }}
                  />
                  <span style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0, minWidth: 28, textAlign: "right" }}>
                    {Math.round((previewScales[card.id] ?? (() => {
                      const existing = card.testQuery ? new URLSearchParams(card.testQuery.replace(/^\?/,"")).get("scale") : null;
                      return existing ? parseFloat(existing) : 0.3;
                    })()) * 100)}%
                  </span>
                </div>
              )}

              {/* 카드 내용 */}
              <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
                {/* 이름 + 설정 버튼 + 태그 */}
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                  <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                    <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>{card.name}</span>
                    {card.variants && card.variants.length > 0 && (
                      <div style={{ display: "flex", gap: 4 }}>
                        {card.variants.map(v => {
                          const isActive = (selectedVariants[card.id] ?? card.variants![0].id) === v.id;
                          return (
                            <button key={v.id} onClick={() => {
                              const next = { ...selectedVariants, [card.id]: v.id };
                              setSelectedVariants(next);
                              void saveSetting("overlaySelectedVariants", JSON.stringify(next));
                            }}
                              style={{ padding: "3px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer",
                                background: isActive ? "rgba(0,242,234,0.15)" : "transparent",
                                border: `1px solid ${isActive ? "rgba(0,242,234,0.4)" : "rgba(255,255,255,0.1)"}`,
                                color: isActive ? "var(--primary)" : "var(--text-muted)" }}>
                              {v.label}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                    {/* 태그 */}
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      {card.tags.map(tag => (
                        <span key={tag} style={{
                          fontSize: 9, fontWeight: 700, padding: "1px 6px", borderRadius: 99,
                          background: `${TAG_COLOR[tag] ?? "#94A3B8"}18`,
                          color: TAG_COLOR[tag] ?? "#94A3B8",
                          border: `1px solid ${TAG_COLOR[tag] ?? "#94A3B8"}33`,
                        }}>{tag}</span>
                      ))}
                    </div>
                  </div>
                </div>

                {/* 설명 */}
                <p style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5, margin: 0 }}>
                  {card.description}
                </p>

                {/* 네온 색상 선택 — URL 위 */}
                {card.id === "coinjar" && activeVariant(card)?.id === "coinjar-neon" && (
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <label style={{ fontSize: 11, color: "var(--text-muted)", flexShrink: 0 }}>네온 색상</label>
                    <select
                      value={String(config.coinjarNeonColor ?? "purple")}
                      onChange={(e) => {
                        const color = e.target.value;
                        setConfig(prev => ({ ...prev, coinjarNeonColor: color }));
                        void saveSetting("coinjarNeonColor", color);
                        // 미리보기 iframe 갱신
                        const iframe = iframeRefs.current[card.id];
                        if (iframe) { const s = iframe.src.replace(/([?&])color=[^&]*/,"").replace(/\?$/,""); iframe.src = (s.includes("?") ? s+"&" : s+"?")+"color="+color; }
                        // 클라우드 WS 전파 (Live Studio 등 room URL 사용 시)
                        const tikke = (window as unknown as { tikke?: { overlay?: { send: (m: unknown) => Promise<unknown> } } }).tikke;
                        void tikke?.overlay?.send({ type: "coinjar_neon_color", color });
                        // 미리보기 iframe postMessage (dev/로컬 room 없는 경우)
                        const iframeEl = iframeRefs.current[card.id];
                        if (iframeEl?.contentWindow) {
                          iframeEl.contentWindow.postMessage({ type: "coinjar_neon_color", color }, "*");
                        }
                      }}
                      style={{ ...baseInput, flex: 1, cursor: "pointer" }}
                    >
                      <option value="purple">⚡ 퍼플</option>
                      <option value="cyan">⚡ 시안</option>
                      <option value="green">⚡ 그린</option>
                      <option value="gold">⚡ 골드</option>
                      <option value="red">⚡ 레드</option>
                    </select>
                    {savedKey === "coinjarNeonColor" && <span style={{ fontSize: 11, color: "#34D399", flexShrink: 0 }}>✓</span>}
                  </div>
                )}

                {/* URL 복사 */}
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input readOnly value={cloudUrl(card)} style={urlInput} />
                  <button
                    onClick={() => copyUrl(card)}
                    style={{
                      padding: "5px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", flexShrink: 0,
                      background: copied === card.id ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.1)",
                      border: `1px solid ${copied === card.id ? "rgba(52,211,153,0.3)" : "rgba(0,242,234,0.25)"}`,
                      color: copied === card.id ? "#34D399" : "var(--primary)",
                      transition: "all 0.15s",
                    }}
                  >
                    {copied === card.id ? "✓ 복사됨" : "URL 복사"}
                  </button>
                </div>
                {/* 권장 브라우저 소스 크기 */}
                {RECOMMENDED_SIZE[card.id] && (
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
                    <span style={{ fontSize: 10, color: "var(--text-dim)" }}>📐 Live Studio 권장 크기:</span>
                    <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", fontFamily: "monospace", background: "var(--surface)", padding: "1px 6px", borderRadius: 4 }}>
                      {RECOMMENDED_SIZE[card.id]}
                    </span>
                    <span style={{ fontSize: 10, color: "var(--text-dim)" }}>px</span>
                  </div>
                )}

                {/* 테스트 버튼 */}
                {(activeCard(card).testActions ?? card.testActions) && (activeCard(card).testActions ?? card.testActions)!.length > 0 && (
                  <div style={{ display: "flex", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                    {(activeCard(card).testActions ?? card.testActions)!.map((action) => (
                      <button
                        key={action.label}
                        onClick={() => sendTest(card.id, action)}
                        style={{
                          padding: "5px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer",
                          background: `${action.color}15`,
                          border: `1px solid ${action.color}40`,
                          color: action.color,
                        }}
                      >▷ {action.label}</button>
                    ))}
                  </div>
                )}
              </div>

              {/* 설정 패널 */}
              {renderSettingsPanel(card)}
            </div>
          );
        })}
      </div>

      <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", paddingBottom: 8 }}>
        카드 클릭 → 미리보기 · ⚙ 설정 · URL 복사 → OBS Browser Source에 붙여넣기
      </div>
    </div>
  );
}

// ── 공통 폰트 피커 섹션 컴포넌트 ─────────────────────────────────────────

function FontPickerSection({
  label, latinKey, koreanKey, config, saveSetting, setConfig,
}: {
  label: string;
  latinKey: string;
  koreanKey: string;
  config: Record<string, unknown>;
  saveSetting: (key: string, value: unknown) => Promise<void>;
  setConfig: (fn: (prev: Record<string, unknown>) => Record<string, unknown>) => void;
}): React.ReactElement {
  const latin  = String(config[latinKey]  ?? "");
  const korean = String(config[koreanKey] ?? "");
  const fontFamily = buildFontFamily(latin, korean);
  const fontsUrl = buildGoogleFontsUrl(latin, korean);

  // Google Fonts 동적 로드 (미리보기용)
  React.useEffect(() => {
    if (!fontsUrl) return;
    const id = "gf-preview-" + latinKey;
    if (document.getElementById(id)) return;
    const link = document.createElement("link");
    link.id = id; link.rel = "stylesheet"; link.href = fontsUrl;
    document.head.appendChild(link);
  }, [fontsUrl, latinKey]);

  const sel: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12,
    outline: "none", flex: 1, cursor: "pointer",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingTop: 8, borderTop: "1px solid var(--border)" }}>
      <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)" }}>🔤 {label}</span>
      <div style={{ display: "flex", gap: 8 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ fontSize: 10, color: "var(--text-dim)" }}>영어 폰트</span>
          <FontSelect value={latin} entries={LATIN_FONTS}
            onChange={(v) => { setConfig(p => ({ ...p, [latinKey]: v })); void saveSetting(latinKey, v); }} />
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ fontSize: 10, color: "var(--text-dim)" }}>한글 fallback</span>
          <FontSelect value={korean} entries={KOREAN_FONTS}
            onChange={(v) => { setConfig(p => ({ ...p, [koreanKey]: v })); void saveSetting(koreanKey, v); }} />
        </div>
      </div>
      {/* 미리보기 */}
      <div style={{
        fontFamily, fontSize: 15, padding: "8px 10px",
        background: "rgba(0,0,0,0.25)", borderRadius: 6,
        color: "#fff", lineHeight: 1.5, wordBreak: "break-all",
        border: "1px solid rgba(255,255,255,0.06)",
      }}>
        {FONT_PREVIEW_TEXT}
      </div>
    </div>
  );
}
