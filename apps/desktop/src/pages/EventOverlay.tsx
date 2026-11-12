// 이벤트 오버레이 갤러리 — 미리보기 + URL 복사 + 테스트 + 설정
import React, { useState, useEffect, useRef, useCallback } from "react";
import { useLangStore } from "../i18n";
import { LATIN_FONTS, KOREAN_FONTS, buildFontFamily, buildGoogleFontsUrl, FONT_PREVIEW_TEXT, fontPreviewText } from "../config/fonts";
import { FontSelect } from "../components/FontSelect";
import { NumberInput } from "../components/NumberInput";
import { useGiftImageStore } from "../stores/giftImageStore";
import { useLiveStore } from "../stores/liveStore";
import { useTikfinityGiftStore } from "../stores/tikfinityGiftStore";
import { TIKTOK_GIFTS_UNIQUE } from "../data/giftDedup";
import { GiftPicker, type GiftRef } from "../components/GiftPicker";
import { SigRouletteSettings } from "../components/SigRouletteSettings";
import { buildSigSpin } from "../lib/sigRoulette";

type TikkeWindow = {
  tikke?: {
    overlay?: {
      getStatus: () => Promise<{ running: boolean; httpPort: number }>;
      send: (msg: unknown) => Promise<void>;
      reloadAll: () => Promise<void>;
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
    tiktokSessionStatus?: () => Promise<{ valid: boolean; reason?: string }>;
  };
};

interface OverlayVariant {
  id: string;
  label: string;
  path: string;
  testQuery?: string;
  testActions?: TestAction[];
  aspectRatio?: '9:16' | '16:9'; // 미리보기 박스 비율
}

export type OverlayCategory = "gift" | "roulette" | "chat" | "info" | "reaction" | "media" | "redcarpet" | "like" | "levelup";

interface OverlayCard {
  id: string;
  name: string;
  description: string;
  path: string;
  testQuery?: string;
  tags: string[];
  testActions?: TestAction[];
  variants?: OverlayVariant[]; // 복수 변형 지원
  category?: OverlayCategory; // optional — CATEGORY_MAP fallback
}

// 카드 id → 카테고리 매핑 (각 카드의 category prop 미지정 시 사용)
const CATEGORY_MAP: Record<string, OverlayCategory> = {
  "coinjar": "gift",
  "block-stream": "gift",
  "gift": "gift",
  "fireworks": "gift",
  "gift-tornado": "gift",
  "big-spender": "gift",
  "gift-fx": "gift",
  "fan-alert": "gift",
  "level-plaque": "levelup",
  "level-card": "levelup",
  "level-up-bar": "levelup",
  "like-milestone": "like",
  "top-liker": "like",
  "roulette": "roulette",
  "roulette-circular": "roulette",
  "sig-roulette": "roulette",
  "gift-raffle": "roulette",
  "chat": "chat",
  "marquee": "chat",
  "chat-universe": "chat",
  "emoji-rain": "chat",
  "top-gift-ani": "info",
  "dbmeter": "info",
  "goal-bar": "info",
  "welcome-banner": "reaction",
  "red-carpet": "redcarpet",
  "memory-echo": "redcarpet",
  "live-pet": "gift",
  "light-stick": "reaction",
  "cam-frame": "reaction",
  "video": "media",
  "song-request": "media",
  "anchor-badge": "info",
  "interaction-carousel": "gift",
  "giphy": "media",
};
function getCategory(card: OverlayCard): OverlayCategory | null {
  return card.category ?? CATEGORY_MAP[card.id] ?? null;
}

// 메인 브라우저 게임 섹션 — 오버레이 카드가 아니라 호스트 패널 페이지로 이동
type GamePage = "semantle" | "choseong" | "drawquiz" | "fruitbox" | "minigame-apple" | "minigame-tiles" | "giphybrowser" | "menuboard" | "timer";
// 상세 카드 대신 전용 설정 페이지로 이동하는 오버레이 (GIF 브라우저 / 메뉴판 설정 / 타이머)
const PAGE_LINKS: Record<string, GamePage> = {
  "giphy": "giphybrowser",
  "menu-board": "menuboard",
  "timer": "timer",
};
const GAME_PAGES: { page: GamePage; name: string; desc: string }[] = [
  { page: "semantle", name: "🔤 시맨틀 게임", desc: "시청자가 채팅으로 단어를 추측 — 정답에 가까울수록 유사도가 올라가는 단어 맞히기. 실시간 리더보드 + 오버레이." },
  { page: "choseong", name: "🅲 초성퀴즈", desc: "초성만 보고 시청자가 채팅으로 정답 맞히기. 정답/스킵 후 자동으로 다음 문제 출제." },
  { page: "drawquiz", name: "🎨 그림 퀴즈", desc: "호스트가 그림을 그리면 시청자가 채팅으로 제시어를 맞히는 캐치마인드. 실시간 드로잉 오버레이." },
  { page: "fruitbox", name: "🍎 사과게임", desc: "17×10 사과판에서 시청자가 채팅 좌표(예: A1 C3)로 합 10을 묶어 제거. 선물을 보내면 제한시간이 늘어난다." },
  { page: "minigame-apple", name: "🍏 사과게임 (멀티)", desc: "tikke 앱 사용자끼리 방코드로 모여 같은 보드를 겨루는 대전. 참가자 점수 레이스가 오버레이로 송출된다." },
  { page: "minigame-tiles", name: "🧩 컬러 매치 (멀티)", desc: "빈 칸을 눌러 상하좌우 첫 타일 중 같은 색 2개 이상을 지우는 대전. 방코드로 모여 같은 보드를 겨룬다." },
];

// 메인 브라우저 카테고리 섹션 (표시 순서)
const BROWSE_SECTIONS: { key: OverlayCategory | "etc"; title: string }[] = [
  { key: "gift",      title: "🎁 선물 연동" },
  { key: "roulette",  title: "🎰 룰렛 / 뽑기" },
  { key: "like",      title: "❤️ 좋아요 / 랭킹" },
  { key: "chat",      title: "💬 채팅 / 자막" },
  { key: "info",      title: "🎯 목표 / 정보" },
  { key: "reaction",  title: "✨ 시청자 반응" },
  { key: "levelup",   title: "🏅 레벨업" },
  { key: "redcarpet", title: "🎬 단골 / 레드카펫" },
  { key: "media",     title: "🎞 미디어" },
  { key: "etc",       title: "📦 기타" },
];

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
  { id: "r1", name: "당첨 1", bgColor: "", textColor: "", weight: 20, trigger: "" },
  { id: "r2", name: "당첨 2", bgColor: "", textColor: "", weight: 20, trigger: "" },
  { id: "r3", name: "당첨 3", bgColor: "", textColor: "", weight: 20, trigger: "" },
  { id: "r4", name: "꽝",     bgColor: "", textColor: "", weight: 20, trigger: "" },
  { id: "r5", name: "한번 더", bgColor: "", textColor: "", weight: 20, trigger: "" },
];

// 미리보기 없이 카드만 표시할 오버레이
const NO_PREVIEW = new Set(["chat", "translation", "menu-board", "timer"]);

// Live Studio 권장 브라우저 소스 크기
const RECOMMENDED_SIZE: Record<string, string> = {
  "song-request": "660 × 120",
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
  "sig-roulette":   "1200 × 800",
  "coinjar":         "1920 × 1080",
  "coinjar-bounce":  "1920 × 1080",
  "coinjar-neon":    "1920 × 1080",
  "coinjar-loop":    "1920 × 1080",
  "coinjar-explode": "1920 × 1080",
  "coinjar-tube":    "1920 × 1080",
  "coinjar-funnel":      "1920 × 1080",
  "block-stream":        "1080 × 1920",
  "goal-bar":            "1280 × 100",
  "goal-bar-circular":   "400 × 400",
  "big-spender":         "1080 × 1920",
  "big-spender-wide":    "1920 × 1080",
  "fan-alert":           "800 × 600",
  "level-plaque":        "800 × 600",
  "level-card":          "600 × 600",
  "level-up-bar":        "900 × 300",
  "like-milestone":      "1920 × 1080",
  "top-liker":           "420 × 480",
  "welcome-banner":      "440 × 480",
  "red-carpet":          "1280 × 720",
  "memory-echo":         "440 × 320",
  "live-pet":            "320 × 320",
  "chat-universe":       "1920 × 1080",
  "gift-tornado":        "1920 × 1080",
  "cam-frame":           "1080 × 1920",
  "cam-frame-wide":      "1920 × 1080",
  "emoji-rain":          "1920 × 1080",
  "light-stick":         "1080 × 1920",
  "light-stick-wide":    "1920 × 1080",
  "gift-raffle":         "400 × 540",
  "gift-fx":             "1920 × 1080",
  "anchor-badge":        "400 × 240",
  "interaction-carousel": "1920 × 280",
  "giphy":               "1920 × 1080",
};

const OVERLAYS: OverlayCard[] = [
  {
    id: "song-request",
    name: "🎵 유튜브 신청곡",
    description: "시청자가 채팅으로 신청한 곡을 유튜브에서 찾아 대기열에 담고 순서대로 재생합니다. 곡이 끝나면 다음 곡이 이어집니다. 설정은 사이드바 → 사운드 → 유튜브 신청곡.",
    path: "/overlay/song-request",
    tags: ["사운드", "시청자 참여"],
    // 실제 재생은 유튜브 플레이어가 한다. 시험 버튼은 영상 없이 카드 표시만 확인한다
    // (가짜 videoId 를 넣으면 유튜브가 오류를 내고 곡을 건너뛴 것으로 보고해 버린다).
    testActions: [
      { label: "샘플 곡 표시", color: "#FF0050", send: { type: "song-request", payload: { current: { title: "아이유 - 밤편지", requestedBy: "시청자1" }, queue: [], playing: true } } },
      { label: "대기 3곡", color: "#A78BFA", send: { type: "song-request", payload: { current: { title: "뉴진스 - Ditto" , requestedBy: "시청자2" }, queue: [{}, {}, {}], playing: true } } },
      { label: "비우기", color: "#64748B", send: { type: "song-request", payload: { current: null, queue: [], playing: false } } },
    ],
  },
  {
    id: "live-pet",
    name: "🥚 진화 펫",
    description: "라이브 컴패니언. 시작=알 → 시간+다이아 누적에 따라 진화 (부화→새끼→성체→신화). SVG 자가 진화. 라이브 끝나면 최종 모습이 라이브의 결과.",
    path: "/overlay/live-pet",
    testQuery: "?scale=0.6&test=1",
    tags: ["이벤트", "누적"],
    testActions: [
      { label: "🎲 새 펫 뽑기", color: "#A78BFA", send: { type: "live-pet", action: "reseed" } },
      { label: "먹이주기 🍖", color: "#22C55E", send: { type: "live-pet", action: "feed", value: 25 } },
      { label: "간식 폭식 🍗", color: "#F97316", send: { type: "live-pet", action: "feed", value: 120 } },
      { label: "칭찬 채팅 💬", color: "#3B82F6", send: { type: "chat", text: "귀여워 ㅋㅋ" } },
      { label: "점프 시켜 🐾", color: "#8B5CF6", send: { type: "chat", text: "점프해" } },
      { label: "심심하게 두기 💤", color: "#64748B", send: { type: "chat", text: "..." } },
      { label: "리셋 (알)", color: "#94A3B8", send: { type: "live-pet", action: "reset" } },
      { label: "+다이아 500", color: "#FFD200", send: { type: "live-pet", action: "addDiamond", value: 500 } },
      { label: "+다이아 2000", color: "#FF0050", send: { type: "live-pet", action: "addDiamond", value: 2000 } },
      { label: "◀ 이전 단계", color: "#6B7280", send: { type: "live-pet", action: "devolve" } },
      { label: "다음 단계로 ▶", color: "#00F2EA", send: { type: "live-pet", action: "evolve" } },
    ],
  },
  {
    id: "interaction-carousel",
    name: "🎠 상호작용 슬라이더",
    description: "선택한 선물 이미지 + 직접 쓴 텍스트 카드가 흐르는 안내 슬라이더. \"이 선물 쏘면 이렇게 해줄게\" 메뉴판.\n설정에서 선물 선택, 카드 텍스트, 스크롤 방향(가로 왼쪽/오른쪽/왕복, 세로 위/아래), 속도, 폰트 변경 가능.",
    path: "/overlay/interaction-carousel",
    testQuery: "?scale=0.45&test=1&demo=1",
    tags: ["선물", "정보"],
    testActions: [
      { label: "샘플 카드 표시", color: "#00F2EA", send: { type: "interaction_carousel_sync", payload: { direction: "left", speed: 60, fontSize: 14, items: [
        { giftId: 5655, name: "장미", imageUrl: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.webp", text: "장미 = 감사 인사 💕" },
      ] } } },
    ],
  },
  {
    id: "fan-alert",
    name: "💜 판추 배너",
    description: "큰 선물·슈퍼팬 구독·멤버 레벨업 시 보라핑크 그라데이션 알림이 좌하단에 쌓이는 피드. TikTok 라이브 채팅 알림 스타일.\n다이아 임계값(기본 1000) 이상 선물 + 지정 선물에 반응. 가로 최대 3열, 가득 차면 자동 축소.",
    path: "/overlay/fan-alert",
    testQuery: "?scale=0.4&test=1",
    tags: ["선물", "이벤트"],
    testActions: [
      { label: "선물 알림", color: "#FF0050", send: { type: "gift", user: { nickname: "테스터" }, giftName: "고래 다이빙", diamondCount: 1500, repeatCount: 1, giftPictureUrl: "" } },
      { label: "슈퍼팬", color: "#A855F7", send: { type: "subscribe", user: { nickname: "슈퍼팬님" } } },
      { label: "레벨업", color: "#EC4899", send: { type: "fan_levelup", nickname: "테스터", level: 48 } },
      { label: "후원레벨업", color: "#F472B6", send: { type: "sub_levelup", nickname: "테스터", level: 12 } },
      { label: "모두 지우기", color: "#94A3B8", send: { type: "fan_alert_clear" } },
    ],
  },
  {
    id: "level-plaque",
    name: "🏅 레벨업 상패",
    description: "등록한 시청자의 크리스탈 트로피 상패를 상시 전시. 골드 월계관 + 대형 레벨 숫자 + TikTok LIVE 로고 + 닉네임 + 감사 명판. 시간 제한 없이 계속 표시.\n슬롯 5개 — 상패 하나당 개별 URL(TTLS에 각각 배치). 아래에서 슬롯별 닉네임·레벨·테마 등록, 변경 즉시 반영.",
    path: "/overlay/level-plaque",
    testQuery: "?scale=0.4&test=1",
    tags: ["레벨업", "이벤트"],
    testActions: [],
  },
  {
    id: "level-card",
    name: "🎴 레벨업 상패 (카드)",
    description: "등록한 시청자의 상패 카드를 상시 전시. TikTok LIVE 헤더 + 멤버십 하트 + 레벨 + 닉네임. 시간 제한 없이 계속 표시.\n슬롯 5개 — 상패 하나당 개별 URL(TTLS에 각각 배치). 아래에서 슬롯별 닉네임·레벨·테마 등록, 변경 즉시 반영. 레벨 40↑ 자동 레드젬.",
    path: "/overlay/level-card",
    testQuery: "?scale=0.5&test=1",
    tags: ["레벨업", "이벤트"],
    testActions: [],
  },
  {
    id: "level-up-bar",
    name: "⬆️ 레벨업 표시",
    description: "등록한 시청자의 레벨업 표시 바를 상시 전시. 가로 오렌지 알약 「{닉네임}님이 멤버 레벨 N에 도달함」 + 멤버십 하트.\n슬롯 5개 — 표시 하나당 개별 URL(TTLS에 각각 배치). 아래에서 슬롯별 닉네임·레벨 등록, 변경 즉시 반영.",
    path: "/overlay/level-up-bar",
    testQuery: "?scale=0.6&test=1",
    tags: ["레벨업", "이벤트"],
    testActions: [],
  },
  {
    id: "like-milestone",
    name: "❤️ 좋아요 마일스톤",
    description: "한 시청자의 누적 좋아요가 3,000개(기본)를 넘을 때마다 닉네임 + 누적 개수가 화면 중앙에 화려하게 등장. 하트 폭발 + 충격파. 3K마다 반복(3,000 / 6,000 / 9,000…).\nURL에 ?step=숫자로 간격 조정, ?duration=ms로 표시 시간 조정.",
    path: "/overlay/like-milestone",
    testQuery: "?scale=0.4&test=1",
    tags: ["좋아요", "이벤트"],
    testActions: [
      { label: "테스터 +3K (반복)", color: "#FF0050", send: { type: "like", user: { uniqueId: "tester", nickname: "테스터" }, likeCount: 3000 } },
      { label: "열혈팬 +3.5K", color: "#EC4899", send: { type: "like", user: { uniqueId: "fan2", nickname: "열혈팬" }, likeCount: 3500 } },
      { label: "누적 리셋", color: "#94A3B8", send: { type: "like_milestone_reset" } },
    ],
  },
  {
    id: "top-liker",
    name: "🏆 톱 라이커",
    description: "좋아요를 가장 많이 누른 시청자 TOP 5(기본) 실시간 랭킹 리스트. 1~3위 메달 + 아바타 + 누적 좋아요, 순위 변동 시 부드러운 재정렬.\nURL에 ?count=숫자(1~10)로 표시 인원, ?title=문구로 헤더 변경(?title=0 숨김).",
    path: "/overlay/top-liker",
    testQuery: "?scale=0.55&test=1",
    tags: ["좋아요", "랭킹"],
    testActions: [
      { label: "하트왕 +200", color: "#FF0050", send: { type: "like", user: { uniqueId: "t1", nickname: "하트왕" }, likeCount: 200 } },
      { label: "열혈팬 +150", color: "#EC4899", send: { type: "like", user: { uniqueId: "t3", nickname: "열혈팬" }, likeCount: 150 } },
      { label: "뉴페이스 +300 (역전)", color: "#00F2EA", send: { type: "like", user: { uniqueId: "t6", nickname: "뉴페이스" }, likeCount: 300 } },
      { label: "랭킹 리셋", color: "#94A3B8", send: { type: "top_liker_reset" } },
    ],
  },
  {
    id: "giphy",
    name: "🎞 GIF 표시",
    description: "GIF 브라우저에서 검색해 고른 GIF를 화면 중앙에 고정 표시. 지울 때까지 유지된다.\n검색·트리거는 좌측 \"GIF 브라우저\" 메뉴에서.",
    path: "/overlay/giphy",
    testQuery: "?scale=0.4&test=1",
    tags: ["미디어", "반응"],
    category: "media",
    testActions: [
      { label: "샘플 GIF 표시", color: "#00F2EA", send: { type: "giphy-show", gif: { url: "https://media.giphy.com/media/3oEjI6SIIHBdRxXI40/giphy.gif" } } },
      { label: "지우기", color: "#FF0050", send: { type: "giphy-clear" } },
    ],
  },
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
  {
    id: "block-stream",
    name: "🧱 블록 스트림",
    description: "선물 이미지가 세로 벽에 물리로 쌓이고, 지정한 폭탄 선물이 오면 벽이 %만큼 무너집니다. 세로 1080×1920.",
    path: "/overlay/block-stream",
    testQuery: "?scale=0.34&test=1",
    tags: ["선물", "효과"],
    testActions: [
      { label: "Rose ×14 투척", color: "#00F2EA", send: { type: "gift", giftPictureUrl: "https://p19-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.png", diamondCount: 1, repeatCount: 14, giftName: "Rose", user: { nickname: "테스터" } } },
      { label: "💥 폭탄 -50%", color: "#FF5050", send: { type: "block-stream-bomb", pct: 0.5 } },
      { label: "초기화", color: "#94A3B8", send: { type: "reset" } },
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
    id: "sig-roulette",
    name: "💫 시그니처 룰렛",
    description: "등록한 시그니처 배너가 원을 그리며 겹쳐 돌다가, 선물이 오면 휘리릭 돌아 하나가 당첨되고 그 시그니처의 음원이 재생됩니다.",
    path: "/overlay/sig-roulette",
    testQuery: "",
    tags: ["게임", "인터랙티브", "사운드"],
    testActions: [
      { label: "스핀", color: "#FF0050", send: { type: "sig-roulette" } },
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
      { label: "스핀", color: "#00F2EA", send: { type: "roulette-circular" } },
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
    description: "실시간 채팅 메시지를 TikTok LIVE Studio 화면에 표시.",
    path: "/overlay/chat",
    tags: ["채팅"],
    testActions: [
      { label: "채팅 전송", color: "#00F2EA", send: { type: "chat", payload: { user: { nickname: "테스터", uniqueId: "tester" }, message: "안녕하세요! 테스트 채팅입니다 💬", type: "chat", id: "tc1", timestamp: 1000000 } } },
    ],
  },
  {
    id: "chat-universe",
    name: "🌌 채팅 우주",
    description: "채팅 메시지가 우주 공간의 행성/별로 떠다님. 닉네임별 고유 색상, 메시지 길이 비례 크기, 글로우 + 드리프트 애니메이션. 차별화된 비주얼.",
    path: "/overlay/chat-universe",
    testQuery: "?scale=0.35&test=1",
    tags: ["채팅", "효과"],
    testActions: [
      { label: "단일 채팅", color: "#A78BFA", send: { type: "chat", user: { nickname: "테스터", uniqueId: "tester" }, message: "오늘 라이브 진짜 재밌네요 ✨" } },
      { label: "랜덤 발사", color: "#00F2EA", send: { type: "chat", user: { nickname: "랜덤" + Math.floor(Math.random() * 999), uniqueId: "rnd_" + Math.random() }, message: "와 진짜 대박" } },
    ],
  },
  // 번역 자막은 별도 페이지(TranslationOverlay) 사용 — 이벤트 오버레이 목록에서 제외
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
  {
    id: "goal-bar",
    name: "🎯 목표 달성 바",
    description: "다이아/팔로워/좋아요 목표 진행률 게이지. 일자/원형 두 가지 변형. 자동 누적.",
    path: "/overlay/goal-bar",
    testQuery: "?scale=0.4&target=1000&metric=diamonds",
    tags: ["효과", "유틸"],
    testActions: [
      { label: "+ 100 다이아", color: "#00F2EA", send: { type: "goal_add", value: 100 } },
      { label: "리셋", color: "#94A3B8", send: { type: "goal_reset" } },
    ],
    variants: [
      { id: "goal-bar",          label: "📊 일자 게이지", path: "/overlay/goal-bar",                 testQuery: "?scale=0.4&target=1000&metric=diamonds",            testActions: [{ label: "+100", color: "#00F2EA", send: { type: "goal_add", value: 100 } }, { label: "리셋", color: "#94A3B8", send: { type: "goal_reset" } }] },
      { id: "goal-bar-circular", label: "⭕ 원형 게이지", path: "/overlay/goal-bar",                 testQuery: "?scale=0.5&target=1000&metric=diamonds&mode=circular", testActions: [{ label: "+100", color: "#00F2EA", send: { type: "goal_add", value: 100 } }, { label: "리셋", color: "#94A3B8", send: { type: "goal_reset" } }] },
    ],
  },
  {
    id: "anchor-badge",
    name: "🏅 앵커 리그 배지",
    description: "리그 팝 배지 — 라운드 남은시간 + 티어/조각 젬 + 유지·조각 갭을 실시간 표시. 선물 다이아 실시간 반영, 1분마다 자동 갱신.",
    path: "/overlay/anchor-badge",
    testQuery: "?demo=1",
    tags: ["정보"],
    testActions: [],
  },
  {
    id: "big-spender",
    name: "💥 빅 스펜더 풀스크린",
    description: "N 다이아 이상 후원 시 화면 전체 폭발 연출. 닉네임 + 선물 + 다이아 강조.\n※ 9:16/16:9 비율은 앱 미리보기 전용.\nLive Studio에서는 링크 추가 후 [화면에 맞추기 → 늘리기]로 조절.",
    path: "/overlay/big-spender",
    testQuery: "?scale=0.18&threshold=1000",
    tags: ["선물", "효과"],
    testActions: [
      { label: "테스트 발사", color: "#FF0050", send: { type: "big_spender", payload: { nickname: "테스터", giftName: "왕관", diamonds: 1500, giftImageUrl: "" } } },
    ],
    variants: [
      { id: "big-spender",      label: "📱 9:16 세로", path: "/overlay/big-spender", aspectRatio: "9:16", testQuery: "?scale=0.15&threshold=1000", testActions: [{ label: "테스트 발사", color: "#FF0050", send: { type: "big_spender", payload: { nickname: "테스터", giftName: "왕관", diamonds: 1500, giftImageUrl: "" } } }] },
      { id: "big-spender-wide", label: "🖥 16:9 가로",  path: "/overlay/big-spender", aspectRatio: "16:9", testQuery: "?scale=0.2&threshold=1000",  testActions: [{ label: "테스트 발사", color: "#FF0050", send: { type: "big_spender", payload: { nickname: "테스터", giftName: "왕관", diamonds: 1500, giftImageUrl: "" } } }] },
    ],
  },
  {
    id: "gift-fx",
    name: "🎁 선물 이펙트 (애니 + 풀스크린)",
    description: "선물 받으면 실제 선물 이미지(애니 webp) 카드로 표시. 작은 선물은 코너 큐로 동시 재생, 임계치 이상 고가 선물은 화면 전체 takeover + 컨페티.\n파라미터: threshold(다이아 임계치), maxParallel(동시 재생 수), size(작은 카드 크기), pos(tl/tr/bl/br).",
    path: "/overlay/gift-fx",
    testQuery: "?scale=0.3&threshold=500&size=140&pos=br",
    tags: ["선물", "효과"],
    testActions: [
      { label: "장미 1💎", color: "#34D399", send: { type: "gift", user: { nickname: "테스터A" }, giftName: "장미", repeatCount: 1, diamondCount: 1, giftPictureUrl: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.webp" } },
      { label: "하트 콤보×10", color: "#3b82f6", send: { type: "gift", user: { nickname: "테스터B" }, giftName: "하트", repeatCount: 10, diamondCount: 5, giftPictureUrl: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/dd300fd35a757d751301fba862a258f1~tplv-obj.webp" } },
      { label: "Hand Heart 100💎 (REAL zip)", color: "#FF0050", send: { type: "gift", user: { nickname: "큰손" }, giftName: "Hand Heart", repeatCount: 1, diamondCount: 100, giftId: 5660, giftPictureUrl: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/6cd022271dc4669d182cad856384870f~tplv-obj.webp", giftEffectZipUrl: "https://sf16-webcast.tiktokcdn.com/obj/maliva/webcast-va/resource/3978520df55e873c09ad6fd1c9856975.zip", giftEffectId: "9669" } },
      { label: "Gem Gun 500💎 (REAL 480p zip)", color: "#FF8800", send: { type: "gift", user: { nickname: "큰손2" }, giftName: "Gem Gun", repeatCount: 1, diamondCount: 500, giftId: 7122, giftPictureUrl: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/dd06007ade737f1001977590b11d3f61~tplv-obj.webp", giftEffectZipUrl: "https://sf16-webcast.tiktokcdn.com/obj/maliva/webcast-va/resource/85ead573b96462e4246d4ee0bd60c781.zip", giftEffectId: "7877" } },
      { label: "가짜 1000💎 (zip 없음)", color: "#A855F7", send: { type: "gift", user: { nickname: "가짜큰손" }, giftName: "왕관", repeatCount: 1, diamondCount: 1000, giftPictureUrl: "" } },
    ],
  },
  {
    id: "welcome-banner",
    name: "🌟 시청자 환영 배너",
    description: "시청자 입장 시 우측 슬라이드인 환영 카드. 닉네임 + 프로필.",
    path: "/overlay/welcome-banner",
    testQuery: "?scale=0.5",
    tags: ["이벤트"],
    testActions: [
      { label: "테스트 입장", color: "#00F2EA", send: { type: "welcome", user: { uniqueId: "tester", nickname: "테스트 시청자", profilePictureUrl: "" } } },
    ],
  },
  {
    id: "red-carpet",
    name: "🎬 레드카펫",
    description: "단골/VIP/레전드 시청자 입장 시 영화제 카펫 컨셉 풀스크린 카드. 누적 다이아·방문 횟수·태그 표시. tier 별 차등 (단골/VIP/레전드).",
    path: "/overlay/red-carpet",
    testQuery: "?scale=0.42&test=1",
    tags: ["이벤트", "CRM"],
    testActions: [
      { label: "단골", color: "#c0c0d2", send: { type: "red-carpet", payload: { uniqueId: "t-regular", nickname: "단골님", profilePicUrl: "", tier: "regular", totalDiamond: 240, visitCount: 5, giftCount: 3, tags: ["친구"] } } },
      { label: "VIP", color: "#FFD700", send: { type: "red-carpet", payload: { uniqueId: "t-vip", nickname: "VIP님", profilePicUrl: "", tier: "vip", totalDiamond: 2480, visitCount: 18, giftCount: 22, tags: ["자주옴"] } } },
      { label: "레전드", color: "#FF0050", send: { type: "red-carpet", payload: { uniqueId: "t-legend", nickname: "레전드님", profilePicUrl: "", tier: "legend", totalDiamond: 24800, visitCount: 67, giftCount: 89, tags: ["최고", "감사"] } } },
    ],
  },
  {
    id: "memory-echo",
    name: "💭 단골 환생 알림",
    description: "N일 만에 돌아온 단골 시청자 입장 시 마지막 채팅·선물 회상 폴라로이드 카드. CRM + 이벤트 로그 결합. 시청자 정체성 인지 → 단골 유지율 ↑.",
    path: "/overlay/memory-echo",
    testQuery: "?scale=0.5&test=1",
    tags: ["이벤트", "CRM"],
    testActions: [
      { label: "5일 만에 단골", color: "#c0c0d2", send: { type: "memory-echo", payload: { uniqueId: "t-r5", nickname: "단골님", profilePicUrl: "", tier: "regular", totalDiamond: 240, visitCount: 5, giftCount: 3, daysGap: 5, lastChat: "오늘 라이브 너무 좋아요 ✨" } } },
      { label: "2주 만에 VIP", color: "#FFD700", send: { type: "memory-echo", payload: { uniqueId: "t-v14", nickname: "VIP님", profilePicUrl: "", tier: "vip", totalDiamond: 2480, visitCount: 18, giftCount: 22, daysGap: 14, lastGift: "장미" } } },
      { label: "한달+ 만에 레전드", color: "#FF0050", send: { type: "memory-echo", payload: { uniqueId: "t-l45", nickname: "레전드님", profilePicUrl: "", tier: "legend", totalDiamond: 24800, visitCount: 67, giftCount: 89, daysGap: 45, lastChat: "다음주에 봐요!" } } },
    ],
  },
  {
    id: "gift-tornado",
    name: "🌪️ 선물 회오리",
    description: "선물 수신 시 화면 중앙으로 빨려드는 회오리 효과. 다이아 강도 비례 파티클.",
    path: "/overlay/gift-tornado",
    testQuery: "?scale=0.4",
    tags: ["선물", "효과"],
    testActions: [
      { label: "회오리 발사", color: "#A78BFA", send: { type: "tornado", payload: { giftImageUrl: "", diamonds: 50, repeat: 1 } } },
    ],
  },
  {
    id: "cam-frame",
    name: "📺 카메라 프레임",
    description: "화면 가장자리 네온 테두리. 선물·좋아요 강도에 따라 글로우 강해짐.",
    path: "/overlay/cam-frame",
    testQuery: "?scale=0.18",
    tags: ["효과"],
    testActions: [
      { label: "boost", color: "#00F2EA", send: { type: "cam_boost", durationMs: 1500 } },
    ],
    variants: [
      { id: "cam-frame",      label: "📱 9:16 세로", path: "/overlay/cam-frame", aspectRatio: "9:16", testQuery: "?scale=0.15", testActions: [{ label: "boost", color: "#00F2EA", send: { type: "cam_boost", durationMs: 1500 } }] },
      { id: "cam-frame-wide", label: "🖥 16:9 가로",  path: "/overlay/cam-frame", aspectRatio: "16:9", testQuery: "?scale=0.2",  testActions: [{ label: "boost", color: "#00F2EA", send: { type: "cam_boost", durationMs: 1500 } }] },
    ],
  },
  {
    id: "emoji-rain",
    name: "💧 이모지 비",
    description: "채팅 이모지를 화면 위에서 비처럼 떨어뜨림. 선물/emote 이벤트도 트리거.",
    path: "/overlay/emoji-rain",
    testQuery: "?scale=0.35",
    tags: ["채팅", "효과"],
    testActions: [
      { label: "이모지 비", color: "#FB923C", send: { type: "emoji_rain", emoji: "❤️" } },
    ],
  },
  {
    id: "light-stick",
    name: "✨ 응원봉 라이트",
    description: "좋아요 시 화면 가장자리 빛 점멸 + 별 파티클. 콘서트 분위기.",
    path: "/overlay/light-stick",
    testQuery: "?scale=0.18",
    tags: ["채팅", "효과"],
    testActions: [
      { label: "light flash", color: "#FFD700", send: { type: "light_stick" } },
    ],
    variants: [
      { id: "light-stick",      label: "📱 9:16 세로", path: "/overlay/light-stick", aspectRatio: "9:16", testQuery: "?scale=0.15", testActions: [{ label: "light flash", color: "#FFD700", send: { type: "light_stick" } }] },
      { id: "light-stick-wide", label: "🖥 16:9 가로",  path: "/overlay/light-stick", aspectRatio: "16:9", testQuery: "?scale=0.2",  testActions: [{ label: "light flash", color: "#FFD700", send: { type: "light_stick" } }] },
    ],
  },
  {
    id: "gift-raffle",
    name: "🎰 선물 추첨 박스",
    description: "최소 다이아 이상 선물 보낸 시청자 자동 모집 + 추첨. 당첨자 강조 + 참여 인원 표시.",
    path: "/overlay/gift-raffle",
    testQuery: "?scale=0.5&minDiamond=10",
    tags: ["게임", "인터랙티브"],
    testActions: [
      { label: "추첨 시작", color: "#00F2EA", send: { type: "raffle_spin", duration: 3500 } },
      { label: "초기화", color: "#94A3B8", send: { type: "raffle_clear" } },
    ],
  },
];

const TAG_COLOR: Record<string, string> = {
  선물: "#FF0050", 채팅: "#00F2EA", 게임: "#A78BFA",
  효과: "#FB923C", 텍스트: "#60A5FA", 번역: "#34D399",
  자막: "#34D399", 인터랙티브: "#FBBF24", 유틸: "#94A3B8",
};

// 팬 알림 트리거 선물 목록 파싱 — config는 GiftRef[] JSON 문자열로 저장
function parseFanGifts(v: unknown): GiftRef[] {
  if (Array.isArray(v)) return v as GiftRef[];
  try { const a = JSON.parse(String(v ?? "[]")); return Array.isArray(a) ? a : []; } catch { return []; }
}

// 레벨업 상패 인스턴스 — {kind}Insts 설정 키에 JSON 배열 저장. 인스턴스당 상패 1개, 각자 URL(?inst=id). 동적 추가.
// barKind/auto 는 레벨업 표시(bar) 전용 — 팀멤버/선물 후원자 구분과 자동 인식.
interface PlaqueInst { id: string; nickname: string; level: number; theme?: string; heart?: string; levelColor?: string; barKind?: string; auto?: boolean; textScale?: number }
function parsePlaqueInsts(v: unknown): PlaqueInst[] {
  try { const a = Array.isArray(v) ? v : JSON.parse(String(v ?? "[]"));
    return Array.isArray(a) ? a.filter((x) => x && typeof x.id === "string").map((x) => ({
      id: String(x.id), nickname: String(x.nickname ?? "").slice(0, 40), level: Math.max(0, Math.floor(Number(x.level) || 0)),
      theme: typeof x.theme === "string" ? x.theme : undefined, heart: typeof x.heart === "string" ? x.heart : undefined,
      levelColor: typeof x.levelColor === "string" ? x.levelColor : undefined,
      barKind: x.barKind === "sponsor" ? "sponsor" : undefined,
      auto: x.auto === true ? true : undefined,
      // 카드/상패 안 글자 크기 배율. 없으면 1(기존 등록분은 그대로 보인다).
      textScale: Number.isFinite(Number(x.textScale)) && Number(x.textScale) > 0
        ? Math.min(2.5, Math.max(0.5, Number(x.textScale))) : undefined,
    })) : [];
  } catch { return []; }
}
function newPlaqueId(): string { return "i" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }

// 상호작용 슬라이더 데이터 — interactionCarouselData 설정 키에 JSON으로 저장 (= sync payload 그대로)
interface CarouselItem { giftId: number; name: string; imageUrl: string; text: string }
interface CarouselData {
  items: CarouselItem[];
  direction: "left" | "right" | "pingpong" | "up" | "down";
  speed: number;
  fontLatin: string;
  fontKorean: string;
  fontSize: number;
  textColor: string;
}
// 기본 카드 = 장미 1개 (설정 저장 전 초기 상태)
const DEFAULT_CAROUSEL_DATA: CarouselData = {
  items: [{ giftId: 5655, name: "장미", imageUrl: "https://p16-webcast.tiktokcdn.com/img/maliva/webcast-va/eba3a9bb85c33e017f3648eaf88d7189~tplv-obj.webp", text: "장미" }],
  direction: "left", speed: 60, fontLatin: "", fontKorean: "", fontSize: 14, textColor: "#ffffff",
};
function parseCarouselData(v: unknown): CarouselData {
  try {
    const o = JSON.parse(String(v ?? ""));
    if (!o || typeof o !== "object") return { ...DEFAULT_CAROUSEL_DATA };
    // 구버전(사운드 룰 자동 연동) 데이터는 direction 필드가 없음 — 버리고 기본값(장미 1개)으로
    if (!o.direction) return { ...DEFAULT_CAROUSEL_DATA };
    return { ...DEFAULT_CAROUSEL_DATA, ...o, items: Array.isArray(o.items) ? o.items : [] };
  } catch { return { ...DEFAULT_CAROUSEL_DATA }; }
}


export function EventOverlay({ category, onNavigatePage }: { category?: OverlayCategory; onNavigatePage?: (page: GamePage) => void } = {}): React.ReactElement {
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
  const [reloading, setReloading] = useState(false);
  // 메인 페이지 브라우저 모드 — 선택된 오버레이(상세) + 검색어
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [browseQuery, setBrowseQuery] = useState("");
  const sectionRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const iframeRefs = useRef<Record<string, HTMLIFrameElement | null>>({});
  const pendingActionRef = useRef<Record<string, TestAction | null>>({});
  const [activeRuleOverlayTypes, setActiveRuleOverlayTypes] = useState<Set<string>>(new Set());
  type CachedGiftAsset = { giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number };
  const [cachedGiftAssets, setCachedGiftAssets] = useState<CachedGiftAsset[]>([]);
  const [pickedGiftId, setPickedGiftId] = useState<number | null>(null);
  const refreshGiftAssets = useCallback(async () => {
    const tikke = (window as unknown as { tikke?: { gifts?: { listCachedAssets: () => Promise<CachedGiftAsset[]> } } }).tikke;
    const list = await tikke?.gifts?.listCachedAssets() ?? [];
    setCachedGiftAssets(list);
  }, []);
  useEffect(() => { void refreshGiftAssets(); }, [refreshGiftAssets]);
  const [bigSpenderPreviewGiftId, setBigSpenderPreviewGiftId] = useState<number | null>(null);
  const tikfinityGifts = useTikfinityGiftStore((s) => s.gifts);
  const runtimeImages = useGiftImageStore((s) => s.images);
  const bigSpenderGifts = React.useMemo(() => {
    const tikfinityMap = new Map(tikfinityGifts.map((g) => [g.id, g]));
    const base: { id: number; name: string; diamondCount: number; imageUrl: string }[] = TIKTOK_GIFTS_UNIQUE.map((g) => {
      const tf = tikfinityMap.get(g.id);
      return tf ? { id: g.id, name: tf.name, diamondCount: tf.diamondCount, imageUrl: tf.imageUrl }
                : { id: g.id, name: g.name, diamondCount: g.diamondCount, imageUrl: g.image };
    });
    const baseIds = new Set(base.map((g) => g.id));
    for (const tf of tikfinityGifts) {
      if (!baseIds.has(tf.id)) base.push({ id: tf.id, name: tf.name, diamondCount: tf.diamondCount, imageUrl: tf.imageUrl });
    }
    for (const [id, image] of runtimeImages.entries()) {
      const found = base.find((g) => g.id === id);
      if (found) found.imageUrl = image;
      else base.push({ id, name: `Gift ${id}`, diamondCount: 0, imageUrl: image });
    }
    return base;
  }, [tikfinityGifts, runtimeImages]);
  const bigSpenderPreviewUrl = bigSpenderPreviewGiftId !== null
    ? (bigSpenderGifts.find((g) => g.id === bigSpenderPreviewGiftId)?.imageUrl ?? "")
    : "";

  // 자동 룰 활성 overlay 종류 추적 (메인 페이지의 "사용 중" 판정)
  useEffect(() => {
    if (category) return; // 카테고리 페이지는 룰 조회 불필요
    const tikke = (window as unknown as TikkeWindow).tikke;
    let cancelled = false;
    const refresh = async () => {
      try {
        const rules = await tikke?.overlayRules?.list();
        if (cancelled || !Array.isArray(rules)) return;
        const types = new Set<string>();
        for (const r of rules as Array<{ enabled?: boolean; overlayType?: string }>) {
          if (r.enabled && r.overlayType) types.add(String(r.overlayType));
        }
        setActiveRuleOverlayTypes(types);
      } catch {}
    };
    void refresh();
    const interval = setInterval(refresh, 5000);
    return () => { cancelled = true; clearInterval(interval); };
  }, [category]);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.cloudOverlay?.getUrls().then(setCloudUrls).catch(() => {});
    tikke?.overlay?.getStatus().then((s) => setHttpPort(s.httpPort ?? 18181)).catch(() => {});
    tikke?.settings?.getAll().then((cfg) => {
      // 앵커 배지 아이디가 비어 있으면 마지막으로 연결한 아이디(대시보드와 동일 값)로 채운다.
      // cfg를 손에 쥔 이 시점에 판단해야 config state 초기화 레이스로 저장값을 덮어쓰지 않는다.
      const last = String(cfg.lastConnectedUsername ?? "").replace(/^@/, "").trim();
      const fillAnchor = !String(cfg.anchorBadgeUsername ?? "").trim() && !!last;
      setConfig(fillAnchor ? { ...cfg, anchorBadgeUsername: last } : cfg);
      if (fillAnchor) void tikke?.settings?.set("anchorBadgeUsername", last);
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

  // 앵커 배지 틱톡 아이디 — 라이브 연결된 계정으로 자동 입력
  // 연결(계정 변화) 시점에만 동기화 — 수동 편집을 매 타이핑마다 덮어쓰지 않도록 config는 ref로 읽음
  const liveUsername = useLiveStore((s) => s.username);
  const configRef = useRef(config);
  useEffect(() => { configRef.current = config; }, [config]);
  useEffect(() => {
    if (!liveUsername) return;
    const clean = liveUsername.replace(/^@/, "").trim();
    if (!clean || String(configRef.current.anchorBadgeUsername ?? "").trim() === clean) return;
    void saveSetting("anchorBadgeUsername", clean);
  }, [liveUsername, saveSetting]);

  // 앵커 배지 데이터 상태 — 배지가 "B3 ●●● 리그" 한 줄만 나오던 원인을 설정 화면에서 보이게 한다.
  // 오늘 라운드 값이 없으면(stale) 이 계정을 수집하는 앱이 없다는 뜻이다. 본인 방 리그 수집은
  // TikTok 로그인 세션이 있을 때만 돈다(tiklive.ts → collectLeagueCutoff).
  const [abStatus, setAbStatus] = useState<{ found: boolean; stale: boolean; ageH: number | null; session: boolean | null } | null>(null);
  const abUsername = String(config.anchorBadgeUsername ?? "").replace(/^@/, "").trim();
  useEffect(() => {
    if (!abUsername) { setAbStatus(null); return; }
    let cancelled = false;
    const check = async (): Promise<void> => {
      const tikke = (window as unknown as TikkeWindow).tikke;
      const session = (await tikke?.tiktokSessionStatus?.().then((r) => r.valid === true).catch(() => null)) ?? null;
      try {
        const res = await fetch(`https://api.tikke.kr/league/anchor?u=${encodeURIComponent(abUsername)}`);
        const b = res.ok ? (await res.json()) as { found?: boolean; stale?: boolean; updatedAtMs?: number } : null;
        if (cancelled || !b) return;
        const ageH = b.updatedAtMs ? Math.floor((Date.now() - b.updatedAtMs) / 3_600_000) : null;
        setAbStatus({ found: !!b.found, stale: !!b.stale, ageH, session });
      } catch { /* 네트워크 오류는 안내하지 않는다 — 다음 확인에서 다시 본다 */ }
    };
    const t = setTimeout(() => void check(), 600); // 아이디를 타이핑하는 동안엔 묻지 않는다
    const iv = setInterval(() => void check(), 120_000);
    return () => { cancelled = true; clearTimeout(t); clearInterval(iv); };
  }, [abUsername]);

  const ID_TO_LABEL: Record<string, string> = {
    "song-request": "유튜브 신청곡",   // cloud-overlay.ts getUrls() 의 키와 정확히 같아야 한다
    "chat": "채팅", "gift": "선물", "marquee": "자막 롤",
    "fireworks": "불꽃", "translation": "번역 자막",
    "menu-board": "메뉴판", "timer": "타이머", "video": "영상",
    "top-gift-ani": "TOP GIFT",
    "roulette": "벌칙 머신",
    "sig-roulette": "시그니처 룰렛",
    "coinjar": "코인 항아리",
    "block-stream":    "블록 스트림",
    "coinjar-bounce":  "탄성 항아리",
    "coinjar-neon":    "네온 항아리",
    "coinjar-loop":    "루프 항아리",
    "coinjar-explode": "폭발 항아리",
    "coinjar-tube":    "시험관",
    "coinjar-funnel":  "깔때기",
    "goal-bar":            "목표 달성 바",
    "goal-bar-circular":   "목표 달성 바", // 같은 cloud URL 공유 — mode 쿼리만 다름
    "big-spender":         "빅 스펜더",
    "big-spender-wide":    "빅 스펜더",
    "welcome-banner":      "환영 배너",
    "red-carpet":          "레드카펫",
    "memory-echo":         "단골 환생 알림",
    "live-pet":            "진화 펫",
    "chat-universe":       "채팅 우주",
    "gift-tornado":        "선물 회오리",
    "cam-frame":           "카메라 프레임",
    "cam-frame-wide":      "카메라 프레임",
    "emoji-rain":          "이모지 비",
    "light-stick":         "응원봉 라이트",
    "light-stick-wide":    "응원봉 라이트",
    "gift-raffle":         "선물 추첨",
    "fan-alert":           "판추 배너",
    "level-plaque":        "레벨업 상패",
    "level-card":          "레벨업 상패 카드",
    "level-up-bar":        "레벨업 표시",
    "like-milestone":      "좋아요 마일스톤",
    "top-liker":           "톱 라이커",
    "interaction-carousel": "상호작용 슬라이더",
    "giphy":               "GIF 1",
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
      // hideIdle(선물 트리거 = 평소 숨김)은 URL이 아닌 roulette-config WS로 전달 — 트리거 변경 시 URL 재복사 불필요
      return `${base}${sep}theme=${theme}`;
    }
    if (card.id === "dbmeter") {
      const op = Number(config.dbmeterBgOpacity ?? 0.85);
      if (op === 0.85) return base;
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}bgOpacity=${op}`;
    }
    if (card.id === "goal-bar") {
      const p = new URLSearchParams();
      const target = Number(config.goalBarTarget ?? 1000);
      const metric = String(config.goalBarMetric ?? "diamonds");
      const title = String(config.goalBarTitle ?? "");
      const isCircular = activeVariant(card)?.id === "goal-bar-circular";
      const titleScale = Number(config.goalBarTitleScale ?? 1);
      p.set("target", String(target));
      p.set("metric", metric);
      if (title.trim()) p.set("title", encodeURIComponent(title.trim()));
      if (isCircular) p.set("mode", "circular");
      if (String(config.goalBarTheme ?? "dark") === "light") p.set("theme", "light");
      if (titleScale !== 1) p.set("titleScale", String(titleScale));
      const pctScale = Number(config.goalBarPctScale ?? 1);
      const numScale = Number(config.goalBarNumScale ?? 1);
      if (pctScale !== 1) p.set("pctScale", String(pctScale));
      if (numScale !== 1) p.set("numScale", String(numScale));
      // 숫자 표시(K 단위)·가운데 표시(퍼센트/현재/남은 값) — 기본값이면 주소에 안 싣는다
      if (String(config.goalBarNumFormat ?? "full") === "k") p.set("numFormat", "k");
      const center = String(config.goalBarCenter ?? "pct");
      if (center === "current" || center === "remain") p.set("center", center);
      const titleColor = String(config.goalBarTitleColor ?? "");
      const numColor = String(config.goalBarNumColor ?? "");
      const barColor = String(config.goalBarBarColor ?? "");
      const trackColor = String(config.goalBarTrackColor ?? "");
      if (titleColor) p.set("titleColor", titleColor.replace(/^#/, ""));
      if (numColor) p.set("numColor", numColor.replace(/^#/, ""));
      if (barColor) p.set("barColor", barColor.replace(/^#/, ""));
      if (trackColor) p.set("trackColor", trackColor.replace(/^#/, ""));
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}${p.toString()}`;
    }
    if (card.id === "big-spender") {
      const p = new URLSearchParams();
      p.set("threshold", String(Number(config.bigSpenderThreshold ?? 1000)));
      p.set("duration", String(Number(config.bigSpenderDuration ?? 6000)));
      if (config.bigSpenderShowLabel === false || config.bigSpenderShowLabel === "false") p.set("showLabel", "0");
      if (config.bigSpenderShowNick  === false || config.bigSpenderShowNick  === "false") p.set("showNick",  "0");
      if (config.bigSpenderShowGift  === false || config.bigSpenderShowGift  === "false") p.set("showGift",  "0");
      if (config.bigSpenderShowGiftName === false || config.bigSpenderShowGiftName === "false") p.set("showGiftName", "0");
      const groupScale = Number(config.bigSpenderGroupScale ?? 1);
      const groupSX = Number(config.bigSpenderGroupSX ?? 1);
      const groupSY = Number(config.bigSpenderGroupSY ?? 1);
      if (groupScale !== 1) p.set("groupScale", String(groupScale));
      if (groupSX !== 1) p.set("groupSX", String(groupSX));
      if (groupSY !== 1) p.set("groupSY", String(groupSY));
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}${p.toString()}`;
    }
    if (card.id === "fan-alert") {
      // 좌하단 무제한 스택 + 자동 축소가 기본 (duration/max 미지정 = 영구·무제한)
      const p = new URLSearchParams();
      const gifts = parseFanGifts(config.fanAlertGiftIds);
      if (gifts.length) p.set("giftIds", gifts.map((g) => g.giftId).join(","));
      const threshold = Number(config.fanAlertThreshold ?? 1000);
      if (threshold !== 1000) p.set("threshold", String(threshold));
      if (config.fanAlertGift   === false || config.fanAlertGift   === "false") p.set("gift",   "0");
      if (config.fanAlertSub    === false || config.fanAlertSub    === "false") p.set("sub",    "0");
      if (config.fanAlertLvl    === false || config.fanAlertLvl    === "false") p.set("lvl",    "0");
      if (config.fanAlertAvatar === false || config.fanAlertAvatar === "false") p.set("avatar", "0");
      const qs = p.toString();
      const sep = base.includes("?") ? "&" : "?";
      return qs ? `${base}${sep}${qs}` : base;
    }
    if (card.id === "level-plaque" || card.id === "level-card" || card.id === "level-up-bar") {
      // 인스턴스 모드 — 선택 인스턴스의 URL 반환 (base는 inst=1, 선택 id로 치환).
      // 상패 내용은 config 메시지(SYNC 복원)로 전달되므로 URL엔 inst만 있으면 됨. 폴백으로 현재 값 포함.
      const kind = card.id === "level-card" ? "card" : card.id === "level-up-bar" ? "bar" : "plaque";
      const insts = parsePlaqueInsts(config[`${kind}Insts`]);
      const activeId = String(config[`${kind}ActiveInst`] ?? insts[0]?.id ?? "1");
      const s = insts.find((x) => x.id === activeId);
      const p = new URLSearchParams();
      if (s?.nickname) { p.set("nickname", s.nickname); p.set("level", String(s.level)); }
      if (kind !== "bar" && s?.theme && s.theme !== "classic") p.set("theme", s.theme);
      if (s?.heart && s.heart !== (kind === "bar" ? "orange" : "heart6")) p.set("heart", s.heart);
      if (kind === "plaque" && s?.levelColor) p.set("levelColor", s.levelColor);
      if (kind === "bar" && s?.barKind === "sponsor") p.set("kind", "sponsor");
      if (kind === "bar" && s?.auto) p.set("auto", "1");
      // 글자 크기도 URL 폴백에 넣는다 — 새 소스를 붙인 직후(설정 push 전)에도 크기가 맞게 뜬다.
      if (s?.textScale && s.textScale !== 1) p.set("txt", String(s.textScale));
      const instBase = base.replace("inst=1", `inst=${activeId}`);
      const qs = p.toString();
      return qs ? `${instBase}&${qs}` : instBase;
    }
    if (card.id === "welcome-banner") {
      const p = new URLSearchParams();
      p.set("duration", String(Number(config.welcomeDuration ?? 4500)));
      p.set("maxStack", String(Number(config.welcomeMaxStack ?? 4)));
      if (config.welcomeOnChat) p.set("onChat", "1");
      const dedup = Number(config.welcomeDedupMs ?? 10000);
      if (dedup !== 10000) p.set("dedup", String(dedup));
      const wScale = Number(config.welcomeScale ?? 100);
      if (wScale !== 100) p.set("scale", String(wScale / 100));
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}${p.toString()}`;
    }
    if (card.id === "red-carpet") {
      const p = new URLSearchParams();
      if (config.redCarpetShowDiamond === false || config.redCarpetShowDiamond === "false") p.set("showDiamond", "0");
      if (config.redCarpetShowVisit === false || config.redCarpetShowVisit === "false") p.set("showVisit", "0");
      if (config.redCarpetShowProfile === false || config.redCarpetShowProfile === "false") p.set("showProfile", "0");
      const minTier = String(config.redCarpetMinTier ?? "regular");
      if (minTier !== "regular") p.set("minTier", minTier);
      const duration = Number(config.redCarpetDuration ?? 6500);
      if (duration !== 6500) p.set("duration", String(duration));
      const dedup = Number(config.redCarpetDedupMs ?? 60000);
      if (dedup !== 60000) p.set("dedup", String(dedup));
      const qs = p.toString();
      const sep = base.includes("?") ? "&" : "?";
      return qs ? `${base}${sep}${qs}` : base;
    }
    if (card.id === "live-pet") {
      const p = new URLSearchParams();
      p.set("d1", String(Number(config.petDiamond1 ?? 100)));
      p.set("d2", String(Number(config.petDiamond2 ?? 500)));
      p.set("d3", String(Number(config.petDiamond3 ?? 2000)));
      p.set("d4", String(Number(config.petDiamond4 ?? 5000)));
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}${p.toString()}`;
    }
    if (card.id === "anchor-badge") {
      const p = new URLSearchParams();
      const username = String(config.anchorBadgeUsername ?? "").trim();
      if (username) p.set("username", username);
      const theme = String(config.anchorBadgeTheme ?? "pop");
      if (theme !== "pop") p.set("theme", theme);
      const scale = Number(config.anchorBadgeScale ?? 1);
      if (scale !== 1) p.set("scale", String(scale));
      if (config.anchorBadgeShowTier === false) p.set("showTier", "0");
      if (config.anchorBadgeShowTime === false) p.set("showTime", "0");
      const qs = p.toString();
      const sep = base.includes("?") ? "&" : "?";
      return qs ? `${base}${sep}${qs}` : base;
    }
    if (card.id === "gift-raffle") {
      const p = new URLSearchParams();
      p.set("minDiamond", String(Number(config.raffleMinDiamond ?? 10)));
      const sep = base.includes("?") ? "&" : "?";
      return `${base}${sep}${p.toString()}`;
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
      // hideIdle(선물 트리거 = 평소 숨김)은 URL이 아닌 roulette-circular-config WS로 전달 — 트리거 변경 시 URL 재복사 불필요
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
    // 레벨업 표시: 선택한 종류(팀멤버/선물 후원자)를 미리보기에도 반영.
    // 이게 없으면 종류 버튼을 눌러도 미리보기는 계속 멤버 이미지였다.
    if (card.id === "level-up-bar") {
      const insts = parsePlaqueInsts(config.barInsts);
      const activeId = String(config.barActiveInst ?? insts[0]?.id ?? "");
      const s2 = insts.find((x) => x.id === activeId);
      if (s2?.barKind === "sponsor") params.set("kind", "sponsor");
    }
    // 네온 항아리: 선택된 색상 동적 주입
    if (card.id === "coinjar" && activeVariant(card)?.id === "coinjar-neon") {
      params.set("color", String(config.coinjarNeonColor ?? "purple"));
    }
    // 빅스펜더: 미리보기 상시 표시 + 항목 표시/비율 동적 주입
    if (card.id === "big-spender") {
      params.set("preview", "1");
      if (config.bigSpenderShowLabel    === false || config.bigSpenderShowLabel    === "false") params.set("showLabel",    "0");
      if (config.bigSpenderShowNick     === false || config.bigSpenderShowNick     === "false") params.set("showNick",     "0");
      if (config.bigSpenderShowGift     === false || config.bigSpenderShowGift     === "false") params.set("showGift",     "0");
      if (config.bigSpenderShowGiftName === false || config.bigSpenderShowGiftName === "false") params.set("showGiftName", "0");
      const groupScale = Number(config.bigSpenderGroupScale ?? 1);
      const groupSX = Number(config.bigSpenderGroupSX ?? 1);
      const groupSY = Number(config.bigSpenderGroupSY ?? 1);
      if (groupScale !== 1) params.set("groupScale", String(groupScale));
      if (groupSX !== 1) params.set("groupSX", String(groupSX));
      if (groupSY !== 1) params.set("groupSY", String(groupSY));
      // 미리보기 선물 이미지/이름 주입
      const showGiftPreview = config.bigSpenderShowGift !== false && config.bigSpenderShowGift !== "false";
      if (showGiftPreview && bigSpenderPreviewUrl) {
        params.set("previewGiftUrl", bigSpenderPreviewUrl);
        const gift = bigSpenderGifts.find((g) => g.id === bigSpenderPreviewGiftId);
        if (gift?.name) params.set("previewGiftName", gift.name);
      }
    }
    // 팬 알림: 미리보기 test 모드 (giftIds 필터 없이 3종 데모 표시)
    if (card.id === "fan-alert") {
      params.set("test", "1");
      if (config.fanAlertGift   === false || config.fanAlertGift   === "false") params.set("gift",   "0");
      if (config.fanAlertSub    === false || config.fanAlertSub    === "false") params.set("sub",    "0");
      if (config.fanAlertLvl    === false || config.fanAlertLvl    === "false") params.set("lvl",    "0");
      if (config.fanAlertAvatar === false || config.fanAlertAvatar === "false") params.set("avatar", "0");
    }
    // 앵커 배지: 테마/표시 설정 즉시 반영 (demo=1은 testQuery 유지)
    if (card.id === "anchor-badge") {
      params.set("fx", "0"); // 미리보기에선 조각 획득/유지 확정 배너·플래시·차임 끔
      const abTheme = String(config.anchorBadgeTheme ?? "pop");
      if (abTheme !== "pop") params.set("theme", abTheme);
      if (config.anchorBadgeShowTier === false) params.set("showTier", "0");
      if (config.anchorBadgeShowTime === false) params.set("showTime", "0");
    }
    // dB측정기: 배경 투명도 즉시 반영
    if (card.id === "dbmeter") {
      const op = Number(config.dbmeterBgOpacity ?? 0.85);
      params.set("bgOpacity", String(op));
    }
    // 레드카펫: 토글 설정 즉시 반영
    if (card.id === "red-carpet") {
      if (config.redCarpetShowDiamond === false || config.redCarpetShowDiamond === "false") params.set("showDiamond", "0");
      else params.delete("showDiamond");
      if (config.redCarpetShowVisit === false || config.redCarpetShowVisit === "false") params.set("showVisit", "0");
      else params.delete("showVisit");
      if (config.redCarpetShowProfile === false || config.redCarpetShowProfile === "false") params.set("showProfile", "0");
      else params.delete("showProfile");
      const minTier = String(config.redCarpetMinTier ?? "regular");
      if (minTier !== "regular") params.set("minTier", minTier);
      const duration = Number(config.redCarpetDuration ?? 6500);
      if (duration !== 6500) params.set("duration", String(duration));
      const dedup = Number(config.redCarpetDedupMs ?? 60000);
      if (dedup !== 60000) params.set("dedup", String(dedup));
      else params.delete("dedup");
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
    // URL을 복사한 오버레이 = 사용 의도 — '⭐ 사용 중'에 자동 등록 (즐겨찾기 별표와 동일)
    if (!config[`overlayFav:${card.id}`]) void saveSetting(`overlayFav:${card.id}`, true);
  }

  // 카드별 저장된 설정을 send 페이로드에 반영
  function buildSend(card: OverlayCard, action: TestAction): unknown {
    // 코인 항아리 초기화: target에 현재 variant id 주입 — 없으면 broadcast라 열려있는 항아리 전부 리셋됨
    if (card.id === "coinjar" && (action.send as { type?: string })?.type === "reset") {
      return { ...(action.send as object), target: activeVariant(card)?.id ?? "coinjar" };
    }
    if (card.id === "sig-roulette") {
      // 등록된 시그가 아직 없으면 오버레이가 알아서 아무거나 고른다
      return buildSigSpin(Number(config.sigRouletteSpinDuration ?? 5000)) ?? action.send;
    }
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
    if (card.id === "big-spender") {
      const base = action.send as { type: string; payload: Record<string, unknown> };
      const payload = { ...base.payload };
      if (bigSpenderPreviewUrl) {
        payload.giftImageUrl = bigSpenderPreviewUrl;
        const gift = bigSpenderGifts.find((g) => g.id === bigSpenderPreviewGiftId);
        if (gift) { payload.giftName = gift.name; payload.diamonds = Math.max(Number(payload.diamonds ?? 0), gift.diamondCount || 1500); }
      }
      return { ...base, payload };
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
      iframe.contentWindow.postMessage({ ...(send as object), _preview: true }, "*");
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

    // 설정 변경 즉시 오버레이 반영 — URL 재복사 없이 실행 중인 오버레이에 push.
    // overlay.send 하나로 로컬 WS + 클라우드 룸 양쪽에 나간다 (ipc.ts overlay:send 핸들러).
    const pushCfg = (target: string, config: Record<string, unknown>): void => {
      const msg = { type: "overlay-config", target, config };
      iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
      const tikke = (window as unknown as TikkeWindow).tikke;
      void tikke?.overlay?.send(msg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
    };
    // 설정 저장 + 즉시 반영 (숫자/불리언/문자 공용)
    const saveAndPush = (key: string, value: unknown, target: string, cfgKey: string, map?: (v: unknown) => unknown): void => {
      void saveSetting(key, value);
      pushCfg(target, { [cfgKey]: map ? map(value) : value });
    };

    return (
      <div style={{ borderTop: "1px solid var(--border)", padding: "12px 16px", background: "rgba(0,0,0,0.2)", display: "flex", flexDirection: "column", gap: 10 }}>
        {/* Duration 설정 (chat/gift/marquee/fireworks) */}
        {dc && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <label style={{ fontSize: 11, color: "var(--text-muted)" }}>{dc.label} (ms)</label>
            <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <NumberInput
                min={0}
                step={500}
                value={Number(config[dc.key] ?? dc.default)}
                onChangeNum={(n) => setConfig(prev => ({ ...prev, [dc.key]: n }))}
                onBlurNum={(n) => { void saveSetting(dc.key, n); pushCfg(card.id, { duration: n }); }}
                style={{ ...baseInput, width: 100 }}
              />
              <span style={{ fontSize: 11, color: "var(--text-muted)" }}>ms</span>
              {savedKey === dc.key && <span style={{ fontSize: 11, color: "#34D399" }}>✓ 저장됨</span>}
            </div>
            {card.id === "chat" && <span style={{ fontSize: 10, color: "var(--text-dim)" }}>0 = 자동 숨김 없음</span>}
          </div>
        )}

        {/* 블록 스트림 설정 — 트리거 모드 + 폭탄 5종 */}
        {card.id === "block-stream" && (() => {
          const bs = (() => { try { const p = JSON.parse(String(config.blockStreamConfig ?? "")); return (p && typeof p === "object") ? p as Record<string, unknown> : {}; } catch { return {} as Record<string, unknown>; } })();
          const bsActive = bs.active !== false;
          const bsMode = (bs.triggerMode === "specific" ? "specific" : "all") as "all" | "specific";
          const bsTriggers = (Array.isArray(bs.triggerGiftIds) ? bs.triggerGiftIds : []) as Array<{ giftId: number; name?: string }>;
          const bsBombs = (Array.isArray(bs.bombs) ? bs.bombs : []) as Array<{ giftId: number; pct: number; name?: string }>;
          const BOMB_SLOTS: Array<{ pct: number; name: string; color: string }> = [
            { pct: 0.15, name: "임팩트", color: "#FCD34D" },
            { pct: 0.30, name: "파열", color: "#FB923C" },
            { pct: 0.50, name: "폭파", color: "#F87171" },
            { pct: 0.75, name: "붕괴", color: "#EF4444" },
            { pct: 1.00, name: "전체 폭발", color: "#DC2626" },
          ];
          const updateBs = (patch: Record<string, unknown>): void => {
            const next = { active: bsActive, triggerMode: bsMode, triggerGiftIds: bsTriggers, bombs: bsBombs, ...patch };
            const json = JSON.stringify(next);
            setConfig((p) => ({ ...p, blockStreamConfig: json }));
            void saveSetting("blockStreamConfig", json);
            pushCfg("block-stream", next);
          };
          const setBomb = (pct: number, g?: GiftRef): void => {
            const others = bsBombs.filter((b) => b.pct !== pct);
            const next = g ? [...others, { giftId: g.giftId, pct, name: g.giftName }] : others;
            updateBs({ bombs: next });
          };
          const addTrigger = (g?: GiftRef): void => {
            if (!g || bsTriggers.some((t) => t.giftId === g.giftId)) return;
            updateBs({ triggerGiftIds: [...bsTriggers, { giftId: g.giftId, name: g.giftName }] });
          };
          const bsInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 };
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              {/* 활성화 */}
              <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, cursor: "pointer" }}>
                <input type="checkbox" checked={bsActive} onChange={(e) => updateBs({ active: e.target.checked })} />
                블록 스트림 활성화 (선물이 벽에 쌓임)
              </label>

              {/* 트리거 모드 */}
              <div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>선물 트리거</div>
                <div style={{ display: "flex", gap: 8 }}>
                  <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, cursor: "pointer" }}>
                    <input type="radio" name="bs-mode" checked={bsMode === "all"} onChange={() => updateBs({ triggerMode: "all" })} /> 모든 선물
                  </label>
                  <label style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 12, cursor: "pointer" }}>
                    <input type="radio" name="bs-mode" checked={bsMode === "specific"} onChange={() => updateBs({ triggerMode: "specific" })} /> 특정 선물만
                  </label>
                </div>
                {bsMode === "specific" && (
                  <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 6 }}>
                    <GiftPicker label="쌓을 선물 추가" value={null} onChange={addTrigger} placeholder="선물 선택..." />
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                      {bsTriggers.map((t) => (
                        <span key={t.giftId} style={{ ...bsInput, display: "inline-flex", alignItems: "center", gap: 6 }}>
                          {t.name ?? t.giftId}
                          <button onClick={() => updateBs({ triggerGiftIds: bsTriggers.filter((x) => x.giftId !== t.giftId) })} style={{ background: "none", border: "none", color: "var(--secondary)", cursor: "pointer", padding: 0 }}>✕</button>
                        </span>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* 폭탄 5종 */}
              <div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 2 }}>선물 폭탄</div>
                <div style={{ fontSize: 10, color: "var(--text-dim)", marginBottom: 8 }}>선물을 지정하면 그 선물이 올 때 벽이 %만큼 무너집니다. 폭탄 선물은 벽에 쌓이지 않습니다.</div>
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  {BOMB_SLOTS.map((slot) => {
                    const cur = bsBombs.find((b) => b.pct === slot.pct);
                    const curRef: GiftRef | null = cur ? { giftId: cur.giftId, giftName: cur.name ?? String(cur.giftId) } : null;
                    return (
                      <div key={slot.pct} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                        <span style={{ width: 84, flexShrink: 0, fontSize: 12, fontWeight: 700, color: slot.color }}>{slot.name}</span>
                        <span style={{ width: 48, flexShrink: 0, fontSize: 12, color: slot.color }}>−{Math.round(slot.pct * 100)}%</span>
                        <div style={{ flex: 1 }}>
                          <GiftPicker label="" value={curRef} onChange={(g) => setBomb(slot.pct, g)} placeholder="+ 선물 지정" />
                        </div>
                        {cur && (
                          <button onClick={() => { const t = (window as unknown as TikkeWindow).tikke; void t?.overlay?.send({ type: "block-stream-bomb", pct: slot.pct } as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]); iframeRefs.current[card.id]?.contentWindow?.postMessage({ type: "block-stream-bomb", pct: slot.pct }, "*"); }}
                            style={{ ...bsInput, cursor: "pointer", color: slot.color, flexShrink: 0 }}>테스트</button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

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
                <NumberInput min={10} max={120} step={2}
                  value={Number(config.marqueeFontSize ?? 20)}
                  onChangeNum={(n) => setConfig(prev => ({ ...prev, marqueeFontSize: n }))}
                  onBlurNum={(n) => void saveSetting("marqueeFontSize", n)}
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
                <NumberInput min={0} max={10} step={1}
                  value={Number(config.marqueeStrokeWidth ?? 0)}
                  onChangeNum={(n) => setConfig(prev => ({ ...prev, marqueeStrokeWidth: n }))}
                  onBlurNum={(n) => void saveSetting("marqueeStrokeWidth", n)}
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


        {card.id === "sig-roulette" && (
          <SigRouletteSettings
            config={config} setConfig={setConfig} saveSetting={saveSetting}
            onChanged={() => {
              const msg = { type: "sig-roulette-config" };
              iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
              void (window as unknown as TikkeWindow).tikke?.overlay?.send(msg);
            }}
          />
        )}

        {/* 룰렛 설정 (드럼 + 원형 공통) */}
        {(card.id === "roulette" || card.id === "roulette-circular") && (() => {
          const isCircular = card.id === "roulette-circular";
          const itemsKey = isCircular ? "rouletteCircularItems" : "rouletteItems";
          const durKey = isCircular ? "rouletteCircularSpinDuration" : "rouletteSpinDuration";
          const fontKey = isCircular ? "rouletteCircularFontSize" : "rouletteFontSize";
          const nameKey = isCircular ? "rouletteCircularName" : "rouletteName";
          const triggerKey = isCircular ? "rouletteCircularGiftTrigger" : "rouletteGiftTrigger";
          const triggerGiftId = Number(config[triggerKey] ?? 0);
          const defaultDur = isCircular ? 4500 : 4200;

          let rItems: RouletteItem[] = DEFAULT_ROULETTE_ITEMS;
          try { rItems = JSON.parse(String(config[itemsKey] ?? "null")) || DEFAULT_ROULETTE_ITEMS; } catch {}
          const totalW = rItems.reduce((s, it) => s + it.weight, 0);

          const pushConfigToPreview = (overrideItems?: RouletteItem[], overrideHideIdle?: boolean) => {
            const items = overrideItems ?? rItems;
            const msg: Record<string, unknown> = {
              type: isCircular ? "roulette-circular-config" : "roulette-config",
              items: items.map(it => ({ ...it })),
              spinDuration: Number(config[durKey] ?? defaultDur),
              hideIdle: overrideHideIdle ?? (triggerGiftId > 0),
            };
            msg.fontSize = Number(config[fontKey] ?? (isCircular ? 25 : 40));
            iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
            const tikke = (window as unknown as TikkeWindow).tikke;
            void tikke?.overlay?.send(msg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
          };
          // 원형 룰렛 항목 폰트 실시간 반영 — 휠 재빌드 없이 --seg-fs만 갱신 (roulette-style 경량 경로)
          const pushCircularFontLive = (n: number) => {
            const msg = { type: "roulette-style", segFontSize: n };
            iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
            const tikke = (window as unknown as TikkeWindow).tikke;
            void tikke?.overlay?.send(msg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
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
          // 텍스트 입력용: 타이핑 중엔 config만 즉시 갱신(controlled → 되돌아감 없음). prev 기반이라 race-safe. 저장/프리뷰는 onBlur에서.
          const updateItemLocal = (id: string, field: keyof RouletteItem, value: unknown) =>
            setConfig(prev => {
              let arr: RouletteItem[] = DEFAULT_ROULETTE_ITEMS;
              try { arr = JSON.parse(String(prev[itemsKey] ?? "null")) || DEFAULT_ROULETTE_ITEMS; } catch {}
              return { ...prev, [itemsKey]: JSON.stringify(arr.map(it => it.id === id ? { ...it, [field]: value } : it)) };
            });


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
              {/* 룰렛 이름 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                <label style={{ fontSize: 11, color: "var(--text-muted)" }}>룰렛 이름</label>
                <input type="text" value={String(config[nameKey] ?? "")}
                  onChange={(e) => setConfig(prev => ({ ...prev, [nameKey]: e.target.value }))}
                  onBlur={(e) => void saveSetting(nameKey, e.target.value)}
                  style={baseInput} placeholder="룰렛 이름" />
              </div>

              {/* 선물 트리거 — 이 선물 오면 룰렛이 나타나 스핀 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "8px 10px", background: "rgba(167,139,250,0.06)", border: "1px solid rgba(167,139,250,0.2)", borderRadius: 8 }}>
                <label style={{ fontSize: 11, fontWeight: 700, color: "#A78BFA" }}>🎁 선물 트리거</label>
                <div style={{ fontSize: 10, color: "var(--text-dim)" }}>선택한 선물이 오면 평소 숨겨진 룰렛이 나타나 자동 스핀. (URL 재복사 불필요)</div>
                <GiftPicker
                  value={triggerGiftId ? { giftId: triggerGiftId } : undefined}
                  onChange={(g) => { const v = g?.giftId ?? 0; setConfig(prev => ({ ...prev, [triggerKey]: v })); void saveSetting(triggerKey, v); pushConfigToPreview(undefined, v > 0); }}
                  placeholder="트리거 없음 (항상 표시)"
                />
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
                        const themeMsg = { type: "roulette-theme", theme: t };
                        iframeRefs.current[card.id]?.contentWindow?.postMessage(themeMsg, "*");
                        const tikke = (window as unknown as TikkeWindow).tikke;
                        void tikke?.overlay?.send(themeMsg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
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
                  <NumberInput min={1000} max={15000} step={500}
                    value={Number(config[durKey] ?? defaultDur)}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, [durKey]: n }))}
                    onBlurNum={(n) => { void saveSetting(durKey, n); pushConfigToPreview(); }}
                    style={{ ...baseInput, width: 110 }} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <label style={{ fontSize: 11, color: "var(--text-muted)" }}>항목 폰트(PX)</label>
                  <NumberInput min={isCircular ? 8 : 12} max={isCircular ? 40 : 80} step={isCircular ? 1 : 2}
                    value={Number(config[fontKey] ?? (isCircular ? 25 : 40))}
                    onChangeNum={(n) => { setConfig(prev => ({ ...prev, [fontKey]: n })); if (isCircular) pushCircularFontLive(n); }}
                    onBlurNum={(n) => { void saveSetting(fontKey, n); pushConfigToPreview(); }}
                    style={{ ...baseInput, width: 90 }} />
                </div>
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
                        onChange={(e) => updateItemLocal(item.id, "name", e.target.value)}
                        onBlur={() => saveItems(rItems)}
                        style={{ ...baseInput, fontSize: 12 }} />
                      <input type="color" value={item.textColor}
                        onChange={(e) => updateItem(item.id, "textColor", e.target.value)}
                        style={colorInput} />
                      <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
                        <NumberInput min={1} value={item.weight}
                          onChangeNum={(n) => updateItem(item.id, "weight", Math.max(1, n))}
                          style={{ ...baseInput, width: 52, fontSize: 12 }} />
                        <span style={{ fontSize: 10, color: "var(--text-dim)", whiteSpace: "nowrap" }}>({pct}%)</span>
                      </div>
                      <input type="text" value={item.trigger ?? ""}
                        onChange={(e) => updateItemLocal(item.id, "trigger", e.target.value)}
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
                  const styleMsg = { type: "roulette-style", ...patch };
                  iframeRefs.current[card.id]?.contentWindow?.postMessage(styleMsg, "*");
                  const tikke = (window as unknown as TikkeWindow).tikke;
                  void tikke?.overlay?.send(styleMsg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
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
                      segFontSize: Number(config[fontKey] ?? 25),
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
                  <NumberInput min={0} value={minDia}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, fireworksMinDiamondsAuto: n }))}
                    onBlurNum={(n) => void saveSetting("fireworksMinDiamondsAuto", n)}
                    placeholder="100"
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }} title="연속 폭죽 발사 횟수 (1~5, 280ms 간격)">강도 (1~5)</label>
                  <NumberInput min={1} max={5} value={intensity}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, fireworksAutoIntensity: n }))}
                    onBlurNum={(n) => void saveSetting("fireworksAutoIntensity", n)}
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>지속 시간 (ms)</label>
                  <NumberInput min={500} max={20000} step={500} value={durationMs}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, fireworksAutoDurationMs: n }))}
                    onBlurNum={(n) => void saveSetting("fireworksAutoDurationMs", n)}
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

        {/* 목표 달성 바 설정 */}
        {card.id === "goal-bar" && (() => {
          const target = String(config.goalBarTarget ?? 1000);
          const metric = String(config.goalBarMetric ?? "diamonds");
          const title = String(config.goalBarTitle ?? "");
          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 };
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🎯 목표 설정</div>
              <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>제목</label>
                  <input type="text" value={title}
                    onChange={(e) => setConfig(prev => ({ ...prev, goalBarTitle: e.target.value }))}
                    onBlur={(e) => {
                      void saveSetting("goalBarTitle", e.target.value);
                      const tikke = (window as unknown as TikkeWindow).tikke;
                      void tikke?.overlay?.send({ type: "goal_set", target: Math.max(1, Number(config.goalBarTarget ?? 1000)), title: e.target.value });
                    }}
                    placeholder="🎯 다이아 목표"
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>목표 숫자</label>
                  <input type="text" inputMode="numeric" value={target}
                    onChange={(e) => {
                      const raw = e.target.value.replace(/[^0-9]/g, "");
                      setConfig(prev => ({ ...prev, goalBarTarget: raw }));
                    }}
                    onBlur={(e) => {
                      const newTarget = Math.max(1, Number(e.target.value) || 1000);
                      void saveSetting("goalBarTarget", newTarget);
                      setConfig(prev => ({ ...prev, goalBarTarget: newTarget }));
                      const tikke = (window as unknown as TikkeWindow).tikke;
                      void tikke?.overlay?.send({ type: "goal_set", target: newTarget, title: String(config.goalBarTitle ?? "") });
                    }}
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>집계 종류</label>
                  <select value={metric}
                    onChange={(e) => { setConfig(prev => ({ ...prev, goalBarMetric: e.target.value })); void saveSetting("goalBarMetric", e.target.value); }}
                    style={baseInput}>
                    <option value="diamonds">💎 다이아</option>
                    <option value="follows">➕ 팔로워</option>
                    <option value="likes">❤️ 좋아요</option>
                  </select>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>제목 크기</label>
                <input type="range" min={0.5} max={4} step={0.1}
                  value={Number(config.goalBarTitleScale ?? 1)}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setConfig(prev => ({ ...prev, goalBarTitleScale: v }));
                    void saveSetting("goalBarTitleScale", v);
                    const tikke = (window as unknown as TikkeWindow).tikke;
                    void tikke?.overlay?.send({ type: "goal_set", target: Math.max(1, Number(config.goalBarTarget ?? 1000)), titleScale: v } as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
                  }}
                  style={{ flex: 1 }} />
                <span style={{ fontSize: 11, color: "var(--text-muted)", width: 36, textAlign: "right" }}>{Number(config.goalBarTitleScale ?? 1).toFixed(1)}×</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>퍼센트 크기</label>
                <input type="range" min={0.5} max={4} step={0.1}
                  value={Number(config.goalBarPctScale ?? 1)}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setConfig(prev => ({ ...prev, goalBarPctScale: v }));
                    void saveSetting("goalBarPctScale", v);
                    const tikke = (window as unknown as TikkeWindow).tikke;
                    void tikke?.overlay?.send({ type: "goal_set", target: Math.max(1, Number(config.goalBarTarget ?? 1000)), pctScale: v } as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
                  }}
                  style={{ flex: 1 }} />
                <span style={{ fontSize: 11, color: "var(--text-muted)", width: 36, textAlign: "right" }}>{Number(config.goalBarPctScale ?? 1).toFixed(1)}×</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>숫자 크기</label>
                <input type="range" min={0.5} max={4} step={0.1}
                  value={Number(config.goalBarNumScale ?? 1)}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    setConfig(prev => ({ ...prev, goalBarNumScale: v }));
                    void saveSetting("goalBarNumScale", v);
                    const tikke = (window as unknown as TikkeWindow).tikke;
                    void tikke?.overlay?.send({ type: "goal_set", target: Math.max(1, Number(config.goalBarTarget ?? 1000)), numScale: v } as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
                  }}
                  style={{ flex: 1 }} />
                <span style={{ fontSize: 11, color: "var(--text-muted)", width: 36, textAlign: "right" }}>{Number(config.goalBarNumScale ?? 1).toFixed(1)}×</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>색 테마</label>
                <select value={String(config.goalBarTheme ?? "dark")}
                  onChange={(e) => {
                    setConfig(prev => ({ ...prev, goalBarTheme: e.target.value }));
                    void saveSetting("goalBarTheme", e.target.value);
                    const tikke = (window as unknown as TikkeWindow).tikke;
                    void tikke?.overlay?.send({ type: "goal_set", target: Math.max(1, Number(config.goalBarTarget ?? 1000)), title: String(config.goalBarTitle ?? ""), theme: e.target.value });
                  }}
                  style={baseInput}>
                  <option value="dark">🌙 다크 (어두운 배경용)</option>
                  <option value="light">☀️ 라이트 (밝은·흰 배경용)</option>
                </select>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>숫자 표시</label>
                <select value={String(config.goalBarNumFormat ?? "full")}
                  onChange={(e) => {
                    setConfig(prev => ({ ...prev, goalBarNumFormat: e.target.value }));
                    void saveSetting("goalBarNumFormat", e.target.value);
                    const tikke = (window as unknown as TikkeWindow).tikke;
                    void tikke?.overlay?.send({ type: "goal_set", target: Math.max(1, Number(config.goalBarTarget ?? 1000)), numFormat: e.target.value } as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
                  }}
                  style={baseInput}>
                  <option value="full">그대로 (9,700)</option>
                  <option value="k">K 단위 (9.7K · 1K = 1,000)</option>
                </select>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <label style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0 }}>가운데 표시</label>
                <select value={String(config.goalBarCenter ?? "pct")}
                  onChange={(e) => {
                    setConfig(prev => ({ ...prev, goalBarCenter: e.target.value }));
                    void saveSetting("goalBarCenter", e.target.value);
                    const tikke = (window as unknown as TikkeWindow).tikke;
                    void tikke?.overlay?.send({ type: "goal_set", target: Math.max(1, Number(config.goalBarTarget ?? 1000)), center: e.target.value } as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
                  }}
                  style={baseInput}>
                  <option value="pct">퍼센트 (73%)</option>
                  <option value="current">현재 값 (7.3K)</option>
                  <option value="remain">남은 값 (-2.7K)</option>
                </select>
              </div>
              {(() => {
                type ColorKey = "goalBarTitleColor" | "goalBarNumColor" | "goalBarBarColor" | "goalBarTrackColor";
                const colors: Record<ColorKey, string> = {
                  goalBarTitleColor: String(config.goalBarTitleColor ?? ""),
                  goalBarNumColor: String(config.goalBarNumColor ?? ""),
                  goalBarBarColor: String(config.goalBarBarColor ?? ""),
                  goalBarTrackColor: String(config.goalBarTrackColor ?? ""),
                };
                const pushColors = (next: Record<ColorKey, string>): void => {
                  const tikke = (window as unknown as TikkeWindow).tikke;
                  void tikke?.overlay?.send({ type: "goal_set", target: Math.max(1, Number(config.goalBarTarget ?? 1000)), title: String(config.goalBarTitle ?? ""), titleColor: next.goalBarTitleColor, numColor: next.goalBarNumColor, barColor: next.goalBarBarColor, trackColor: next.goalBarTrackColor } as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
                };
                const setColor = (key: ColorKey, v: string): void => {
                  setConfig(prev => ({ ...prev, [key]: v }));
                  void saveSetting(key, v);
                  pushColors({ ...colors, [key]: v });
                };
                const colorRow = (label: string, key: ColorKey): React.ReactElement => (
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <label style={{ fontSize: 10, color: "var(--text-dim)", flexShrink: 0, width: 64 }}>{label}</label>
                    <input type="color" value={colors[key] || "#ffffff"}
                      onChange={(e) => setColor(key, e.target.value)}
                      style={{ width: 40, height: 26, padding: 0, border: "1px solid var(--border)", borderRadius: 5, background: "var(--surface-2)", cursor: "pointer" }} />
                    <span style={{ fontSize: 11, color: "var(--text-muted)", flex: 1 }}>{colors[key] || "기본 (네온 그라데이션)"}</span>
                    {colors[key] && <button type="button" onClick={() => setColor(key, "")}
                      style={{ fontSize: 11, padding: "3px 8px", borderRadius: 5, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text-dim)", cursor: "pointer" }}>기본값</button>}
                  </div>
                );
                return (<>
                  {colorRow("제목 색", "goalBarTitleColor")}
                  {colorRow("숫자 색", "goalBarNumColor")}
                  {colorRow("채움 게이지 색", "goalBarBarColor")}
                  {colorRow("빈 게이지 색", "goalBarTrackColor")}
                </>);
              })()}
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                선택한 종류 이벤트 자동 누적 → 진행률 게이지 갱신. URL 복사 후 TikTok LIVE Studio 추가.
              </div>
            </div>
          );
        })()}

        {/* 빅 스펜더 풀스크린 설정 */}
        {card.id === "big-spender" && (() => {
          const threshold  = Number(config.bigSpenderThreshold ?? 1000);
          const duration   = Number(config.bigSpenderDuration ?? 6000);
          const showLabel  = config.bigSpenderShowLabel !== false;
          const showNick   = config.bigSpenderShowNick  !== false;
          const showGift   = config.bigSpenderShowGift  !== false;
          const showName   = config.bigSpenderShowGiftName !== false;
          const groupScale = Number(config.bigSpenderGroupScale ?? 1);
          const groupSX    = Number(config.bigSpenderGroupSX ?? 1);
          const groupSY    = Number(config.bigSpenderGroupSY ?? 1);
          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 };

          const sendStyle = (partial: Record<string, number>) => {
            iframeRefs.current[card.id]?.contentWindow?.postMessage({ type: "bsStyle", state: partial }, "*");
            const tikke = (window as unknown as { tikke?: { overlay?: { send: (m: unknown) => Promise<unknown> } } }).tikke;
            void tikke?.overlay?.send({ type: "bsStyle", state: partial });
          };

          const Toggle = ({ val, onToggle }: { val: boolean; onToggle: () => void }) => (
            <button type="button" onClick={onToggle} style={{ width: 42, height: 22, borderRadius: 11, background: val ? "var(--primary)" : "var(--border)", border: "none", cursor: "pointer", position: "relative", transition: "background 0.2s" }}>
              <span style={{ position: "absolute", top: 2, left: val ? 22 : 2, width: 18, height: 18, borderRadius: "50%", background: "#fff", transition: "left 0.2s" }} />
            </button>
          );

          const ToggleRow = ({ label, val, onToggle }: { label: string; val: boolean; onToggle: () => void }) => (
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <label style={{ fontSize: 11, color: "var(--text-dim)" }}>{label}</label>
              <Toggle val={val} onToggle={onToggle} />
            </div>
          );

          const sectionHead = (icon: string, title: string) => (
            <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>{icon} {title}</div>
          );

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              {/* 항목 표시 */}
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🎛 항목 표시</div>
              <ToggleRow label="레이블 (BIG SPENDER)" val={showLabel} onToggle={() => { const n = !showLabel; setConfig(p => ({ ...p, bigSpenderShowLabel: n })); void saveSetting("bigSpenderShowLabel", n); }} />
              <ToggleRow label="닉네임" val={showNick} onToggle={() => { const n = !showNick; setConfig(p => ({ ...p, bigSpenderShowNick: n })); void saveSetting("bigSpenderShowNick", n); }} />
              <ToggleRow label="선물 이미지" val={showGift} onToggle={() => { const n = !showGift; setConfig(p => ({ ...p, bigSpenderShowGift: n })); void saveSetting("bigSpenderShowGift", n); }} />
              <ToggleRow label="선물 이름" val={showName} onToggle={() => { const n = !showName; setConfig(p => ({ ...p, bigSpenderShowGiftName: n })); void saveSetting("bigSpenderShowGiftName", n); }} />
              {showGift && (
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 11, color: "var(--text-dim)" }}>미리보기 선물</label>
                  <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                    {bigSpenderPreviewGiftId !== null && bigSpenderPreviewUrl && (
                      <img src={bigSpenderPreviewUrl} alt="" style={{ width: 24, height: 24, objectFit: "contain", borderRadius: 4, background: "var(--surface-2)", flexShrink: 0 }} />
                    )}
                    <select
                      value={bigSpenderPreviewGiftId ?? ""}
                      onChange={(e) => setBigSpenderPreviewGiftId(e.target.value === "" ? null : Number(e.target.value))}
                      style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 }}
                    >
                      <option value="">(없음)</option>
                      {[...bigSpenderGifts].sort((a, b) => a.diamondCount - b.diamondCount).map((g) => (
                        <option key={g.id} value={g.id}>{g.name} · {g.diamondCount}💎</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {/* 가로세로 비율 */}
              {sectionHead("📐", "가로세로 비율")}
              {([
                { label: "크기",       cfgKey: "bigSpenderGroupScale", val: groupScale, stateKey: "groupScale" },
                { label: "가로 배율", cfgKey: "bigSpenderGroupSX",    val: groupSX,    stateKey: "groupSX" },
                { label: "세로 배율", cfgKey: "bigSpenderGroupSY",    val: groupSY,    stateKey: "groupSY" },
              ] as const).map(({ label, cfgKey, val, stateKey }) => (
                <div key={cfgKey} style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <div style={{ display: "flex", justifyContent: "space-between" }}>
                    <label style={{ fontSize: 11, color: "var(--text-dim)" }}>{label}</label>
                    <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 36, textAlign: "right" }}>{val.toFixed(2)}</span>
                  </div>
                  <input
                    type="range" min={0.1} max={3} step={0.05} value={val}
                    onChange={(e) => {
                      const n = Number(e.target.value);
                      setConfig(prev => ({ ...prev, [cfgKey]: n }));
                      sendStyle({ [stateKey]: n });
                    }}
                    onMouseUp={(e) => void saveSetting(cfgKey, Number((e.target as HTMLInputElement).value))}
                    style={{ width: "100%", accentColor: "var(--primary)", height: 3 }}
                  />
                </div>
              ))}

              {/* 빅 스펜더 조건 */}
              {sectionHead("💥", "빅 스펜더 조건")}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>최소 다이아 (이상)</label>
                  <NumberInput min={1} value={threshold}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, bigSpenderThreshold: n }))}
                    onBlurNum={(n) => void saveSetting("bigSpenderThreshold", n)}
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>표시 시간 (ms)</label>
                  <NumberInput min={1000} max={20000} step={500} value={duration}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, bigSpenderDuration: n }))}
                    onBlurNum={(n) => void saveSetting("bigSpenderDuration", n)}
                    style={baseInput} />
                </div>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>다이아 × 반복 ≥ 임계값 시 풀스크린 폭발 연출.</div>
            </div>
          );
        })()}

        {/* 상호작용 슬라이더 편집 */}
        {card.id === "interaction-carousel" && (() => {
          const data = parseCarouselData(config.interactionCarouselData);
          const inputStyle: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12, width: "100%", boxSizing: "border-box" };

          // commit=true → 설정 저장 + 오버레이(WS/클라우드) 전송 + 미리보기 iframe 즉시 반영
          const update = (next: CarouselData, commit: boolean) => {
            const json = JSON.stringify(next);
            if (commit) {
              void saveSetting("interactionCarouselData", json);
              const msg = { type: "interaction_carousel_sync", payload: next };
              void (window as unknown as TikkeWindow).tikke?.overlay?.send(msg);
              iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
            } else {
              setConfig((p) => ({ ...p, interactionCarouselData: json }));
            }
          };

          const giftImage = (id: number) =>
            runtimeImages.get(id) ?? bigSpenderGifts.find((g) => g.id === id)?.imageUrl ?? "";

          const addGift = (g?: GiftRef) => {
            if (!g) return;
            const item: CarouselItem = { giftId: g.giftId, name: g.giftName, imageUrl: giftImage(g.giftId), text: g.giftName };
            update({ ...data, items: [...data.items, item] }, true);
          };
          const removeItem = (idx: number) => {
            update({ ...data, items: data.items.filter((_, i) => i !== idx) }, true);
          };
          const setItemText = (idx: number, text: string, commit: boolean) => {
            update({ ...data, items: data.items.map((it, i) => i === idx ? { ...it, text } : it) }, commit);
          };

          const DIRECTIONS = [
            { value: "left" as const,     label: "◀ 왼쪽" },
            { value: "right" as const,    label: "▶ 오른쪽" },
            { value: "pingpong" as const, label: "↔ 왕복" },
            { value: "up" as const,       label: "▲ 위로" },
            { value: "down" as const,     label: "▼ 아래로" },
          ];

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              {/* 카드 목록 */}
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🎁 카드 목록</div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>선물을 골라 추가하고, 카드에 표시할 텍스트를 직접 수정. 카드가 화면보다 많으면 자동 스크롤.</div>
              <GiftPicker label="추가" value={null} onChange={addGift} placeholder="선물 선택하여 카드 추가..." />
              {data.items.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 5 }}>
                  {data.items.map((it, idx) => (
                    <div key={`${it.giftId}-${idx}`} style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      {it.imageUrl
                        ? <img src={it.imageUrl} alt="" style={{ width: 26, height: 26, objectFit: "contain", flexShrink: 0 }} onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }} />
                        : <span style={{ width: 26, flexShrink: 0, textAlign: "center" }}>🎁</span>}
                      <span style={{ fontSize: 11, color: "var(--text-muted)", width: 80, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flexShrink: 0 }}>{it.name}</span>
                      <input
                        value={it.text}
                        placeholder="카드 텍스트"
                        onChange={(e) => setItemText(idx, e.target.value, false)}
                        onBlur={(e) => setItemText(idx, e.target.value, true)}
                        style={{ ...inputStyle, flex: 1 }}
                      />
                      <button type="button" onClick={() => removeItem(idx)}
                        style={{ border: "none", background: "var(--border)", color: "var(--text)", borderRadius: "50%", width: 20, height: 20, cursor: "pointer", fontSize: 12, lineHeight: 1, flexShrink: 0 }}>×</button>
                    </div>
                  ))}
                </div>
              )}

              {/* 스크롤 방향 + 속도 */}
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>🔄 스크롤</div>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {DIRECTIONS.map((d) => (
                  <button key={d.value} type="button" onClick={() => update({ ...data, direction: d.value }, true)}
                    style={{
                      flex: "1 1 28%", minWidth: 78, padding: "6px 4px", fontSize: 11, borderRadius: 6, cursor: "pointer",
                      border: `1px solid ${data.direction === d.value ? "var(--primary)" : "var(--border)"}`,
                      background: data.direction === d.value ? "var(--primary-dim, rgba(0,242,234,0.12))" : "var(--surface-2)",
                      color: data.direction === d.value ? "var(--primary)" : "var(--text-muted)", fontWeight: 700,
                    }}>{d.label}</button>
                ))}
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <label style={{ fontSize: 11, color: "var(--text-dim)" }}>속도 (높을수록 빠름): {data.speed}px/s</label>
                <input type="range" min={10} max={200} step={5} value={data.speed}
                  onChange={(e) => update({ ...data, speed: Number(e.target.value) }, false)}
                  onMouseUp={(e) => update({ ...parseCarouselData(config.interactionCarouselData), speed: Number((e.target as HTMLInputElement).value) }, true)}
                  onTouchEnd={(e) => update({ ...parseCarouselData(config.interactionCarouselData), speed: Number((e.target as HTMLInputElement).value) }, true)} />
              </div>

              {/* 폰트 */}
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>🔤 폰트</div>
              <div style={{ display: "flex", gap: 8 }}>
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>영어 폰트</span>
                  <FontSelect value={data.fontLatin} entries={LATIN_FONTS}
                    onChange={(v) => update({ ...data, fontLatin: v }, true)} />
                </div>
                <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>한국어 폰트</span>
                  <FontSelect value={data.fontKorean} entries={KOREAN_FONTS}
                    onChange={(v) => update({ ...data, fontKorean: v }, true)} />
                </div>
                <div style={{ width: 80, display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>크기(px)</span>
                  <NumberInput min={8} max={48} step={1} value={data.fontSize}
                    onChangeNum={(n) => update({ ...data, fontSize: n }, false)}
                    onBlurNum={(n) => update({ ...parseCarouselData(config.interactionCarouselData), fontSize: n }, true)}
                    style={inputStyle} />
                </div>
                <div style={{ width: 60, display: "flex", flexDirection: "column", gap: 3 }}>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>색상</span>
                  <input type="color" value={data.textColor}
                    onChange={(e) => update({ ...data, textColor: e.target.value }, true)}
                    style={{ width: "100%", height: 29, padding: 0, border: "1px solid var(--border)", borderRadius: 5, background: "var(--surface-2)", cursor: "pointer" }} />
                </div>
              </div>
            </div>
          );
        })()}

        {/* 팬 알림 피드 설정 */}
        {card.id === "fan-alert" && (() => {
          const fanGifts = parseFanGifts(config.fanAlertGiftIds);
          const threshold = Number(config.fanAlertThreshold ?? 1000);
          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12, width: "100%" };

          // 설정 변경 시 연결된 fan-alert 오버레이로 라이브 전송 (URL 재복사 불필요). SYNC 캐시로 재연결 시에도 복원.
          const sendFanConfig = (over?: { giftIds?: number[]; threshold?: number; gift?: boolean; sub?: boolean; lvl?: boolean; avatar?: boolean }) => {
            const boolOf = (ck: string) => config[ck] !== false && config[ck] !== "false";
            const msg: Record<string, unknown> = {
              type: "fan-config",
              giftIds: over?.giftIds ?? fanGifts.map((g) => g.giftId),
              threshold: over?.threshold ?? threshold,
              gift:   over?.gift   ?? boolOf("fanAlertGift"),
              sub:    over?.sub    ?? boolOf("fanAlertSub"),
              lvl:    over?.lvl    ?? boolOf("fanAlertLvl"),
              avatar: over?.avatar ?? boolOf("fanAlertAvatar"),
            };
            iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
            const tikke = (window as unknown as TikkeWindow).tikke;
            void tikke?.overlay?.send(msg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
          };

          const addGift = (g?: GiftRef) => {
            if (!g || fanGifts.some((x) => x.giftId === g.giftId)) return;
            const nextGifts = [...fanGifts, g];
            const next = JSON.stringify(nextGifts);
            setConfig((p) => ({ ...p, fanAlertGiftIds: next })); void saveSetting("fanAlertGiftIds", next);
            sendFanConfig({ giftIds: nextGifts.map((x) => x.giftId) });
          };
          const removeGift = (id: number) => {
            const nextGifts = fanGifts.filter((x) => x.giftId !== id);
            const next = JSON.stringify(nextGifts);
            setConfig((p) => ({ ...p, fanAlertGiftIds: next })); void saveSetting("fanAlertGiftIds", next);
            sendFanConfig({ giftIds: nextGifts.map((x) => x.giftId) });
          };

          const FanToggle = ({ label, ck, hint }: { label: string; ck: string; hint?: string }) => {
            const val = config[ck] !== false && config[ck] !== "false";
            return (
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                <label style={{ fontSize: 11, color: "var(--text-dim)" }}>{label}{hint && <span style={{ color: "var(--text-muted)", marginLeft: 4 }}>{hint}</span>}</label>
                <button type="button" onClick={() => { const n = !val; setConfig((p) => ({ ...p, [ck]: n })); void saveSetting(ck, n); sendFanConfig({ [ck.replace("fanAlert", "").toLowerCase()]: n } as { gift?: boolean; sub?: boolean; lvl?: boolean; avatar?: boolean }); }}
                  style={{ width: 42, height: 22, borderRadius: 11, background: val ? "var(--primary)" : "var(--border)", border: "none", cursor: "pointer", position: "relative", transition: "background 0.2s" }}>
                  <span style={{ position: "absolute", top: 2, left: val ? 22 : 2, width: 18, height: 18, borderRadius: "50%", background: "#fff", transition: "left 0.2s" }} />
                </button>
              </div>
            );
          };

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              {/* 다이아 임계값 */}
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>💎 다이아 임계값</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <label style={{ fontSize: 11, color: "var(--text-dim)" }}>이 값(다이아 × 반복) 이상 선물에 알림. 0 = 모든 선물.</label>
                <NumberInput min={0} step={100} value={threshold}
                  onChangeNum={(n) => setConfig((p) => ({ ...p, fanAlertThreshold: n }))}
                  onBlurNum={(n) => { void saveSetting("fanAlertThreshold", n); sendFanConfig({ threshold: n }); }} style={baseInput} />
              </div>

              {/* 트리거 선물 다중선택 */}
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>🎁 지정 선물 (임계값 미만이어도 알림)</div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>여기 고른 선물은 다이아와 무관하게 항상 알림. 비워두면 임계값만 적용.</div>
              <GiftPicker label="추가" value={null} onChange={addGift} placeholder="선물 선택하여 추가..." />
              {fanGifts.length > 0 && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {fanGifts.map((g) => (
                    <span key={g.giftId} style={{ display: "inline-flex", alignItems: "center", gap: 5, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 999, padding: "3px 6px 3px 10px", fontSize: 11, color: "var(--text)" }}>
                      {g.giftName}
                      <button type="button" onClick={() => removeGift(g.giftId)} style={{ border: "none", background: "var(--border)", color: "var(--text)", borderRadius: "50%", width: 16, height: 16, cursor: "pointer", fontSize: 11, lineHeight: 1 }}>×</button>
                    </span>
                  ))}
                </div>
              )}

              {/* 항목 표시 */}
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>🎛 알림 종류</div>
              <FanToggle label="선물 알림" ck="fanAlertGift" />
              <FanToggle label="슈퍼팬 구독" ck="fanAlertSub" />
              <FanToggle label="멤버 레벨업" ck="fanAlertLvl" hint="(라이브 확인 필요)" />
              <FanToggle label="프로필 아바타" ck="fanAlertAvatar" />

              {/* 동작 안내 */}
              <div style={{ fontSize: 11, color: "var(--text-dim)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>
                알림은 화면 <b>좌측 하단</b>에 시간·개수 제한 없이 계속 쌓이며, 가득 차면 열 수·크기가 자동 조절돼 항상 화면 안에 다 보임. TTLS 브라우저 소스 기본 크기(800 × 600) 그대로 사용 권장.
              </div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>멤버 레벨업은 라이브 연결 후 실제 감지 여부 확인이 필요함. 선물·슈퍼팬은 바로 동작.</div>
            </div>
          );
        })()}

        {/* 레벨업 상패/표시 (크리스탈/카드/바 공용) — 동적 인스턴스, 하나당 개별 URL(추가 버튼) */}
        {(card.id === "level-plaque" || card.id === "level-card" || card.id === "level-up-bar") && (() => {
          const kind = card.id === "level-card" ? "card" : card.id === "level-up-bar" ? "bar" : "plaque";
          const isBar = kind === "bar";
          const instsKey = `${kind}Insts`;
          const activeKey = `${kind}ActiveInst`;
          const cfgType = `${kind}-config`;
          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 };
          const insts = parsePlaqueInsts(config[instsKey]);
          const activeId = String(config[activeKey] ?? insts[0]?.id ?? "");
          const cur = insts.find((x) => x.id === activeId) ?? null;
          const THEMES = [
            { v: "classic", label: "클래식" }, { v: "royal", label: "로얄" }, { v: "neon", label: "네온" },
            { v: "cosmic", label: "코스믹" }, { v: "minimal", label: "미니멀" },
            { v: "bare", label: "무프레임" }, { v: "bare-royal", label: "로얄 무프레임" },
          ];
          const HEARTS = [
            { v: "heart6", label: "❤️ 레드젬" }, { v: "heart5", label: "👑 핑크크라운" }, { v: "heart3", label: "💛 골드" },
            { v: "heart2", label: "🤍 실버" }, { v: "red", label: "🔴 레드" }, { v: "pink", label: "💗 핑크" },
            { v: "orange", label: "🧡 오렌지" }, { v: "off", label: "🚫 없음" },
          ];

          // 인스턴스 변경 즉시 해당 인스턴스 오버레이로 라이브 전송(inst 매칭). SYNC 캐시로 재연결/새로고침에도 복원.
          const sendInstConfig = (inst: string, s: PlaqueInst | null) => {
            const msg: Record<string, unknown> = { type: cfgType, inst, nickname: s?.nickname ?? "", level: s?.level ?? 0 };
            // 글자 크기 배율 — 오버레이가 --txt 로 받아 카드/상패 안 텍스트만 키운다(전체 크기와 별개).
            msg.textScale = s?.textScale ?? 1;
            if (!isBar) msg.theme = s?.theme ?? "classic";
            msg.heart = s?.heart ?? (isBar ? "orange" : "heart6");
            if (isBar) { msg.kind = s?.barKind ?? "member"; msg.auto = s?.auto === true; }
            if (kind === "plaque") msg.levelColor = s?.levelColor ?? "";
            iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
            const tikke = (window as unknown as TikkeWindow).tikke;
            void tikke?.overlay?.send(msg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
          };
          const saveInsts = (next: PlaqueInst[]) => {
            const json = JSON.stringify(next);
            setConfig((p) => ({ ...p, [instsKey]: json })); void saveSetting(instsKey, json);
          };
          const addInst = () => {
            const id = newPlaqueId();
            const next = [...insts, { id, nickname: "", level: 0 }];
            saveInsts(next);
            setConfig((p) => ({ ...p, [activeKey]: id })); void saveSetting(activeKey, id);
          };
          const removeInst = (id: string) => {
            const next = insts.filter((x) => x.id !== id);
            saveInsts(next);
            sendInstConfig(id, null); // 오버레이 비우기
            if (activeId === id) { const na = next[0]?.id ?? ""; setConfig((p) => ({ ...p, [activeKey]: na })); void saveSetting(activeKey, na); }
          };
          const patch = (part: Partial<PlaqueInst>) => {
            if (!cur) return;
            const upd = { ...cur, ...part };
            saveInsts(insts.map((x) => (x.id === cur.id ? upd : x)));
            sendInstConfig(cur.id, upd);
          };

          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 8, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", flex: 1 }}>🎖 상패 목록 — 하나당 개별 URL</div>
                <button type="button" onClick={addInst}
                  style={{ padding: "5px 12px", borderRadius: 6, border: "none", background: "var(--primary)", color: "#fff", fontSize: 12, fontWeight: 700, cursor: "pointer" }}>+ 추가</button>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>[+ 추가]로 상패를 하나씩 만들고 닉네임·레벨 등록. 각 상패는 개별 URL(선택 후 위 <b>URL 복사</b>) → TTLS에 각각 배치. 시간 제한 없이 상시 표시.</div>

              {insts.length === 0 && (
                <div style={{ fontSize: 12, color: "var(--text-dim)", padding: "12px 0", textAlign: "center" }}>등록된 상패가 없습니다. [+ 추가]를 눌러 시작하세요.</div>
              )}
              {insts.length > 0 && (
                <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  {insts.map((en, i) => {
                    const sel = en.id === activeId;
                    return (
                      <div key={en.id} onClick={() => { setConfig((p) => ({ ...p, [activeKey]: en.id })); void saveSetting(activeKey, en.id); }}
                        style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", borderRadius: 6, cursor: "pointer",
                          border: sel ? "1px solid var(--primary)" : "1px solid var(--border)", background: sel ? "rgba(0,242,234,0.08)" : "var(--surface-2)" }}>
                        <span style={{ fontSize: 11, color: "var(--text-dim)", flexShrink: 0 }}>{i + 1}</span>
                        <span style={{ flex: 1, fontSize: 12, color: "var(--text)", fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{en.nickname || "(닉네임 없음)"}</span>
                        <span style={{ fontSize: 12, color: "#FFD200", fontWeight: 700, flexShrink: 0 }}>Lv {en.level}</span>
                        <button type="button" onClick={(e) => { e.stopPropagation(); removeInst(en.id); }}
                          style={{ border: "none", background: "var(--border)", color: "var(--text)", borderRadius: "50%", width: 18, height: 18, cursor: "pointer", fontSize: 11, lineHeight: 1, flexShrink: 0 }}>×</button>
                      </div>
                    );
                  })}
                </div>
              )}

              {cur && (<>
                <div style={{ display: "flex", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>
                  <input type="text" placeholder="닉네임" value={cur.nickname}
                    onChange={(e) => patch({ nickname: e.target.value.slice(0, 40) })}
                    style={{ ...baseInput, flex: 1 }} />
                  <input type="text" placeholder="Lv" inputMode="numeric" value={cur.level || ""}
                    onChange={(e) => patch({ level: Math.max(0, Math.floor(Number(e.target.value.replace(/[^\d]/g, "")) || 0)) })}
                    style={{ ...baseInput, width: 64 }} />
                </div>

                {isBar && (() => { const bk = cur.barKind === "sponsor" ? "sponsor" : "member"; const auto = cur.auto === true; return (<>
                <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>🏅 레벨 종류</div>
                <div style={{ display: "flex", gap: 6 }}>
                  {[{ v: "member", label: "👥 팀멤버 레벨" }, { v: "sponsor", label: "💎 선물 후원자 레벨" }].map((k) => (
                    <button key={k.v} type="button" onClick={() => patch({ barKind: k.v === "sponsor" ? "sponsor" : undefined })}
                      style={{ flex: 1, padding: "6px 4px", borderRadius: 6, fontSize: 11, cursor: "pointer",
                        border: bk === k.v ? "1px solid var(--primary)" : "1px solid var(--border)",
                        background: bk === k.v ? "var(--primary)" : "var(--surface-2)",
                        color: bk === k.v ? "#fff" : "var(--text-dim)" }}>{k.label}</button>
                  ))}
                </div>
                <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>⚡ 자동 인식</div>
                <button type="button" onClick={() => patch({ auto: auto ? undefined : true })}
                  style={{ padding: "7px 10px", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
                    border: auto ? "1px solid var(--primary)" : "1px solid var(--border)",
                    background: auto ? "var(--primary)" : "var(--surface-2)", color: auto ? "#fff" : "var(--text-dim)" }}>
                  {auto ? "자동 인식 켜짐 — 레벨업이 뜨면 바로 표시" : "자동 인식 꺼짐 — 닉네임·레벨 직접 입력"}
                </button>
                <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                  켜면 방송에서 {bk === "sponsor" ? "선물 후원자" : "팀멤버"} 레벨업이 발생할 때마다 그 사람으로 자동 갱신됩니다. 직접 입력할 필요 없습니다.
                </div>
                </>); })()}

                {!isBar && (<>
                <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>🎨 테마</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {THEMES.map((t) => (
                    <button key={t.v} type="button" onClick={() => patch({ theme: t.v })}
                      style={{ flex: "1 1 30%", padding: "6px 4px", borderRadius: 6, fontSize: 11, cursor: "pointer",
                        border: (cur.theme ?? "classic") === t.v ? "1px solid var(--primary)" : "1px solid var(--border)",
                        background: (cur.theme ?? "classic") === t.v ? "var(--primary)" : "var(--surface-2)",
                        color: (cur.theme ?? "classic") === t.v ? "#fff" : "var(--text-dim)" }}>{t.label}</button>
                  ))}
                </div>
                </>)}

                {(() => { const defaultHeart = isBar ? "orange" : "heart6";
                  const sponsorBar = isBar && cur.barKind === "sponsor";
                  if (sponsorBar) return (
                    <div style={{ fontSize: 11, color: "var(--text-dim)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>
                      💎 후원 배지는 레벨에 따라 자동으로 정해집니다 — 40 미만은 다이아, 40 이상은 육각 젬.
                    </div>);
                  return (<>
                <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>💗 하트 배지</div>
                {!isBar && <div style={{ fontSize: 11, color: "var(--text-dim)" }}>레벨 40 이상은 자동 레드젬. 아래는 40 미만일 때.</div>}
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {HEARTS.map((h) => (
                    <button key={h.v} type="button" onClick={() => patch({ heart: h.v })}
                      style={{ flex: "1 1 30%", padding: "6px 4px", borderRadius: 6, fontSize: 11, cursor: "pointer",
                        border: (cur.heart ?? defaultHeart) === h.v ? "1px solid var(--primary)" : "1px solid var(--border)",
                        background: (cur.heart ?? defaultHeart) === h.v ? "var(--primary)" : "var(--surface-2)",
                        color: (cur.heart ?? defaultHeart) === h.v ? "#fff" : "var(--text-dim)" }}>{h.label}</button>
                  ))}
                </div>
                </>); })()}

                {kind === "plaque" && (<>
                  <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>🔢 레벨 숫자 색</div>
                  <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                    <input type="color" value={cur.levelColor || "#f5c040"}
                      onChange={(e) => patch({ levelColor: e.target.value })}
                      style={{ width: 40, height: 29, padding: 0, border: "1px solid var(--border)", borderRadius: 5, background: "var(--surface-2)", cursor: "pointer" }} />
                    <span style={{ fontSize: 11, color: "var(--text-dim)", flex: 1 }}>{cur.levelColor || "테마 골드 (기본)"}</span>
                    {cur.levelColor && <button type="button" onClick={() => patch({ levelColor: "" })}
                      style={{ fontSize: 11, padding: "4px 8px", borderRadius: 5, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text-dim)", cursor: "pointer" }}>기본값</button>}
                  </div>
                </>)}

                {/* 글자 크기 — 카드/상패 안 텍스트만 키운다. 전체 크기(?scale)와 별개라
                    소스 크기는 그대로 두고 닉네임·레벨만 키우고 싶을 때 쓴다. */}
                <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>🔠 글자 크기</div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input
                    type="range" min={0.5} max={2.5} step={0.05}
                    value={cur.textScale ?? 1}
                    onChange={(e) => patch({ textScale: parseFloat(e.target.value) })}
                    style={{ flex: 1, accentColor: "var(--primary)", cursor: "pointer" }}
                  />
                  <span style={{ fontSize: 12, color: "var(--text)", minWidth: 42, textAlign: "right", fontVariantNumeric: "tabular-nums" }}>
                    {(cur.textScale ?? 1).toFixed(2)}x
                  </span>
                  {(cur.textScale ?? 1) !== 1 && (
                    <button type="button" onClick={() => patch({ textScale: 1 })}
                      style={{ fontSize: 11, padding: "4px 8px", borderRadius: 5, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text-dim)", cursor: "pointer" }}>기본값</button>
                  )}
                </div>
              </>)}

              <div style={{ fontSize: 11, color: "var(--text-dim)", borderTop: "1px solid var(--border)", paddingTop: 8, marginTop: 2 }}>
                상패마다 URL이 다름(목록서 선택 후 URL 복사 → TTLS에 각각 배치). 편집은 <b>즉시 오버레이 반영</b>, 새로고침해도 유지.
              </div>
            </div>
          );
        })()}

        {/* 진화 펫 다이아 임계값 설정 */}
        {card.id === "live-pet" && (() => {
          const d1 = Number(config.petDiamond1 ?? 100);
          const d2 = Number(config.petDiamond2 ?? 500);
          const d3 = Number(config.petDiamond3 ?? 2000);
          const d4 = Number(config.petDiamond4 ?? 5000);
          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12, width: "100%" };
          const stages = [
            { label: "🐣 부화",     key: "petDiamond1", val: d1, min: 1,    max: d2 - 1  },
            { label: "🐥 새끼",     key: "petDiamond2", val: d2, min: d1 + 1, max: d3 - 1  },
            { label: "🦋 성체",     key: "petDiamond3", val: d3, min: d2 + 1, max: d4 - 1  },
            { label: "✨ 신화",     key: "petDiamond4", val: d4, min: d3 + 1, max: 99999 },
          ] as const;
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>💎 진화 다이아 임계값</div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>단계별 최소 누적 다이아 설정. 낮은 단계 ≤ 높은 단계 순서 유지.</div>
              {stages.map(({ label, key, val }) => (
                <div key={key} style={{ display: "flex", flexDirection: "column", gap: 4 }}>
                  <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                    <label style={{ fontSize: 11, color: "var(--text-dim)" }}>{label} 진화 기준</label>
                    <span style={{ fontSize: 12, fontWeight: 600, color: "#FFD200" }}>{val.toLocaleString()}💎</span>
                  </div>
                  <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
                    <input
                      type="range" min={1} max={50000} step={1} value={val}
                      onChange={(e) => setConfig(prev => ({ ...prev, [key]: Number(e.target.value) }))}
                      onMouseUp={(e) => saveAndPush(key, Number((e.target as HTMLInputElement).value), "live-pet", key.replace("petDiamond", "d"))}
                      style={{ flex: 1, accentColor: "#FFD200", height: 3, cursor: "pointer" }}
                    />
                    <NumberInput
                      min={1} max={50000} value={val}
                      onChangeNum={(n) => setConfig(prev => ({ ...prev, [key]: n }))}
                      onBlurNum={(n) => saveAndPush(key, n, "live-pet", key.replace("petDiamond", "d"))}
                      style={{ ...baseInput, width: 80, flexShrink: 0 }}
                    />
                  </div>
                </div>
              ))}
            </div>
          );
        })()}

        {/* 앵커 리그 배지 설정 */}
        {card.id === "anchor-badge" && (() => {
          const username = String(config.anchorBadgeUsername ?? "");
          const scale = Number(config.anchorBadgeScale ?? 1);
          const abTheme = String(config.anchorBadgeTheme ?? "pop");
          // 설정 변경을 열려있는 오버레이(WS/클라우드) + 미리보기 iframe에 즉시 push — URL 재복사 불필요
          const pushCfg = (over: Record<string, unknown>) => {
            const c = { ...config, ...over };
            const msg = {
              type: "anchor-badge-config",
              theme: String(c.anchorBadgeTheme ?? "pop"),
              show: {
                tier: c.anchorBadgeShowTier !== false,
                time: c.anchorBadgeShowTime !== false,
              },
            };
            iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
            const tikke = (window as unknown as TikkeWindow).tikke;
            void tikke?.overlay?.send(msg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
          };
          const inp: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12, width: "100%" };
          const showItems: Array<{ key: string; label: string }> = [
            { key: "anchorBadgeShowTier", label: "티어 + 조각 젬" },
            { key: "anchorBadgeShowTime", label: "라운드 남은시간" },
          ];
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🏅 앵커 배지 설정</div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>연결한 계정으로 자동 입력됨. 다른 계정을 보려면 직접 수정 (@ 제외). 리그 데이터 없으면 오버레이 표시 안 됨.</div>
              <input
                type="text"
                placeholder="username (@ 제외)"
                value={username}
                onChange={(e) => setConfig(prev => ({ ...prev, anchorBadgeUsername: e.target.value }))}
                onBlur={(e) => void saveSetting("anchorBadgeUsername", e.target.value.trim())}
                style={inp}
              />
              {/* 데이터 상태 — 배지가 리그 이름만 나올 때 이유와 해결법 */}
              {abStatus && (!abStatus.found || abStatus.stale) && (
                <div style={{ fontSize: 11, lineHeight: 1.5, color: "#f5b942", background: "rgba(245,185,66,0.08)", border: "1px solid rgba(245,185,66,0.3)", borderRadius: 6, padding: "6px 8px" }}>
                  {!abStatus.found
                    ? "⚠ 이 아이디의 리그 데이터가 아직 없어 배지가 표시되지 않습니다."
                    : `⚠ 오늘 리그 데이터가 아직 없습니다${abStatus.ageH != null ? ` (마지막 수집 ${abStatus.ageH < 48 ? `${abStatus.ageH}시간` : `${Math.floor(abStatus.ageH / 24)}일`} 전)` : ""}. 배지에는 '오늘 리그 점수 집계 중'으로 나옵니다.`}
                  <br />
                  {abStatus.session === false
                    ? "TikTok 로그인이 필요합니다 — 연결 화면에서 TikTok 로그인 후 이 계정 방송에 연결하면 3분마다 갱신됩니다."
                    : "이 계정 방송에 Tikke를 연결해 두면 3분마다 갱신됩니다."}
                </div>
              )}
              {/* 테마 변형 (리그 팝 베이스) */}
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <label style={{ fontSize: 11, color: "var(--text-dim)" }}>테마 스타일</label>
                <select value={abTheme} style={inp}
                  onChange={(e) => { const v = e.target.value; setConfig(prev => ({ ...prev, anchorBadgeTheme: v })); void saveSetting("anchorBadgeTheme", v); pushCfg({ anchorBadgeTheme: v }); }}>
                  <option value="pop">팝 (리그색 아웃라인) — 기본</option>
                  <option value="neon">네온 글로우 (시안)</option>
                  <option value="gold">골드 (리그 무관 금장)</option>
                  <option value="dark">다크 카드 (반투명 배경)</option>
                  <option value="clean">클린 (아웃라인 없이 소프트 섀도)</option>
                </select>
              </div>
              {/* 크기 비율 */}
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>크기 비율</label>
                  <NumberInput min={0.5} max={2} step={0.1} value={scale}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, anchorBadgeScale: n }))}
                    onBlurNum={(n) => void saveSetting("anchorBadgeScale", n)}
                    style={inp} />
                </div>
              </div>
              {/* 표시 항목 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                <label style={{ fontSize: 11, color: "var(--text-dim)" }}>표시 항목</label>
                <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6 }}>
                  {showItems.map(({ key, label }) => {
                    const on = config[key] !== false;
                    return (
                      <label key={key} style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text)", cursor: "pointer" }}>
                        <input type="checkbox" checked={on}
                          onChange={(e) => { const v = e.target.checked; setConfig(prev => ({ ...prev, [key]: v })); void saveSetting(key, v); pushCfg({ [key]: v }); }} />
                        {label}
                      </label>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })()}

        {/* 환영 배너 설정 */}
        {card.id === "welcome-banner" && (() => {
          const duration = Number(config.welcomeDuration ?? 4500);
          const maxStack = Number(config.welcomeMaxStack ?? 4);
          const onChat = !!config.welcomeOnChat;
          const dedup = Number(config.welcomeDedupMs ?? 10000);
          const wScale = Number(config.welcomeScale ?? 100);
          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 };
          // 설정 변경 즉시 오버레이에 반영 (URL 재복사 불필요)
          const pushWelcome = (patch: Record<string, unknown>): void => {
            const msg = {
              type: "welcome_config",
              config: {
                duration, maxStack, onChat, dedupMs: dedup, scale: wScale / 100,
                ...patch,
              },
            };
            iframeRefs.current[card.id]?.contentWindow?.postMessage(msg, "*");
            // overlay.send 하나로 로컬 WS + 클라우드 룸 양쪽에 나간다 (ipc.ts overlay:send 핸들러)
            const tikke = (window as unknown as TikkeWindow).tikke;
            void tikke?.overlay?.send(msg as Parameters<NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]>["send"]>[0]);
          };
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🌟 환영 배너 설정</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>표시 시간 (ms)</label>
                  <NumberInput min={1500} max={20000} step={500} value={duration}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, welcomeDuration: n }))}
                    onBlurNum={(n) => { void saveSetting("welcomeDuration", n); pushWelcome({ duration: n }); }}
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>최대 동시 표시</label>
                  <NumberInput min={1} max={10} value={maxStack}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, welcomeMaxStack: n }))}
                    onBlurNum={(n) => { void saveSetting("welcomeMaxStack", n); pushWelcome({ maxStack: n }); }}
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>중복 차단 (ms)</label>
                  <NumberInput min={2000} max={300000} step={1000} value={dedup}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, welcomeDedupMs: n }))}
                    onBlurNum={(n) => { void saveSetting("welcomeDedupMs", n); pushWelcome({ dedupMs: n }); }}
                    style={baseInput} />
                </div>
              </div>
              <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                <label style={{ fontSize: 10, color: "var(--text-dim)" }}>배너 크기 — 글씨가 작으면 키우세요 ({wScale}%)</label>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <input type="range" min={50} max={250} step={5} value={wScale} style={{ flex: 1, accentColor: "var(--primary)" }}
                    onChange={(e) => setConfig(prev => ({ ...prev, welcomeScale: Number(e.target.value) }))}
                    onMouseUp={(e) => { const n = Number((e.target as HTMLInputElement).value); void saveSetting("welcomeScale", n); pushWelcome({ scale: n / 100 }); }}
                    onKeyUp={(e) => { const n = Number((e.target as HTMLInputElement).value); void saveSetting("welcomeScale", n); pushWelcome({ scale: n / 100 }); }} />
                  <span style={{ fontSize: 11, color: "var(--text-muted)", width: 42, textAlign: "right" }}>{wScale}%</span>
                </div>
                <div style={{ fontSize: 10, color: "var(--text-dim)" }}>
                  바꾸는 즉시 오버레이에 반영됩니다. URL을 다시 복사할 필요 없습니다.
                </div>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text)", cursor: "pointer" }}>
                <input type="checkbox" checked={onChat}
                  onChange={(e) => { const v = e.target.checked; setConfig(prev => ({ ...prev, welcomeOnChat: v })); void saveSetting("welcomeOnChat", v); pushWelcome({ onChat: v }); }} />
                채팅 첫 발화 시도 환영 (TikTok이 일부 룸에서 member 이벤트 안 보낼 때)
              </label>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                같은 사용자가 차단 시간 내 재입장 시 다시 표시 안 함. TikTok이 silent join 시 member 이벤트 누락 가능 → 채팅 fallback 켜기 권장.
              </div>
            </div>
          );
        })()}

        {/* 레드카펫 설정 */}
        {card.id === "red-carpet" && (() => {
          const showDiamond = config.redCarpetShowDiamond !== false && config.redCarpetShowDiamond !== "false";
          const showVisit = config.redCarpetShowVisit !== false && config.redCarpetShowVisit !== "false";
          const minTier = String(config.redCarpetMinTier ?? "regular");
          const duration = Number(config.redCarpetDuration ?? 6500);
          const dedupSec = Math.round(Number(config.redCarpetDedupMs ?? 60000) / 1000);
          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 };
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🎬 레드카펫 설정</div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>최소 등급</label>
                  <select value={minTier}
                    onChange={(e) => { const v = e.target.value; setConfig(prev => ({ ...prev, redCarpetMinTier: v })); saveAndPush("redCarpetMinTier", v, "red-carpet", "minTier"); }}
                    style={baseInput}>
                    <option value="regular">단골 이상</option>
                    <option value="vip">VIP 이상</option>
                    <option value="legend">레전드만</option>
                  </select>
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>표시 시간 (ms)</label>
                  <NumberInput min={3000} max={20000} step={500} value={duration}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, redCarpetDuration: n }))}
                    onBlurNum={(n) => saveAndPush("redCarpetDuration", n, "red-carpet", "duration")}
                    style={baseInput} />
                </div>
                <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
                  <label style={{ fontSize: 10, color: "var(--text-dim)" }}>재등장 쿨타임 (초)</label>
                  <NumberInput min={10} max={3600} step={10} value={dedupSec}
                    onChangeNum={(n) => setConfig(prev => ({ ...prev, redCarpetDedupMs: n * 1000 }))}
                    onBlurNum={(n) => saveAndPush("redCarpetDedupMs", Math.max(10, n) * 1000, "red-carpet", "dedupMs")}
                    style={baseInput} />
                </div>
              </div>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text)", cursor: "pointer" }}>
                <input type="checkbox" checked={showDiamond}
                  onChange={(e) => { const v = e.target.checked; setConfig(prev => ({ ...prev, redCarpetShowDiamond: v })); saveAndPush("redCarpetShowDiamond", v, "red-carpet", "showDiamond"); }} />
                💎 누적 다이아 표시
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text)", cursor: "pointer" }}>
                <input type="checkbox" checked={showVisit}
                  onChange={(e) => { const v = e.target.checked; setConfig(prev => ({ ...prev, redCarpetShowVisit: v })); saveAndPush("redCarpetShowVisit", v, "red-carpet", "showVisit"); }} />
                👣 방문 횟수 표시
              </label>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 12, color: "var(--text)", cursor: "pointer" }}>
                <input type="checkbox" checked={config.redCarpetShowProfile !== false && config.redCarpetShowProfile !== "false"}
                  onChange={(e) => { const v = e.target.checked; setConfig(prev => ({ ...prev, redCarpetShowProfile: v })); saveAndPush("redCarpetShowProfile", v, "red-carpet", "showProfile"); }} />
                ✓ TikTok 인증/팔로워 수 표시 (24h 캐시)
              </label>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                누적 다이아/방문 횟수는 단골 자존심상 숨기고 싶을 때 끄세요. tier 배지/태그는 항상 표시. 인증/팔로워는 시청자 입장 시 백그라운드로 TikTok 프로필 자동 페치. 재등장 쿨타임은 같은 시청자가 재입장해도 이 시간 안에는 다시 안 뜨게 막는 값 (최소 10초).
              </div>
            </div>
          );
        })()}

        {/* 선물 추첨 박스 설정 */}
        {card.id === "gift-raffle" && (() => {
          const minDia = Number(config.raffleMinDiamond ?? 10);
          const baseInput: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12 };
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🎰 추첨 자격 조건</div>
              <div style={{ display: "flex", flexDirection: "column", gap: 3, maxWidth: 200 }}>
                <label style={{ fontSize: 10, color: "var(--text-dim)" }}>최소 다이아 선물</label>
                <NumberInput min={0} value={minDia}
                  onChangeNum={(n) => setConfig(prev => ({ ...prev, raffleMinDiamond: n }))}
                  onBlurNum={(n) => saveAndPush("raffleMinDiamond", n, "gift-raffle", "minDiamond")}
                  style={baseInput} />
              </div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>
                해당 다이아 이상 선물 보낸 시청자 자동 참여. "추첨 시작" 버튼으로 당첨자 뽑기.
              </div>
            </div>
          );
        })()}

        {/* dB 측정기 — 배경 투명도 */}
        {card.id === "dbmeter" && (() => {
          const op = Number(config.dbmeterBgOpacity ?? 0.85);
          return (
            <div style={{ display: "flex", flexDirection: "column", gap: 10, borderTop: "1px solid var(--border)", paddingTop: 12 }}>
              <div style={{ fontWeight: 700, fontSize: 12, color: "var(--text)" }}>🎚 배경 투명도</div>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <input type="range" min={0} max={1} step={0.05} value={op}
                  onChange={(e) => setConfig(prev => ({ ...prev, dbmeterBgOpacity: Number(e.target.value) }))}
                  onMouseUp={(e) => saveAndPush("dbmeterBgOpacity", Number((e.target as HTMLInputElement).value), "dbmeter", "bgOpacity")}
                  style={{ flex: 1, accentColor: "var(--primary)" }} />
                <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 36, textAlign: "right" }}>{Math.round(op * 100)}%</span>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>다크 박스 배경만 조절. 미터/텍스트/외곽선은 그대로.</div>
            </div>
          );
        })()}

        {/* 자동 트리거 안내 (설정 없는 카드) */}
        {(card.id === "gift-tornado" || card.id === "cam-frame" || card.id === "emoji-rain" || card.id === "light-stick") && (
          <div style={{ fontSize: 11, color: "var(--text-dim)", borderTop: "1px solid var(--border)", paddingTop: 10, lineHeight: 1.6 }}>
            {card.id === "gift-tornado" && "별도 설정 없음. 선물 수신 시 자동으로 회오리 효과 발사 (다이아 강도 비례)."}
            {card.id === "cam-frame" && "별도 설정 없음. 선물·좋아요 강도에 따라 자동 테두리 글로우 강해짐."}
            {card.id === "emoji-rain" && "별도 설정 없음. 채팅 이모지 + emote + 선물 자동 트리거."}
            {card.id === "light-stick" && "별도 설정 없음. 좋아요·선물 시 자동 빛 점멸."}
          </div>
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
        {!dc && card.id !== "menu-board" && card.id !== "roulette" && card.id !== "roulette-circular" && card.id !== "sig-roulette" && card.id !== "fireworks" && card.id !== "goal-bar" && card.id !== "big-spender" && card.id !== "welcome-banner" && card.id !== "gift-raffle" && card.id !== "gift-tornado" && card.id !== "cam-frame" && card.id !== "emoji-rain" && card.id !== "light-stick" && card.id !== "dbmeter" && (
          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0, lineHeight: 1.6 }}>
            {card.id === "translation" && "번역 자막 페이지에서 세부 설정을 변경할 수 있습니다."}
            {card.id === "menu-board" && "선물 브라우저 → 메뉴판 탭에서 설정합니다."}
            {card.id === "timer" && "타이머 탭에서 설정합니다."}
          </p>
        )}
      </div>
    );
  }

  function reloadAll(): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    setReloading(true);
    // WS 클라이언트 (TikTok LIVE Studio) 전송
    void tikke?.overlay?.reloadAll?.();
    // 앱 내 iframe 전체 새로고침
    for (const iframe of Object.values(iframeRefs.current)) {
      if (iframe?.contentWindow) {
        try { iframe.contentWindow.location.reload(); } catch {
          // cross-origin fallback: src 재할당
          const src = iframe.src; iframe.src = ""; iframe.src = src;
        }
      }
    }
    setTimeout(() => setReloading(false), 1500);
  }

  // 이 카드(현재 variant)만 새로고침 — target 포함 필수 (target 없는 reload는 전체 오버레이가 리로드됨)
  function reloadOne(card: OverlayCard): void {
    const target = activeVariant(card)?.id ?? card.id;
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.overlay?.send({ type: "reload", target });
    // 앱 내 미리보기 iframe — reload-patch postMessage 경로가 pathname으로 target 판별
    try { iframeRefs.current[card.id]?.contentWindow?.postMessage({ type: "reload", target }, "*"); } catch {}
  }

  return (
    <div style={{ padding: 24, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 20 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
        {!category && selectedId && (
          <button
            onClick={() => setSelectedId(null)}
            style={{ padding: "6px 14px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface)", color: "var(--text-muted)", fontSize: 12, fontWeight: 700, cursor: "pointer" }}
          >
            ← 목록
          </button>
        )}
        <h1 style={{ fontSize: 22, fontWeight: 700, flex: 1 }}>이벤트 오버레이</h1>
        <button
          onClick={reloadAll}
          disabled={reloading}
          style={{
            display: "flex", alignItems: "center", gap: 6,
            padding: "6px 14px", borderRadius: 8, border: "1px solid var(--border)",
            background: reloading ? "rgba(99,102,241,0.15)" : "var(--surface)",
            color: reloading ? "#818CF8" : "var(--text-muted)",
            fontSize: 12, fontWeight: 600, cursor: reloading ? "default" : "pointer",
            transition: "all 0.2s",
          }}
        >
          <span style={{ display: "inline-block", animation: reloading ? "spin 0.8s linear infinite" : "none" }}>🔄</span>
          {reloading ? "새로고침 중..." : "전체 새로고침"}
        </button>
      </div>
      <style>{`@keyframes spin{from{transform:rotate(0deg)}to{transform:rotate(360deg)}}`}</style>


      {/* 메인 브라우저 모드 — 좌측 카테고리 인덱스 + 우측 섹션 그리드 */}
      {!category && !selectedId && (() => {
        const browsable = OVERLAYS.filter((c) => c.id !== "gift-fx");
        const q = browseQuery.trim().toLowerCase();
        const matches = (c: OverlayCard): boolean =>
          !q || c.name.toLowerCase().includes(q) || (c.description || "").toLowerCase().includes(q) || (c.tags || []).some((t) => t.toLowerCase().includes(q));
        const byCat = (key: string): OverlayCard[] => browsable.filter((c) => (getCategory(c) ?? "etc") === key && matches(c));
        const isFav = (c: OverlayCard): boolean => !!config[`overlayFav:${c.id}`] || activeRuleOverlayTypes.has(c.id);
        const favs = browsable.filter((c) => isFav(c) && matches(c));
        const gameMatches = GAME_PAGES.filter((g) => !q || g.name.toLowerCase().includes(q) || g.desc.toLowerCase().includes(q) || "게임".includes(q));
        const idxTitle: React.CSSProperties = { textAlign: "left", padding: "7px 10px", borderRadius: 8, border: "none", background: "transparent", color: "var(--text-muted)", fontSize: 11, fontWeight: 800, cursor: "pointer", letterSpacing: 0.3 };
        const idxItem: React.CSSProperties = { textAlign: "left", padding: "5px 10px 5px 18px", borderRadius: 7, border: "none", background: "transparent", color: "var(--text-dim)", fontSize: 12, cursor: "pointer", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", width: "100%" };
        // 이모지 폭이 제각각이라 텍스트 시작점이 어긋남 — 이모지를 고정폭 칸에 넣어 정렬
        const idxLabel = (name: string): React.ReactNode => {
          const sp = name.split(" ");
          if (sp.length < 2) return name;
          return (<><span style={{ display: "inline-block", width: 22, textAlign: "center" }}>{sp[0]}</span>{sp.slice(1).join(" ")}</>);
        };
        const secTitle: React.CSSProperties = { fontSize: 14, fontWeight: 800, color: "var(--text)", display: "flex", alignItems: "center", gap: 8 };
        const tile = (card: OverlayCard): React.ReactElement => {
          const sp = card.name.split(" ");
          const icon = sp[0];
          const title = sp.slice(1).join(" ") || card.name;
          const desc = (card.description || "").split("\n")[0];
          const pageLink = PAGE_LINKS[card.id];
          return (
            <div
              key={card.id}
              onClick={() => { if (pageLink && onNavigatePage) onNavigatePage(pageLink); else setSelectedId(card.id); }}
              style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 14px 12px", cursor: "pointer", display: "flex", flexDirection: "column", gap: 7, transition: "border-color .15s, transform .15s" }}
              onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(0,242,234,0.45)"; e.currentTarget.style.transform = "translateY(-2px)"; }}
              onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.transform = "none"; }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 24, lineHeight: 1 }}>{icon}</span>
                <div style={{ flex: 1 }} />
                {pageLink && onNavigatePage && <span style={{ fontSize: 10, color: "var(--text-dim)" }}>패널 →</span>}
                {isFav(card) && <span style={{ fontSize: 12 }} title="사용 중 (별표/자동 룰)">⭐</span>}
              </div>
              <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>{title}</div>
              <div style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.5, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{desc}</div>
            </div>
          );
        };
        const grid = (cards: OverlayCard[]): React.ReactElement => (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 10 }}>{cards.map(tile)}</div>
        );
        const noResult = favs.length === 0 && gameMatches.length === 0 && BROWSE_SECTIONS.every((s) => byCat(s.key).length === 0);
        return (
          <div style={{ display: "flex", gap: 16, alignItems: "flex-start" }}>
            {/* 좌측 인덱스 */}
            <div style={{ width: 200, flexShrink: 0, position: "sticky", top: 0, maxHeight: "calc(100vh - 130px)", overflowY: "auto", display: "flex", flexDirection: "column", gap: 2, paddingRight: 4 }}>
              <input
                value={browseQuery}
                onChange={(e) => setBrowseQuery(e.target.value)}
                placeholder="오버레이 검색..."
                style={{ padding: "8px 10px", borderRadius: 8, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)", fontSize: 12, marginBottom: 6, outline: "none" }}
              />
              {favs.length > 0 && (
                <button onClick={() => sectionRefs.current["fav"]?.scrollIntoView({ behavior: "smooth" })} style={idxTitle}
                  onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-muted)"; }}>
                  {idxLabel("⭐ 사용 중")}
                </button>
              )}
              {BROWSE_SECTIONS.map((sec) => {
                const cards = byCat(sec.key);
                // 게임 그룹 — 룰렛/뽑기 다음에 삽입 (페이지 이동 항목)
                const gameGroup = sec.key === "roulette" && gameMatches.length > 0 ? (
                  <div key="games-idx" style={{ display: "flex", flexDirection: "column", gap: 1, marginBottom: 3 }}>
                    <button onClick={() => sectionRefs.current["games"]?.scrollIntoView({ behavior: "smooth" })} style={idxTitle}
                      onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; }}
                      onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-muted)"; }}>
                      {idxLabel("🎮 게임")}
                    </button>
                    {gameMatches.map((g) => (
                      <button key={g.page} onClick={() => onNavigatePage?.(g.page)} style={idxItem}
                        onMouseEnter={(e) => { e.currentTarget.style.color = "var(--primary)"; e.currentTarget.style.background = "rgba(0,229,255,0.06)"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; e.currentTarget.style.background = "transparent"; }}>
                        {idxLabel(g.name)}
                      </button>
                    ))}
                  </div>
                ) : null;
                if (cards.length === 0) return gameGroup;
                return (
                  <React.Fragment key={sec.key}>
                    <div style={{ display: "flex", flexDirection: "column", gap: 1, marginBottom: 3 }}>
                      <button onClick={() => sectionRefs.current[sec.key]?.scrollIntoView({ behavior: "smooth" })} style={idxTitle}
                        onMouseEnter={(e) => { e.currentTarget.style.color = "var(--text)"; }}
                        onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-muted)"; }}>
                        {idxLabel(sec.title)}
                      </button>
                      {cards.map((c) => (
                        <button key={c.id} onClick={() => { const link = PAGE_LINKS[c.id]; if (link && onNavigatePage) onNavigatePage(link); else setSelectedId(c.id); }} style={idxItem}
                          onMouseEnter={(e) => { e.currentTarget.style.color = "var(--primary)"; e.currentTarget.style.background = "rgba(0,229,255,0.06)"; }}
                          onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; e.currentTarget.style.background = "transparent"; }}>
                          {idxLabel(c.name)}
                        </button>
                      ))}
                    </div>
                    {gameGroup}
                  </React.Fragment>
                );
              })}
            </div>
            {/* 우측 섹션 그리드 */}
            <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 26, minWidth: 0 }}>
              {favs.length > 0 && (
                <div ref={(el) => { sectionRefs.current["fav"] = el; }} style={{ display: "flex", flexDirection: "column", gap: 10, scrollMarginTop: 8 }}>
                  <div style={secTitle}>⭐ 사용 중 <span style={{ fontSize: 10, fontWeight: 400, color: "var(--text-dim)" }}>별표 표시 + 자동 룰 활성</span></div>
                  {grid(favs)}
                </div>
              )}
              {BROWSE_SECTIONS.map((sec) => {
                const cards = byCat(sec.key);
                // 게임 섹션 — 룰렛/뽑기 다음. 타일 클릭 시 게임 호스트 패널 페이지로 이동
                const gameSection = sec.key === "roulette" && gameMatches.length > 0 ? (
                  <div key="games" ref={(el) => { sectionRefs.current["games"] = el; }} style={{ display: "flex", flexDirection: "column", gap: 10, scrollMarginTop: 8 }}>
                    <div style={secTitle}>🎮 게임 <span style={{ fontSize: 10, fontWeight: 400, color: "var(--text-dim)" }}>클릭 시 게임 패널로 이동</span></div>
                    <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(190px, 1fr))", gap: 10 }}>
                      {gameMatches.map((g) => {
                        const sp = g.name.split(" ");
                        return (
                          <div
                            key={g.page}
                            onClick={() => onNavigatePage?.(g.page)}
                            style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "14px 14px 12px", cursor: "pointer", display: "flex", flexDirection: "column", gap: 7, transition: "border-color .15s, transform .15s" }}
                            onMouseEnter={(e) => { e.currentTarget.style.borderColor = "rgba(0,242,234,0.45)"; e.currentTarget.style.transform = "translateY(-2px)"; }}
                            onMouseLeave={(e) => { e.currentTarget.style.borderColor = "var(--border)"; e.currentTarget.style.transform = "none"; }}
                          >
                            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                              <span style={{ fontSize: 24, lineHeight: 1 }}>{sp[0]}</span>
                              <div style={{ flex: 1 }} />
                              <span style={{ fontSize: 10, color: "var(--text-dim)" }}>패널 →</span>
                            </div>
                            <div style={{ fontSize: 13, fontWeight: 800, color: "var(--text)" }}>{sp.slice(1).join(" ")}</div>
                            <div style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.5, display: "-webkit-box", WebkitLineClamp: 2, WebkitBoxOrient: "vertical", overflow: "hidden" }}>{g.desc}</div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                ) : null;
                if (cards.length === 0) return gameSection;
                return (
                  <React.Fragment key={sec.key}>
                    <div ref={(el) => { sectionRefs.current[sec.key] = el; }} style={{ display: "flex", flexDirection: "column", gap: 10, scrollMarginTop: 8 }}>
                      <div style={secTitle}>{sec.title} <span style={{ fontSize: 10, fontWeight: 400, color: "var(--text-dim)" }}>{cards.length}개</span></div>
                      {grid(cards)}
                    </div>
                    {gameSection}
                  </React.Fragment>
                );
              })}
              {noResult && (
                <div style={{ padding: 40, textAlign: "center", color: "var(--text-dim)", fontSize: 13 }}>"{browseQuery}" 검색 결과 없음</div>
              )}
            </div>
          </div>
        );
      })()}

      <div style={{ display: "grid", gridTemplateColumns: "1fr", gap: 16 }}>
        {OVERLAYS.filter((card) => {
          if (card.id === "gift-fx") return false;
          const cat = getCategory(card);
          if (category) return cat === category;
          // 메인 eventoverlay: 브라우저에서 선택한 오버레이만 상세 표시
          return card.id === selectedId;
        }).map((card) => {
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
              {/* URL 복사 — 미리보기 있는 카드: 미리보기 위에 표시 */}
              {hasPreview && (
                <div style={{ padding: "10px 16px 8px", display: "flex", flexDirection: "column", gap: 6 }}>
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
                    <button
                      onClick={() => reloadOne(card)}
                      title="이 오버레이만 새로고침 (다른 오버레이는 유지)"
                      style={{
                        padding: "5px 8px", fontSize: 11, borderRadius: 5, cursor: "pointer", flexShrink: 0,
                        background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)",
                      }}
                    >🔄</button>
                  </div>
                  {RECOMMENDED_SIZE[card.id] && (
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 10, color: "var(--text-dim)" }}>📐 Live Studio 권장 크기:</span>
                      <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", fontFamily: "monospace", background: "var(--surface)", padding: "1px 6px", borderRadius: 4 }}>
                        {RECOMMENDED_SIZE[card.id]}
                      </span>
                      <span style={{ fontSize: 10, color: "var(--text-dim)" }}>px</span>
                    </div>
                  )}
                </div>
              )}

              {/* 미리보기 영역 (일부 카드만) */}
              {hasPreview && (() => {
                const variantAR = activeVariant(card)?.aspectRatio;
                const onLoadHandler = () => {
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
                };
                const liveBadge = (
                  <div style={{
                    position: "absolute", top: 8, right: 8, padding: "2px 8px", borderRadius: 4,
                    background: "rgba(0,242,234,0.15)", border: "1px solid rgba(0,242,234,0.3)",
                    color: "var(--primary)", fontSize: 10, fontWeight: 700,
                  }}>LIVE</div>
                );
                const iframeEl = (
                  <iframe
                    ref={(el) => { iframeRefs.current[card.id] = el; }}
                    src={previewUrl(card)}
                    style={{ width: "100%", height: "100%", border: "none", background: "transparent" }}
                    title={card.name}
                    onLoad={onLoadHandler}
                  />
                );
                if (variantAR === "9:16") {
                  return (
                    <div style={{ height: 280, background: "rgba(0,0,0,0.6)", position: "relative", overflow: "hidden", display: "flex", justifyContent: "center" }}>
                      <div style={{ height: "100%", aspectRatio: "9/16", position: "relative", overflow: "hidden" }}>
                        {iframeEl}
                      </div>
                      {liveBadge}
                    </div>
                  );
                }
                if (variantAR === "16:9") {
                  return (
                    <div style={{ width: "100%", aspectRatio: "16/9", background: "rgba(0,0,0,0.6)", position: "relative", overflow: "hidden" }}>
                      {iframeEl}
                      {liveBadge}
                    </div>
                  );
                }
                return (
                  <div style={{ height: 280, background: "rgba(0,0,0,0.6)", position: "relative", overflow: "hidden" }}>
                    {iframeEl}
                    {liveBadge}
                  </div>
                );
              })()}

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
                    <span style={{ fontSize: 14, fontWeight: 700, color: "var(--text)", display: "flex", alignItems: "center", gap: 6 }}>
                      {/* 즐겨찾기 별표 토글 (메인 "사용 중" 페이지 필터용) */}
                      {(() => {
                        const favKey = `overlayFav:${card.id}`;
                        const isFav = !!config[favKey];
                        return (
                          <button
                            onClick={() => { const next = !isFav; setConfig(prev => ({ ...prev, [favKey]: next })); void saveSetting(favKey, next); }}
                            title={isFav ? "즐겨찾기 해제" : "사용 중 표시 (메인 페이지)"}
                            style={{
                              background: "none", border: "none", cursor: "pointer", padding: 0,
                              fontSize: 16, lineHeight: 1, color: isFav ? "#FBBF24" : "rgba(255,255,255,0.25)",
                              filter: isFav ? "drop-shadow(0 0 4px rgba(251,191,36,0.6))" : "none",
                            }}>
                            {isFav ? "★" : "☆"}
                          </button>
                        );
                      })()}
                      {card.name}
                    </span>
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
                <p style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5, margin: 0, whiteSpace: "pre-line" }}>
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

                {/* URL 복사 — 미리보기 없는 카드만 여기에 표시 (미리보기 있는 카드는 미리보기 위에 표시됨) */}
                {!hasPreview && (
                  <>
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
                    {RECOMMENDED_SIZE[card.id] && (
                      <div style={{ display: "flex", alignItems: "center", gap: 6, marginTop: 2 }}>
                        <span style={{ fontSize: 10, color: "var(--text-dim)" }}>📐 Live Studio 권장 크기:</span>
                        <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", fontFamily: "monospace", background: "var(--surface)", padding: "1px 6px", borderRadius: 4 }}>
                          {RECOMMENDED_SIZE[card.id]}
                        </span>
                        <span style={{ fontSize: 10, color: "var(--text-dim)" }}>px</span>
                      </div>
                    )}
                  </>
                )}

                {/* gift-fx 전용 — 캡처된 선물 picker */}
                {card.id === "gift-fx" && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 8 }}>
                    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                      <span style={{ fontSize: 11, color: "var(--text-muted)" }}>캡처된 선물 ({cachedGiftAssets.length})</span>
                      <button onClick={() => void refreshGiftAssets()} style={{ padding: "2px 8px", fontSize: 10, borderRadius: 4, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer" }}>↻ 새로고침</button>
                    </div>
                    {cachedGiftAssets.length === 0 ? (
                      <div style={{ fontSize: 11, color: "var(--text-muted)", padding: 6, background: "var(--surface-2)", borderRadius: 4 }}>
                        라이브에서 선물 (zip/video URL 포함) 받으면 자동 등록됨. 100코인 이상 받아야 함.
                      </div>
                    ) : (
                      <div style={{ display: "flex", gap: 6 }}>
                        <select
                          value={pickedGiftId ?? ""}
                          onChange={(e) => setPickedGiftId(e.target.value ? Number(e.target.value) : null)}
                          style={{ ...baseInput, flex: 1, fontSize: 11 }}
                        >
                          <option value="">선물 선택...</option>
                          {[...cachedGiftAssets].sort((a, b) => (a.videoUrl ? 0 : 1) - (b.videoUrl ? 0 : 1)).map((g) => (
                            <option key={g.giftId} value={g.giftId}>
                              {g.name} ({g.diamond}💎) {g.videoUrl ? "✅ 480p" : g.zipUrl ? "⚠ zip(미확인)" : ""}
                            </option>
                          ))}
                        </select>
                        <button
                          onClick={() => {
                            const g = cachedGiftAssets.find((x) => x.giftId === pickedGiftId);
                            if (!g) return;
                            const action: TestAction = {
                              label: g.name,
                              color: "#FF0050",
                              send: { type: "gift", user: { nickname: "테스터" }, giftName: g.name, giftId: g.giftId, repeatCount: 1, diamondCount: g.diamond, giftPictureUrl: g.picUrl ?? "", giftEffectZipUrl: g.zipUrl ?? "", giftEffectVideoUrl: g.videoUrl ?? "" },
                            };
                            sendTest(card.id, action);
                          }}
                          disabled={pickedGiftId == null}
                          style={{ padding: "4px 14px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: pickedGiftId != null ? "pointer" : "not-allowed", background: pickedGiftId != null ? "#FF005020" : "var(--surface-2)", border: `1px solid ${pickedGiftId != null ? "#FF005060" : "var(--border)"}`, color: pickedGiftId != null ? "#FF0050" : "var(--text-muted)" }}
                        >▷ 재생</button>
                      </div>
                    )}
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
        {fontPreviewText(useLangStore.getState().lang)}
      </div>
    </div>
  );
}
