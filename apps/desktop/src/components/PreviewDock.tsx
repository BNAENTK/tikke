// 미리보기 도킹 — 설정을 가리지 않으면서 미리보기를 항상 보이게 한다.
//
// 문제: 미리보기가 상단에 220~420px 고정 블록이라 아래 설정이 눌린다.
// 해결: "떠 있는 모드"로 보내면 설정이 화면 전체 높이를 쓰고, 미리보기는 작은 카드로
// 떠서 계속 보인다. 드래그로 옮기고 모서리로 크기를 바꾼다.
//
// 원칙: **미리보기는 어느 모드에서도 사라지지 않는다.** 접기 기능을 두지 않은 이유다 —
// 설정을 바꾸는 내내 결과가 보여야 한다. 작아질 뿐이다.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { t, useLang } from "../i18n";

export interface DockState { floating: boolean; x: number; y: number; w: number; scale: number }

export const DOCK_DEFAULT: DockState = { floating: false, x: 0, y: 0, w: 300, scale: 0.6 };
const MIN_W = 180;
const MAX_W = 640;
const MARGIN = 8;

/** 화면 밖으로 나간 위치를 되돌린다 — 창을 줄였다 키우면 카드가 사라져 보이는 것 방지 */
function clampToViewport(s: DockState, h: number): { x: number; y: number } {
  const maxX = Math.max(MARGIN, window.innerWidth - s.w - MARGIN);
  const maxY = Math.max(MARGIN, window.innerHeight - h - MARGIN);
  return { x: Math.min(Math.max(MARGIN, s.x), maxX), y: Math.min(Math.max(MARGIN, s.y), maxY) };
}

export function PreviewDock({ state, onChange, title, children }: {
  state: DockState;
  onChange: (next: DockState) => void;
  title: React.ReactNode;
  children: React.ReactNode;
}): React.ReactElement {
  const boxRef = useRef<HTMLDivElement | null>(null);
  const drag = useRef<{ mode: "move" | "resize"; dx: number; dy: number; w0: number } | null>(null);
  const [h, setH] = useState(220);

  // 내용 높이를 재서 화면 밖 판정에 쓴다
  useEffect(() => {
    if (!state.floating || !boxRef.current) return;
    const el = boxRef.current;
    const ro = new ResizeObserver(() => setH(el.offsetHeight));
    ro.observe(el);
    setH(el.offsetHeight);
    return () => ro.disconnect();
  }, [state.floating]);

  const onPointerMove = useCallback((e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    if (d.mode === "move") {
      onChange({ ...state, x: e.clientX - d.dx, y: e.clientY - d.dy });
    } else {
      const w = Math.min(MAX_W, Math.max(MIN_W, d.w0 + (e.clientX - d.dx)));
      onChange({ ...state, w });
    }
  }, [onChange, state]);

  const endDrag = useCallback(() => {
    if (!drag.current) return;
    drag.current = null;
    window.removeEventListener("pointermove", onPointerMove);
    window.removeEventListener("pointerup", endDrag);
    onChange({ ...state, ...clampToViewport(state, h) }); // 놓을 때 화면 안으로 되돌린다
  }, [onPointerMove, onChange, state, h]);

  const start = (mode: "move" | "resize") => (e: React.PointerEvent): void => {
    e.preventDefault();
    drag.current = mode === "move"
      ? { mode, dx: e.clientX - state.x, dy: e.clientY - state.y, w0: state.w }
      : { mode, dx: e.clientX, dy: 0, w0: state.w };
    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", endDrag);
  };

  const toggle = (): void => {
    if (state.floating) { onChange({ ...state, floating: false }); return; }
    // 처음 띄울 때는 우하단에 놓는다 — 설정 대부분이 좌측·중앙에 있다
    const w = state.w || DOCK_DEFAULT.w;
    onChange({
      ...state, floating: true, w,
      x: Math.max(MARGIN, window.innerWidth - w - 24),
      y: Math.max(MARGIN, window.innerHeight - 300),
    });
  };

  const header = (
    <div
      onPointerDown={state.floating ? start("move") : undefined}
      style={{
        fontSize: 11, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 8,
        cursor: state.floating ? "grab" : "default", userSelect: "none",
        padding: state.floating ? "6px 8px" : 0, marginBottom: state.floating ? 0 : 6,
        borderBottom: state.floating ? "1px solid var(--border)" : "none",
      }}
    >
      {title}
      <div style={{ flex: 1 }} />
      <button
        onClick={toggle}
        title={state.floating ? t("원래 자리로") : t("떠 있는 미니 창으로 — 설정이 넓어집니다")}
        style={{
          padding: "3px 8px", fontSize: 10, fontWeight: 700, borderRadius: 4, cursor: "pointer",
          background: state.floating ? "rgba(0,229,255,0.15)" : "transparent",
          border: "1px solid " + (state.floating ? "rgba(0,229,255,0.4)" : "var(--border)"),
          color: state.floating ? "var(--primary)" : "var(--text-muted)", whiteSpace: "nowrap",
        }}
      >
        {state.floating ? t("◱ 되돌리기") : t("⇱ 띄우기")}
      </button>
    </div>
  );

  if (!state.floating) {
    return <>{header}{children}</>;
  }

  // 떠 있는 모드 — 원래 자리에는 얇은 자리표시만 남겨 "어디로 갔는지" 알 수 있게 한다
  return (
    <>
      <div style={{ fontSize: 11, color: "var(--text-dim)", display: "flex", alignItems: "center", gap: 8 }}>
        <span>{t("🎬 미리보기가 떠 있습니다")}</span>
        <div style={{ flex: 1 }} />
        <button onClick={toggle}
          style={{ padding: "3px 8px", fontSize: 10, fontWeight: 700, borderRadius: 4, cursor: "pointer",
            background: "rgba(0,229,255,0.12)", border: "1px solid rgba(0,229,255,0.35)", color: "var(--primary)" }}>
          {t("◱ 되돌리기")}
        </button>
      </div>
      <div
        ref={boxRef}
        style={{
          position: "fixed", left: state.x, top: state.y, width: state.w, zIndex: 900,
          background: "var(--surface)", border: "1px solid rgba(0,229,255,0.35)", borderRadius: 10,
          boxShadow: "0 10px 34px rgba(0,0,0,0.55)", overflow: "hidden",
        }}
      >
        {header}
        {/* 카드 폭에 맞춰 내용을 줄인다 — 작아져도 잘리지 않고 전체가 보이게.
            transform: scale 은 레이아웃 높이를 안 줄여 카드 아래에 빈 공간이 남는다(실측).
            zoom 은 레이아웃을 다시 흘려 부모가 같이 줄어든다. */}
        <div style={{ padding: 8, overflow: "hidden" }}>
          <div style={{ zoom: state.scale }}>
            {children}
          </div>
        </div>
        {/* 우하단 크기 손잡이 */}
        <div
          onPointerDown={start("resize")}
          title={t("드래그로 크기 조절")}
          style={{
            position: "absolute", right: 0, bottom: 0, width: 16, height: 16, cursor: "nwse-resize",
            background: "linear-gradient(135deg, transparent 50%, rgba(0,229,255,0.5) 50%)",
          }}
        />
      </div>
    </>
  );
}
