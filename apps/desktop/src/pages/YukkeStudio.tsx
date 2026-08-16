// yukke 전용 조작판 — 엔딩 크레딧·빙고·스코어보드·아바타를 방송 중에 조작한다.
// 오버레이 카드의 테스트 버튼만으로는 실제 진행을 못 한다(문구·점수·팀명을 못 바꾼다).
import React, { useCallback, useEffect, useState } from "react";
import { t, useLang } from "../i18n";
import { OverlayUrlList } from "../components/OverlayUrlList";
import QRCode from "qrcode";

type OverlaySend = (msg: { type: string; payload?: unknown }) => Promise<unknown>;
type CreditsApi = {
  start: (limit?: number) => Promise<{ ok: boolean; summary?: unknown }>;
  stop: () => Promise<{ ok: boolean }>;
  reset: () => Promise<{ ok: boolean }>;
  summary: (limit?: number) => Promise<unknown>;
  setExcluded: (names: string[]) => Promise<{ ok: boolean }>;
};
type ShareApi = {
  list: () => Promise<{ shares?: ShareRow[]; error?: string }>;
  create: (req: { label?: string; days?: number }) => Promise<{ ok?: boolean; token?: string; error?: string }>;
  revoke: (token: string) => Promise<{ ok?: boolean; error?: string }>;
};
interface ShareRow { token: string; label: string; createdAt: number; expiresAt: number }

type TikkeWindow = {
  tikke?: {
    overlay?: { send: OverlaySend };
    credits?: CreditsApi;
    share?: ShareApi;
    twitch?: {
      connect: (channel: string) => Promise<{ ok?: boolean; channel?: string | null; error?: string }>;
      disconnect: () => Promise<{ ok: boolean }>;
      status: () => Promise<{ channel: string | null }>;
    };
    chzzk?: {
      connect: (channel: string) => Promise<{ ok?: boolean; channel?: string | null; live?: boolean; error?: string }>;
      disconnect: () => Promise<{ ok: boolean }>;
      status: () => Promise<{ channel: string | null }>;
    };
    soop?: {
      connect: (channel: string) => Promise<{ ok?: boolean; channel?: string | null; live?: boolean; error?: string }>;
      disconnect: () => Promise<{ ok: boolean }>;
      status: () => Promise<{ channel: string | null }>;
    };
    settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
  };
};

interface Summary {
  durationMs: number; peakViewers: number; totalDonation: number; totalChats: number; uniqueViewers: number;
  topDonors: { name: string; value: number }[];
  topChatters: { name: string; value: number }[];
  newSubs: { name: string; value: number }[];
}

const TABS = ["urls", "credits", "bingo", "score", "avatar", "chat", "share"] as const;
type Tab = typeof TABS[number];
const TAB_LABEL: Record<Tab, string> = {
  urls: "오버레이 주소",
  credits: "엔딩 크레딧", bingo: "후원 빙고", score: "스코어보드", avatar: "아바타 채팅", chat: "통합 채팅", share: "계정 공유",
};

const send = (msg: { type: string; payload?: unknown }): void => {
  void (window as unknown as TikkeWindow).tikke?.overlay?.send(msg as Parameters<OverlaySend>[0]);
};

const box: React.CSSProperties = {
  background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, padding: 16,
};
const inp: React.CSSProperties = {
  padding: "8px 10px", background: "var(--surface)", color: "var(--text)",
  border: "1px solid var(--border)", borderRadius: 6, fontSize: 13, width: "100%",
};
const btn = (bg: string): React.CSSProperties => ({
  padding: "9px 16px", background: bg, color: "#fff", border: "none", borderRadius: 6,
  fontSize: 13, fontWeight: 700, cursor: "pointer",
});
const label: React.CSSProperties = { fontSize: 12, color: "var(--text-muted)", display: "block", marginBottom: 5 };

export default function YukkeStudio(): React.JSX.Element {
  useLang();
  // 주소부터 보이는 게 맞다 — 방송 준비할 때 제일 먼저 필요하다.
  const [tab, setTab] = useState<Tab>("urls");

  return (
    <div style={{ padding: 24, maxWidth: 900, display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text)", margin: 0 }}>{t("yukke 스튜디오")}</h1>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>
          {t("오버레이 주소를 복사하고, 방송 중에 오버레이를 직접 조작합니다.")}
        </p>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {TABS.map((k) => (
          <button key={k} onClick={() => setTab(k)}
            style={{ ...btn(tab === k ? "#FF0033" : "var(--surface-2)"),
              color: tab === k ? "#fff" : "var(--text)",
              border: tab === k ? "none" : "1px solid var(--border)" }}>
            {t(TAB_LABEL[k])}
          </button>
        ))}
      </div>

      {tab === "urls" && (
        <div style={box}><OverlayUrlList /></div>
      )}
      {tab === "credits" && <CreditsPanel />}
      {tab === "bingo" && <BingoPanel />}
      {tab === "score" && <ScorePanel />}
      {tab === "avatar" && <AvatarPanel />}
      {tab === "chat" && <ChatPanel />}
      {tab === "share" && <SharePanel />}
    </div>
  );
}

/* ── 엔딩 크레딧 ─────────────────────────────────────────────── */
function CreditsPanel(): React.JSX.Element {
  const [summary, setSummary] = useState<Summary | null>(null);
  const [excluded, setExcluded] = useState("");
  const [msg, setMsg] = useState("");
  const api = (window as unknown as TikkeWindow).tikke?.credits;

  const refresh = useCallback(async () => {
    const s = await api?.summary(10);
    if (s) setSummary(s as Summary);
  }, [api]);
  useEffect(() => { void refresh(); const id = setInterval(() => void refresh(), 5000); return () => clearInterval(id); }, [refresh]);

  const nf = (n: number): string => Number(n || 0).toLocaleString();
  const dur = (ms: number): string => {
    const m = Math.floor((ms || 0) / 60000), h = Math.floor(m / 60);
    return h > 0 ? `${h}시간 ${m % 60}분` : `${m}분`;
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={box}>
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10 }}>{t("지금까지의 방송 기록")}</div>
        {summary ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(120px,1fr))", gap: 12 }}>
            {[[t("방송 시간"), dur(summary.durationMs)], [t("최고 시청자"), nf(summary.peakViewers)],
              [t("총 후원"), nf(summary.totalDonation)], [t("채팅"), nf(summary.totalChats)],
              [t("참여자"), nf(summary.uniqueViewers)]].map(([k, v]) => (
              <div key={k}>
                <div style={{ fontSize: 20, fontWeight: 800, color: "var(--text)" }}>{v}</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{k}</div>
              </div>
            ))}
          </div>
        ) : <div style={{ fontSize: 13, color: "var(--text-muted)" }}>{t("아직 기록이 없습니다.")}</div>}
      </div>

      <label>
        <span style={label}>{t("제외할 사람 (쉼표로 구분 — 봇 계정 등)")}</span>
        <input style={inp} value={excluded} placeholder="봇계정, 매니저"
          onChange={(e) => setExcluded(e.target.value)}
          onBlur={() => void api?.setExcluded(excluded.split(",").map((s) => s.trim()).filter(Boolean))} />
      </label>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button style={btn("#FF0033")} onClick={async () => { await api?.start(10); setMsg(t("크레딧을 재생했습니다.")); }}>
          {t("▶ 크레딧 재생")}
        </button>
        <button style={btn("#475569")} onClick={async () => { await api?.stop(); setMsg(t("정지했습니다.")); }}>{t("■ 정지")}</button>
        <button style={btn("#475569")} onClick={async () => { await api?.reset(); void refresh(); setMsg(t("이번 방송 기록을 비웠습니다.")); }}>
          {t("기록 초기화")}
        </button>
      </div>
      {msg && <div style={{ ...box, fontSize: 12, color: "var(--text-muted)" }}>{msg}</div>}
    </div>
  );
}

/* ── 빙고 ────────────────────────────────────────────────────── */
function BingoPanel(): React.JSX.Element {
  const [size, setSize] = useState(5);
  const [minAmount, setMinAmount] = useState(0);
  const [auto, setAuto] = useState(true);
  const [free, setFree] = useState(true);
  const [items, setItems] = useState("");

  const apply = (): void => {
    send({ type: "bingo-config", payload: {
      size, minAmount, auto, free,
      items: items.split("\n").map((s) => s.trim()).filter(Boolean),
    } });
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12 }}>
        <label><span style={label}>{t("판 크기")}</span>
          <select style={inp} value={size} onChange={(e) => setSize(Number(e.target.value))}>
            {[3, 4, 5].map((n) => <option key={n} value={n}>{n} × {n}</option>)}
          </select>
        </label>
        <label><span style={label}>{t("최소 후원 금액")}</span>
          <input style={inp} type="number" min={0} value={minAmount} onChange={(e) => setMinAmount(Number(e.target.value) || 0)} />
        </label>
        <label style={{ display: "flex", alignItems: "flex-end", gap: 8, paddingBottom: 8 }}>
          <input type="checkbox" checked={auto} onChange={(e) => setAuto(e.target.checked)} />
          <span style={{ fontSize: 13, color: "var(--text)" }}>{t("후원마다 자동으로 뽑기")}</span>
        </label>
        <label style={{ display: "flex", alignItems: "flex-end", gap: 8, paddingBottom: 8 }}>
          <input type="checkbox" checked={free} onChange={(e) => setFree(e.target.checked)} />
          <span style={{ fontSize: 13, color: "var(--text)" }}>{t("가운데 칸 미리 열기")}</span>
        </label>
      </div>

      <label>
        <span style={label}>{t("칸 문구 — 한 줄에 하나 (모자라면 번호로 채웁니다)")}</span>
        <textarea style={{ ...inp, height: 160, fontFamily: "monospace", resize: "vertical" }}
          value={items} placeholder={"노래 1곡\n댄스\n성대모사\n치킨 쏘기"}
          onChange={(e) => setItems(e.target.value)} />
      </label>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button style={btn("#FF0033")} onClick={apply}>{t("적용 (판 새로 만들기)")}</button>
        <button style={btn("#FFD54A")} onClick={() => send({ type: "bingo-pick", payload: { by: "" } })}>{t("한 칸 뽑기")}</button>
        <button style={btn("#475569")} onClick={() => send({ type: "bingo-reset" })}>{t("초기화")}</button>
      </div>
    </div>
  );
}

/* ── 스코어보드 ──────────────────────────────────────────────── */
function ScorePanel(): React.JSX.Element {
  const [a, setA] = useState("TEAM A");
  const [b, setB] = useState("TEAM B");
  const [flagA, setFlagA] = useState("");
  const [flagB, setFlagB] = useState("");
  const [labelText, setLabelText] = useState("MATCH");
  const [setsOf, setSetsOf] = useState(0);
  const [minutes, setMinutes] = useState(0);
  const [countdown, setCountdown] = useState(false);

  const apply = (): void => {
    send({ type: "score-config", payload: {
      a: { name: a, flag: flagA }, b: { name: b, flag: flagB },
      label: labelText, setsOf, countdown, timerMs: minutes * 60000, running: false,
    } });
  };
  const score = (side: "a" | "b", delta: number): void => send({ type: "score-set", payload: { side, delta } });
  const setDot = (side: "a" | "b", d: number): void => send({ type: "score-set", payload: { side, setDelta: d } });

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
        <label><span style={label}>{t("A팀 이름")}</span><input style={inp} value={a} onChange={(e) => setA(e.target.value)} /></label>
        <label><span style={label}>{t("B팀 이름")}</span><input style={inp} value={b} onChange={(e) => setB(e.target.value)} /></label>
        <label><span style={label}>{t("A팀 국기 주소 (선택)")}</span><input style={inp} value={flagA} placeholder="https://flagcdn.com/w40/kr.png" onChange={(e) => setFlagA(e.target.value)} /></label>
        <label><span style={label}>{t("B팀 국기 주소 (선택)")}</span><input style={inp} value={flagB} placeholder="https://flagcdn.com/w40/jp.png" onChange={(e) => setFlagB(e.target.value)} /></label>
        <label><span style={label}>{t("가운데 문구")}</span><input style={inp} value={labelText} onChange={(e) => setLabelText(e.target.value)} /></label>
        <label><span style={label}>{t("세트 수 (0이면 숨김)")}</span><input style={inp} type="number" min={0} max={9} value={setsOf} onChange={(e) => setSetsOf(Number(e.target.value) || 0)} /></label>
        <label><span style={label}>{t("타이머 시작 분")}</span><input style={inp} type="number" min={0} value={minutes} onChange={(e) => setMinutes(Number(e.target.value) || 0)} /></label>
        <label style={{ display: "flex", alignItems: "flex-end", gap: 8, paddingBottom: 8 }}>
          <input type="checkbox" checked={countdown} onChange={(e) => setCountdown(e.target.checked)} />
          <span style={{ fontSize: 13, color: "var(--text)" }}>{t("거꾸로 세기")}</span>
        </label>
      </div>

      <button style={btn("#FF0033")} onClick={apply}>{t("적용")}</button>

      <div style={box}>
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10 }}>{t("점수")}</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          <button style={btn("#FF0033")} onClick={() => score("a", 1)}>{a} +1</button>
          <button style={btn("#475569")} onClick={() => score("a", -1)}>{a} −1</button>
          <button style={btn("#00A3FF")} onClick={() => score("b", 1)}>{b} +1</button>
          <button style={btn("#475569")} onClick={() => score("b", -1)}>{b} −1</button>
          <button style={btn("#475569")} onClick={() => setDot("a", 1)}>{t("A 세트 +1")}</button>
          <button style={btn("#475569")} onClick={() => setDot("b", 1)}>{t("B 세트 +1")}</button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button style={btn("#FFD54A")} onClick={() => send({ type: "score-timer", payload: { action: "start" } })}>{t("▶ 타이머 시작")}</button>
        <button style={btn("#475569")} onClick={() => send({ type: "score-timer", payload: { action: "stop" } })}>{t("■ 정지")}</button>
        <button style={btn("#475569")} onClick={() => send({ type: "score-timer", payload: { action: "reset", ms: minutes * 60000 } })}>{t("타이머 되돌리기")}</button>
        <button style={btn("#475569")} onClick={() => send({ type: "score-reset" })}>{t("전체 초기화")}</button>
      </div>
    </div>
  );
}

/* ── 아바타 채팅 ─────────────────────────────────────────────── */
function AvatarPanel(): React.JSX.Element {
  const [question, setQuestion] = useState("");
  const [answer, setAnswer] = useState<"O" | "X">("O");
  const [size, setSize] = useState(64);
  const [max, setMax] = useState(40);
  const [ttlMin, setTtlMin] = useState(3);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={box}>
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10 }}>{t("OX 퀴즈")}</div>
        <label><span style={label}>{t("문제")}</span>
          <input style={inp} value={question} placeholder={t("예: 고구마는 채소다")} onChange={(e) => setQuestion(e.target.value)} />
        </label>
        <div style={{ display: "flex", gap: 8, marginTop: 10, flexWrap: "wrap", alignItems: "center" }}>
          <span style={{ fontSize: 13, color: "var(--text-muted)" }}>{t("정답")}</span>
          {(["O", "X"] as const).map((v) => (
            <button key={v} onClick={() => setAnswer(v)}
              style={btn(answer === v ? "#FF0033" : "var(--surface)")}>{v}</button>
          ))}
          <button style={btn("#FFD54A")} disabled={!question.trim()}
            onClick={() => send({ type: "avatar-game", payload: { game: "ox", question, answer } })}>
            {t("퀴즈 시작")}
          </button>
          <button style={btn("#00F2EA")} onClick={() => send({ type: "avatar-game", payload: { game: "ox-end" } })}>
            {t("정답 공개")}
          </button>
        </div>
        <p style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 8 }}>
          {t("시청자는 채팅에 O 또는 X 를 치면 참여합니다.")}
        </p>
      </div>

      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button style={btn("#FF7A00")} onClick={() => send({ type: "avatar-game", payload: { game: "race" } })}>{t("🏁 경주 시작")}</button>
        <button style={btn("#8B5CF6")} onClick={() => send({ type: "avatar-game", payload: { game: "royale" } })}>{t("⚔ 배틀로얄")}</button>
        <button style={btn("#A0522D")} onClick={() => send({ type: "avatar-game", payload: { game: "dodge" } })}>{t("💩 똥피하기")}</button>
        <button style={btn("#475569")} onClick={() => send({ type: "avatar-game", payload: { game: "stop" } })}>{t("게임 중단")}</button>
        <button style={btn("#475569")} onClick={() => send({ type: "avatar-clear" })}>{t("모두 내보내기")}</button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(150px,1fr))", gap: 12 }}>
        <label><span style={label}>{t("아바타 크기")}</span><input style={inp} type="number" min={24} max={160} value={size} onChange={(e) => setSize(Number(e.target.value) || 64)} /></label>
        <label><span style={label}>{t("최대 인원")}</span><input style={inp} type="number" min={5} max={120} value={max} onChange={(e) => setMax(Number(e.target.value) || 40)} /></label>
        <label><span style={label}>{t("조용하면 사라지기 (분)")}</span><input style={inp} type="number" min={1} max={60} value={ttlMin} onChange={(e) => setTtlMin(Number(e.target.value) || 3)} /></label>
      </div>
      <button style={btn("#FF0033")}
        onClick={() => send({ type: "avatar-config", payload: { size, max, ttlMs: ttlMin * 60000 } })}>
        {t("적용")}
      </button>

      <div style={{ ...box, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.7 }}>
        {t("채팅 명령")}: <code>!점프</code> · <code>!회전</code> · <code>!흔들</code><br />
        {t("OX 퀴즈: O / X · 똥피하기: ← → 또는 좌 / 우")}
      </div>
    </div>
  );
}

/* ── 계정 공유 ───────────────────────────────────────────────── */
function SharePanel(): React.JSX.Element {
  const [rows, setRows] = useState<ShareRow[]>([]);
  // 폰 카메라로 찍어 바로 열게 — 링크를 폰에 옮기는 가장 짧은 길이다.
  const [qr, setQr] = useState<{ link: string; img: string } | null>(null);
  const [labelText, setLabelText] = useState("");
  const [days, setDays] = useState(7);
  const [msg, setMsg] = useState("");
  const api = (window as unknown as TikkeWindow).tikke?.share;

  const refresh = useCallback(async () => {
    const r = await api?.list();
    setRows(r?.shares ?? []);
  }, [api]);
  useEffect(() => { void refresh(); }, [refresh]);

  const linkOf = (token: string): string => `https://tikke.kr/remote?k=${token}`;

  const showQr = useCallback(async (link: string) => {
    try {
      // 어두운 배경에 얹히므로 밝은 바탕/검은 모듈로 고정한다 — 반전되면 카메라가 못 읽는다.
      const img = await QRCode.toDataURL(link, {
        width: 220, margin: 2, errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#ffffff" },
      });
      setQr({ link, img });
    } catch { setQr(null); }
  }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ ...box, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.7 }}>
        {t("매니저에게 오버레이 조작 권한을 넘깁니다. 링크를 받은 사람은 리모컨으로 조작할 수 있고, 룸 키는 모릅니다.")}
        <br />{t("필요 없어지면 언제든 취소할 수 있습니다.")}
      </div>

      {/* 내 폰도 같은 방식이 제일 편하다 — 룸 키를 폰에서 손으로 칠 이유가 없다. */}
      <div style={{ ...box, display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
        <div style={{ flex: 1, minWidth: 220, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.7 }}>
          <b style={{ color: "var(--text)", fontSize: 13 }}>{t("내 폰으로 연결")}</b><br />
          {t("리모컨은 설치할 앱이 없습니다 — 링크를 폰으로 보내 열면 끝입니다.")}<br />
          {t("폰 브라우저에서 홈 화면에 추가하면 아이콘이 생겨 앱처럼 열립니다.")}
        </div>
        <button style={btn("#0EA5E9")} onClick={async () => {
          // 만료가 길어야 매번 다시 만들지 않는다. 내 폰이라 최대치로 준다.
          const r = await api?.create({ label: t("내 폰"), days: 90 });
          if (r?.error) { setMsg(r.error); return; }
          if (r?.token) {
            void navigator.clipboard.writeText(linkOf(r.token));
            void showQr(linkOf(r.token));
            setMsg(t("QR 을 폰 카메라로 찍으면 바로 연결됩니다. 링크도 복사해 뒀습니다."));
          }
          void refresh();
        }}>{t("내 폰 연결 (QR)")}</button>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "2fr 1fr auto", gap: 10, alignItems: "end" }}>
        <label><span style={label}>{t("누구에게 주는지 (메모)")}</span>
          <input style={inp} value={labelText} placeholder={t("예: 매니저 A")} onChange={(e) => setLabelText(e.target.value)} />
        </label>
        <label><span style={label}>{t("유효 기간 (일)")}</span>
          <input style={inp} type="number" min={1} max={90} value={days} onChange={(e) => setDays(Number(e.target.value) || 7)} />
        </label>
        <button style={btn("#FF0033")} onClick={async () => {
          const r = await api?.create({ label: labelText, days });
          if (r?.error) { setMsg(r.error); return; }
          setLabelText(""); setMsg(t("링크를 만들었습니다.")); void refresh();
        }}>{t("링크 만들기")}</button>
      </div>

      {msg && <div style={{ ...box, fontSize: 12, color: "var(--text-muted)" }}>{msg}</div>}

      {qr && (
        <div style={{ ...box, display: "flex", alignItems: "center", gap: 16, flexWrap: "wrap" }}>
          <img src={qr.img} alt={t("리모컨 연결 QR")} width={220} height={220}
            style={{ borderRadius: 10, background: "#fff", flexShrink: 0 }} />
          <div style={{ flex: 1, minWidth: 200, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.8 }}>
            <b style={{ color: "var(--text)", fontSize: 13 }}>{t("폰 카메라로 찍으세요")}</b><br />
            {t("기본 카메라 앱으로 비추면 링크가 뜹니다. 열면 바로 리모컨입니다 — 룸 키를 칠 필요가 없습니다.")}<br />
            <span style={{ fontFamily: "monospace", fontSize: 10.5, wordBreak: "break-all", color: "var(--text-dim)" }}>{qr.link}</span>
            <div style={{ marginTop: 10 }}>
              <button style={{ ...btn("#475569"), padding: "6px 12px", fontSize: 12 }} onClick={() => setQr(null)}>
                {t("닫기")}
              </button>
            </div>
          </div>
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
        <span style={label}>{t("발급한 링크")} {rows.length ? `(${rows.length})` : ""}</span>
        {rows.length === 0 ? (
          <div style={{ ...box, fontSize: 13, color: "var(--text-muted)" }}>{t("아직 없습니다.")}</div>
        ) : rows.map((r) => (
          <div key={r.token} style={{ ...box, display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
            <div style={{ flex: 1, minWidth: 180 }}>
              <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>{r.label}</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", fontFamily: "monospace", wordBreak: "break-all" }}>{linkOf(r.token)}</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                {t("만료")} {new Date(r.expiresAt).toLocaleDateString()}
              </div>
            </div>
            <button style={btn("#0EA5E9")} onClick={() => { void showQr(linkOf(r.token)); }}>
              {t("QR")}
            </button>
            <button style={btn("#475569")} onClick={() => { void navigator.clipboard.writeText(linkOf(r.token)); setMsg(t("링크를 복사했습니다.")); }}>
              {t("복사")}
            </button>
            <button style={btn("#B91C1C")} onClick={async () => { await api?.revoke(r.token); void refresh(); setMsg(t("취소했습니다.")); }}>
              {t("취소")}
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── 통합 채팅 ───────────────────────────────────────────────── */
// 트위치·치지직은 붙이는 방식만 다르고 화면은 같다 — 한 컴포넌트로 쓴다.
interface SubSourceApi {
  connect: (ch: string) => Promise<{ ok?: boolean; channel?: string | null; live?: boolean; error?: string }>;
  disconnect: () => Promise<{ ok: boolean }>;
  status: () => Promise<{ channel: string | null }>;
}
function SubSource(props: {
  name: string; color: string; placeholder: string; offLabel: string; prefix: string;
  api: SubSourceApi | undefined; onMsg: (m: string) => void; hint?: string;
}): React.JSX.Element {
  const { api, onMsg } = props;
  const [channel, setChannel] = useState("");
  const [connected, setConnected] = useState<string | null>(null);

  useEffect(() => { void api?.status().then((s) => setConnected(s.channel)); }, [api]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: 10, alignItems: "end" }}>
        <label><span style={label}>{props.name}</span>
          <input style={inp} value={channel} placeholder={props.placeholder}
            onChange={(e) => setChannel(e.target.value)} />
        </label>
        <button style={btn(props.color)} onClick={async () => {
          const r = await api?.connect(channel);
          if (r?.error) { onMsg(r.error); return; }
          setConnected(r?.channel ?? null);
          // live 가 false 면 지금은 방송 전이다 — 실패가 아니라 대기 중이라고 알린다.
          onMsg(r?.live === false ? t("연결했습니다. 방송이 시작되면 자동으로 붙습니다.") : t("연결했습니다."));
        }}>{t("연결")}</button>
        <button style={btn("#475569")} onClick={async () => {
          await api?.disconnect(); setConnected(null); onMsg(t("끊었습니다."));
        }}>{t("끊기")}</button>
      </div>
      <div style={{ ...box, fontSize: 13, color: "var(--text)" }}>
        {connected ? `${t("연결됨")}: ${props.prefix}${connected}` : props.offLabel}
      </div>
      {props.hint && <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{props.hint}</div>}
    </div>
  );
}


function ChatPanel(): React.JSX.Element {
  const [msg, setMsg] = useState("");
  const tw = (window as unknown as TikkeWindow).tikke?.twitch;
  const cz = (window as unknown as TikkeWindow).tikke?.chzzk;
  const sp = (window as unknown as TikkeWindow).tikke?.soop;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 14 }}>
      <div style={{ ...box, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.7 }}>
        {t("유튜브 채팅은 자동으로 들어갑니다. 트위치·치지직·SOOP도 함께 띄우려면 채널을 연결하세요.")}
        <br />{t("둘 다 로그인 없이 읽기만 합니다.")}
      </div>

      <SubSource
        name={t("트위치 채널")} color="#9146FF"
        placeholder="예: zackrawrr 또는 twitch.tv/zackrawrr"
        offLabel={t("트위치 연결 안 됨")} prefix="#"
        api={tw} onMsg={setMsg}
      />
      <SubSource
        name={t("치지직 채널")} color="#00FFA3"
        placeholder="예: chzzk.naver.com/live/<채널 id> 또는 id 32자"
        offLabel={t("치지직 연결 안 됨")} prefix=""
        api={cz} onMsg={setMsg}
        hint={t("방송 전이면 연결해 두어도 됩니다. 방송이 켜지면 알아서 붙습니다.")}
      />
      <SubSource
        name={t("SOOP 채널")} color="#1749FF"
        placeholder="예: 아프리카 BJ 아이디"
        offLabel={t("SOOP 연결 안 됨")} prefix=""
        api={sp} onMsg={setMsg}
        hint={t("방송 전이면 연결해 두어도 됩니다. 방송이 켜지면 알아서 붙습니다.")}
      />

      {msg && <div style={{ ...box, fontSize: 12, color: "var(--text-muted)" }}>{msg}</div>}

      <div style={{ display: "flex", gap: 8 }}>
        <button style={btn("#475569")} onClick={() => send({ type: "unified-chat-clear" })}>{t("채팅창 비우기")}</button>
      </div>
    </div>
  );
}
