// 덱 PiP — 항상 위에 뜨는 작은 버튼판. 방송 중 TTLS 위에서 바로 누르는 용도.
//
// 이 창은 본 창과 **다른 renderer**다. zustand 스토어를 따로 갖기 때문에 여기서 액션을
// 직접 실행하면 이 창의 사본 상태만 바뀐다 → 반드시 tikke.deck.press() 로 main 을 거친다.
//
// 배치는 본 화면(Deck 페이지)과 **같은 40칸 배열**을 공유한다. 여기선 채워진 칸만 보여주되
// 원래 칸 번호를 기억한다 — 그래야 PiP 에서 지우고 넣어도 본 화면 5×8 격자가 안 흐트러진다.
import React, { useEffect, useState } from "react";
import { t, useLang } from "../i18n";
import { DECK_ACTIONS } from "../lib/deckActions";

interface PipWindow {
  tikke?: {
    deck?: {
      getInfo: () => Promise<{ token: string; port: number; layout: string }>;
      press: (id: string) => Promise<{ ok: boolean; reason: string }>;
      saveLayout: (layout: string) => Promise<void>;
      closePip: () => Promise<{ ok: boolean }>;
    };
  };
}

const GROUP_COLOR: Record<string, string> = {
  연결: "#00F2EA",
  TTS: "#FF0050",
  오버레이: "#FFB020",
  신청곡: "#A78BFA",
};
function groupColor(g: string): string {
  return GROUP_COLOR[g] ?? "#8a8a9a";
}

const SLOTS = 40; // 본 화면 5×8 과 동일

function defaultSlots(): Array<string | null> {
  return Array.from({ length: SLOTS }, (_, i) => DECK_ACTIONS[i]?.id ?? null);
}

function parseLayout(raw: string): Array<string | null> | null {
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return null;
    return Array.from({ length: SLOTS }, (_, i) => {
      const v = arr[i];
      return typeof v === "string" && DECK_ACTIONS.some((a) => a.id === v) ? v : null;
    });
  } catch {
    return null;
  }
}

export function DeckPip(): React.ReactElement {
  useLang(); // 언어 변경 시 라벨을 다시 그린다
  const [slots, setSlots] = useState<Array<string | null>>(() => defaultSlots());
  const [fired, setFired] = useState<{ id: string; ok: boolean } | null>(null);
  const [editing, setEditing] = useState(false);
  const [adding, setAdding] = useState(false);

  useEffect(() => {
    const deck = (window as unknown as PipWindow).tikke?.deck;
    if (!deck) return;
    void deck.getInfo().then((info) => {
      const parsed = info.layout ? parseLayout(info.layout) : null;
      if (parsed) setSlots(parsed);
    }).catch(() => { /* 못 읽어도 기본 배치로 동작 */ });
  }, []);

  const persist = (next: Array<string | null>): void => {
    setSlots(next);
    void (window as unknown as PipWindow).tikke?.deck?.saveLayout(JSON.stringify(next));
  };

  /** 첫 빈 칸에 넣는다 — 본 화면 격자에서도 자연스럽게 이어지도록 */
  const addAction = (id: string): void => {
    const i = slots.indexOf(null);
    if (i < 0) return; // 40칸 다 참
    persist(slots.map((s, j) => (j === i ? id : s)));
    setAdding(false);
  };

  // 실패도 눈에 보여야 한다 — PiP 를 쓸 땐 앱이 아니라 이 버튼만 보고 있다
  const press = async (id: string): Promise<void> => {
    let ok = false;
    try {
      ok = (await (window as unknown as PipWindow).tikke?.deck?.press(id))?.ok === true;
    } catch { ok = false; }
    setFired({ id, ok });
    setTimeout(() => setFired((f) => (f?.id === id ? null : f)), 700);
  };

  const filled = slots
    .map((id, i) => ({ id, i }))
    .filter((x): x is { id: string; i: number } => typeof x.id === "string");
  const full = slots.every((s) => s !== null);

  const headBtn = (active: boolean): React.CSSProperties => ({
    WebkitAppRegion: "no-drag", height: 18, padding: "0 6px", borderRadius: 4,
    border: "1px solid " + (active ? "rgba(0,242,234,0.5)" : "transparent"),
    background: active ? "rgba(0,242,234,0.15)" : "rgba(255,255,255,0.08)",
    color: active ? "var(--primary)" : "var(--text-muted)",
    fontSize: 10, fontWeight: 700, cursor: "pointer",
  } as React.CSSProperties);

  return (
    <div style={{
      height: "100vh", display: "flex", flexDirection: "column",
      background: "#0b0b14", color: "var(--text)", overflow: "hidden",
    }}>
      {/* 제목줄 전체가 창 끌기 손잡이 — 프레임 없는 창이라 이게 없으면 못 옮긴다 */}
      <div style={{
        display: "flex", alignItems: "center", gap: 5, padding: "6px 8px",
        borderBottom: "1px solid var(--border)", fontSize: 11, fontWeight: 800,
        WebkitAppRegion: "drag", cursor: "grab",
      } as React.CSSProperties}>
        <span>🎛️ 덱</span>
        <div style={{ flex: 1 }} />
        <button
          onClick={() => { setEditing((e) => !e); setAdding(false); }}
          title={editing ? "편집 끝내기" : "버튼 추가·삭제"}
          style={headBtn(editing)}
        >
          {editing ? "✓ 완료" : "✏️ 편집"}
        </button>
        <button
          onClick={() => void (window as unknown as PipWindow).tikke?.deck?.closePip()}
          style={{
            WebkitAppRegion: "no-drag", width: 18, height: 18, borderRadius: 4, border: "none",
            background: "rgba(255,255,255,0.08)", color: "var(--text-muted)", fontSize: 11, cursor: "pointer",
          } as React.CSSProperties}
        >
          ×
        </button>
      </div>

      {/* 추가 목록 — 편집 중 + 버튼을 눌렀을 때만 */}
      {editing && adding ? (
        <div style={{
          padding: 6, borderBottom: "1px solid var(--border)", maxHeight: "45%", overflowY: "auto",
          display: "flex", flexDirection: "column", gap: 4,
        }}>
          {DECK_ACTIONS.map((a) => (
            <button
              key={a.id}
              onClick={() => addAction(a.id)}
              style={{
                display: "flex", alignItems: "center", gap: 6, padding: "5px 7px", borderRadius: 6,
                border: `1px solid ${groupColor(a.group)}55`, background: "rgba(255,255,255,0.03)",
                color: "var(--text)", fontSize: 10, fontWeight: 700, cursor: "pointer", textAlign: "left",
              }}
            >
              <span style={{ fontSize: 13 }}>{a.icon}</span>
              <span style={{ flex: 1 }}>{t(a.label)}</span>
              <span style={{
                fontSize: 8, fontWeight: 800, padding: "1px 4px", borderRadius: 3,
                background: groupColor(a.group), color: "#000",
              }}>{t(a.group)}</span>
            </button>
          ))}
        </div>
      ) : null}

      <div style={{
        flex: 1, overflowY: "auto", padding: 8,
        display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, alignContent: "start",
      }}>
        {filled.map(({ id, i }) => {
          const a = DECK_ACTIONS.find((x) => x.id === id);
          if (!a) return null;
          const c = groupColor(a.group);
          return (
            <div key={i} style={{ position: "relative" }}>
              <button
                onClick={() => void press(id)}
                title={t(a.label)}
                style={{
                  width: "100%", aspectRatio: "1", borderRadius: 8, cursor: "pointer", padding: 2,
                  border: `1px solid ${c}55`,
                  background: fired?.id === id
                    ? (fired.ok ? `${c}44` : "rgba(200,40,60,0.45)")
                    : "rgba(255,255,255,0.03)",
                  color: "var(--text)", transition: "background 160ms",
                  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2,
                }}
              >
                <span style={{ fontSize: 18 }}>{a.icon}</span>
                <span style={{ fontSize: 8, fontWeight: 700, textAlign: "center", lineHeight: 1.15 }}>{t(a.label)}</span>
              </button>
              {editing ? (
                <button
                  onClick={() => persist(slots.map((s, j) => (j === i ? null : s)))}
                  title="빼기"
                  style={{
                    position: "absolute", right: -3, top: -3, width: 16, height: 16, borderRadius: 8,
                    border: "none", background: "#c0304a", color: "#fff", fontSize: 10, cursor: "pointer", lineHeight: 1,
                  }}
                >
                  ×
                </button>
              ) : null}
            </div>
          );
        })}

        {editing && !full ? (
          <button
            onClick={() => setAdding((v) => !v)}
            title="버튼 추가"
            style={{
              aspectRatio: "1", borderRadius: 8, cursor: "pointer", fontSize: 20,
              border: "1px dashed var(--border)", background: "rgba(255,255,255,0.02)",
              color: adding ? "var(--primary)" : "var(--text-dim)",
            }}
          >
            +
          </button>
        ) : null}
      </div>
    </div>
  );
}
