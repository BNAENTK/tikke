// 타이머 설정 및 오버레이 제어
import React, { useEffect, useRef, useState } from "react";
import { useTimerStore, formatTime, type TimerMode } from "../stores/timerStore";

type TikkeWindow = {
  tikke?: {
    overlay?: { send: (msg: unknown) => Promise<unknown> };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (text: string) => Promise<void> };
  };
};

function syncOverlay(): void {
  const tikke = (window as unknown as TikkeWindow).tikke;
  const snap = useTimerStore.getState().getSnapshot();
  void tikke?.overlay?.send({ type: "timer_sync", payload: snap });
}

export function TimerSettings(): React.ReactElement {
  const {
    mode, isRunning, elapsedMs, targetMs, baseTargetMs,
    fontSize, color, bgColor, bgOpacity, showMs, align,
    start, stop, reset, setMode, setTarget, setStyle, addTime,
  } = useTimerStore();

  const [urlCountdown, setUrlCountdown] = useState("");
  const [urlCountup, setUrlCountup] = useState("");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied" | "copied-up">("idle");
  const tickRef = useRef<ReturnType<typeof setInterval> | null>(null);

  // 틱 루프
  useEffect(() => {
    if (isRunning) {
      tickRef.current = setInterval(() => {
        useTimerStore.getState().tick();
        syncOverlay();
      }, showMs ? 50 : 200);
    } else {
      if (tickRef.current) clearInterval(tickRef.current);
    }
    return () => { if (tickRef.current) clearInterval(tickRef.current); };
  }, [isRunning, showMs]);

  // 오버레이 URL 로드
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.cloudOverlay?.getUrls().then((u) => {
      setUrlCountdown(u["타이머 카운트다운"] ?? "");
      setUrlCountup(u["타이머 카운트업"] ?? "");
    }).catch(() => {});
  }, []);

  // 마운트 시 현재 상태 즉시 동기화 (탭 복귀 시 오버레이 재동기화)
  useEffect(() => { syncOverlay(); }, []);

  // 스타일/설정 변경 시 오버레이 즉시 동기화
  useEffect(() => { syncOverlay(); }, [mode, targetMs, fontSize, color, bgColor, bgOpacity, showMs, align]);

  function handleStart(): void { start(); syncOverlay(); }
  function handleStop(): void { stop(); syncOverlay(); }
  function handleReset(): void { reset(); syncOverlay(); }

  function handleCopy(url: string, key: "copied" | "copied-up"): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.clipboard?.write(url).then(() => {
      setCopyStatus(key);
      setTimeout(() => setCopyStatus("idle"), 2000);
    });
  }

  function handleAddTime(ms: number): void { addTime(ms); syncOverlay(); }

  // 목표 시간 입력 (MM:SS) — baseTargetMs 기준 (addTime 영향 없음)
  const [targetInput, setTargetInput] = useState(() => {
    const m = Math.floor(baseTargetMs / 60000);
    const s = Math.floor((baseTargetMs % 60000) / 1000);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  });

  // reset 후 targetInput 동기화
  useEffect(() => {
    if (!isRunning) {
      const m = Math.floor(baseTargetMs / 60000);
      const s = Math.floor((baseTargetMs % 60000) / 1000);
      setTargetInput(`${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`);
    }
  }, [baseTargetMs, isRunning]);

  function handleTargetBlur(): void {
    const [mStr, sStr] = targetInput.split(":");
    const m = Math.max(0, parseInt(mStr ?? "0", 10) || 0);
    const s = Math.max(0, Math.min(59, parseInt(sStr ?? "0", 10) || 0));
    setTarget((m * 60 + s) * 1000);
    setTargetInput(`${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`);
  }

  const card: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)",
    borderRadius: 10, padding: "16px 18px", marginBottom: 12,
  };
  const label: React.CSSProperties = {
    fontSize: 11, fontWeight: 700, color: "var(--text-muted)",
    textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8, display: "block",
  };
  const inputStyle: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)",
    borderRadius: 6, padding: "6px 10px", color: "var(--text)", fontSize: 13, outline: "none",
  };
  const btnBase: React.CSSProperties = {
    padding: "10px 0", borderRadius: 8, fontSize: 14, fontWeight: 800,
    cursor: "pointer", border: "none", flex: 1,
  };

  const displayMs = elapsedMs;
  const displayStr = formatTime(displayMs, showMs);
  const pct = mode === "countdown" && targetMs > 0 ? Math.max(0, Math.min(1, displayMs / targetMs)) : null;

  const tabs: { id: TimerMode; icon: string; label: string }[] = [
    { id: "countdown", icon: "⏱", label: "카운트다운" },
    { id: "countup",   icon: "⏫", label: "카운트업" },
  ];

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>

      {/* 탭 헤더 */}
      <div style={{ display: "flex", borderBottom: "1px solid var(--border)", flexShrink: 0 }}>
        {tabs.map((t) => {
          const active = mode === t.id;
          return (
            <button key={t.id} onClick={() => { setMode(t.id); syncOverlay(); }} style={{
              padding: "12px 24px", fontSize: 13, fontWeight: 700,
              borderRadius: "8px 8px 0 0", cursor: "pointer",
              background: active ? "rgba(0,242,234,0.08)" : "transparent",
              border: `1px solid ${active ? "rgba(0,242,234,0.3)" : "transparent"}`,
              borderBottom: "none",
              color: active ? "var(--primary)" : "var(--text-muted)",
            }}>
              {t.icon} {t.label}
            </button>
          );
        })}
      </div>

      {/* 탭 컨텐츠 */}
      <div style={{ padding: "20px 24px", overflowY: "auto", flex: 1 }}>

        {/* URL */}
        {(() => {
          const url = mode === "countdown" ? urlCountdown : urlCountup;
          const key = mode === "countdown" ? "copied" as const : "copied-up" as const;
          return url ? (
            <div style={card}>
              <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                <input readOnly value={url} style={{ ...inputStyle, flex: 1, fontSize: 10, fontFamily: "monospace" }} />
                <button onClick={() => handleCopy(url, key)} style={{
                  padding: "5px 12px", fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: "pointer", whiteSpace: "nowrap",
                  background: copyStatus === key ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.1)",
                  border: `1px solid ${copyStatus === key ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
                  color: copyStatus === key ? "#34D399" : "var(--primary)",
                }}>{copyStatus === key ? "✓ 복사됨" : "복사"}</button>
              </div>
            </div>
          ) : null;
        })()}

        {/* 타이머 디스플레이 */}
        <div style={{ ...card, textAlign: "center" }}>
          <div style={{
            fontSize: 56, fontWeight: 900, letterSpacing: -2,
            color: mode === "countdown" && displayMs < 10000 && displayMs > 0 ? "#FF0050" : "var(--text)",
            fontVariantNumeric: "tabular-nums",
            transition: "color 0.3s",
          }}>
            {displayStr}
          </div>
          {pct !== null && (
            <div style={{ marginTop: 8, height: 4, background: "var(--surface-2)", borderRadius: 2, overflow: "hidden" }}>
              <div style={{ height: "100%", width: `${pct * 100}%`, background: pct < 0.2 ? "#FF0050" : "var(--primary)", borderRadius: 2, transition: "width 0.2s linear" }} />
            </div>
          )}
        </div>

        {/* 컨트롤 버튼 */}
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {!isRunning ? (
            <button onClick={handleStart} style={{ ...btnBase, background: "rgba(0,242,234,0.15)", color: "var(--primary)" }}>▶ 시작</button>
          ) : (
            <button onClick={handleStop} style={{ ...btnBase, background: "rgba(251,191,36,0.15)", color: "#FBBF24" }}>⏸ 일시정지</button>
          )}
          <button onClick={handleReset} style={{ ...btnBase, background: "rgba(255,255,255,0.05)", color: "var(--text-muted)" }}>↺ 초기화</button>
        </div>

        {/* 카운트다운 전용: 목표 시간 */}
        {mode === "countdown" && (
          <div style={card}>
            <span style={label}>목표 시간 (MM:SS)</span>
            <input
              value={targetInput}
              onChange={(e) => setTargetInput(e.target.value)}
              onBlur={handleTargetBlur}
              onKeyDown={(e) => { if (e.key === "Enter") handleTargetBlur(); }}
              style={{ ...inputStyle, width: 120, textAlign: "center", fontSize: 18, fontWeight: 700, fontVariantNumeric: "tabular-nums" }}
              placeholder="05:00"
            />
            <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", alignSelf: "center", marginRight: 4 }}>+ 시간 추가</span>
              {[["1분", 60000], ["3분", 180000], ["5분", 300000], ["10분", 600000]].map(([label2, ms]) => (
                <button key={String(ms)} onClick={() => handleAddTime(ms as number)} style={{
                  padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
                  background: "rgba(0,242,234,0.08)", border: "1px solid rgba(0,242,234,0.25)", color: "var(--primary)",
                }}>+{label2}</button>
              ))}
            </div>
          </div>
        )}

        {/* 스타일 (공유) */}
        <div style={card}>
          <span style={label}>오버레이 스타일</span>
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)", width: 64 }}>글자 크기</span>
              <input type="range" min={24} max={200} value={fontSize} onChange={(e) => setStyle({ fontSize: Number(e.target.value) })}
                style={{ flex: 1, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", width: 40 }}>{fontSize}px</span>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)", width: 64 }}>배경 투명도</span>
              <input type="range" min={0} max={100} value={bgOpacity} onChange={(e) => setStyle({ bgOpacity: Number(e.target.value) })}
                style={{ flex: 1, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", width: 40 }}>{bgOpacity}%</span>
            </div>

            <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>글자색</span>
                <input type="color" value={color} onChange={(e) => setStyle({ color: e.target.value })}
                  style={{ width: 36, height: 28, borderRadius: 5, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, color: "var(--text-muted)" }}>배경색</span>
                <input type="color" value={bgColor} onChange={(e) => setStyle({ bgColor: e.target.value })}
                  style={{ width: 36, height: 28, borderRadius: 5, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
              </div>
            </div>

            <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
              <span style={{ fontSize: 12, color: "var(--text-muted)", width: 64 }}>정렬</span>
              <div style={{ display: "flex", gap: 4 }}>
                {(["left", "center", "right"] as const).map((a) => {
                  const icons = { left: "⬅", center: "↔", right: "➡" };
                  return (
                    <button key={a} onClick={() => setStyle({ align: a })} style={{
                      padding: "4px 10px", fontSize: 12, borderRadius: 5, cursor: "pointer",
                      background: align === a ? "rgba(0,242,234,0.12)" : "var(--surface-2)",
                      border: `1px solid ${align === a ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
                      color: align === a ? "var(--primary)" : "var(--text-muted)",
                    }}>{icons[a]}</button>
                  );
                })}
              </div>
            </div>

            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, color: "var(--text-muted)" }}>
              <input type="checkbox" checked={showMs} onChange={(e) => setStyle({ showMs: e.target.checked })}
                style={{ accentColor: "var(--primary)" }} />
              밀리초 표시 (.00)
            </label>
          </div>
        </div>
      </div>
    </div>
  );
}
