// 타이머 설정 — 여러 타이머를 추가/독립 실행. 각자 카운트다운/카운트업 + 설정 + 오버레이 URL
import React, { useEffect, useMemo, useRef, useState } from "react";
import { useTimerStore, formatTime, type Timer, type TimerMode, type GiftRef } from "../stores/timerStore";
import { useTikfinityGiftStore } from "../stores/tikfinityGiftStore";
import { syncAllTimers as syncAll } from "../hooks/useTimerEngine";

const WORKER_BASE = "https://api.tikke.kr";
const LOCAL_BASE = "http://localhost:18181";

type TikkeWindow = {
  tikke?: {
    overlay?: { send: (msg: unknown) => Promise<unknown> };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (text: string) => Promise<void> };
    settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
  };
};

function obsUrl(id: string, roomKey: string | null): string {
  if (roomKey) return `${WORKER_BASE}/overlay/timer?room=${roomKey}&id=${id}`;
  return `${LOCAL_BASE}/overlay/timer.html?id=${id}`;
}

// 저장용 — 런타임 필드(실행상태/경과) 제거하고 기본값으로
function sanitizeForSave(timers: Timer[]): Timer[] {
  return timers.map((t) => ({
    ...t,
    isRunning: false,
    startedAt: null,
    elapsedMs: t.mode === "countdown" ? t.baseTargetMs : 0,
    targetMs: t.mode === "countdown" ? t.baseTargetMs : t.targetMs,
  }));
}

// 선물 선택 드롭다운 — 트리거용
function GiftPicker({ label, value, onChange }: { label: string; value?: GiftRef; onChange: (g?: GiftRef) => void }): React.ReactElement {
  const gifts = useTikfinityGiftStore((s) => s.gifts);
  const sorted = useMemo(() => [...gifts].sort((a, b) => a.name.localeCompare(b.name)), [gifts]);
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
      <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 52 }}>{label}</span>
      <select
        value={value?.giftId ?? ""}
        onChange={(e) => {
          const id = Number(e.target.value);
          if (!id) { onChange(undefined); return; }
          const g = sorted.find((x) => x.id === id);
          onChange(g ? { giftId: g.id, giftName: g.name } : undefined);
        }}
        style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "5px 8px", color: "var(--text)", fontSize: 12, cursor: "pointer" }}
      >
        <option value="">선물 없음</option>
        {sorted.map((g) => <option key={g.id} value={g.id}>{g.name} ({g.diamondCount}💎)</option>)}
      </select>
    </div>
  );
}

export function TimerSettings(): React.ReactElement {
  const timers = useTimerStore((s) => s.timers);
  const { add, update, remove, setAll, start, stop, reset, setMode, setTarget, addTime } = useTimerStore();

  const [roomKey, setRoomKey] = useState<string | null>(null);
  const loadedRef = useRef(false);

  // 저장된 타이머 목록 로드 (런타임 상태는 초기화)
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.settings?.get("timerList").then((raw) => {
      if (typeof raw === "string" && raw) {
        try {
          const list = JSON.parse(raw) as Timer[];
          if (Array.isArray(list)) setAll(sanitizeForSave(list));
        } catch { /* ignore */ }
      }
      loadedRef.current = true;
    }).catch(() => { loadedRef.current = true; });

    tikke?.cloudOverlay?.getUrls().then((u) => {
      const m = (u["메뉴판"] ?? "").match(/room=([^&]+)/);
      if (m) setRoomKey(m[1]);
    }).catch(() => {});
  }, [setAll]);

  // 설정 시그니처(런타임 제외) 변경 시에만 저장 — 틱마다 저장 방지
  const configSig = useMemo(
    () => timers.map((t) => `${t.id}:${t.name}:${t.mode}:${t.baseTargetMs}:${t.fontSize}:${t.color}:${t.bgColor}:${t.bgOpacity}:${t.showMs}:${t.align}:${JSON.stringify(t.triggers)}`).join("|"),
    [timers],
  );
  useEffect(() => {
    if (!loadedRef.current) return;
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.settings?.set("timerList", JSON.stringify(sanitizeForSave(useTimerStore.getState().timers)));
    syncAll();
  }, [configSig]);

  // tick/broadcast는 전역 엔진(useTimerEngine)이 담당 — 페이지 안 떠도 동작. 여기선 마운트 시 1회 동기화만.
  useEffect(() => { syncAll(); }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div style={{ padding: "20px 24px 12px", flexShrink: 0 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
          <div>
            <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>타이머</h2>
            <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>타이머를 추가하고 각자 카운트다운/카운트업·설정·URL을 독립 관리합니다.</div>
          </div>
          <button onClick={() => add()} style={{
            padding: "8px 16px", fontSize: 13, fontWeight: 700, borderRadius: 7, cursor: "pointer",
            background: "var(--primary)", color: "#000", border: "none",
          }}>+ 타이머 추가</button>
        </div>
      </div>

      <div style={{ padding: "0 24px 24px", overflowY: "auto", flex: 1 }}>
        {timers.length === 0 && (
          <div style={{ textAlign: "center", color: "var(--text-dim)", fontSize: 13, padding: "40px 0" }}>
            타이머가 없습니다. "+ 타이머 추가"로 만드세요.
          </div>
        )}
        {timers.map((t) => (
          <TimerCard
            key={t.id}
            timer={t}
            url={obsUrl(t.id, roomKey)}
            onUpdate={(p) => update(t.id, p)}
            onRemove={() => remove(t.id)}
            onStart={() => { start(t.id); syncAll(); }}
            onStop={() => { stop(t.id); syncAll(); }}
            onReset={() => { reset(t.id); syncAll(); }}
            onSetMode={(m) => { setMode(t.id, m); syncAll(); }}
            onSetTarget={(ms) => { setTarget(t.id, ms); syncAll(); }}
            onAddTime={(ms) => { addTime(t.id, ms); syncAll(); }}
          />
        ))}
      </div>
    </div>
  );
}

function TimerCard({ timer, url, onUpdate, onRemove, onStart, onStop, onReset, onSetMode, onSetTarget, onAddTime }: {
  timer: Timer;
  url: string;
  onUpdate: (p: Partial<Timer>) => void;
  onRemove: () => void;
  onStart: () => void;
  onStop: () => void;
  onReset: () => void;
  onSetMode: (m: TimerMode) => void;
  onSetTarget: (ms: number) => void;
  onAddTime: (ms: number) => void;
}): React.ReactElement {
  const [copied, setCopied] = useState(false);
  const [targetInput, setTargetInput] = useState(() => {
    const m = Math.floor(timer.baseTargetMs / 60000);
    const s = Math.floor((timer.baseTargetMs % 60000) / 1000);
    return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
  });

  useEffect(() => {
    if (!timer.isRunning) {
      const m = Math.floor(timer.baseTargetMs / 60000);
      const s = Math.floor((timer.baseTargetMs % 60000) / 1000);
      setTargetInput(`${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`);
    }
  }, [timer.baseTargetMs, timer.isRunning]);

  function handleTargetBlur(): void {
    const [mStr, sStr] = targetInput.split(":");
    const m = Math.max(0, parseInt(mStr ?? "0", 10) || 0);
    const s = Math.max(0, Math.min(59, parseInt(sStr ?? "0", 10) || 0));
    onSetTarget((m * 60 + s) * 1000);
    setTargetInput(`${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`);
  }

  function handleCopy(): void {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.clipboard?.write(url).then(() => { setCopied(true); setTimeout(() => setCopied(false), 2000); });
  }

  const card: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "16px 18px", marginBottom: 12 };
  const inputStyle: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "6px 10px", color: "var(--text)", fontSize: 13, outline: "none" };
  const isCd = timer.mode === "countdown";
  const displayStr = formatTime(timer.elapsedMs, timer.showMs);
  const pct = isCd && timer.targetMs > 0 ? Math.max(0, Math.min(1, timer.elapsedMs / timer.targetMs)) : null;

  return (
    <div style={card}>
      {/* 헤더: 이름 + 모드 토글 + 삭제 */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
        <input value={timer.name} onChange={(e) => onUpdate({ name: e.target.value })}
          style={{ ...inputStyle, flex: 1, fontWeight: 700 }} placeholder="타이머 이름" />
        <div style={{ display: "flex", gap: 4 }}>
          {([["countdown", "⏱ 다운"], ["countup", "⏫ 업"]] as const).map(([m, lbl]) => (
            <button key={m} onClick={() => onSetMode(m)} style={{
              padding: "6px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
              background: timer.mode === m ? "rgba(0,242,234,0.12)" : "var(--surface-2)",
              border: `1px solid ${timer.mode === m ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
              color: timer.mode === m ? "var(--primary)" : "var(--text-muted)",
            }}>{lbl}</button>
          ))}
        </div>
        <button onClick={onRemove} title="삭제" style={{
          padding: "6px 10px", fontSize: 12, borderRadius: 6, cursor: "pointer",
          background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.25)", color: "var(--secondary)",
        }}>✕</button>
      </div>

      {/* URL + 복사 */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 12 }}>
        <input readOnly value={url} style={{ ...inputStyle, flex: 1, fontSize: 10, fontFamily: "monospace" }} />
        <button onClick={handleCopy} style={{
          padding: "5px 12px", fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: "pointer", whiteSpace: "nowrap",
          background: copied ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.1)",
          border: `1px solid ${copied ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
          color: copied ? "#34D399" : "var(--primary)",
        }}>{copied ? "✓ 복사됨" : "복사"}</button>
      </div>

      {/* 디스플레이 */}
      <div style={{ textAlign: "center", marginBottom: 12 }}>
        <div style={{
          fontSize: 48, fontWeight: 900, letterSpacing: -2, fontVariantNumeric: "tabular-nums",
          color: isCd && timer.elapsedMs < 10000 && timer.elapsedMs > 0 ? "#FF0050" : "var(--text)", transition: "color 0.3s",
        }}>{displayStr}</div>
        {pct !== null && (
          <div style={{ marginTop: 8, height: 4, background: "var(--surface-2)", borderRadius: 2, overflow: "hidden" }}>
            <div style={{ height: "100%", width: `${pct * 100}%`, background: pct < 0.2 ? "#FF0050" : "var(--primary)", borderRadius: 2, transition: "width 0.2s linear" }} />
          </div>
        )}
      </div>

      {/* 컨트롤 */}
      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        {!timer.isRunning ? (
          <button onClick={onStart} style={{ flex: 1, padding: "10px 0", borderRadius: 8, fontWeight: 800, cursor: "pointer", border: "none", background: "rgba(0,242,234,0.15)", color: "var(--primary)" }}>▶ 시작</button>
        ) : (
          <button onClick={onStop} style={{ flex: 1, padding: "10px 0", borderRadius: 8, fontWeight: 800, cursor: "pointer", border: "none", background: "rgba(251,191,36,0.15)", color: "#FBBF24" }}>⏸ 일시정지</button>
        )}
        <button onClick={onReset} style={{ flex: 1, padding: "10px 0", borderRadius: 8, fontWeight: 800, cursor: "pointer", border: "none", background: "rgba(255,255,255,0.05)", color: "var(--text-muted)" }}>↺ 초기화</button>
      </div>

      {/* 카운트다운 전용: 목표 시간 */}
      {isCd && (
        <div style={{ marginBottom: 12 }}>
          <div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>목표 (MM:SS)</span>
            <input value={targetInput} onChange={(e) => setTargetInput(e.target.value)} onBlur={handleTargetBlur}
              onKeyDown={(e) => { if (e.key === "Enter") handleTargetBlur(); }}
              style={{ ...inputStyle, width: 90, textAlign: "center", fontWeight: 700, fontVariantNumeric: "tabular-nums" }} placeholder="05:00" />
            {[["1분", 60000], ["3분", 180000], ["5분", 300000]].map(([lbl, ms]) => (
              <button key={String(ms)} onClick={() => onAddTime(ms as number)} style={{
                padding: "5px 10px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
                background: "rgba(0,242,234,0.08)", border: "1px solid rgba(0,242,234,0.25)", color: "var(--primary)",
              }}>+{lbl}</button>
            ))}
          </div>
        </div>
      )}

      {/* 선물 트리거 */}
      <div style={{ paddingTop: 10, borderTop: "1px solid var(--border)", marginBottom: 12, display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)" }}>🎁 선물 트리거 (선물 오면 발동)</span>
        <GiftPicker label="시작" value={timer.triggers.start} onChange={(g) => onUpdate({ triggers: { ...timer.triggers, start: g } })} />
        {isCd && (
          <>
            <GiftPicker label="+1분" value={timer.triggers.add60000} onChange={(g) => onUpdate({ triggers: { ...timer.triggers, add60000: g } })} />
            <GiftPicker label="+3분" value={timer.triggers.add180000} onChange={(g) => onUpdate({ triggers: { ...timer.triggers, add180000: g } })} />
            <GiftPicker label="+5분" value={timer.triggers.add300000} onChange={(g) => onUpdate({ triggers: { ...timer.triggers, add300000: g } })} />
          </>
        )}
      </div>

      {/* 스타일 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 8, paddingTop: 10, borderTop: "1px solid var(--border)" }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 12, color: "var(--text-muted)", width: 64 }}>글자 크기</span>
          <input type="range" min={24} max={200} value={timer.fontSize} onChange={(e) => onUpdate({ fontSize: Number(e.target.value) })} style={{ flex: 1, accentColor: "var(--primary)" }} />
          <span style={{ fontSize: 11, color: "var(--text-dim)", width: 40 }}>{timer.fontSize}px</span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 12, color: "var(--text-muted)", width: 64 }}>배경 투명도</span>
          <input type="range" min={0} max={100} value={timer.bgOpacity} onChange={(e) => onUpdate({ bgOpacity: Number(e.target.value) })} style={{ flex: 1, accentColor: "var(--primary)" }} />
          <span style={{ fontSize: 11, color: "var(--text-dim)", width: 40 }}>{timer.bgOpacity}%</span>
        </div>
        <div style={{ display: "flex", gap: 16, flexWrap: "wrap", alignItems: "center" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>글자색</span>
            <input type="color" value={timer.color} onChange={(e) => onUpdate({ color: e.target.value })} style={{ width: 36, height: 28, borderRadius: 5, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
          </div>
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>배경색</span>
            <input type="color" value={timer.bgColor} onChange={(e) => onUpdate({ bgColor: e.target.value })} style={{ width: 36, height: 28, borderRadius: 5, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
          </div>
          <div style={{ display: "flex", gap: 4 }}>
            {(["left", "center", "right"] as const).map((a) => {
              const icons = { left: "⬅", center: "↔", right: "➡" };
              return (
                <button key={a} onClick={() => onUpdate({ align: a })} style={{
                  padding: "4px 10px", fontSize: 12, borderRadius: 5, cursor: "pointer",
                  background: timer.align === a ? "rgba(0,242,234,0.12)" : "var(--surface-2)",
                  border: `1px solid ${timer.align === a ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
                  color: timer.align === a ? "var(--primary)" : "var(--text-muted)",
                }}>{icons[a]}</button>
              );
            })}
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, cursor: "pointer", fontSize: 12, color: "var(--text-muted)" }}>
            <input type="checkbox" checked={timer.showMs} onChange={(e) => onUpdate({ showMs: e.target.checked })} style={{ accentColor: "var(--primary)" }} />
            밀리초
          </label>
        </div>
      </div>
    </div>
  );
}
