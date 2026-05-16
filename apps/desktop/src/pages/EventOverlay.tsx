// 이벤트 오버레이 갤러리 — 미리보기 + URL 복사 + 테스트
import React, { useState, useEffect, useRef } from "react";

type TikkeWindow = {
  tikke?: {
    overlay?: {
      getStatus: () => Promise<{ running: boolean; httpPort: number }>;
      send: (msg: unknown) => Promise<void>;
    };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (text: string) => Promise<void> };
  };
};

interface OverlayCard {
  id: string;
  name: string;
  description: string;
  path: string;           // /overlay/xxx
  testQuery?: string;     // ?test=true 등
  tags: string[];
  testActions?: TestAction[];
}

interface TestAction {
  label: string;
  color: string;
  send: unknown;
}

const OVERLAYS: OverlayCard[] = [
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
      { label: "불꽃 발사", color: "#FB923C", send: { type: "fireworks", intensity: 5, durationMs: 4000 } },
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
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  // pendingAction: preview 열리는 중일 때 onLoad 후 실행할 액션 저장
  const pendingActionRef = useRef<Record<string, TestAction | null>>({});

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.cloudOverlay?.getUrls().then(setCloudUrls).catch(() => {});
    tikke?.overlay?.getStatus().then((s) => setHttpPort(s.httpPort ?? 18181)).catch(() => {});
  }, []);

  const ID_TO_LABEL: Record<string, string> = {
    "slot-machine": "벌칙머신",
    "chat": "채팅", "gift": "선물", "marquee": "자막 롤",
    "fireworks": "불꽃", "translation": "번역 자막",
    "menu-board": "메뉴판", "timer": "타이머", "video": "영상",
  };

  // OBS 복사용 = 클라우드 URL
  // getUrls()에 없는 항목은 room key로 직접 생성
  function cloudUrl(card: OverlayCard): string {
    const label = ID_TO_LABEL[card.id];
    if (label && cloudUrls[label]) return cloudUrls[label];
    // fallback: 다른 URL에서 room key 추출해 직접 생성
    const anyUrl = Object.values(cloudUrls)[0] ?? "";
    const roomMatch = anyUrl.match(/[?&]room=([^&]+)/);
    if (roomMatch) {
      return `https://tikke-web.pages.dev/overlay/${card.id}.html?room=${roomMatch[1]}`;
    }
    return Object.keys(cloudUrls).length === 0 ? "로딩 중..." : "URL 없음";
  }

  // 미리보기 = 로컬 URL (window.tikke 접근 가능)
  function previewUrl(card: OverlayCard): string {
    const base = `http://localhost:${httpPort}${card.path}`;
    if (card.testQuery) return base + card.testQuery;
    return base;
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

  function sendTest(cardId: string, action: TestAction): void {
    // 항상 WS + 클라우드 릴레이 → TikTok LIVE Studio 오버레이도 동기화
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.overlay?.send(action.send);

    // 앱 내 preview iframe에도 postMessage
    const iframe = iframeRefs.current[cardId];
    if (previewing === cardId && iframe?.contentWindow) {
      iframe.contentWindow.postMessage(action.send, "*");
      return;
    }
    pendingActionRef.current[cardId] = action;
    setPreviewing(cardId);
  }

  const inputStyle: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "4px 8px", color: "var(--text-muted)",
    fontSize: 11, outline: "none", flex: 1, overflow: "hidden",
    textOverflow: "ellipsis", whiteSpace: "nowrap",
  };

  return (
    <div style={{ padding: 24, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 20 }}>
      {/* 헤더 */}
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>이벤트 오버레이</h1>
        <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
          OBS Browser Source에 추가할 클라우드 오버레이 URL을 복사하세요.
        </p>
      </div>

      {/* 카드 그리드 */}
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(340px, 1fr))", gap: 16 }}>
        {OVERLAYS.map((card) => {
          const isPreviewing = previewing === card.id;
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
              {/* 미리보기 영역 */}
              <div style={{
                height: 180,
                background: "rgba(0,0,0,0.6)",
                position: "relative",
                overflow: "hidden",
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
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
                      // 300ms: inline script 초기화 완료 대기
                      if (cw) setTimeout(() => cw.postMessage(pending.send, "*"), 300);
                    }}
                  />
                ) : (
                  <div style={{ display: "flex", flexDirection: "column", alignItems: "center", gap: 8, color: "var(--text-muted)" }}>
                    <span style={{ fontSize: 36 }}>{card.name.split(" ")[0]}</span>
                    <span style={{ fontSize: 12 }}>클릭하여 미리보기</span>
                  </div>
                )}
                {/* 미리보기 배지 */}
                {isPreviewing && (
                  <div style={{
                    position: "absolute", top: 8, right: 8,
                    padding: "2px 8px", borderRadius: 4,
                    background: "rgba(0,242,234,0.15)", border: "1px solid rgba(0,242,234,0.3)",
                    color: "var(--primary)", fontSize: 10, fontWeight: 700,
                  }}>
                    LIVE
                  </div>
                )}
              </div>

              {/* 카드 내용 */}
              <div style={{ padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
                {/* 이름 + 태그 */}
                <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                  <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>{card.name}</span>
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

                {/* 설명 */}
                <p style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5, margin: 0 }}>
                  {card.description}
                </p>

                {/* URL 복사 */}
                <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                  <input readOnly value={cloudUrl(card)} style={inputStyle} />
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
                      >
                        ▷ {action.label}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", paddingBottom: 8 }}>
        카드 클릭 → 미리보기 · URL 복사 → OBS Browser Source에 붙여넣기
      </div>
    </div>
  );
}
