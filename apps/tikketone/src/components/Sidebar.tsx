// 사이드바 — Supertone 스타일 네비게이션
import React from "react";
import type { Page } from "../stores/appStore";
import { appState } from "../stores/appStore";

const NAV_ITEMS: { page: Page; label: string; icon: string }[] = [
  { page: "library", label: "보이스 라이브러리", icon: "🎙" },
  { page: "synthesize", label: "TTS 합성", icon: "▶" },
  { page: "settings", label: "설정", icon: "⚙" },
];

interface Props {
  currentPage: Page;
  onNavigate: (p: Page) => void;
}

export function Sidebar({ currentPage, onNavigate }: Props): React.ReactElement {
  const status = appState.getEngineStatus();

  return (
    <aside
      style={{
        width: "var(--sidebar-width)",
        background: "var(--bg-2)",
        borderRight: "1px solid var(--border)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
      }}
    >
      {/* 엔진 상태 */}
      <div style={{
        padding: "14px 16px 10px",
        borderBottom: "1px solid var(--border)",
      }}>
        <div style={{ fontSize: 10, color: "var(--text-dim)", marginBottom: 6, textTransform: "uppercase", letterSpacing: "0.08em" }}>
          엔진 상태
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
          <div style={{
            width: 7, height: 7, borderRadius: "50%",
            background: status.status === "ready" ? "var(--success)"
              : status.status === "loading" ? "var(--warning)"
              : status.status === "error" ? "var(--error)"
              : "var(--text-dim)",
          }} />
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            {status.status === "ready" ? (status.engine === "qwen3" ? "Qwen3-TTS" : status.engine === "cosyvoice" ? "CosyVoice 2" : status.engine === "fish" ? "Fish Speech" : status.engine ?? "준비됨")
              : status.status === "loading" ? "로딩 중..."
              : status.status === "error" ? "오류"
              : "대기"}
          </span>
        </div>
        {status.voice && (
          <div style={{ marginTop: 4, fontSize: 11, color: "var(--primary)", paddingLeft: 13 }}>
            {status.voice.name}
          </div>
        )}
      </div>

      {/* 네비게이션 */}
      <nav style={{ flex: 1, padding: "8px 8px" }}>
        {NAV_ITEMS.map(({ page, label, icon }) => {
          const active = currentPage === page;
          return (
            <button
              key={page}
              onClick={() => onNavigate(page)}
              style={{
                width: "100%",
                display: "flex",
                alignItems: "center",
                gap: 10,
                padding: "9px 10px",
                borderRadius: 8,
                marginBottom: 2,
                fontSize: 12,
                fontWeight: active ? 600 : 400,
                color: active ? "var(--primary)" : "var(--text-muted)",
                background: active ? "var(--primary-dim)" : "transparent",
                transition: "all 0.15s",
                textAlign: "left",
              }}
              onMouseEnter={(e) => {
                if (!active) e.currentTarget.style.background = "var(--surface-2)";
              }}
              onMouseLeave={(e) => {
                if (!active) e.currentTarget.style.background = "transparent";
              }}
            >
              <span style={{ fontSize: 14 }}>{icon}</span>
              {label}
            </button>
          );
        })}
      </nav>

      {/* 하단 — Tikke 연동 상태 */}
      <div style={{
        padding: "12px 16px",
        borderTop: "1px solid var(--border)",
        fontSize: 10,
        color: "var(--text-dim)",
      }}>
        <div style={{ marginBottom: 2 }}>Tikke 연동</div>
        <TikkeStatus />
      </div>
    </aside>
  );
}

function TikkeStatus(): React.ReactElement {
  const [connected, setConnected] = React.useState(false);

  React.useEffect(() => {
    const check = async () => {
      try {
        const res = await fetch("http://127.0.0.1:18181/health").catch(() => null);
        setConnected(res?.ok ?? false);
      } catch { setConnected(false); }
    };
    check();
    const id = setInterval(check, 5000);
    return () => clearInterval(id);
  }, []);

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
      <div style={{
        width: 5, height: 5, borderRadius: "50%",
        background: connected ? "var(--success)" : "var(--text-dim)",
      }} />
      <span>{connected ? "연결됨" : "Tikke 미실행"}</span>
    </div>
  );
}
