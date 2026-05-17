// 이벤트 오버레이 갤러리 — 미리보기 + URL 복사 + 테스트 + 설정
import React, { useState, useEffect, useRef, useCallback } from "react";
import { LATIN_FONTS, KOREAN_FONTS, buildFontFamily, buildGoogleFontsUrl, FONT_PREVIEW_TEXT } from "../config/fonts";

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
  };
};

interface OverlayCard {
  id: string;
  name: string;
  description: string;
  path: string;
  testQuery?: string;
  tags: string[];
  testActions?: TestAction[];
}

interface TestAction {
  label: string;
  color: string;
  send: unknown;
}

// 오버레이별 duration 설정 키 + 기본값 (marquee 제외 — 무조건 무한 반복)
const DURATION_CONFIG: Record<string, { key: string; label: string; default: number }> = {
  chat:      { key: "overlayChatDurationMs",      label: "표시 시간 (0=자동 유지)", default: 0    },
  gift:      { key: "overlayGiftDurationMs",       label: "팝업 유지 시간",          default: 6000 },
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

// 미리보기 없이 카드만 표시할 오버레이
const NO_PREVIEW = new Set(["chat", "translation", "menu-board", "timer"]);

// Live Studio 권장 브라우저 소스 크기
const RECOMMENDED_SIZE: Record<string, string> = {
  "chat":         "500 × 700",
  "gift":         "600 × 200",
  "marquee":      "1920 × 120",
  "fireworks":    "1920 × 1080",
  "slot-machine": "700 × 500",
  "timer":        "500 × 200",
  "translation":  "1920 × 180",
  "menu-board":   "900 × 400",
  "dbmeter":        "280 × 600",
  "video":          "900 × 600",
  "gift-showcase":  "700 × 300",
};

const OVERLAYS: OverlayCard[] = [
  {
    id: "gift-showcase",
    name: "🏆 선물 쇼케이스",
    description: "최고 선물 / 최고 연속 / 선물 카운터. 닉네임·선물명·수량 텍스트 완전 커스터마이즈.",
    path: "/overlay/gift-showcase",
    tags: ["선물"],
    testActions: [
      { label: "최고 선물 테스트", color: "#FFD700", send: { type: "gift", giftId: 5655, giftName: "장미", repeatCount: 1, diamondCount: 500, giftPictureUrl: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.webp", user: { nickname: "테스트유저", uniqueId: "tester", profilePictureUrl: "" } } },
      { label: "연속 테스트 ×10", color: "#FF0050", send: { type: "gift", giftId: 5655, giftName: "장미", repeatCount: 10, diamondCount: 1, giftPictureUrl: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.webp", user: { nickname: "스트리커", uniqueId: "streaker", profilePictureUrl: "" } } },
    ],
  },
  {
    id: "slot-machine",
    name: "🎰 벌칙머신",
    description: "선물 수신 시 랜덤 벌칙/보상 슬롯 애니메이션. 항목·확률·메시지 설정 가능.",
    path: "/overlay/slot-machine",
    testQuery: "?test=true",
    tags: ["선물", "게임", "인터랙티브"],
    testActions: [
      { label: "스핀", color: "#FF0050", send: { type: "slotmachine" } },
    ],
  },
  {
    id: "gift",
    name: "🎁 선물 오버레이",
    description: "선물 수신 시 팝업 알림 표시.",
    path: "/overlay/gift",
    tags: ["선물"],
    testActions: [
      { label: "선물 표시", color: "#FF0050", send: { type: "gift", payload: { user: { nickname: "테스터", uniqueId: "tester" }, giftName: "장미", repeatCount: 10, diamondCount: 1, type: "gift", id: "tg1", timestamp: 1000000 } } },
    ],
  },
  {
    id: "marquee",
    name: "📜 자막 롤",
    description: "가로 스크롤 자막 텍스트. 공지·이벤트 안내에 활용.",
    path: "/overlay/marquee",
    tags: ["텍스트"],
    testActions: [
      { label: "테스트 자막", color: "#00F2EA", send: { type: "marquee", text: "테스트 자막입니다! 🎉", durationMs: 6000 } },
    ],
  },
  {
    id: "fireworks",
    name: "🎆 불꽃 효과",
    description: "구독·선물 등 특별 이벤트 시 불꽃 파티클 연출.",
    path: "/overlay/fireworks",
    tags: ["효과"],
    testActions: [
      { label: "불꽃 발사", color: "#FB923C", send: { type: "fireworks", intensity: 5, durationMs: 4000, user: { nickname: "테스트 시청자", uniqueId: "tester", profilePictureUrl: "" } } },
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

// 슬롯머신 항목 파싱 ("라벨 (가중치)" 형식)
function parseSlotItems(raw: string): Array<{ label: string; weight: number }> {
  return raw.split("\n").map(s => s.trim()).filter(Boolean).map(line => {
    const wMatch = line.match(/\((\d+)\)\s*$/);
    const weight = wMatch ? parseInt(wMatch[1]) : 10;
    const label = line.replace(/\s*\(\d+\)\s*$/, "").trim();
    return { label, weight };
  });
}

export function EventOverlay(): React.ReactElement {
  const [cloudUrls, setCloudUrls] = useState<Record<string, string>>({});
  const [httpPort, setHttpPort] = useState(18181);
  const [copied, setCopied] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const [settingsOpen, setSettingsOpen] = useState<string | null>(null);
  const [config, setConfig] = useState<Record<string, unknown>>({});
  const [savedKey, setSavedKey] = useState<string | null>(null);
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const pendingActionRef = useRef<Record<string, TestAction | null>>({});

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.cloudOverlay?.getUrls().then(setCloudUrls).catch(() => {});
    tikke?.overlay?.getStatus().then((s) => setHttpPort(s.httpPort ?? 18181)).catch(() => {});
    tikke?.settings?.getAll().then(setConfig).catch(() => {});
  }, []);

  const saveSetting = useCallback(async (key: string, value: unknown) => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    await tikke?.settings?.set(key, value);
    setConfig(prev => ({ ...prev, [key]: value }));
    setSavedKey(key);
    setTimeout(() => setSavedKey(null), 1500);
  }, []);

  const ID_TO_LABEL: Record<string, string> = {
    "slot-machine": "벌칙머신",
    "chat": "채팅", "gift": "선물", "marquee": "자막 롤",
    "fireworks": "불꽃", "translation": "번역 자막",
    "menu-board": "메뉴판", "timer": "타이머", "video": "영상",
    "gift-showcase": "선물 쇼케이스",
  };

  function getBaseCloudUrl(card: OverlayCard): string {
    const label = ID_TO_LABEL[card.id];
    if (label && cloudUrls[label]) return cloudUrls[label];
    // room key 추출
    const anyUrl = Object.values(cloudUrls)[0] ?? "";
    const roomMatch = anyUrl.match(/[?&]room=([^&]+)/);
    if (roomMatch) return `https://tikke-worker.tikke.workers.dev/overlay/${card.id}?room=${roomMatch[1]}`;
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
    if (card.id === "slot-machine") {
      const p = new URLSearchParams();
      const evFontLatin  = String(config.fontEventLatin  ?? "");
      const evFontKorean = String(config.fontEventKorean ?? "");
      if (evFontLatin)  p.set("fontLatin",  evFontLatin);
      if (evFontKorean) p.set("fontKorean", evFontKorean);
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
    if (card.id === "gift-showcase") {
      const p = new URLSearchParams();
      const mode = String(config.gsMode ?? "top-gift");
      const minD = Number(config.gsMinDiamonds ?? 0);
      const showMs = Number(config.gsShowMs ?? 0);
      const ct = String(config.gsCounterType ?? "gifts");
      if (mode !== "top-gift") p.set("mode", mode);
      if (minD > 0) p.set("minDiamonds", String(minD));
      if (showMs > 0) p.set("showMs", String(showMs));
      if (ct !== "gifts") p.set("counterType", ct);
      const as = Number(config.gsAnimSpeed ?? 1);
      if (as !== 1) p.set("animSpeed", String(as));
      // nick
      const nc=String(config.gsNickColor??"#ffffff"); if(nc!=="#ffffff") p.set("nickColor",nc);
      const ns=Number(config.gsNickSize??24); if(ns!==24) p.set("nickSize",String(ns));
      const nsh=Number(config.gsNickShadow??6); if(nsh!==6) p.set("nickShadow",String(nsh));
      const nshc=String(config.gsNickShadowColor??"#000000"); if(nshc!=="#000000") p.set("nickShadowColor",nshc);
      const nst=Number(config.gsNickStroke??0); if(nst>0){ p.set("nickStroke",String(nst)); p.set("nickStrokeColor",String(config.gsNickStrokeColor??"#000000")); }
      // gift
      const gc=String(config.gsGiftColor??"#FFD700"); if(gc!=="#FFD700") p.set("giftColor",gc);
      const gs=Number(config.gsGiftSize??20); if(gs!==20) p.set("giftSize",String(gs));
      const gsh=Number(config.gsGiftShadow??6); if(gsh!==6) p.set("giftShadow",String(gsh));
      const gshc=String(config.gsGiftShadowColor??"#000000"); if(gshc!=="#000000") p.set("giftShadowColor",gshc);
      const gst=Number(config.gsGiftStroke??0); if(gst>0){ p.set("giftStroke",String(gst)); p.set("giftStrokeColor",String(config.gsGiftStrokeColor??"#000000")); }
      // count
      const cc=String(config.gsCountColor??"#00F2EA"); if(cc!=="#00F2EA") p.set("countColor",cc);
      const cs=Number(config.gsCountSize??32); if(cs!==32) p.set("countSize",String(cs));
      const csh=Number(config.gsCountShadow??10); if(csh!==10) p.set("countShadow",String(csh));
      const cshc=String(config.gsCountShadowColor??"#000000"); if(cshc!=="#000000") p.set("countShadowColor",cshc);
      const cst=Number(config.gsCountStroke??0); if(cst>0){ p.set("countStroke",String(cst)); p.set("countStrokeColor",String(config.gsCountStrokeColor??"#000000")); }
      const qs = p.toString();
      return qs ? `${base}&${qs}` : base;
    }
    const dc = DURATION_CONFIG[card.id];
    if (!dc) return base;
    const ms = Number(config[dc.key] ?? dc.default);
    if (ms <= 0 && card.id !== "chat") return base;
    const sep = base.includes("?") ? "&" : "?";
    return `${base}${sep}duration=${ms}`;
  }

  function previewUrl(card: OverlayCard): string {
    const base = `http://localhost:${httpPort}${card.path}`;
    const query = card.testQuery ? card.testQuery + "&mute=1" : "?mute=1";
    return base + query;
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
    if (card.id === "gift-showcase") {
      const mode = String(config.gsMode ?? "top-gift");
      const send = action.send as Record<string, unknown>;
      if (mode === "top-streak") return { ...send, repeatCount: 10 };
      return send;
    }
    if (card.id === "slot-machine") {
      const itemsRaw = String(config.slotMachineItems ?? "");
      const title = String(config.slotMachineTitle ?? "");
      const spinMs = Number(config.slotMachineSpinMs ?? 2400);
      const extra: Record<string, unknown> = {};
      if (itemsRaw.trim()) extra.slotItems = parseSlotItems(itemsRaw);
      if (title.trim()) extra.title = title;
      if (spinMs) extra.spinDurationMs = spinMs;
      return { ...(action.send as object), ...extra };
    }
    if (card.id === "marquee") {
      const text = String(config.marqueeText ?? "").trim();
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
    if (previewing === cardId && iframe?.contentWindow) {
      iframe.contentWindow.postMessage(send, "*");
      return;
    }
    pendingActionRef.current[cardId] = { ...action, send };
    setPreviewing(cardId);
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
    if (settingsOpen !== card.id) return null;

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
              <input type="text" value={String(config.marqueeText ?? "")}
                onChange={(e) => setConfig(prev => ({ ...prev, marqueeText: e.target.value }))}
                onBlur={(e) => void saveSetting("marqueeText", e.target.value)}
                style={baseInput} placeholder="표시할 자막 내용을 입력하세요" />
              {savedKey === "marqueeText" && <span style={{ fontSize: 11, color: "#34D399" }}>✓ 저장됨</span>}
            </div>
            {/* 폰트 + 크기 */}
            <div style={{ display: "flex", gap: 8 }}>
              <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>폰트</label>
                <select value={String(config.marqueeFont ?? "")}
                  onChange={(e) => { setConfig(prev => ({ ...prev, marqueeFont: e.target.value })); void saveSetting("marqueeFont", e.target.value); }}
                  style={{ ...baseInput, cursor: "pointer" }}>
                  {MARQUEE_FONTS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
                </select>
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

        {/* 선물 쇼케이스 설정 */}
        {card.id === "gift-showcase" && (() => {
          const row: React.CSSProperties = { display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" };
          const lbl: React.CSSProperties = { fontSize: 11, color: "var(--text-muted)", flexShrink: 0, width: 64 };
          const colorInput = (key: string, def: string): React.ReactElement => (
            <input type="color" value={String(config[key] ?? def)}
              onChange={(e) => setConfig(prev => ({ ...prev, [key]: e.target.value }))}
              onBlur={(e) => void saveSetting(key, e.target.value)}
              style={{ width: 40, height: 28, border: "none", background: "none", cursor: "pointer", padding: 0 }} />
          );
          const numInput = (key: string, def: number, min: number, max: number, w = 70): React.ReactElement => (
            <input type="number" min={min} max={max} step={1}
              value={Number(config[key] ?? def)}
              onChange={(e) => setConfig(prev => ({ ...prev, [key]: Number(e.target.value) }))}
              onBlur={(e) => void saveSetting(key, Number(e.target.value))}
              style={{ ...baseInput, width: w }} />
          );
          return (
            <>
              {/* 모드 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>모드</label>
                <select value={String(config.gsMode ?? "top-gift")}
                  onChange={(e) => { setConfig(prev => ({ ...prev, gsMode: e.target.value })); void saveSetting("gsMode", e.target.value); }}
                  style={{ ...baseInput, cursor: "pointer" }}>
                  <option value="top-gift">🏆 최고 선물 (다이아 기준)</option>
                  <option value="top-streak">🔥 최고 연속 (콤보 기준)</option>
                  <option value="gift-counter">📊 선물 카운터</option>
                </select>
              </div>
              {/* 카운터 유형 (카운터 모드만) */}
              {String(config.gsMode ?? "top-gift") === "gift-counter" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <label style={{ fontSize: 11, color: "var(--text-muted)" }}>카운터 유형</label>
                  <select value={String(config.gsCounterType ?? "gifts")}
                    onChange={(e) => { setConfig(prev => ({ ...prev, gsCounterType: e.target.value })); void saveSetting("gsCounterType", e.target.value); }}
                    style={{ ...baseInput, cursor: "pointer" }}>
                    <option value="gifts">🎁 선물 수</option>
                    <option value="diamonds">💎 다이아 합계</option>
                  </select>
                </div>
              )}
              {/* 필터/표시 */}
              <div style={row}>
                <span style={lbl}>최소 다이아</span>{numInput("gsMinDiamonds", 0, 0, 10000, 80)}
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>💎 이상만</span>
              </div>
              <div style={row}>
                <span style={lbl}>표시 시간</span>{numInput("gsShowMs", 0, 0, 60000, 80)}
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>ms (0=항상)</span>
              </div>
              {/* 애니메이션 속도 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>애니메이션 속도 {Number(config.gsAnimSpeed ?? 1).toFixed(1)}×</label>
                <input type="range" min={0.3} max={3} step={0.1}
                  value={Number(config.gsAnimSpeed ?? 1)}
                  onChange={(e) => { setConfig(prev => ({ ...prev, gsAnimSpeed: Number(e.target.value) })); void saveSetting("gsAnimSpeed", Number(e.target.value)); }}
                  style={{ width: "100%" }} />
              </div>
              {/* 텍스트 스타일 공통 행 */}
              {([
                ["닉네임",   "gsNick",   "#ffffff", 24, 6],
                ["선물 이름","gsGift",   "#FFD700", 20, 6],
                ["수량/다이아","gsCount","#00F2EA", 32, 10],
              ] as [string, string, string, number, number][]).map(([label, key, defColor, defSize, defShadow]) => (
                <div key={key} style={{ display: "flex", flexDirection: "column", gap: 6, padding: "8px 0", borderTop: "1px solid var(--border)" }}>
                  <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)" }}>{label}</span>
                  <div style={row}>
                    <span style={lbl}>색상</span>{colorInput(key+"Color", defColor)}
                    <span style={lbl}>크기</span>{numInput(key+"Size", defSize, 8, 120, 65)}<span style={{ fontSize: 10, color: "var(--text-muted)" }}>px</span>
                  </div>
                  <div style={row}>
                    <span style={lbl}>그림자</span>{numInput(key+"Shadow", defShadow, 0, 30, 55)}<span style={{ fontSize: 10, color: "var(--text-muted)" }}>blur</span>
                    {colorInput(key+"ShadowColor", "#000000")}
                    <span style={lbl}>외곽선</span>{numInput(key+"Stroke", 0, 0, 10, 50)}<span style={{ fontSize: 10, color: "var(--text-muted)" }}>px</span>
                    {colorInput(key+"StrokeColor", "#000000")}
                  </div>
                </div>
              ))}
            </>
          );
        })()}

        {/* 슬롯머신 설정 */}
        {card.id === "slot-machine" && (
          <>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 11, color: "var(--text-muted)" }}>제목</label>
              <input
                type="text"
                value={String(config.slotMachineTitle ?? "")}
                onChange={(e) => setConfig(prev => ({ ...prev, slotMachineTitle: e.target.value }))}
                onBlur={(e) => void saveSetting("slotMachineTitle", e.target.value)}
                style={baseInput}
                placeholder="🎰 벌칙머신"
              />
            </div>
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              <label style={{ fontSize: 11, color: "var(--text-muted)" }}>항목 목록 (한 줄에 하나, 가중치는 뒤에 (숫자) 형식)</label>
              <textarea
                rows={5}
                value={String(config.slotMachineItems ?? "😈 벌칙 1 (30)\n🔥 벌칙 2 (25)\n💀 벌칙 3 (20)\n🍀 행운 (15)\n✨ 면제 (10)")}
                onChange={(e) => setConfig(prev => ({ ...prev, slotMachineItems: e.target.value }))}
                onBlur={(e) => void saveSetting("slotMachineItems", e.target.value)}
                style={{ ...baseInput, resize: "none", lineHeight: 1.6, fontFamily: "inherit" }}
              />
            </div>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <label style={{ fontSize: 11, color: "var(--text-muted)", flexShrink: 0 }}>스핀 시간</label>
              <input
                type="number"
                min={500}
                step={200}
                value={Number(config.slotMachineSpinMs ?? 2400)}
                onChange={(e) => setConfig(prev => ({ ...prev, slotMachineSpinMs: Number(e.target.value) }))}
                onBlur={(e) => void saveSetting("slotMachineSpinMs", Number(e.target.value))}
                style={{ ...baseInput, width: 80 }}
              />
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>ms</span>
              {savedKey === "slotMachineSpinMs" && <span style={{ fontSize: 11, color: "#34D399" }}>✓</span>}
            </div>
            {/* 이벤트 폰트 */}
            <FontPickerSection
              label="이벤트 텍스트 폰트"
              latinKey="fontEventLatin" koreanKey="fontEventKorean"
              config={config} saveSetting={saveSetting} setConfig={setConfig}
            />
          </>
        )}

        {/* 메뉴판 폰트 */}
        {card.id === "menu-board" && (
          <FontPickerSection
            label="메뉴판 폰트"
            latinKey="fontMenuLatin" koreanKey="fontMenuKorean"
            config={config} saveSetting={saveSetting} setConfig={setConfig}
          />
        )}

        {/* 설정 없는 오버레이 */}
        {!dc && card.id !== "slot-machine" && card.id !== "menu-board" && (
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
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>이벤트 오버레이</h1>
        <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
          OBS Browser Source에 추가할 클라우드 오버레이 URL을 복사하세요.
        </p>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 16 }}>
        {OVERLAYS.map((card) => {
          const isPreviewing = previewing === card.id;
          const isSettingsOpen = settingsOpen === card.id;
          const hasPreview = !NO_PREVIEW.has(card.id);
          return (
            <div
              key={card.id}
              style={{
                background: "var(--surface)",
                border: `1px solid ${isSettingsOpen ? "rgba(167,139,250,0.4)" : "var(--border)"}`,
                borderRadius: 14,
                overflow: "hidden",
                display: "flex",
                flexDirection: "column",
                transition: "border-color 0.15s",
              }}
              onMouseEnter={(e) => { if (!isSettingsOpen) e.currentTarget.style.borderColor = "rgba(0,242,234,0.3)"; }}
              onMouseLeave={(e) => { if (!isSettingsOpen) e.currentTarget.style.borderColor = "var(--border)"; }}
            >
              {/* 미리보기 영역 (일부 카드만) */}
              {hasPreview && (
              <div style={{
                height: 180, background: "rgba(0,0,0,0.6)", position: "relative",
                overflow: "hidden", cursor: "pointer", display: "flex",
                alignItems: "center", justifyContent: "center",
              }}
                onClick={() => setPreviewing(isPreviewing ? null : card.id)}
              >
                {isPreviewing ? (
                  <iframe
                    ref={(el) => { iframeRefs.current[card.id] = el; }}
                    src={previewUrl(card)}
                    style={{ width: "100%", height: "100%", border: "none", background: "transparent" }}
                    title={card.name}
                    onLoad={() => {
                      const pending = pendingActionRef.current[card.id];
                      if (!pending) return;
                      pendingActionRef.current[card.id] = null;
                      const cw = iframeRefs.current[card.id]?.contentWindow;
                      if (cw) setTimeout(() => cw.postMessage(pending.send, "*"), 300);
                    }}
                  />
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, color: "var(--text-muted)" }}>
                    <span style={{ fontSize: 36 }}>{card.name.split(" ")[0]}</span>
                    <span style={{ fontSize: 12 }}>클릭하여 미리보기</span>
                  </div>
                )}
                {isPreviewing && (
                  <div style={{
                    position: "absolute", top: 8, right: 8, padding: "2px 8px", borderRadius: 4,
                    background: "rgba(0,242,234,0.15)", border: "1px solid rgba(0,242,234,0.3)",
                    color: "var(--primary)", fontSize: 10, fontWeight: 700,
                  }}>LIVE</div>
                )}
              </div>
              )}

              {/* 카드 내용 */}
              <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
                {/* 이름 + 설정 버튼 + 태그 */}
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>{card.name}</span>
                  <div style={{ display: "flex", alignItems: "center", gap: 4, flexShrink: 0 }}>
                    {/* 설정 버튼 */}
                    <button
                      onClick={() => setSettingsOpen(isSettingsOpen ? null : card.id)}
                      title="설정"
                      style={{
                        width: 22, height: 22, borderRadius: 5, cursor: "pointer",
                        background: isSettingsOpen ? "rgba(167,139,250,0.15)" : "transparent",
                        border: `1px solid ${isSettingsOpen ? "rgba(167,139,250,0.4)" : "rgba(255,255,255,0.08)"}`,
                        color: isSettingsOpen ? "#A78BFA" : "var(--text-muted)",
                        fontSize: 12, display: "flex", alignItems: "center", justifyContent: "center",
                        transition: "all 0.15s",
                      }}
                    >⚙</button>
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
                {card.testActions && card.testActions.length > 0 && (
                  <div style={{ display: "flex", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                    {card.testActions.map((action) => (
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
          <select value={latin} style={sel}
            onChange={(e) => { setConfig(p => ({ ...p, [latinKey]: e.target.value })); void saveSetting(latinKey, e.target.value); }}>
            {LATIN_FONTS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ fontSize: 10, color: "var(--text-dim)" }}>한글 fallback</span>
          <select value={korean} style={sel}
            onChange={(e) => { setConfig(p => ({ ...p, [koreanKey]: e.target.value })); void saveSetting(koreanKey, e.target.value); }}>
            {KOREAN_FONTS.map(f => <option key={f.value} value={f.value}>{f.label}</option>)}
          </select>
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
