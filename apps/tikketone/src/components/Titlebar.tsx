// 커스텀 타이틀바 — 드래그 영역 + 윈도우 컨트롤
import React from "react";

type TikketoneWindow = {
  tikketone?: {
    app: { minimize: () => void; maximize: () => void; close: () => void };
  };
};

export function Titlebar(): React.ReactElement {
  const tt = (window as unknown as TikketoneWindow).tikketone;

  return (
    <div
      style={{
        height: "var(--titlebar-height)",
        background: "var(--bg)",
        borderBottom: "1px solid var(--border)",
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        paddingLeft: 16,
        paddingRight: 0,
        WebkitAppRegion: "drag",
        flexShrink: 0,
      } as React.CSSProperties}
    >
      {/* 로고 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        <div style={{
          width: 22, height: 22, borderRadius: 6,
          background: "linear-gradient(135deg, #a855f7, #ec4899)",
          display: "flex", alignItems: "center", justifyContent: "center",
          fontSize: 12, fontWeight: 900, color: "#fff",
        }}>
          T
        </div>
        <span style={{ fontWeight: 700, fontSize: 13, letterSpacing: "-0.3px" }}>
          Tikketone
        </span>
      </div>

      {/* 윈도우 컨트롤 */}
      <div
        style={{ display: "flex", WebkitAppRegion: "no-drag" } as React.CSSProperties}
      >
        {[
          { label: "─", action: () => tt?.app.minimize(), color: "transparent" },
          { label: "□", action: () => tt?.app.maximize(), color: "transparent" },
          { label: "✕", action: () => tt?.app.close(), hoverColor: "#e81123" },
        ].map(({ label, action, hoverColor }, i) => (
          <button
            key={i}
            onClick={action}
            style={{
              width: 46,
              height: "var(--titlebar-height)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 12,
              color: "var(--text-muted)",
              transition: "background 0.15s, color 0.15s",
            }}
            onMouseEnter={(e) => {
              e.currentTarget.style.background = hoverColor ?? "var(--surface-2)";
              if (hoverColor) e.currentTarget.style.color = "#fff";
            }}
            onMouseLeave={(e) => {
              e.currentTarget.style.background = "transparent";
              e.currentTarget.style.color = "var(--text-muted)";
            }}
          >
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}
