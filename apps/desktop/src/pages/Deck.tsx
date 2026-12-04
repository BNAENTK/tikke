// 덱 — tikke 기능을 버튼 격자로 모아 누르고, 같은 동작을 스트림덱 URL로 내보낸다.
//
// 두 가지 쓰임이 한 화면에 있다.
//  1) 앱 안에서 바로 누르기 (격자 버튼)
//  2) 스트림덱/매크로/폰: 버튼의 "URL 복사" → 스트림덱 기본 "Website" 액션에 붙이기
// 장면(scene) 여러 개, 격자 크기 변경, 배경 편집은 넣지 않았다 — 필요해지면 그때.
import React, { useCallback, useEffect, useState } from "react";
import { t, useLang } from "../i18n";
import { DECK_ACTIONS } from "../lib/deckActions";

interface DeckWindow {
  tikke?: {
    deck?: {
      getInfo: () => Promise<{ token: string; port: number; layout: string }>;
      rotateToken: () => Promise<string>;
      saveLayout: (layout: string) => Promise<void>;
      press: (id: string) => Promise<{ ok: boolean; reason: string }>;
      openPip: () => Promise<{ ok: boolean }>;
    };
  };
}

const COLS = 5;
const ROWS = 8;
const SLOTS = COLS * ROWS;

/** 그룹별 색 — 스크린샷의 카테고리 뱃지처럼 한눈에 묶이게 */
const GROUP_COLOR: Record<string, string> = {
  연결: "#00F2EA",
  TTS: "#FF0050",
  오버레이: "#FFB020",
  신청곡: "#A78BFA",
};
function groupColor(g: string): string {
  return GROUP_COLOR[g] ?? "#8a8a9a";
}

function parseLayout(raw: string): Array<string | null> {
  const empty = Array.from({ length: SLOTS }, () => null as string | null);
  try {
    const arr = JSON.parse(raw) as unknown;
    if (!Array.isArray(arr)) return empty;
    return empty.map((_, i) => {
      const v = arr[i];
      return typeof v === "string" && DECK_ACTIONS.some((a) => a.id === v) ? v : null;
    });
  } catch {
    return empty;
  }
}

/** 저장된 배치가 없으면 액션을 순서대로 채워 넣는다 — 빈 화면으로 시작하지 않게 */
function defaultLayout(): Array<string | null> {
  return Array.from({ length: SLOTS }, (_, i) => DECK_ACTIONS[i]?.id ?? null);
}

export function Deck(): React.ReactElement {
  useLang(); // 언어 변경 시 라벨을 다시 그린다
  const [token, setToken] = useState("");
  const [port, setPort] = useState(18181);
  const [slots, setSlots] = useState<Array<string | null>>(() => defaultLayout());
  const [editing, setEditing] = useState(false);
  const [picking, setPicking] = useState<number | null>(null);
  const [fired, setFired] = useState<{ id: string; ok: boolean } | null>(null);
  const [copied, setCopied] = useState<string | null>(null);

  useEffect(() => {
    const deck = (window as unknown as DeckWindow).tikke?.deck;
    if (!deck) return;
    void deck.getInfo().then((info) => {
      setToken(info.token);
      setPort(info.port || 18181);
      if (info.layout) setSlots(parseLayout(info.layout));
    }).catch(() => { /* 정보 못 읽어도 격자는 동작한다 */ });
  }, []);

  const persist = useCallback((next: Array<string | null>) => {
    setSlots(next);
    void (window as unknown as DeckWindow).tikke?.deck?.saveLayout(JSON.stringify(next));
  }, []);

  const urlOf = (id: string): string => `http://localhost:${port}/deck/run/${id}?k=${token}`;

  const copy = (id: string): void => {
    void navigator.clipboard.writeText(urlOf(id));
    setCopied(id);
    setTimeout(() => setCopied((c) => (c === id ? null : c)), 1200);
  };

  // 본 창에서도 main 을 거친다 — PiP 와 경로를 하나로 두면 동작이 갈리지 않는다.
  // 결과를 기다렸다 색을 정한다: 성공은 그룹색, 실패는 빨강. 무조건 초록이면 실패를 못 본다.
  const press = async (id: string): Promise<void> => {
    let ok = false;
    try {
      ok = (await (window as unknown as DeckWindow).tikke?.deck?.press(id))?.ok === true;
    } catch { ok = false; }
    setFired({ id, ok });
    setTimeout(() => setFired((f) => (f?.id === id ? null : f)), 700);
  };

  const rotate = async (): Promise<void> => {
    const t = await (window as unknown as DeckWindow).tikke?.deck?.rotateToken();
    if (t) setToken(t);
  };

  return (
    // 앱 셸의 <main> 이 overflow:hidden 이라 페이지가 자기 스크롤 컨테이너를 직접 가져야 한다.
    // 없으면 창보다 긴 내용이 아래에서 잘리고 휠도 안 먹는다(SongRequest 와 같은 처방).
    <div style={{ overflowY: "auto", flex: 1, minWidth: 0, minHeight: 0 }}>
    <div style={{ padding: 20, maxWidth: 900 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
        <h2 style={{ margin: 0, fontSize: 18 }}>🎛️ 덱</h2>
        <div style={{ flex: 1 }} />
        <button
          onClick={() => void (window as unknown as DeckWindow).tikke?.deck?.openPip()}
          title="작은 창으로 띄웁니다. 항상 위에 떠 있어 방송 중에도 바로 누를 수 있습니다."
          style={{
            padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
            background: "rgba(0,242,234,0.12)", color: "var(--primary)",
            border: "1px solid rgba(0,242,234,0.4)",
          }}
        >
          ⇱ 작은 창으로
        </button>
        <button
          onClick={() => { setEditing((e) => !e); setPicking(null); }}
          style={{
            padding: "5px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
            background: editing ? "var(--primary)" : "transparent",
            color: editing ? "#000" : "var(--text-muted)",
            border: "1px solid " + (editing ? "var(--primary)" : "var(--border)"),
          }}
        >
          {editing ? "✓ 편집 끝" : "✏️ 편집"}
        </button>
      </div>
      <p style={{ fontSize: 12, color: "var(--text-muted)", margin: "0 0 16px" }}>
        버튼을 누르면 앱 기능이 바로 실행됩니다. 스트림덱에서 쓰려면 버튼의 <b>URL 복사</b>를 눌러
        스트림덱 <b>Website</b> 액션에 붙여넣으세요.
      </p>

      <div style={{ display: "grid", gridTemplateColumns: `repeat(${COLS}, 1fr)`, gap: 8 }}>
        {slots.map((id, i) => {
          const action = DECK_ACTIONS.find((a) => a.id === id);
          if (!action) {
            return (
              <button
                key={i}
                onClick={() => setPicking(i)}
                style={{
                  aspectRatio: "1", borderRadius: 10, cursor: "pointer", fontSize: 22,
                  background: "rgba(255,255,255,0.02)", color: "var(--text-dim)",
                  border: "1px dashed var(--border)",
                }}
              >
                +
              </button>
            );
          }
          const c = groupColor(action.group);
          return (
            <div
              key={i}
              style={{
                position: "relative", aspectRatio: "1", borderRadius: 10, overflow: "hidden",
                border: `1px solid ${c}55`,
                background: fired?.id === action.id
                  ? (fired.ok ? `${c}44` : "rgba(200,40,60,0.45)")
                  : "rgba(255,255,255,0.03)",
                transition: "background 160ms",
              }}
            >
              <button
                onClick={() => { if (editing) setPicking(i); else void press(action.id); }}
                title={editing ? t("다른 기능으로 바꾸기") : t(action.label)}
                style={{
                  width: "100%", height: "100%", cursor: "pointer", border: "none", background: "transparent",
                  display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", gap: 4,
                  color: "var(--text)", padding: 4,
                }}
              >
                <span style={{ fontSize: 22 }}>{action.icon}</span>
                <span style={{ fontSize: 10, fontWeight: 700, textAlign: "center", lineHeight: 1.2 }}>
                  {t(action.label)}
                </span>
              </button>
              <span style={{
                position: "absolute", left: 4, top: 4, fontSize: 8, fontWeight: 800,
                padding: "1px 4px", borderRadius: 3, background: c, color: "#000",
              }}>
                {t(action.group)}
              </span>
              {editing ? (
                <button
                  onClick={() => persist(slots.map((s, j) => (j === i ? null : s)))}
                  title="비우기"
                  style={{
                    position: "absolute", right: 3, top: 3, width: 16, height: 16, borderRadius: 4,
                    border: "none", background: "#c0304a", color: "#fff", fontSize: 10, cursor: "pointer", lineHeight: 1,
                  }}
                >
                  ×
                </button>
              ) : (
                <button
                  onClick={() => copy(action.id)}
                  title="스트림덱용 URL 복사"
                  style={{
                    position: "absolute", right: 3, bottom: 3, fontSize: 8, padding: "2px 5px", borderRadius: 4,
                    border: "1px solid var(--border)", background: "rgba(0,0,0,0.45)",
                    color: copied === action.id ? c : "var(--text-dim)", cursor: "pointer",
                  }}
                >
                  {copied === action.id ? "복사됨" : "URL"}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {picking !== null ? (
        <div style={{ marginTop: 16, padding: 12, border: "1px solid var(--border)", borderRadius: 10 }}>
          <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 8 }}>
            {picking + 1}번 칸에 넣을 기능
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {DECK_ACTIONS.map((a) => (
              <button
                key={a.id}
                onClick={() => { persist(slots.map((s, j) => (j === picking ? a.id : s))); setPicking(null); }}
                style={{
                  padding: "6px 10px", fontSize: 11, borderRadius: 6, cursor: "pointer",
                  border: `1px solid ${groupColor(a.group)}55`, background: "transparent", color: "var(--text)",
                }}
              >
                {a.icon} {t(a.label)}
              </button>
            ))}
            <button
              onClick={() => setPicking(null)}
              style={{
                padding: "6px 10px", fontSize: 11, borderRadius: 6, cursor: "pointer",
                border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)",
              }}
            >
              취소
            </button>
          </div>
        </div>
      ) : null}

      <div style={{ marginTop: 20, padding: 12, border: "1px solid var(--border)", borderRadius: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>스트림덱 연결</div>
        <div style={{ fontSize: 11, color: "var(--text-muted)", lineHeight: 1.7 }}>
          스트림덱에서 <b>Website</b> 액션을 만들고 복사한 URL을 넣은 뒤
          <b> &quot;Access in background&quot;</b>(브라우저 안 띄우기)를 켜세요.
          엘가토가 아니어도 URL을 열 수 있는 매크로·폰 앱이면 똑같이 동작합니다.
        </div>
        <div style={{ marginTop: 10, display: "flex", alignItems: "center", gap: 8 }}>
          <code style={{ fontSize: 10, color: "var(--text-dim)" }}>
            http://localhost:{port}/deck/run/&lt;액션&gt;?k=••••••••
          </code>
          <div style={{ flex: 1 }} />
          <button
            onClick={() => void rotate()}
            title="유출이 걱정되면 새로 만드세요. 기존에 복사해둔 URL은 전부 안 먹습니다."
            style={{
              padding: "4px 10px", fontSize: 11, borderRadius: 6, cursor: "pointer",
              border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)",
            }}
          >
            🔑 키 새로 만들기
          </button>
        </div>
        <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 6 }}>
          URL 끝의 키는 다른 프로그램이 함부로 앱을 조작하지 못하게 막는 잠금입니다. 밖에 공유하지 마세요.
        </div>
      </div>
    </div>
    </div>
  );
}
