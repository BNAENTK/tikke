// 채팅 로그 — 자동 외국어→한글 번역 + PiP 모드 + 투명도 설정
import React, { useRef, useEffect, useState, useMemo } from "react";
import { useEventStore } from "../stores/eventStore";
import type { ChatEvent } from "@tikke/shared";

type TikkeWindow = {
  tikke?: {
    overlay?: { getUrls: () => Promise<Record<string, string>> };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (text: string) => Promise<void> };
    translate?: (text: string, source: string, target: string) => Promise<{ text: string; error?: string }>;
    settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
    chatPip?: {
      open: (params?: { roomKey?: string; opacity?: number }) => Promise<{ ok: boolean }>;
      close: () => Promise<void>;
      setOpacity: (opacity: number) => Promise<void>;
      isOpen: () => Promise<boolean>;
    };
  };
};

function formatTime(ts: number): string {
  const d = new Date(ts);
  return `${d.getHours().toString().padStart(2, "0")}:${d.getMinutes().toString().padStart(2, "0")}:${d.getSeconds().toString().padStart(2, "0")}`;
}

// 한국어 ratio가 30% 이상이면 한국어로 간주 (번역 skip)
function isLikelyKorean(text: string): boolean {
  if (!text) return true;
  const total = text.replace(/\s/g, "").length;
  if (total === 0) return true;
  const koreanChars = (text.match(/[가-힯ᄀ-ᇿ㄰-㆏]/g) ?? []).length;
  return koreanChars / total >= 0.3;
}

// 번역 캐시 (전역) — 같은 텍스트 반복 호출 차단
const translationCache = new Map<string, string>();
const translationInFlight = new Set<string>();

export function ChatViewer(): React.ReactElement {
  // PiP 모드 감지: URL hash "#chat-pip" 또는 쿼리 ?chatpip=1
  const isPipMode = useMemo(() => {
    if (typeof window === "undefined") return false;
    return window.location.hash === "#chat-pip" || new URLSearchParams(window.location.search).get("chatpip") === "1";
  }, []);

  const events = useEventStore((s) => s.events);
  const clearEvents = useEventStore((s) => s.clearEvents);
  const [search, setSearch] = useState("");
  const [autoScroll, setAutoScroll] = useState(true);
  const [autoTranslate, setAutoTranslate] = useState(false);
  const [pipOpen, setPipOpen] = useState(false);
  const [pipOpacity, setPipOpacity] = useState(0.92);
  const [translations, setTranslations] = useState<Record<string, string>>({});
  const bottomRef = useRef<HTMLDivElement>(null);
  const [cloudUrl, setCloudUrl] = useState("");
  const [localUrl, setLocalUrl] = useState("");
  const [copiedCloud, setCopiedCloud] = useState(false);
  const [copiedLocal, setCopiedLocal] = useState(false);

  // 설정 로드/저장
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.cloudOverlay?.getUrls().then((u) => setCloudUrl(u["채팅"] ?? "")).catch(() => {});
    tikke?.overlay?.getUrls().then((u) => setLocalUrl(u["chat"] ?? "")).catch(() => {});
    void tikke?.settings?.get("chatAutoTranslate").then((v) => { if (v === true) setAutoTranslate(true); });
    void tikke?.settings?.get("chatPipOpacity").then((v) => { if (typeof v === "number") setPipOpacity(v); });
    void tikke?.chatPip?.isOpen().then(setPipOpen);
  }, []);

  function saveSetting(key: string, value: unknown) {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.settings?.set(key, value);
  }

  function copyUrl(url: string, setCopied: (v: boolean) => void): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.clipboard?.write(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    });
  }

  const chats = events.filter((e): e is ChatEvent => e.type === "chat");
  const filtered = useMemo(() => {
    if (!search.trim()) return chats;
    const q = search.toLowerCase();
    return chats.filter((e) =>
      e.message.toLowerCase().includes(q) ||
      (e.user?.nickname ?? "").toLowerCase().includes(q) ||
      (translations[e.id] ?? "").toLowerCase().includes(q)
    );
  }, [chats, search, translations]);

  // 마지막 항목 id로 트리거 — 캡(MAX_EVENTS) 도달로 length가 불변이어도 새 메시지마다 fire.
  const lastChatId = filtered.length ? filtered[filtered.length - 1].id : null;
  useEffect(() => {
    // behavior:"auto"(즉시) — 바쁜 채팅에서 smooth 애니메이션이 못 따라가 하단을 놓치는 문제 해결.
    if (autoScroll) bottomRef.current?.scrollIntoView({ behavior: "auto", block: "end" });
  }, [lastChatId, autoScroll]);

  // 자동 번역 — 새 chat 도착 시 외국어면 비동기 번역
  useEffect(() => {
    if (!autoTranslate) return;
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.translate) return;

    const pending = chats.slice(-30).filter((e) => {
      if (!e.message) return false;
      if (translations[e.id]) return false;
      if (translationCache.has(e.message)) return false;
      if (translationInFlight.has(e.message)) return false;
      if (isLikelyKorean(e.message)) return false;
      return true;
    });

    for (const e of pending) {
      const text = e.message;
      translationInFlight.add(text);
      void tikke.translate(text, "auto", "ko").then((result) => {
        translationInFlight.delete(text);
        if (result?.text && !result.error) {
          translationCache.set(text, result.text);
          setTranslations((prev) => ({ ...prev, [e.id]: result.text }));
        }
      }).catch(() => {
        translationInFlight.delete(text);
      });
    }

    // 캐시 hit인 항목도 즉시 반영
    setTranslations((prev) => {
      let changed = false;
      const next = { ...prev };
      for (const e of chats.slice(-50)) {
        if (!next[e.id] && translationCache.has(e.message)) {
          next[e.id] = translationCache.get(e.message)!;
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [autoTranslate, chats]);

  async function togglePip() {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (pipOpen) {
      await tikke?.chatPip?.close();
      setPipOpen(false);
    } else {
      await tikke?.chatPip?.open({ opacity: pipOpacity });
      setPipOpen(true);
    }
  }

  async function onChangeOpacity(v: number) {
    setPipOpacity(v);
    saveSetting("chatPipOpacity", v);
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (pipOpen) await tikke?.chatPip?.setOpacity(v);
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, overflow: "hidden", background: isPipMode ? "rgba(10,10,16,0.85)" : undefined }}>
      {/* Header */}
      <div style={{
        padding: isPipMode ? "8px 10px" : "12px 16px",
        borderBottom: "1px solid var(--border)",
        display: "flex",
        alignItems: "center",
        gap: 8,
        flexShrink: 0,
        flexWrap: "wrap",
        WebkitAppRegion: isPipMode ? "drag" : undefined,
      } as React.CSSProperties}>
        <h1 style={{ fontSize: isPipMode ? 13 : 16, fontWeight: 700, flex: 1 }}>💬 채팅</h1>
        <span style={{ fontSize: 11, color: "var(--text-muted)" }}>{chats.length}</span>
        {!isPipMode && (
          <input
            type="text"
            placeholder="검색..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            style={{
              background: "var(--surface-2)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              padding: "5px 10px",
              color: "var(--text)",
              fontSize: 12,
              outline: "none",
              width: 140,
            }}
          />
        )}
        <button
          onClick={() => { const v = !autoTranslate; setAutoTranslate(v); saveSetting("chatAutoTranslate", v); }}
          title="외국어 자동 번역"
          style={{
            padding: "5px 10px",
            background: autoTranslate ? "rgba(167,139,250,0.18)" : "var(--surface-2)",
            color: autoTranslate ? "#A78BFA" : "var(--text-muted)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            cursor: "pointer",
            fontSize: 11,
            fontWeight: 600,
            WebkitAppRegion: "no-drag",
          } as React.CSSProperties}
        >
          🌐 {autoTranslate ? "자동 번역 ON" : "자동 번역"}
        </button>
        {!isPipMode && (
          <button
            onClick={togglePip}
            title="PiP (창 분리)"
            style={{
              padding: "5px 10px",
              background: pipOpen ? "rgba(0,242,234,0.12)" : "var(--surface-2)",
              color: pipOpen ? "var(--primary)" : "var(--text-muted)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              cursor: "pointer",
              fontSize: 11,
              fontWeight: 600,
            }}
          >
            🪟 {pipOpen ? "PiP 닫기" : "PiP 열기"}
          </button>
        )}
        <button
          onClick={() => setAutoScroll((v) => !v)}
          title="자동 스크롤"
          style={{
            padding: "5px 10px",
            background: autoScroll ? "rgba(0,242,234,0.12)" : "var(--surface-2)",
            color: autoScroll ? "var(--primary)" : "var(--text-muted)",
            border: "1px solid var(--border)",
            borderRadius: 6,
            cursor: "pointer",
            fontSize: 11,
            fontWeight: 600,
            WebkitAppRegion: "no-drag",
          } as React.CSSProperties}
        >
          {autoScroll ? "▼ 자동" : "▼ 수동"}
        </button>
        {!isPipMode && (
          <button
            onClick={clearEvents}
            style={{
              padding: "5px 10px",
              background: "var(--surface-2)",
              color: "var(--text-muted)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              cursor: "pointer",
              fontSize: 11,
            }}
          >
            지우기
          </button>
        )}
        {isPipMode && (
          <button
            onClick={() => window.close()}
            style={{
              padding: "5px 10px",
              background: "var(--surface-2)",
              color: "var(--text-muted)",
              border: "1px solid var(--border)",
              borderRadius: 6,
              cursor: "pointer",
              fontSize: 11,
              WebkitAppRegion: "no-drag",
            } as React.CSSProperties}
          >
            ✕
          </button>
        )}
      </div>

      {/* PiP 투명도 슬라이더 (메인 모드 + PiP 열려있을 때) */}
      {!isPipMode && pipOpen && (
        <div style={{ padding: "6px 16px", borderBottom: "1px solid var(--border)", display: "flex", alignItems: "center", gap: 10, flexShrink: 0, background: "rgba(0,242,234,0.04)" }}>
          <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 80 }}>PiP 투명도</span>
          <input type="range" min={0.2} max={1} step={0.02}
            value={pipOpacity}
            onChange={(e) => onChangeOpacity(Number(e.target.value))}
            style={{ flex: 1, accentColor: "var(--primary)" }} />
          <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 36, textAlign: "right" }}>{Math.round(pipOpacity * 100)}%</span>
        </div>
      )}

      {/* 오버레이 URL */}
      {!isPipMode && (cloudUrl || localUrl) && (
        <div style={{ padding: "8px 16px", borderBottom: "1px solid var(--border)", flexShrink: 0, display: "flex", flexDirection: "column", gap: 5 }}>
          {cloudUrl && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 10, fontWeight: 700, color: "var(--primary)", minWidth: 42, flexShrink: 0 }}>☁ HTTPS</span>
              <code style={{ flex: 1, fontSize: 10, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "monospace" }}>{cloudUrl}</code>
              <button onClick={() => copyUrl(cloudUrl, setCopiedCloud)} style={{ padding: "2px 9px", fontSize: 10, fontWeight: 700, borderRadius: 4, cursor: "pointer", background: copiedCloud ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.1)", border: `1px solid ${copiedCloud ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`, color: copiedCloud ? "#34D399" : "var(--primary)", flexShrink: 0 }}>
                {copiedCloud ? "✓" : "복사"}
              </button>
            </div>
          )}
          {localUrl && (
            <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span style={{ fontSize: 10, fontWeight: 700, color: "var(--text-muted)", minWidth: 42, flexShrink: 0 }}>로컬</span>
              <code style={{ flex: 1, fontSize: 10, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontFamily: "monospace" }}>{localUrl}</code>
              <button onClick={() => copyUrl(localUrl, setCopiedLocal)} style={{ padding: "2px 9px", fontSize: 10, fontWeight: 700, borderRadius: 4, cursor: "pointer", background: copiedLocal ? "rgba(52,211,153,0.12)" : "rgba(167,139,250,0.1)", border: `1px solid ${copiedLocal ? "rgba(52,211,153,0.4)" : "rgba(167,139,250,0.3)"}`, color: copiedLocal ? "#34D399" : "#A78BFA", flexShrink: 0 }}>
                {copiedLocal ? "✓" : "복사"}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Chat list */}
      <div style={{ flex: 1, overflowY: "auto", padding: "8px 0" }}>
        {filtered.length === 0 ? (
          <div style={{ padding: 32, textAlign: "center", color: "var(--text-muted)", fontSize: 13 }}>
            {chats.length === 0 ? "채팅 이벤트가 없습니다." : "검색 결과 없음"}
          </div>
        ) : (
          filtered.map((e) => {
            const tr = translations[e.id];
            return (
              <div key={e.id} style={{
                display: "flex",
                gap: 10,
                padding: isPipMode ? "5px 10px" : "6px 16px",
                borderBottom: "1px solid rgba(255,255,255,0.03)",
              }}
                onMouseEnter={(el) => { el.currentTarget.style.background = "rgba(255,255,255,0.03)"; }}
                onMouseLeave={(el) => { el.currentTarget.style.background = "transparent"; }}
              >
                {/* Avatar */}
                <div style={{
                  width: isPipMode ? 22 : 28, height: isPipMode ? 22 : 28,
                  borderRadius: "50%",
                  background: "linear-gradient(135deg, var(--primary), var(--secondary))",
                  flexShrink: 0,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: isPipMode ? 10 : 11, fontWeight: 700, color: "#000",
                }}>
                  {(e.user?.nickname ?? "?")[0]?.toUpperCase()}
                </div>

                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "baseline", gap: 6, marginBottom: 2 }}>
                    <span style={{ fontSize: isPipMode ? 11 : 12, fontWeight: 600, color: "var(--primary)" }}>
                      {e.user?.nickname ?? e.user?.uniqueId ?? "알 수 없음"}
                    </span>
                    {!isPipMode && e.user?.uniqueId && e.user.uniqueId !== e.user.nickname && (
                      <span style={{ fontSize: 11, color: "var(--text-muted)" }}>@{e.user.uniqueId}</span>
                    )}
                    <span style={{ fontSize: 10, color: "var(--text-muted)", marginLeft: "auto", flexShrink: 0 }}>
                      {formatTime(e.timestamp)}
                    </span>
                  </div>
                  <div style={{ fontSize: isPipMode ? 12 : 13, color: "var(--text)", wordBreak: "break-word" }}>
                    {e.message}
                  </div>
                  {tr && (
                    <div style={{ fontSize: isPipMode ? 11 : 12, color: "#A78BFA", marginTop: 2, wordBreak: "break-word" }}>
                      🌐 {tr}
                    </div>
                  )}
                </div>
              </div>
            );
          })
        )}
        <div ref={bottomRef} />
      </div>
    </div>
  );
}
