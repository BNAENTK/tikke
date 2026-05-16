// 오버레이 카탈로그 — 앱/웹 공통 데이터 소스
import { CORS_HEADERS } from "../lib/cors";

export interface TestAction {
  label: string;
  color: string;
  send: Record<string, unknown>;
}

export interface OverlayCatalogItem {
  id: string;
  name: string;
  description: string;
  path: string;
  testQuery?: string;
  tags: string[];
  testActions?: TestAction[];
}

const CATALOG: OverlayCatalogItem[] = [
  {
    id: "slot-machine",
    name: "🎰 벌칙머신",
    description: "선물 수신 시 랜덤 벌칙/보상 슬롯 애니메이션. 항목·확률·메시지 설정 가능.",
    path: "/overlay/slot-machine.html",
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
    path: "/overlay/chat.html",
    tags: ["채팅"],
  },
  {
    id: "gift",
    name: "🎁 선물 오버레이",
    description: "선물 수신 시 팝업 알림 표시.",
    path: "/overlay/gift.html",
    tags: ["선물"],
  },
  {
    id: "marquee",
    name: "📜 자막 롤",
    description: "가로 스크롤 자막 텍스트. 공지·이벤트 안내에 활용.",
    path: "/overlay/marquee.html",
    tags: ["텍스트"],
    testActions: [
      { label: "테스트 자막", color: "#00F2EA", send: { type: "marquee", text: "테스트 자막입니다! 🎉", durationMs: 6000 } },
    ],
  },
  {
    id: "fireworks",
    name: "🎆 불꽃 효과",
    description: "구독·선물 등 특별 이벤트 시 불꽃 파티클 연출.",
    path: "/overlay/fireworks.html",
    tags: ["효과"],
    testActions: [
      { label: "불꽃 발사", color: "#FB923C", send: { type: "fireworks", intensity: 5, durationMs: 4000 } },
    ],
  },
  {
    id: "translation",
    name: "🌐 번역 자막",
    description: "STT로 실시간 음성 인식 후 번역 자막 표시.",
    path: "/overlay/translation.html",
    tags: ["번역", "자막"],
  },
  {
    id: "menu-board",
    name: "🎛 메뉴판",
    description: "선물 수신 시 해당 셀 하이라이트되는 인터랙티브 그리드.",
    path: "/overlay/menu-board.html",
    tags: ["선물", "게임"],
  },
  {
    id: "timer",
    name: "⏱ 타이머",
    description: "카운트다운/스톱워치 오버레이.",
    path: "/overlay/timer.html",
    tags: ["유틸"],
  },
];

export function handleOverlayCatalog(): Response {
  return new Response(JSON.stringify(CATALOG), {
    headers: {
      "Content-Type": "application/json",
      ...CORS_HEADERS,
      "Cache-Control": "public, max-age=300",
    },
  });
}
