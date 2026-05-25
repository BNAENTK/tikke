// 새 기능 둘러보기 — v1.8.0 신규 오버레이 + 카테고리 사이드바 소개
import React, { useState } from "react";

interface Feature {
  id: string;
  emoji: string;
  title: string;
  category: string;
  description: string;
  steps: string[];
  tips?: string[];
}

const FEATURES: Feature[] = [
  {
    id: "goal-bar",
    emoji: "🎯",
    title: "목표 달성 바",
    category: "목표 달성",
    description: "다이아 / 팔로워 / 좋아요 목표 진행률을 게이지로 시각화. 일자형 / 원형 두 가지 디자인.",
    steps: [
      "좌측 사이드바 → 이벤트 오버레이 → 🎯 목표 달성 → 목표 달성 바 카드 선택",
      "변형 탭에서 '📊 일자' 또는 '⭕ 원형' 선택",
      "🎯 목표 설정 섹션에서 제목 / 목표 숫자 / 집계 종류(다이아·팔로워·좋아요) 입력",
      "URL 복사 → TikTok LIVE Studio 링크 소스에 붙여넣기",
    ],
    tips: [
      "방송 중 자정 지나도 누적 안 사라짐",
      "시청자가 진행률 보면 후원 동기 자극됨",
    ],
  },
  {
    id: "big-spender",
    emoji: "💥",
    title: "빅 스펜더 풀스크린",
    category: "선물 효과",
    description: "설정한 다이아 이상 후원 시 화면 전체에 폭발 연출. 닉네임 + 선물 + 코인 강조.",
    steps: [
      "선물 효과 → 빅 스펜더 카드 선택",
      "최소 다이아 (예: 1000) + 표시 시간 설정",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: [
      "임계값 이상 후원 시 자동으로 풀스크린 폭발",
      "다음 후원자의 욕심을 자극하는 강한 인상",
    ],
  },
  {
    id: "welcome-banner",
    emoji: "🌟",
    title: "시청자 환영 배너",
    category: "시청자 반응",
    description: "시청자 입장 시 우측 슬라이드인 환영 카드 (닉네임 + 프로필).",
    steps: [
      "시청자 반응 → 환영 배너 카드 선택",
      "표시 시간 + 최대 동시 표시 개수 설정",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: [
      "같은 사용자 30초 내 재입장 자동 차단",
      "친밀도를 높여 단골 시청자 만드는 데 효과",
    ],
  },
  {
    id: "gift-tornado",
    emoji: "🌪️",
    title: "선물 회오리",
    category: "선물 효과",
    description: "선물 수신 시 화면 중앙으로 빨려드는 회오리 파티클. 다이아 강도 비례.",
    steps: [
      "선물 효과 → 선물 회오리 카드 선택",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: ["별도 설정 없이 모든 선물에 자동 발동"],
  },
  {
    id: "cam-frame",
    emoji: "📺",
    title: "카메라 프레임 (네온 테두리)",
    category: "시청자 반응",
    description: "화면 가장자리 네온 테두리. 선물·좋아요 강도에 따라 글로우 강해짐.",
    steps: [
      "시청자 반응 → 카메라 프레임 카드 선택",
      "URL 복사 → TikTok LIVE Studio 가장 위 레이어에 (1920×1080)",
    ],
    tips: ["전체 화면 위에 얹는 장식 — 분위기 한 단계 업"],
  },
  {
    id: "emoji-rain",
    emoji: "💧",
    title: "이모지 비",
    category: "채팅·자막",
    description: "채팅 이모지를 화면 위에서 비처럼 떨어뜨림. 선물·emote 이벤트도 트리거.",
    steps: [
      "채팅·자막 → 이모지 비 카드 선택",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: ["채팅 활성도가 높을수록 화면이 더 풍성"],
  },
  {
    id: "light-stick",
    emoji: "✨",
    title: "응원봉 라이트",
    category: "시청자 반응",
    description: "좋아요 시 화면 가장자리 빛 점멸 + 별 파티클. 콘서트 분위기.",
    steps: ["시청자 반응 → 응원봉 라이트 카드 선택 → URL 복사 → TikTok LIVE Studio에 추가"],
    tips: ["좋아요 많을수록 화면이 빛으로 가득"],
  },
  {
    id: "gift-raffle",
    emoji: "🎰",
    title: "선물 추첨 박스",
    category: "룰렛",
    description: "최소 다이아 이상 선물 보낸 시청자만 자동 추첨에 자동 참여. 당첨자 강조.",
    steps: [
      "룰렛 → 선물 추첨 카드 선택",
      "최소 다이아 자격 입력 (예: 10)",
      "추첨 시작 버튼 → 자동 추첨",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: ["참여자 명단 30초마다 자동 갱신"],
  },
];

const NEW_FEATURES_META = {
  version: "v1.8.0",
  title: "새 오버레이 8종 + 사이드바 카테고리",
  intro: "방송을 한 단계 더 화려하고 인터랙티브하게 만들 8개 신규 오버레이가 추가되었습니다. 사이드바도 기능별 그룹으로 정리되어 빠르게 찾을 수 있습니다.",
};

export function WhatsNew(): React.ReactElement {
  const [activeId, setActiveId] = useState<string>(FEATURES[0].id);
  const active = FEATURES.find((f) => f.id === activeId) ?? FEATURES[0];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {/* Hero */}
      <div style={{
        padding: "28px 32px 20px",
        background: "linear-gradient(135deg, rgba(0,242,234,0.08) 0%, rgba(167,139,250,0.08) 50%, rgba(255,0,80,0.08) 100%)",
        borderBottom: "1px solid var(--border)",
      }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 6 }}>
          <span style={{
            fontSize: 11, fontWeight: 700, letterSpacing: 0.18 + "em", textTransform: "uppercase",
            padding: "3px 10px", borderRadius: 99,
            background: "linear-gradient(135deg,#00F2EA,#FF0050)",
            color: "#000",
          }}>
            {NEW_FEATURES_META.version}
          </span>
          <span style={{ fontSize: 11, color: "var(--text-dim)" }}>새로 추가된 기능</span>
        </div>
        <h1 style={{
          fontSize: 26, fontWeight: 800, lineHeight: 1.15, marginBottom: 8,
          background: "linear-gradient(135deg,#00F2EA,#A78BFA,#FF0050)",
          WebkitBackgroundClip: "text", backgroundClip: "text",
          WebkitTextFillColor: "transparent",
        }}>
          {NEW_FEATURES_META.title}
        </h1>
        <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6, maxWidth: 720 }}>
          {NEW_FEATURES_META.intro}
        </p>
      </div>

      {/* Main */}
      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        {/* 좌측: 기능 리스트 */}
        <div style={{
          width: 260, flexShrink: 0,
          borderRight: "1px solid var(--border)",
          overflowY: "auto",
          padding: "12px 8px",
        }}>
          {FEATURES.map((f) => {
            const isActive = f.id === activeId;
            return (
              <button
                key={f.id}
                onClick={() => setActiveId(f.id)}
                style={{
                  width: "100%", textAlign: "left",
                  padding: "12px 14px",
                  marginBottom: 4,
                  borderRadius: 8,
                  background: isActive ? "rgba(0,242,234,0.08)" : "transparent",
                  border: isActive ? "1px solid rgba(0,242,234,0.3)" : "1px solid transparent",
                  cursor: "pointer",
                  color: isActive ? "var(--text)" : "var(--text-muted)",
                  display: "flex", alignItems: "center", gap: 10,
                  transition: "all 0.15s",
                }}
              >
                <span style={{ fontSize: 22 }}>{f.emoji}</span>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>{f.title}</span>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{f.category}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* 우측: 상세 */}
        <div style={{ flex: 1, overflowY: "auto", padding: "28px 36px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 12 }}>
            <span style={{ fontSize: 56 }}>{active.emoji}</span>
            <div>
              <h2 style={{ fontSize: 24, fontWeight: 800, color: "var(--text)", marginBottom: 4 }}>{active.title}</h2>
              <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 99, background: "rgba(167,139,250,0.12)", color: "#A78BFA", fontWeight: 700, letterSpacing: 0.1 + "em" }}>{active.category}</span>
            </div>
          </div>

          <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.7, marginBottom: 24, paddingLeft: 4 }}>
            {active.description}
          </p>

          <div style={{ marginBottom: 24 }}>
            <h3 style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.18 + "em", textTransform: "uppercase", color: "var(--text-muted)", marginBottom: 12 }}>📝 사용 방법</h3>
            <ol style={{ paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
              {active.steps.map((step, i) => (
                <li key={i} style={{
                  display: "flex", gap: 12, alignItems: "flex-start",
                  padding: "10px 12px",
                  background: "var(--surface-2)",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  fontSize: 13, color: "var(--text)",
                  lineHeight: 1.6,
                }}>
                  <span style={{
                    flexShrink: 0,
                    width: 22, height: 22, borderRadius: "50%",
                    background: "linear-gradient(135deg,#00F2EA,#FF0050)",
                    color: "#000", fontSize: 11, fontWeight: 800,
                    display: "flex", alignItems: "center", justifyContent: "center",
                  }}>{i + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {active.tips && active.tips.length > 0 && (
            <div style={{
              padding: "14px 16px",
              background: "rgba(251,191,36,0.08)",
              border: "1px solid rgba(251,191,36,0.25)",
              borderRadius: 10,
            }}>
              <h3 style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.18 + "em", textTransform: "uppercase", color: "#FBBF24", marginBottom: 8 }}>💡 팁</h3>
              <ul style={{ paddingLeft: 16, display: "flex", flexDirection: "column", gap: 5 }}>
                {active.tips.map((tip, i) => (
                  <li key={i} style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>{tip}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 사이드바 카테고리 안내 */}
          <div style={{ marginTop: 32, padding: "18px 20px", background: "linear-gradient(135deg, rgba(0,242,234,0.05), rgba(167,139,250,0.05))", border: "1px solid rgba(0,242,234,0.18)", borderRadius: 12 }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>🗂 사이드바 카테고리 그룹</h3>
            <p style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.7 }}>
              좌측 메뉴 <strong style={{ color: "var(--primary)" }}>🎬 이벤트 오버레이</strong>는 기능별로 정리되었습니다:<br/>
              🎁 선물 효과 · 🎰 룰렛 · 💬 채팅·자막 · 🎯 목표 달성 · ✨ 시청자 반응 · 📺 미디어<br/>
              자주 쓰는 오버레이는 카드의 <strong style={{ color: "#FBBF24" }}>★</strong> 별표를 누르면 메인 페이지에 "사용 중"으로 모입니다.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
