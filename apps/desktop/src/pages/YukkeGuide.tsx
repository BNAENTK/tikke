// yukke 사용법 — 앱 안에서 보는 안내. 밖에 문서만 두면 아무도 안 읽는다.
import React, { useState } from "react";
import { t, useLang } from "../i18n";

type SectionId = "start" | "overlay" | "studio" | "points" | "deposit" | "remote";

const TABS: { id: SectionId; label: string; emoji: string }[] = [
  { id: "start", label: "시작하기", emoji: "🚀" },
  { id: "overlay", label: "오버레이", emoji: "🎬" },
  { id: "studio", label: "스튜디오", emoji: "🎛" },
  { id: "points", label: "통합 포인트", emoji: "🎯" },
  { id: "deposit", label: "계좌 입금", emoji: "🏦" },
  { id: "remote", label: "폰 리모컨", emoji: "📱" },
];

const card: React.CSSProperties = {
  background: "var(--surface-2)", border: "1px solid var(--border)",
  borderRadius: 10, padding: 18,
};
const h2: React.CSSProperties = { fontSize: 15, fontWeight: 800, color: "var(--text)", marginBottom: 10 };
const p: React.CSSProperties = { fontSize: 13, color: "var(--text-muted)", lineHeight: 1.9 };
const code: React.CSSProperties = {
  fontFamily: "monospace", fontSize: 12, color: "var(--primary)",
  background: "var(--surface)", padding: "1px 6px", borderRadius: 4,
};
const th: React.CSSProperties = {
  textAlign: "left", fontSize: 11.5, color: "var(--text-dim)", fontWeight: 700,
  padding: "6px 10px", borderBottom: "1px solid var(--border)",
};
const td: React.CSSProperties = {
  fontSize: 12.5, color: "var(--text-muted)", padding: "8px 10px",
  borderBottom: "1px solid var(--border)", lineHeight: 1.7,
};

/** 단계 목록 — 번호가 붙어야 순서를 따라가기 쉽다. */
function Steps({ items }: { items: React.ReactNode[] }): React.JSX.Element {
  return (
    <ol style={{ margin: "10px 0 0 0", padding: 0, listStyle: "none" }}>
      {items.map((it, i) => (
        <li key={i} style={{ display: "flex", gap: 10, marginBottom: 9, alignItems: "flex-start" }}>
          <span style={{
            flexShrink: 0, width: 20, height: 20, borderRadius: 6, background: "var(--primary)",
            color: "#000", fontSize: 11.5, fontWeight: 800, display: "flex",
            alignItems: "center", justifyContent: "center", marginTop: 1,
          }}>{i + 1}</span>
          <span style={{ ...p, margin: 0 }}>{it}</span>
        </li>
      ))}
    </ol>
  );
}

/** 눈에 띄어야 하는 경고 — 못 보고 지나가면 한참 헤맨다. */
function Warn({ children }: { children: React.ReactNode }): React.JSX.Element {
  return (
    <div style={{
      background: "rgba(251,191,36,.10)", border: "1px solid rgba(251,191,36,.35)",
      borderRadius: 8, padding: "11px 13px", margin: "12px 0", fontSize: 12.5, lineHeight: 1.8,
      color: "var(--text-muted)",
    }}>{children}</div>
  );
}

export function YukkeGuide(): React.JSX.Element {
  useLang();
  const [tab, setTab] = useState<SectionId>("start");
  const b = (s: string): React.JSX.Element => <b style={{ color: "var(--text)" }}>{t(s)}</b>;

  return (
    <div style={{ padding: 24, maxWidth: 900, display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text)", margin: 0 }}>{t("YUKKE 사용법")}</h1>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>
          {t("유튜브 라이브 방송용 툴킷입니다. Tikke 와 별개 앱이라 같이 켜 둬도 됩니다.")}
        </p>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {TABS.map((x) => (
          <button key={x.id} onClick={() => setTab(x.id)}
            style={{
              padding: "9px 15px", borderRadius: 7, fontSize: 13, fontWeight: 700, cursor: "pointer",
              border: tab === x.id ? "none" : "1px solid var(--border)",
              background: tab === x.id ? "#FF0033" : "var(--surface-2)",
              color: tab === x.id ? "#fff" : "var(--text)",
            }}>
            {x.emoji} {t(x.label)}
          </button>
        ))}
      </div>

      {tab === "start" && (
        <>
          <div style={card}>
            <div style={h2}>{t("방송 연결")}</div>
            <Steps items={[
              <>{t("사이드바 → ")}{b("연결")}{t(" 을 엽니다.")}</>,
              <>{t("채널 핸들(")}<span style={code}>@mychannel</span>{t(") 또는 라이브 영상 주소를 넣습니다.")}</>,
              <>{t("연결을 누릅니다. 방송 전이면 켜질 때 자동으로 붙습니다.")}</>,
            ]} />
            <div style={{ ...p, marginTop: 12 }}>
              {b("로그인도 API 키도 필요 없습니다.")} {t("채널 핸들을 넣으면 지금 켜져 있는 라이브를 알아서 찾습니다.")}
            </div>
          </div>
          <div style={card}>
            <div style={h2}>{t("Tikke 와 무엇이 다른가")}</div>
            <div style={p}>
              {t("TTS · 탑기프트 · 자막 · 타이머 · 룰렛 · 게임은 Tikke 와 똑같습니다.")}<br />
              {t("여기에 유튜브 전용으로 ")}{b("통합 포인트")}{t(", ")}{b("통합 채팅")}{t(", ")}
              {b("스튜디오 오버레이 7종")}{t(" 이 더 있습니다.")}<br />
              {t("설정과 로그인은 Tikke 와 따로 저장되므로 두 앱을 같이 켜도 섞이지 않습니다.")}
            </div>
          </div>
        </>
      )}

      {tab === "overlay" && (
        <div style={card}>
          <div style={h2}>{t("오버레이 붙이기")}</div>
          <Steps items={[
            <>{t("사이드바 → ")}{b("이벤트 오버레이")}{t(" 를 엽니다.")}</>,
            <>{t("쓸 오버레이 카드에서 주소를 복사합니다.")}</>,
            <>{t("TikTok LIVE Studio 의 브라우저 소스에 붙여 넣고 아래 크기로 맞춥니다.")}</>,
          ]} />
          <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 14 }}>
            <thead><tr><th style={th}>{t("오버레이")}</th><th style={th}>{t("권장 크기")}</th><th style={th}>{t("하는 일")}</th></tr></thead>
            <tbody>
              {[
                ["🎯 통합 포인트 게이지", "620 × 200", "후원을 한 점수로 합쳐 막대로"],
                ["💬 통합 채팅", "460 × 900", "유튜브+트위치+치지직+SOOP 한 창에"],
                ["🧍 아바타 채팅", "1920 × 1080", "시청자 아바타·말풍선·미니게임"],
                ["🏅 스코어보드", "900 × 120", "팀명·점수·타이머·세트"],
                ["🎱 후원 빙고", "700 × 760", "후원 금액대로 칸 뽑기"],
                ["🎬 엔딩 크레딧", "1920 × 1080", "방송 요약 + 순위 롤"],
                ["📟 전광판", "1920 × 160", "후원 메시지 흘려보내기"],
              ].map(([n, s, d]) => (
                <tr key={n}>
                  <td style={{ ...td, color: "var(--text)", fontWeight: 600, whiteSpace: "nowrap" }}>{t(n)}</td>
                  <td style={{ ...td, fontFamily: "monospace", whiteSpace: "nowrap" }}>{s}</td>
                  <td style={td}>{t(d)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === "studio" && (
        <>
          <div style={card}>
            <div style={h2}>{t("yukke 스튜디오")}</div>
            <div style={p}>
              {t("오버레이 카드의 테스트 버튼만으로는 문구·점수·팀명을 못 바꿉니다. 방송 중 조작은 여기서 합니다.")}<br />
              {b("엔딩 크레딧")} · {b("후원 빙고")} · {b("스코어보드")} · {b("아바타 채팅")} · {b("통합 채팅")} · {b("계정 공유")}
            </div>
          </div>
          <div style={card}>
            <div style={h2}>{t("통합 채팅에 다른 플랫폼 붙이기")}</div>
            <div style={p}>{t("유튜브는 자동입니다. 나머지는 스튜디오 → 통합 채팅에서 연결합니다.")}</div>
            <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 12 }}>
              <thead><tr><th style={th}>{t("플랫폼")}</th><th style={th}>{t("넣는 것")}</th></tr></thead>
              <tbody>
                {[["트위치", "채널명 (zackrawrr)"], ["치지직", "채널 id 32자 또는 채널 주소"], ["SOOP", "BJ 아이디"]].map(([a, c]) => (
                  <tr key={a}>
                    <td style={{ ...td, color: "var(--text)", fontWeight: 600 }}>{t(a)}</td>
                    <td style={td}>{t(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <div style={{ ...p, marginTop: 12 }}>
              {b("전부 로그인 없이 읽기만 합니다.")}{t(" 방송 전에 연결해 둬도 켜지면 알아서 붙습니다.")}<br />
              {t("채팅은 색과 표식(Y·T·C·S)으로 어디서 온 말인지 구분됩니다.")}
            </div>
          </div>
        </>
      )}

      {tab === "points" && (
        <>
          <div style={card}>
            <div style={h2}>{t("후원을 한 점수로")}</div>
            <div style={p}>{t("후원이 어디서 오든 하나의 점수로 합쳐 게이지에 띄웁니다.")}</div>
            <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 12 }}>
              <thead><tr><th style={th}>{t("소스")}</th><th style={th}>{t("붙이는 법")}</th></tr></thead>
              <tbody>
                {[["유튜브 슈퍼챗", "자동"], ["투네이션", "알림창(Alertbox) 주소 붙여넣기"], ["계좌 입금", "폰에서 보내기 → 계좌 입금 탭 참고"]].map(([a, c]) => (
                  <tr key={a}>
                    <td style={{ ...td, color: "var(--text)", fontWeight: 600, whiteSpace: "nowrap" }}>{t(a)}</td>
                    <td style={td}>{t(c)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div style={card}>
            <div style={h2}>{t("설정")}</div>
            <div style={p}>
              {b("환산")} — {t("다이아 1개 = ?점 / 현금 1원 = ?점. 기본은 100원 = 1점입니다.")}<br />
              {b("모드")} — {t("토탈 / 1vs1 / 2vs2")}<br />
              {b("팀 배정")} — {t("셋 중 고릅니다.")}
            </div>
            <div style={{ ...p, marginTop: 6, paddingLeft: 12 }}>
              · {t("소스별 고정 (슈퍼챗=A, 투네이션=B)")}<br />
              · {t("후원자 수동 배정")}<br />
              · {t("후원 메시지 태그 — 후원자가 ")}<span style={code}>!B 화이팅</span>{t(" 처럼 직접 고름")}
            </div>
          </div>
          <div style={card}>
            <div style={h2}>{t("음원은 따로 설정하지 않아도 됩니다")}</div>
            <div style={p}>
              {t("세 소스 전부 ")}{b("기존 선물 사운드 규칙")}{t(" 을 그대로 탑니다. 사운드 라이브러리에 걸어둔 규칙이 그대로 동작합니다.")}
            </div>
          </div>
        </>
      )}

      {tab === "deposit" && (
        <>
          <div style={card}>
            <div style={h2}>{t("계좌 입금을 포인트로")}</div>
            <Warn>
              <b style={{ color: "#FBBF24" }}>{t("⚠ 이 기능만 폰에 앱을 하나 깔아야 합니다.")}</b><br />
              {t("PC 는 은행 알림을 볼 수 없습니다. 폰이 알림을 읽어 PC 로 보내야 하는데, 그걸 하는 게 ")}
              <b style={{ color: "var(--text)" }}>MacroDroid</b>{t(" (또는 Tasker) 입니다. 플레이스토어 무료 앱입니다.")}<br />
              <b style={{ color: "var(--text)" }}>{t("아이폰은 안 됩니다")}</b>
              {t(" — iOS 는 다른 앱이 알림 내용을 읽는 걸 막아놨습니다.")}
            </Warn>
            <Steps items={[
              <>{t("사이드바 → ")}{b("통합 포인트")}{t(" → 계좌 입금에서 ")}{b("수신 토큰")}{t(" 을 아무 문자열로 정합니다. 비워두면 아무것도 안 받습니다.")}</>,
              <>{t("폰에 MacroDroid 를 설치합니다.")}</>,
              <>{t("매크로를 만듭니다 — 트리거: ")}{b("알림 표시")}{t(" (은행 앱 선택), 동작: ")}{b("HTTP 요청 (POST)")}</>,
              <>{t("URL 칸에는 앱 화면의 ")}{b("주소 QR")}{t(" 을, 본문(Body) 칸에는 ")}{b("본문 QR")}{t(" 을 폰으로 찍어 붙여 넣습니다.")}</>,
              <>{t("Content-Type 은 ")}<span style={code}>application/json</span>{t(" 으로 둡니다.")}</>,
              <>{t("실제 입금이 오면 통합 포인트 화면의 ")}{b("지금 점수")}{t(" 로 바로 확인됩니다.")}</>,
            ]} />
          </div>
          <div style={card}>
            <div style={h2}>{t("알아둘 것")}</div>
            <div style={p}>
              · {b("PC 와 폰이 같은 와이파이")}{t(" 여야 합니다.")}<br />
              · <span style={code}>{"{notification_text}"}</span>{t(" 는 MacroDroid 가 알림 내용으로 바꿔 줍니다 — 그대로 두세요.")}<br />
              · {t("금액은 ")}<span style={code}>5,000원</span>{t(" 처럼 콤마가 있어도 됩니다. 알림 문구 전체를 넣어도 숫자만 뽑아 씁니다.")}<br />
              · 🔒 {b("금액과 이름만 보냅니다.")}{t(" 알림 원문은 저장도 전송도 하지 않습니다.")}
            </div>
          </div>
        </>
      )}

      {tab === "remote" && (
        <>
          <div style={card}>
            <div style={h2}>{t("폰으로 오버레이 조작")}</div>
            <div style={p}>
              {b("설치할 앱이 없습니다.")}{t(" 웹페이지입니다.")}<br />
              {t("방송 중에 PC 로 돌아가지 않고 폰으로 스코어·빙고·아바타·전광판을 조작합니다.")}
            </div>
          </div>
          <div style={card}>
            <div style={h2}>{t("연결 — 제일 쉬운 길")}</div>
            <Steps items={[
              <>{t("사이드바 → ")}{b("yukke 스튜디오")}{t(" → ")}{b("계정 공유")}{t(" 를 엽니다.")}</>,
              <>{b("내 폰 연결 (QR)")}{t(" 을 누릅니다.")}</>,
              <>{t("폰 카메라로 QR 을 찍고 뜬 링크를 엽니다. 끝입니다 — 룸 키를 칠 필요가 없습니다.")}</>,
            ]} />
            <div style={{ ...p, marginTop: 12 }}>
              {t("링크는 자동 복사되므로 카톡 등으로 폰에 보내 열어도 됩니다.")}<br />
              {t("폰 브라우저 메뉴에서 ")}{b("홈 화면에 추가")}{t(" 하면 아이콘이 생겨 앱처럼 열립니다.")}
            </div>
          </div>
          <div style={card}>
            <div style={h2}>{t("매니저에게 넘기기")}</div>
            <div style={p}>
              {t("계정 공유에서 초대 링크를 만듭니다. 링크마다 QR 버튼이 있어 옆에 있으면 찍게 하면 됩니다.")}<br />
              · {t("매니저는 ")}{b("룸 키를 모릅니다")}<br />
              · {t("권한은 ")}{b("언제든 취소")}{t(" 할 수 있습니다")}<br />
              · {t("유효 기간을 정할 수 있습니다")}
            </div>
          </div>
          <div style={card}>
            <div style={h2}>{t("헷갈리기 쉬운 것")}</div>
            <div style={p}>{t("폰 얘기가 두 개인데 성격이 정반대입니다.")}</div>
            <table style={{ width: "100%", borderCollapse: "collapse", marginTop: 10 }}>
              <thead><tr><th style={th}></th><th style={th}>{t("앱")}</th><th style={th}>{t("방향")}</th><th style={th}>{t("하는 일")}</th></tr></thead>
              <tbody>
                <tr>
                  <td style={{ ...td, color: "var(--text)", fontWeight: 700 }}>{t("리모컨")}</td>
                  <td style={td}>{t("필요 없음 (웹)")}</td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{t("폰 → 오버레이")}</td>
                  <td style={td}>{t("내가 눌러서 조작")}</td>
                </tr>
                <tr>
                  <td style={{ ...td, color: "var(--text)", fontWeight: 700 }}>{t("계좌 입금")}</td>
                  <td style={{ ...td, color: "#FBBF24" }}>{t("MacroDroid 필요")}</td>
                  <td style={{ ...td, whiteSpace: "nowrap" }}>{t("폰 → PC")}</td>
                  <td style={td}>{t("폰이 알아서 전송")}</td>
                </tr>
              </tbody>
            </table>
          </div>
        </>
      )}

      <div style={{ ...card, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.8 }}>
        <b style={{ color: "var(--text)" }}>{t("아직 안 되는 것")}</b><br />
        · {t("아이폰 계좌 입금 — iOS 제약이라 방법이 없습니다.")}<br />
        · {t("투네이션은 실제 후원 프레임을 아직 확인하지 못해 금액·닉네임 인식이 추정 상태입니다.")}
      </div>
    </div>
  );
}
