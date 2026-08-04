// 덱 PiP — 항상 위에 뜨는 작은 버튼판. 방송 중 TTLS 위에서 바로 누르는 용도.
//
// 이 창은 본 창과 **다른 renderer**다. zustand 스토어를 따로 갖기 때문에 여기서 액션을
// 직접 실행하면 이 창의 사본 상태만 바뀐다 → 반드시 tikke.deck.press() 로 main 을 거친다.
import React, { useEffect, useState } from "react";
import { DECK_ACTIONS } from "../lib/deckActions";

interface PipWindow {
  tikke?: {
    deck?: {
      getInfo: () => Promise<{ token: string; port: number; layout: string }>;
      press: (id: string) => Promise<{ ok: boolean; reason: string }>;
      closePip: () => Promise<{ ok: boolean }>;
    };
  };
}

const GROUP_COLOR: Record<string, string> = {
  연결: "#00F2EA",
  TTS: "#FF0050",
  오버레이: "#FFB020",
};

export function DeckPip(): React.ReactElement {
  const [ids, setIds] = useState<string[]>(() => DECK_ACTIONS.map((a) => a.id));
  const [fired, setFired] = useState<{ id: string; ok: boolean } | null>(null);

  // 본 화면에서 배치한 순서를 그대로 따른다 (빈 칸은 빼고 촘촘히)
  useEffect(() => {
    const deck = (window as unknown as PipWindow).tikke?.deck;
    if (!deck) return;
    void deck.getInfo().then((info) => {
      if (!info.layout) return;
      try {
        const arr = JSON.parse(info.layout) as unknown;
        if (!Array.isArray(arr)) return;
        const kept = arr.filter((v): v is string => typeof v === "string" && DECK_ACTIONS.some((a) => a.id === v));
        if (kept.length) setIds(kept);
      } catch { /* 배치가 깨졌으면 기본 순서 */ }
    }).catch(() => { /* 못 읽어도 기본 순서로 동작 */ });
  }, []);

  // 실패도 눈에 보여야 한다 — PiP 를 쓸 땐 앱이 아니라 이 버튼만 보고 있다
  const press = async (id: string): Promise<void> => {
    let ok = false;
    try {
      ok = (await (window as unknown as PipWindow).tikke?.deck?.press(id))?.ok === true;
    } catch { ok = false; }
    setFired({ id, ok });
    setTimeout(() => setFired((f) => (f?.id === id ? null : f)), 700);
  };

  return (
    <div style={{
      height: "100vh", display: "flex", flexDirection: "column",
      background: "#0b0b14", color: "var(--text)", overflow: "hidden",
    }}>
      {/* 제목줄 전체가 창 끌기 손잡이 — 프레임 없는 창이라 이게 없으면 못 옮긴다 */}
      <div style={{
        display: "flex", alignItems: "center", gap: 6, padding: "6px 8px",
        borderBottom: "1px solid var(--border)", fontSize: 11, fontWeight: 800,
        WebkitAppRegion: "drag", cursor: "grab",
      } as React.CSSProperties}>
        <span>🎛️ 덱</span>
        <div style={{ flex: 1 }} />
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

      <div style={{
        flex: 1, overflowY: "auto", padding: 8,
        display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6, alignContent: "start",
      }}>
        {ids.map((id) => {
          const a = DECK_ACTIONS.find((x) => x.id === id);
          if (!a) return null;
          const c = GROUP_COLOR[a.group] ?? "#8a8a9a";
          return (
            <button
              key={id}
              onClick={() => void press(id)}
              title={a.label}
              style={{
                aspectRatio: "1", borderRadius: 8, cursor: "pointer", padding: 2,
                border: `1px solid ${c}55`,
                background: fired?.id === id
                  ? (fired.ok ? `${c}44` : "rgba(200,40,60,0.45)")
                  : "rgba(255,255,255,0.03)",
                color: "var(--text)", transition: "background 160ms",
                display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 2,
              }}
            >
              <span style={{ fontSize: 18 }}>{a.icon}</span>
              <span style={{ fontSize: 8, fontWeight: 700, textAlign: "center", lineHeight: 1.15 }}>{a.label}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}
