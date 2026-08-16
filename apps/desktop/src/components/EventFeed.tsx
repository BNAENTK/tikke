// 라이브 이벤트 피드 — 자체 가상화 (windowing). 10000+ 이벤트도 부드럽게.
import React, { useEffect, useRef, useState, useMemo, useCallback } from "react";
import { useEventStore } from "../stores/eventStore";
import type { TikkeEvent, ChatEvent, GiftEvent, LikeEvent } from "@tikke/shared";

interface TypeStyle {
  color: string;
  bg: string;
  label: string;
}

const TYPE_STYLE: Record<string, TypeStyle> = {
  chat:      { color: "#00F2EA", bg: "rgba(0,242,234,0.1)",  label: "채팅" },
  gift:      { color: "#FF0050", bg: "rgba(255,0,80,0.1)",   label: "선물" },
  like:      { color: "#FF6B9D", bg: "rgba(255,107,157,0.1)",label: "좋아요" },
  follow:    { color: "#A78BFA", bg: "rgba(167,139,250,0.1)",label: "팔로우" },
  member:    { color: "#60A5FA", bg: "rgba(96,165,250,0.1)", label: "입장" },
  share:     { color: "#34D399", bg: "rgba(52,211,153,0.1)", label: "공유" },
  subscribe: { color: "#FBBF24", bg: "rgba(251,191,36,0.1)", label: "구독" },
  system:    { color: "#94A3B8", bg: "rgba(148,163,184,0.1)",label: "시스템" },
  command:   { color: "#F472B6", bg: "rgba(244,114,182,0.1)",label: "명령어" },
};

function eventBody(event: TikkeEvent): string {
  const nick = event.user?.nickname ?? event.user?.uniqueId ?? "?";
  switch (event.type) {
    case "chat":
      return `${nick}: ${(event as ChatEvent).message}`;
    case "gift": {
      const g = event as GiftEvent;
      const cnt = g.repeatCount && g.repeatCount > 1 ? ` ×${g.repeatCount}` : "";
      const dia = g.diamondCount ? ` (💎${g.diamondCount * (g.repeatCount ?? 1)})` : "";
      return `${nick} → ${g.giftName ?? "선물"}${cnt}${dia}`;
    }
    case "like": {
      const l = event as LikeEvent;
      return `${nick} 좋아요${l.likeCount ? ` +${l.likeCount}` : ""}`;
    }
    case "follow":    return `${nick} 팔로우`;
    case "member":    return `${nick} 입장`;
    case "share":     return `${nick} 공유`;
    case "subscribe": return `${nick} 구독`;
    default:          return `[${event.type}]`;
  }
}

function formatTime(ts: number): string {
  const d = new Date(ts);
  const hh = String(d.getHours()).padStart(2, "0");
  const mm = String(d.getMinutes()).padStart(2, "0");
  const ss = String(d.getSeconds()).padStart(2, "0");
  return `${hh}:${mm}:${ss}`;
}

const ROW_HEIGHT = 50; // 가상화 — 고정 row height 추정
const OVERSCAN = 6;

// 접힘 상태는 창을 다시 열어도 유지한다. 세로형 모니터에선 이 270px 때문에
// 본문 우측(설정)이 잘려서, 접어 둔 사용자가 매번 다시 접어야 하면 의미가 없다.
const COLLAPSE_KEY = "eventFeedCollapsed";

export function EventFeed(): React.ReactElement {
  const events = useEventStore((s) => s.events);
  const clearEvents = useEventStore((s) => s.clearEvents);
  const [collapsed, setCollapsed] = useState<boolean>(() => {
    try { return localStorage.getItem(COLLAPSE_KEY) === "1"; } catch { return false; }
  });
  const toggleCollapsed = useCallback((): void => {
    setCollapsed((v) => {
      const next = !v;
      try { localStorage.setItem(COLLAPSE_KEY, next ? "1" : "0"); } catch { /* 저장 실패해도 동작은 유지 */ }
      return next;
    });
  }, []);
  const scrollRef = useRef<HTMLDivElement>(null);
  const [scrollTop, setScrollTop] = useState(0);
  const [clientHeight, setClientHeight] = useState(600);
  const [followTail, setFollowTail] = useState(true);

  // roomUser 필터된 가시 리스트
  const filtered = useMemo(() => events.filter((e) => e.type !== "roomUser"), [events]);
  const lastId = filtered.length > 0 ? filtered[filtered.length - 1].id : null;

  // 자동 스크롤 (tail follow 모드일 때만)
  useEffect(() => {
    if (!followTail) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [lastId, followTail]);

  // 컨테이너 크기 측정
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setClientHeight(el.clientHeight));
    ro.observe(el);
    setClientHeight(el.clientHeight);
    return () => ro.disconnect();
  }, []);

  function onScroll(e: React.UIEvent<HTMLDivElement>): void {
    const el = e.currentTarget;
    setScrollTop(el.scrollTop);
    // 사용자가 위로 스크롤하면 follow tail OFF, 끝까지 내리면 ON
    const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    setFollowTail(distFromBottom < 60);
  }

  // 가상화 — visible 범위 계산
  const total = filtered.length;
  const startIdx = Math.max(0, Math.floor(scrollTop / ROW_HEIGHT) - OVERSCAN);
  const visibleCount = Math.ceil(clientHeight / ROW_HEIGHT) + OVERSCAN * 2;
  const endIdx = Math.min(total, startIdx + visibleCount);
  const visibleEvents = filtered.slice(startIdx, endIdx);
  const spacerTop = startIdx * ROW_HEIGHT;
  const spacerBottom = (total - endIdx) * ROW_HEIGHT;

  // 접었을 때 — 세로 손잡이만 남긴다. 완전히 없애면 다시 여는 방법을 못 찾는다.
  if (collapsed) {
    return (
      <div
        onClick={toggleCollapsed}
        title="LIVE 이벤트 열기"
        style={{
          width: 26, flexShrink: 0, cursor: "pointer",
          background: "var(--surface)", borderLeft: "1px solid var(--border)",
          display: "flex", flexDirection: "column", alignItems: "center", gap: 8, paddingTop: 10,
        }}
      >
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>◀</span>
        <span
          style={{
            width: 6, height: 6, borderRadius: "50%",
            background: events.length > 0 ? "var(--secondary)" : "var(--text-dim)",
            boxShadow: events.length > 0 ? "0 0 6px var(--secondary-glow)" : "none",
          }}
        />
        {/* 세로쓰기로 라벨 — 접힌 폭에서도 무엇인지 알 수 있게 */}
        <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.12em",
          writingMode: "vertical-rl", textTransform: "uppercase" }}>
          LIVE
        </span>
      </div>
    );
  }

  return (
    <div
      style={{
        width: 270,
        background: "var(--surface)",
        borderLeft: "1px solid var(--border)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
      }}
    >
      {/* Header */}
      <div
        style={{
          padding: "0 14px",
          height: 38,
          borderBottom: "1px solid var(--border)",
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          flexShrink: 0,
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: 7 }}>
          <span
            style={{
              width: 6,
              height: 6,
              borderRadius: "50%",
              background: events.length > 0 ? "var(--secondary)" : "var(--text-dim)",
              boxShadow: events.length > 0 ? "0 0 6px var(--secondary-glow)" : "none",
              flexShrink: 0,
              display: "inline-block",
            }}
          />
          <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)", letterSpacing: "0.06em", textTransform: "uppercase" }}>
            LIVE 이벤트
          </span>
          {events.length > 0 && (
            <span
              style={{
                fontSize: 10,
                fontWeight: 700,
                background: "var(--secondary-dim)",
                color: "var(--secondary)",
                borderRadius: 10,
                padding: "1px 6px",
              }}
            >
              {events.length}
            </span>
          )}
          {!followTail && events.length > 0 && (
            <button
              onClick={() => {
                const el = scrollRef.current;
                if (el) el.scrollTop = el.scrollHeight;
                setFollowTail(true);
              }}
              style={{
                fontSize: 9, fontWeight: 700, padding: "2px 6px", borderRadius: 4,
                background: "rgba(0,242,234,0.15)", border: "1px solid rgba(0,242,234,0.4)",
                color: "var(--primary)", cursor: "pointer",
              }}
              title="최신으로 스크롤"
            >↓ 최신</button>
          )}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 2, flexShrink: 0 }}>
          {events.length > 0 && (
            <button
              onClick={clearEvents}
              style={{
                background: "transparent",
                border: "none",
                color: "var(--text-dim)",
                cursor: "pointer",
                fontSize: 11,
                padding: "2px 4px",
                borderRadius: 4,
                transition: "color var(--transition)",
              }}
              onMouseEnter={(e) => { (e.target as HTMLButtonElement).style.color = "var(--text-muted)"; }}
              onMouseLeave={(e) => { (e.target as HTMLButtonElement).style.color = "var(--text-dim)"; }}
            >
              지우기
            </button>
          )}
          {/* 접기 — 세로형 모니터에선 이 270px 때문에 본문 우측 설정이 잘린다 */}
          <button
            onClick={toggleCollapsed}
            title="LIVE 이벤트 접기 (화면 폭 확보)"
            style={{
              background: "transparent", border: "none", color: "var(--text-dim)",
              cursor: "pointer", fontSize: 13, padding: "2px 4px", borderRadius: 4,
              transition: "color var(--transition)",
            }}
            onMouseEnter={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-muted)"; }}
            onMouseLeave={(e) => { (e.currentTarget as HTMLButtonElement).style.color = "var(--text-dim)"; }}
          >
            ▶
          </button>
        </div>
      </div>

      {/* Feed — 자체 가상화 */}
      <div ref={scrollRef} onScroll={onScroll} style={{ flex: 1, overflowY: "auto", padding: "6px 0" }}>
        {filtered.length === 0 ? (
          <div
            style={{
              display: "flex",
              flexDirection: "column",
              alignItems: "center",
              justifyContent: "center",
              height: "100%",
              gap: 8,
              color: "var(--text-dim)",
            }}
          >
            <span style={{ fontSize: 28, opacity: 0.3 }}>◎</span>
            <span style={{ fontSize: 12 }}>이벤트 대기 중...</span>
          </div>
        ) : (
          <>
            <div style={{ height: spacerTop }} />
            {visibleEvents.map((event, i) => (
              <EventRow
                key={event.id}
                event={event}
                isNew={startIdx + i === total - 1}
              />
            ))}
            <div style={{ height: spacerBottom }} />
          </>
        )}
      </div>
    </div>
  );
}

interface EventRowProps {
  event: TikkeEvent;
  isNew: boolean;
}

function EventRow({ event, isNew }: EventRowProps): React.ReactElement {
  const ts = TYPE_STYLE[event.type] ?? TYPE_STYLE["system"];

  return (
    <div
      className={isNew ? "anim-slide-in" : undefined}
      style={{
        height: ROW_HEIGHT,
        padding: "5px 12px",
        display: "grid",
        gridTemplateColumns: "auto 1fr",
        gap: "0 8px",
        alignItems: "start",
        borderBottom: "1px solid rgba(255,255,255,0.03)",
        boxSizing: "border-box",
        overflow: "hidden",
      }}
    >
      {/* Badge */}
      <span
        style={{
          fontSize: 9,
          fontWeight: 700,
          letterSpacing: "0.05em",
          textTransform: "uppercase",
          color: ts.color,
          background: ts.bg,
          borderRadius: 4,
          padding: "2px 5px",
          marginTop: 1,
          whiteSpace: "nowrap",
        }}
      >
        {ts.label}
      </span>

      {/* Body + time */}
      <div style={{ overflow: "hidden" }}>
        <span
          style={{
            fontSize: 12,
            color: "var(--text)",
            lineHeight: 1.4,
            display: "block",
            overflow: "hidden",
            textOverflow: "ellipsis",
            whiteSpace: "nowrap",
          }}
          title={eventBody(event)}
        >
          {eventBody(event)}
        </span>
        <span style={{ fontSize: 10, color: "var(--text-dim)", display: "block", marginTop: 1 }}>
          {formatTime(event.timestamp)}
        </span>
      </div>
    </div>
  );
}
