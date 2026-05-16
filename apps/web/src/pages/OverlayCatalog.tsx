// 오버레이 카탈로그 페이지 — tikke-worker /overlays API 연동
import React, { useState, useEffect } from "react";

const WORKER_URL = "https://tikke-worker.logoros11.workers.dev";
const PAGES_URL  = "https://tikke-web.pages.dev";

interface TestAction { label: string; color: string; send: Record<string, unknown>; }
interface OverlayItem {
  id: string; name: string; description: string;
  path: string; testQuery?: string;
  tags: string[]; testActions?: TestAction[];
}

const TAG_COLOR: Record<string, string> = {
  선물: "#FF0050", 채팅: "#00F2EA", 게임: "#A78BFA",
  효과: "#FB923C", 텍스트: "#60A5FA", 번역: "#34D399",
  자막: "#34D399", 인터랙티브: "#FBBF24", 유틸: "#94A3B8",
};

export function OverlayCatalog(): React.ReactElement {
  const [items, setItems] = useState<OverlayItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [copied, setCopied] = useState<string | null>(null);
  const [filter, setFilter] = useState<string>("전체");

  useEffect(() => {
    fetch(`${WORKER_URL}/overlays`)
      .then(r => r.ok ? r.json() : Promise.reject())
      .then((data: OverlayItem[]) => { setItems(data); setLoading(false); })
      .catch(() => setLoading(false));
  }, []);

  const allTags = ["전체", ...Array.from(new Set(items.flatMap(i => i.tags)))];
  const filtered = filter === "전체" ? items : items.filter(i => i.tags.includes(filter));

  function copyUrl(item: OverlayItem): void {
    const url = `${PAGES_URL}${item.path}?room=YOUR_ROOM_KEY`;
    navigator.clipboard.writeText(url).then(() => {
      setCopied(item.id);
      setTimeout(() => setCopied(null), 1800);
    });
  }

  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)", paddingBottom: 80 }}>
      {/* 헤더 */}
      <div style={{
        padding: "64px 24px 40px",
        textAlign: "center",
        borderBottom: "1px solid var(--border)",
        background: "linear-gradient(180deg, rgba(0,242,234,0.04) 0%, transparent 100%)",
      }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)", letterSpacing: 2, marginBottom: 12, textTransform: "uppercase" }}>
          TikTok Overlays
        </div>
        <h1 style={{ fontSize: "clamp(28px,5vw,48px)", fontWeight: 900, marginBottom: 16, lineHeight: 1.2 }}>
          이벤트 오버레이 카탈로그
        </h1>
        <p style={{ fontSize: 16, color: "var(--text-muted)", maxWidth: 520, margin: "0 auto 24px" }}>
          TikTok LIVE 이벤트에 반응하는 TikTok 오버레이 모음.<br />
          Tikke 앱에서 방 키를 발급받아 TikTok LIVE Studio에 추가하세요.
        </p>
        <a href="/#download" style={{
          display: "inline-block", padding: "10px 24px",
          background: "var(--primary)", color: "#000",
          borderRadius: 8, fontWeight: 700, fontSize: 14,
          textDecoration: "none",
        }}>앱 다운로드 →</a>
      </div>

      <div style={{ maxWidth: 1100, margin: "0 auto", padding: "32px 24px 0" }}>
        {/* 태그 필터 */}
        {!loading && items.length > 0 && (
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", marginBottom: 28 }}>
            {allTags.map(tag => (
              <button key={tag} onClick={() => setFilter(tag)} style={{
                padding: "5px 14px", borderRadius: 99, fontSize: 12, fontWeight: 600,
                cursor: "pointer", border: "none",
                background: filter === tag
                  ? (TAG_COLOR[tag] ?? "var(--primary)")
                  : "rgba(255,255,255,0.06)",
                color: filter === tag ? (tag === "전체" ? "#000" : "#fff") : "var(--text-muted)",
                transition: "all 0.15s",
              }}>{tag}</button>
            ))}
          </div>
        )}

        {/* 로딩 */}
        {loading && (
          <div style={{ textAlign: "center", padding: "80px 0", color: "var(--text-muted)" }}>
            카탈로그 로딩 중...
          </div>
        )}

        {/* 카드 그리드 */}
        {!loading && (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(320px, 1fr))", gap: 20 }}>
            {filtered.map(item => (
              <div key={item.id} style={{
                background: "var(--surface)",
                border: "1px solid var(--border)",
                borderRadius: 16,
                overflow: "hidden",
                display: "flex", flexDirection: "column",
                transition: "border-color 0.15s, transform 0.15s",
              }}
                onMouseEnter={(e) => {
                  e.currentTarget.style.borderColor = "rgba(0,242,234,0.35)";
                  e.currentTarget.style.transform = "translateY(-2px)";
                }}
                onMouseLeave={(e) => {
                  e.currentTarget.style.borderColor = "var(--border)";
                  e.currentTarget.style.transform = "translateY(0)";
                }}
              >
                {/* 썸네일 영역 */}
                <div style={{
                  height: 140, background: "rgba(0,0,0,0.5)",
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 56, position: "relative",
                  borderBottom: "1px solid var(--border)",
                }}>
                  {item.name.split(" ")[0]}
                  {item.testActions && item.testActions.length > 0 && (
                    <div style={{
                      position: "absolute", top: 8, right: 8,
                      padding: "2px 8px", borderRadius: 4,
                      background: "rgba(0,242,234,0.12)",
                      border: "1px solid rgba(0,242,234,0.25)",
                      color: "var(--primary)", fontSize: 10, fontWeight: 700,
                    }}>인터랙티브</div>
                  )}
                </div>

                {/* 내용 */}
                <div style={{ padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10, flex: 1 }}>
                  <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 8 }}>
                    <span style={{ fontSize: 15, fontWeight: 800 }}>{item.name}</span>
                    <div style={{ display: "flex", gap: 4, flexWrap: "wrap", justifyContent: "flex-end" }}>
                      {item.tags.map(tag => (
                        <span key={tag} style={{
                          fontSize: 9, fontWeight: 700, padding: "1px 7px", borderRadius: 99,
                          background: `${TAG_COLOR[tag] ?? "#94A3B8"}18`,
                          color: TAG_COLOR[tag] ?? "#94A3B8",
                          border: `1px solid ${TAG_COLOR[tag] ?? "#94A3B8"}30`,
                        }}>{tag}</span>
                      ))}
                    </div>
                  </div>

                  <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6, margin: 0 }}>
                    {item.description}
                  </p>

                  {/* URL */}
                  <div style={{
                    padding: "8px 10px",
                    background: "rgba(0,0,0,0.3)",
                    borderRadius: 7,
                    border: "1px solid var(--border)",
                    fontSize: 11, fontFamily: "monospace", color: "var(--text-muted)",
                    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
                  }}>
                    {PAGES_URL}{item.path}?room=…
                  </div>

                  <button onClick={() => copyUrl(item)} style={{
                    padding: "9px 0", borderRadius: 8, cursor: "pointer",
                    fontWeight: 700, fontSize: 13, border: "none",
                    background: copied === item.id ? "rgba(52,211,153,0.15)" : "rgba(0,242,234,0.1)",
                    color: copied === item.id ? "#34D399" : "var(--primary)",
                    transition: "all 0.15s",
                  }}>
                    {copied === item.id ? "✓ 복사됨" : "TikTok URL 복사"}
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* 방법 안내 */}
        {!loading && items.length > 0 && (
          <div style={{
            marginTop: 56, padding: "28px 32px",
            background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16,
          }}>
            <h3 style={{ fontWeight: 800, marginBottom: 16, fontSize: 18 }}>사용 방법</h3>
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(200px, 1fr))", gap: 16 }}>
              {[
                ["1", "앱 설치", "Tikke 앱을 다운로드하고 실행하세요."],
                ["2", "방 키 발급", "앱 → 이벤트 오버레이 탭에서 자동 발급됩니다."],
                ["3", "URL 복사", "원하는 오버레이의 URL을 복사하세요."],
                ["4", "TikTok 추가", "TikTok LIVE Studio → 소스 추가 → URL 붙여넣기"],
              ].map(([num, title, desc]) => (
                <div key={num} style={{ display: "flex", gap: 12 }}>
                  <div style={{
                    width: 28, height: 28, borderRadius: "50%", flexShrink: 0,
                    background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.25)",
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 12, fontWeight: 900, color: "var(--primary)",
                  }}>{num}</div>
                  <div>
                    <div style={{ fontWeight: 700, fontSize: 13, marginBottom: 3 }}>{title}</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.5 }}>{desc}</div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
