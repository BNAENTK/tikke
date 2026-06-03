// 사용자 정의 텍스트 자막(롤/고정) 페이지 — 자막마다 독립 URL 생성
import React, { useEffect, useState, useMemo } from "react";
import { useSubtitleStore, type Subtitle, DEFAULT_SUBTITLE } from "../stores/subtitleStore";
import { FONT_OPTIONS } from "../stores/menuBoardStore";
import { FontSelect } from "../components/FontSelect";
import { NumberInput } from "../components/NumberInput";

const WORKER_BASE = "https://api.tikke.kr";
const LOCAL_BASE = "http://localhost:18181";

type TikkeWindow = {
  tikke?: {
    clipboard?: { write: (t: string) => Promise<void> };
    settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
  };
};

function buildQuery(s: Subtitle): string {
  const p = new URLSearchParams();
  p.set("id", s.id); // 자막별 식별 — 오버레이가 자기 id 업데이트만 적용 (방 공유 시 교차 갱신 방지)
  p.set("text", encodeURIComponent(s.text));
  p.set("mode", s.mode);
  if (s.mode === "scroll") {
    p.set("dir", s.direction);
    p.set("speed", String(s.speed));
  }
  if (s.font !== DEFAULT_SUBTITLE.font) p.set("font", encodeURIComponent(s.font));
  if (s.fontSize !== DEFAULT_SUBTITLE.fontSize) p.set("size", String(s.fontSize));
  if (!s.bold) p.set("bold", "0");
  if (s.italic) p.set("italic", "1");
  if (s.color !== "#ffffff") p.set("color", s.color.replace(/^#/, ""));
  if (s.bg) p.set("bg", s.bg.replace(/^#/, ""));
  if (s.bgOpacity !== 1) p.set("bgOpacity", String(s.bgOpacity));
  if (s.padding !== 16) p.set("padding", String(s.padding));
  if (s.align !== "center") p.set("align", s.align);
  if (s.strokeWidth > 0) {
    p.set("strokeW", String(s.strokeWidth));
    p.set("strokeC", s.strokeColor.replace(/^#/, ""));
  }
  if (s.shadow) p.set("shadow", "1");
  if (s.animStyle && s.animStyle !== "none") p.set("anim", s.animStyle);
  if (s.animSpeed && s.animSpeed !== "normal") p.set("animSpeed", s.animSpeed);
  return p.toString();
}

function obsUrl(s: Subtitle, roomKey: string | null): string {
  const qs = buildQuery(s);
  if (roomKey) return `${WORKER_BASE}/overlay/subtitle?room=${roomKey}&${qs}`;
  return `${LOCAL_BASE}/overlay/subtitle.html?${qs}`;
}

export function SubtitleSettings(): React.ReactElement {
  const { subtitles, add, update, remove, setAll } = useSubtitleStore();
  const [roomKey, setRoomKey] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  // 로드
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.settings?.get("subtitleList").then((raw) => {
      if (typeof raw !== "string" || !raw) return;
      try {
        const list = JSON.parse(raw);
        if (Array.isArray(list)) setAll(list);
      } catch {}
    });
    void tikke?.cloudOverlay?.getUrls().then((urls) => {
      const u = urls["메뉴판"] ?? "";
      const m = u.match(/room=([^&]+)/);
      if (m) setRoomKey(m[1]);
    });
  }, [setAll]);

  // 저장 (debounce 1초)
  useEffect(() => {
    const t = setTimeout(() => {
      const tikke = (window as unknown as TikkeWindow).tikke;
      void tikke?.settings?.set("subtitleList", JSON.stringify(subtitles));
    }, 1000);
    return () => clearTimeout(t);
  }, [subtitles]);

  function copyUrl(s: Subtitle) {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.clipboard?.write(obsUrl(s, roomKey)).then(() => {
      setCopiedId(s.id);
      setTimeout(() => setCopiedId(null), 1500);
    });
  }

  return (
    <div style={{ padding: 20, color: "var(--text)", overflowY: "auto", height: "100%" }}>
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 16 }}>
        <div>
          <h2 style={{ fontSize: 18, fontWeight: 700, margin: 0 }}>📜 텍스트 자막</h2>
          <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>롤/고정 자막을 만들고 자막마다 독립 URL을 생성합니다.</div>
        </div>
        <button onClick={add} style={{
          padding: "7px 14px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer",
          background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.4)", color: "var(--primary)",
        }}>+ 자막 추가</button>
      </div>

      {subtitles.length === 0 && (
        <div style={{ padding: "40px 0", textAlign: "center", color: "var(--text-dim)", fontSize: 13 }}>
          자막이 없습니다. 우측 상단 [+ 자막 추가] 클릭.
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
        {subtitles.map((s) => (
          <SubtitleCard
            key={s.id}
            sub={s}
            url={obsUrl(s, roomKey)}
            copied={copiedId === s.id}
            onChange={(patch) => update(s.id, patch)}
            onCopy={() => copyUrl(s)}
            onRemove={() => remove(s.id)}
          />
        ))}
      </div>
    </div>
  );
}

function SubtitleCard({ sub, url, copied, onChange, onCopy, onRemove }: {
  sub: Subtitle;
  url: string;
  copied: boolean;
  onChange: (p: Partial<Subtitle>) => void;
  onCopy: () => void;
  onRemove: () => void;
}): React.ReactElement {
  // 초기 URL 한 번만 계산 (이후 변경은 postMessage로 실시간 update)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const previewUrl = useMemo(() => `${LOCAL_BASE}/overlay/subtitle.html?${buildQuery(sub)}`, [sub.id]);
  const iframeRef = React.useRef<HTMLIFrameElement | null>(null);

  // sub 변경 시 iframe + cloud(TikTok LIVE Studio)에 실시간 patch 전송
  React.useEffect(() => {
    const payload = {
      text: sub.text, mode: sub.mode, direction: sub.direction, speed: sub.speed,
      font: sub.font, fontSize: sub.fontSize, bold: sub.bold, italic: sub.italic,
      color: sub.color.replace(/^#/,''), bg: sub.bg ? sub.bg.replace(/^#/,'') : '',
      bgOpacity: sub.bgOpacity, padding: sub.padding, align: sub.align,
      strokeW: sub.strokeWidth, strokeC: sub.strokeColor.replace(/^#/,''), shadow: sub.shadow,
      animStyle: sub.animStyle, animSpeed: sub.animSpeed,
    };
    const msg = { type: "subtitle_update", id: sub.id, payload };
    try { iframeRef.current?.contentWindow?.postMessage(msg, "*"); } catch {}
    // 클라우드 broadcast — TikTok LIVE Studio 인스턴스 실시간 갱신
    const tikke = (window as unknown as TikkeWindow & { tikke?: { cloudOverlay?: { broadcast: (m: unknown) => Promise<void> } } }).tikke;
    void tikke?.cloudOverlay?.broadcast(msg);
  }, [sub]);

  const input: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12,
  };
  const label: React.CSSProperties = { fontSize: 10, color: "var(--text-dim)", marginBottom: 3 };

  return (
    <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 14 }}>
      {/* 헤더 */}
      <div style={{ display: "flex", gap: 8, alignItems: "center", marginBottom: 10 }}>
        <input value={sub.name} onChange={(e) => onChange({ name: e.target.value })}
          style={{ ...input, flex: 1, fontWeight: 700, fontSize: 13 }} />
        <button onClick={onRemove}
          style={{ padding: "5px 10px", fontSize: 11, background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)", color: "var(--secondary)", borderRadius: 5, cursor: "pointer" }}>
          🗑 삭제
        </button>
      </div>

      {/* URL + 복사 */}
      <div style={{ display: "flex", gap: 6, alignItems: "center", marginBottom: 10 }}>
        <input readOnly value={url}
          style={{ ...input, flex: 1, fontFamily: "monospace", fontSize: 11, color: "var(--text-muted)" }} />
        <button onClick={onCopy}
          style={{
            padding: "5px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer",
            background: copied ? "rgba(52,211,153,0.15)" : "rgba(0,242,234,0.1)",
            border: `1px solid ${copied ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
            color: copied ? "#34D399" : "var(--primary)",
          }}>{copied ? "✓ 복사됨" : "복사"}</button>
      </div>

      {/* 텍스트 */}
      <div style={{ marginBottom: 10 }}>
        <div style={label}>자막 텍스트</div>
        <textarea value={sub.text} onChange={(e) => onChange({ text: e.target.value })}
          rows={2}
          style={{ ...input, width: "100%", resize: "vertical", fontFamily: "inherit" }} />
      </div>

      {/* 모드 + 방향 + 속도 */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8, marginBottom: 10 }}>
        <div>
          <div style={label}>모드</div>
          <select value={sub.mode} onChange={(e) => onChange({ mode: e.target.value as Subtitle["mode"] })}
            style={{ ...input, width: "100%" }}>
            <option value="static">고정</option>
            <option value="scroll">롤 (스크롤)</option>
          </select>
        </div>
        {sub.mode === "scroll" && (
          <>
            <div>
              <div style={label}>방향</div>
              <select value={sub.direction} onChange={(e) => onChange({ direction: e.target.value as Subtitle["direction"] })}
                style={{ ...input, width: "100%" }}>
                <option value="left">← 왼쪽</option>
                <option value="right">→ 오른쪽</option>
                <option value="up">↑ 위</option>
                <option value="down">↓ 아래</option>
              </select>
            </div>
            <div>
              <div style={label}>속도 ({sub.speed} px/s)</div>
              <input type="range" min={10} max={400} step={5} value={sub.speed}
                onChange={(e) => onChange({ speed: Number(e.target.value) })}
                style={{ width: "100%" }} />
            </div>
          </>
        )}
      </div>

      {/* 폰트 + 크기 */}
      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr 1fr 1fr", gap: 8, marginBottom: 10, alignItems: "end" }}>
        <div>
          <div style={label}>폰트</div>
          <FontSelect
            value={sub.font}
            entries={FONT_OPTIONS as { label: string; value: string }[]}
            valueIsFontFamily
            onChange={(v) => onChange({ font: v })}
          />
        </div>
        <div>
          <div style={label}>크기 ({sub.fontSize}px)</div>
          <input type="range" min={12} max={140} step={1} value={sub.fontSize}
            onChange={(e) => onChange({ fontSize: Number(e.target.value) })}
            style={{ width: "100%" }} />
        </div>
        <div>
          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, cursor: "pointer" }}>
            <input type="checkbox" checked={sub.bold} onChange={(e) => onChange({ bold: e.target.checked })} /> 굵게
          </label>
          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 12, cursor: "pointer", marginTop: 4 }}>
            <input type="checkbox" checked={sub.italic} onChange={(e) => onChange({ italic: e.target.checked })} /> 기울임
          </label>
        </div>
        <div>
          <div style={label}>정렬</div>
          <select value={sub.align} onChange={(e) => onChange({ align: e.target.value as Subtitle["align"] })}
            style={{ ...input, width: "100%" }}>
            <option value="left">왼쪽</option>
            <option value="center">가운데</option>
            <option value="right">오른쪽</option>
          </select>
        </div>
      </div>

      {/* 글자 애니메이션 */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, marginBottom: 10 }}>
        <div>
          <div style={label}>글자 애니메이션</div>
          <select value={sub.animStyle} onChange={(e) => onChange({ animStyle: e.target.value as Subtitle["animStyle"] })}
            style={{ ...input, width: "100%" }}>
            <option value="none">없음</option>
            <option value="wave">🌊 웨이브</option>
            <option value="bounce">💫 바운스</option>
            <option value="spin">🔄 스핀</option>
            <option value="flip">🃏 플립</option>
            <option value="scaleRotate">✨ 스케일 회전</option>
            <option value="glitch">⚡ 글리치</option>
          </select>
        </div>
        {sub.animStyle !== "none" && (
          <div>
            <div style={label}>애니메이션 속도</div>
            <select value={sub.animSpeed} onChange={(e) => onChange({ animSpeed: e.target.value as Subtitle["animSpeed"] })}
              style={{ ...input, width: "100%" }}>
              <option value="slow">느리게</option>
              <option value="normal">보통</option>
              <option value="fast">빠르게</option>
            </select>
          </div>
        )}
      </div>

      {/* 색상 + 배경 + 외곽선 + 그림자 */}
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr 1fr 1fr", gap: 8, marginBottom: 10, alignItems: "end" }}>
        <div>
          <div style={label}>글자색</div>
          <input type="color" value={sub.color} onChange={(e) => onChange({ color: e.target.value })}
            style={{ width: "100%", height: 28, border: "1px solid var(--border)", borderRadius: 4, cursor: "pointer", padding: 0 }} />
        </div>
        <div>
          <div style={label}>배경색</div>
          <div style={{ display: "flex", gap: 4 }}>
            <input type="color" value={sub.bg || "#000000"}
              onChange={(e) => onChange({ bg: e.target.value })}
              style={{ flex: 1, height: 28, border: "1px solid var(--border)", borderRadius: 4, cursor: "pointer", padding: 0 }} />
            <button onClick={() => onChange({ bg: "" })}
              style={{ padding: "4px 8px", fontSize: 10, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-dim)", borderRadius: 4, cursor: "pointer" }}
              title="투명">투명</button>
          </div>
        </div>
        <div>
          <div style={label}>배경 투명도 ({Math.round(sub.bgOpacity * 100)}%)</div>
          <input type="range" min={0} max={1} step={0.05} value={sub.bgOpacity}
            onChange={(e) => onChange({ bgOpacity: Number(e.target.value) })}
            style={{ width: "100%" }} />
        </div>
        <div>
          <div style={label}>외곽선 두께</div>
          <NumberInput min={0} max={8} step={1} value={sub.strokeWidth}
            onChangeNum={(n) => onChange({ strokeWidth: n })}
            style={{ ...input, width: "100%" }} />
        </div>
        <div>
          <div style={label}>외곽선 색 + 그림자</div>
          <div style={{ display: "flex", gap: 4, alignItems: "center" }}>
            <input type="color" value={sub.strokeColor} onChange={(e) => onChange({ strokeColor: e.target.value })}
              style={{ flex: 1, height: 28, border: "1px solid var(--border)", borderRadius: 4, cursor: "pointer", padding: 0 }} />
            <label style={{ display: "flex", alignItems: "center", gap: 3, fontSize: 11, cursor: "pointer" }}>
              <input type="checkbox" checked={sub.shadow} onChange={(e) => onChange({ shadow: e.target.checked })} /> 그림자
            </label>
          </div>
        </div>
      </div>

      {/* 미리보기 */}
      <div style={{ background: "rgba(0,0,0,0.45)", border: "1px solid var(--border)", borderRadius: 8, height: 140, overflow: "hidden", position: "relative" }}>
        <div style={{ position: "absolute", top: 4, right: 6, fontSize: 9, color: "var(--text-dim)", padding: "1px 5px", background: "rgba(0,0,0,0.5)", borderRadius: 3, zIndex: 2 }}>미리보기</div>
        <iframe ref={iframeRef} src={previewUrl} title="자막 미리보기"
          style={{ width: "100%", height: "100%", border: "none", background: "transparent" }} />
      </div>
    </div>
  );
}
