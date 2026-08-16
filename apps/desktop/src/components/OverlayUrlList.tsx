// yukke 오버레이 주소 목록 — 사용법 화면과 스튜디오 양쪽에서 쓴다.
// 주소를 보려고 이벤트 오버레이 화면까지 가야 하면 방송 중에 번거롭다.
import React, { useEffect, useState } from "react";
import { t } from "../i18n";

type TikkeWindow = { tikke?: { cloudOverlay?: { getUrls: () => Promise<Record<string, string>> } } };

/** 라벨은 cloud-overlay.ts 의 getUrls() 키와 **정확히** 같아야 주소가 붙는다. */
export const YUKKE_OVERLAYS: { label: string; path: string; size: string; desc: string }[] = [
  { label: "통합 포인트 게이지", path: "point-gauge", size: "620 × 200", desc: "후원을 한 점수로 합쳐 막대로" },
  { label: "통합 채팅", path: "unified-chat", size: "460 × 900", desc: "유튜브+트위치+치지직+SOOP 한 창에" },
  { label: "아바타 채팅", path: "avatar-chat", size: "1920 × 1080", desc: "시청자 아바타·말풍선·미니게임" },
  { label: "스코어보드", path: "scoreboard", size: "900 × 120", desc: "팀명·점수·타이머·세트" },
  { label: "후원 빙고", path: "bingo", size: "700 × 760", desc: "후원 금액대로 칸 뽑기" },
  { label: "엔딩 크레딧", path: "ending-credits", size: "1920 × 1080", desc: "방송 요약 + 순위 롤" },
  { label: "전광판", path: "led-board", size: "1920 × 160", desc: "후원 메시지 흘려보내기" },
];

const row: React.CSSProperties = {
  display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap",
  padding: "10px 0", borderBottom: "1px solid var(--border)",
};
const btn = (bg: string): React.CSSProperties => ({
  padding: "6px 12px", background: bg, color: "#fff", border: "none", borderRadius: 6,
  fontSize: 12, fontWeight: 700, cursor: "pointer", flexShrink: 0,
});

export function OverlayUrlList({ only }: { only?: string[] }): React.JSX.Element {
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [copied, setCopied] = useState("");

  useEffect(() => {
    void (window as unknown as TikkeWindow).tikke?.cloudOverlay?.getUrls()
      .then(setUrls).catch(() => { /* 못 읽으면 아래 안내가 뜬다 */ });
  }, []);

  const list = only ? YUKKE_OVERLAYS.filter((o) => only.includes(o.path)) : YUKKE_OVERLAYS;
  const loaded = Object.keys(urls).length > 0;

  const copy = (label: string, url: string): void => {
    void navigator.clipboard?.writeText(url);
    setCopied(label);
    setTimeout(() => setCopied(""), 1600);
  };

  return (
    <div>
      <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.8, marginBottom: 6 }}>
        {t("주소를 복사해 TikTok LIVE Studio 의 브라우저 소스에 넣으세요. 크기도 같이 맞춥니다.")}
      </div>

      {list.map((o) => {
        const url = urls[o.label] ?? "";
        return (
          <div key={o.path} style={row}>
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>
                {t(o.label)}
                <span style={{ fontSize: 11, color: "var(--text-dim)", fontWeight: 500, marginLeft: 8, fontFamily: "monospace" }}>
                  {o.size}
                </span>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>{t(o.desc)}</div>
              <div style={{
                fontSize: 10.5, color: "var(--text-dim)", fontFamily: "monospace",
                wordBreak: "break-all", marginTop: 4,
              }}>
                {url || (loaded ? t("주소를 찾지 못했습니다") : t("불러오는 중..."))}
              </div>
            </div>
            <button style={btn(copied === o.label ? "#22C55E" : "#334155")}
              disabled={!url}
              onClick={() => copy(o.label, url)}>
              {copied === o.label ? t("복사됨") : t("복사")}
            </button>
            {/* 미리보기는 내 PC 에서만 열린다 — TTLS 에 넣으면 안 된다 */}
            <button style={btn("#475569")}
              onClick={() => window.open(`http://localhost:18181/overlay/${o.path}?test=1`, "_blank")}>
              {t("미리보기")}
            </button>
          </div>
        );
      })}

      <div style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.8, marginTop: 10 }}>
        {t("미리보기는 이 PC 에서만 열립니다. 방송에는 위 주소를 쓰세요.")}<br />
        {t("주소는 계정마다 다릅니다. 남에게 알려주면 오버레이를 조작당할 수 있습니다.")}
      </div>
    </div>
  );
}
