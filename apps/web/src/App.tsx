// Tikke 랜딩페이지 앱 루트 — 디자인 시스템 전면 적용
import React, { useState, useEffect, useRef, useCallback } from "react";
import { LeagueCutoffs } from "./pages/LeagueCutoffs";
import { LeagueRankings } from "./pages/LeagueRankings";
import { VoiceClone } from "./pages/VoiceClone";

function AuthCallback(): React.ReactElement {
  return (
    <div style={{ minHeight: "100vh", background: "#0a0a14", display: "flex", alignItems: "center", justifyContent: "center", flexDirection: "column", gap: 12, fontFamily: "sans-serif", color: "#f1f0f8" }}>
      <div style={{ fontSize: 40 }}>✓</div>
      <div style={{ fontSize: 18, fontWeight: 700, color: "#34d399" }}>로그인 성공</div>
      <div style={{ fontSize: 13, color: "rgba(241,240,248,0.5)" }}>Tikketone 앱으로 돌아가세요</div>
    </div>
  );
}

declare const __APP_VERSION__: string;

// ======================== 라우팅 ========================
function usePath(): string {
  const [path, setPath] = useState(() => window.location.pathname);
  useEffect(() => {
    const handler = (): void => setPath(window.location.pathname);
    window.addEventListener("popstate", handler);
    return () => window.removeEventListener("popstate", handler);
  }, []);
  return path;
}

// ======================== 아이콘 ========================
interface IconProps {
  name: string;
  size?: number;
  color?: string;
  stroke?: number;
}

function Icon({ name, size = 18, color = "currentColor", stroke = 1.6 }: IconProps): React.ReactElement | null {
  const p = {
    width: size, height: size, viewBox: "0 0 24 24",
    fill: "none", stroke: color, strokeWidth: stroke,
    strokeLinecap: "round" as const, strokeLinejoin: "round" as const,
  };
  switch (name) {
    case "play": return <svg {...p}><polygon points="6 4 20 12 6 20 6 4" fill={color} stroke="none"/></svg>;
    case "download": return <svg {...p}><path d="M12 4v12"/><path d="m7 11 5 5 5-5"/><path d="M5 21h14"/></svg>;
    case "arrow": return <svg {...p}><path d="M5 12h14"/><path d="m13 5 7 7-7 7"/></svg>;
    case "spark": return <svg {...p}><path d="M12 3v4"/><path d="M12 17v4"/><path d="M3 12h4"/><path d="M17 12h4"/><path d="m5.6 5.6 2.8 2.8"/><path d="m15.6 15.6 2.8 2.8"/><path d="m5.6 18.4 2.8-2.8"/><path d="m15.6 8.4 2.8-2.8"/></svg>;
    case "link": return <svg {...p}><path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/></svg>;
    case "chat": return <svg {...p}><path d="M3 12a8 8 0 1 1 3.5 6.6L3 20l1.4-3.5A8 8 0 0 1 3 12Z"/><path d="M8 10h8"/><path d="M8 14h5"/></svg>;
    case "kakao": return <svg viewBox="0 0 24 24" width={size} height={size} fill={color}><path d="M12 3.5C6.8 3.5 2.5 6.9 2.5 11.1c0 2.7 1.8 5.1 4.5 6.4l-.9 3.3c-.1.3.2.6.5.4l3.9-2.6c.5.1 1 .1 1.5.1 5.2 0 9.5-3.4 9.5-7.6 0-4.2-4.3-7.6-9.5-7.6Z"/></svg>;
    case "gift": return <svg {...p}><rect x="3" y="8" width="18" height="4" rx="1"/><path d="M12 8v13"/><path d="M19 12v9H5v-9"/><path d="M7.5 8a2.5 2.5 0 0 1 0-5C9 3 10.5 4.5 12 8c1.5-3.5 3-5 4.5-5a2.5 2.5 0 0 1 0 5"/></svg>;
    case "heart": return <svg {...p}><path d="M19 14c1.5-1.5 3-3.2 3-5.5A4.5 4.5 0 0 0 17.5 4 5 5 0 0 0 12 7a5 5 0 0 0-5.5-3A4.5 4.5 0 0 0 2 8.5C2 13 7 17 12 21c2-1.6 4-3.2 5.5-4.6"/></svg>;
    case "translate": return <svg {...p}><path d="M3 5h12"/><path d="M9 3v2"/><path d="M11 5c0 5-5 8-8 8"/><path d="M5 9c0 2 3 5 7 5"/><path d="m13 21 5-12 5 12"/><path d="M15.5 17h5"/></svg>;
    case "users": return <svg {...p}><circle cx="9" cy="8" r="4"/><path d="M2 21v-1a6 6 0 0 1 12 0v1"/><circle cx="17" cy="8" r="3" opacity="0.6"/><path d="M22 21v-1a5 5 0 0 0-6-4.9" opacity="0.6"/></svg>;
    case "layout": return <svg {...p}><rect x="3" y="3" width="18" height="18" rx="2"/><path d="M3 9h18"/><path d="M9 21V9"/></svg>;
    case "broadcast": return <svg {...p}><circle cx="12" cy="12" r="2"/><path d="M16.5 7.5a6 6 0 0 1 0 9"/><path d="M7.5 7.5a6 6 0 0 0 0 9"/><path d="M19.5 4.5a10 10 0 0 1 0 15"/><path d="M4.5 4.5a10 10 0 0 0 0 15"/></svg>;
    case "settings": return <svg {...p}><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1Z"/></svg>;
    case "music": return <svg {...p}><path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/></svg>;
    case "mic": return <svg {...p}><rect x="9" y="3" width="6" height="12" rx="3"/><path d="M5 11a7 7 0 0 0 14 0"/><path d="M12 18v3"/><path d="M8 21h8"/></svg>;
    case "command": return <svg {...p}><path d="M6 9V6a3 3 0 0 1 6 0v12a3 3 0 0 0 6 0v-3"/><path d="M6 15v3a3 3 0 0 0 6 0V6a3 3 0 0 1 6 0v3"/></svg>;
    case "apple": return <svg viewBox="0 0 24 24" width={size} height={size} fill={color}><path d="M16.5 12.5c0-3 2.5-4.5 2.6-4.6-1.4-2.1-3.6-2.4-4.4-2.4-1.9-.2-3.6 1.1-4.6 1.1-1 0-2.4-1.1-4-1.1-2 0-3.9 1.2-5 3-2.1 3.7-.5 9.2 1.6 12.2 1 1.5 2.2 3.1 3.8 3.1 1.5 0 2.1-1 4-1s2.3 1 3.9 1c1.6 0 2.6-1.5 3.6-3 1.1-1.7 1.6-3.4 1.6-3.5 0-.1-3.1-1.2-3.1-4.8ZM13.6 3.4c.9-1 1.4-2.5 1.3-3.9-1.2.1-2.7.8-3.6 1.8-.8.9-1.5 2.3-1.3 3.7 1.3.1 2.7-.6 3.6-1.6Z"/></svg>;
    case "windows": return <svg viewBox="0 0 24 24" width={size} height={size} fill={color}><path d="M3 5.5 11 4v8H3V5.5zM12 4l9-1.5V12h-9V4zM3 13h8v7.5L3 19v-6zm9 0h9v9.5L12 21v-8z"/></svg>;
    case "plus": return <svg {...p}><path d="M12 5v14"/><path d="M5 12h14"/></svg>;
    case "bell": return <svg {...p}><path d="M18 16a4 4 0 0 1-1-3v-3a5 5 0 0 0-10 0v3a4 4 0 0 1-1 3Z"/><path d="M10 20a2 2 0 0 0 4 0"/></svg>;
    case "x": return <svg {...p}><path d="m4 4 16 16"/><path d="M20 4 4 20"/></svg>;
    default: return null;
  }
}

// ======================== 아바타 ========================
const AVATARS = [
  "linear-gradient(135deg, #00E5FF, #7C3AED)",
  "linear-gradient(135deg, #FF2D87, #FFC857)",
  "linear-gradient(135deg, #00FFA3, #00E5FF)",
  "linear-gradient(135deg, #7C3AED, #FF2D87)",
  "linear-gradient(135deg, #FFC857, #FF2D87)",
];

// ======================== NAV ========================
function Nav(): React.ReactElement {
  return (
    <header className="nav">
      <div className="container nav-inner">
        <div className="brand">
          <div className="brand-mark"></div>
          <span className="brand-name">TIKKE</span>
        </div>
        <nav className="nav-links">
          <a href="#features">기능</a>
          <a href="#preview">미리보기</a>
          <a href="#how">사용법</a>
          <a href="#faq">FAQ</a>
          <a href="#investors">투자</a>
        </nav>
        <div className="nav-cta">
          <a className="btn sm btn-primary" href="#download">
            <Icon name="download" size={14} /> 다운로드
          </a>
        </div>
      </div>
    </header>
  );
}

// ======================== LIVE PREVIEW (Hero widget) ========================
interface ChatItem {
  id: number;
  user: string;
  msg: string;
  color: string;
  avIdx: number;
  gift?: boolean;
  translated?: string;
}

interface HeartItem {
  id: number;
  dx: number;
  hue: string;
}

const CHAT_POOL = [
  { user: "stream_jiwon", msg: "안녕하세요! 처음 들어왔어요 ✨", color: "#00E5FF" },
  { user: "minji_42", msg: "오늘 방송 너무 재밌어요 ㅋㅋㅋ", color: "#FF7AB3" },
  { user: "도현", msg: "what game is this?", translated: "어떤 게임이에요?", color: "#FFC857" },
  { user: "haruki_jp", msg: "こんばんは〜", translated: "안녕하세요~", color: "#00FFA3" },
  { user: "soyeon", msg: "Tikke 진짜 편하다 추천!", color: "#A78BFA" },
  { user: "viewer_2188", msg: "팔로우 하고 갈게요", color: "#6DD5FF" },
  { user: "kpopfan", msg: "🌹 장미 5개 보냄!", gift: true, color: "#FF2D87" },
  { user: "stream_jay", msg: "음질이 정말 좋네요", color: "#00E5FF" },
  { user: "leo_88", msg: "How can I join?", translated: "어떻게 참여할 수 있나요?", color: "#FFC857" },
  { user: "달빛", msg: "오늘도 화이팅!", color: "#FF7AB3" },
];

function LivePreview(): React.ReactElement {
  const [viewers, setViewers] = useState(12480);
  const [chat, setChat] = useState<ChatItem[]>([]);
  const [hearts, setHearts] = useState<HeartItem[]>([]);
  const [giftProgress, setGiftProgress] = useState(64);
  const chatIdRef = useRef(0);
  const heartIdRef = useRef(0);

  useEffect(() => {
    const t = setInterval(() => {
      setViewers((v) => v + Math.floor(Math.random() * 7) - 2);
    }, 1400);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    let idx = 0;
    const t = setInterval(() => {
      const c = CHAT_POOL[idx % CHAT_POOL.length];
      idx++;
      chatIdRef.current++;
      const id = chatIdRef.current;
      setChat((prev) => {
        const next = [...prev, { ...c, id, avIdx: id % AVATARS.length }];
        return next.slice(-4);
      });
    }, 1700);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      heartIdRef.current++;
      const id = heartIdRef.current;
      const dx = Math.floor(Math.random() * 60) - 50;
      const hue = (["#FF2D87", "#FFC857", "#00E5FF", "#FF6B9D"] as string[])[id % 4];
      setHearts((prev) => [...prev.slice(-6), { id, dx, hue }]);
    }, 700);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const t = setInterval(() => {
      setGiftProgress((p) => {
        const n = p + Math.random() * 6;
        return n > 96 ? 30 : n;
      });
    }, 900);
    return () => clearInterval(t);
  }, []);

  const fmt = (n: number) => n.toLocaleString("ko-KR");

  return (
    <div className="hero-side">
      <div className="live-card">
        <div className="live-screen">
          <div className="scanlines"></div>
          <div className="live-top">
            <div className="live-tag"><span className="ld"></span>LIVE</div>
            <div className="live-viewers">
              <Icon name="users" size={12} color="#00E5FF" />
              {fmt(viewers)}
            </div>
          </div>
          <div className="live-host">
            <div className="live-avatar"></div>
            <div className="live-host-name">
              <b>@tikke_demo</b>
              <span>· 게임 / 토크</span>
            </div>
            <div className="eq" style={{ marginLeft: 8 }}>
              <span></span><span></span><span></span><span></span>
            </div>
          </div>
          <div className="live-chat">
            {chat.map((c) => (
              <div key={c.id} className={"chat-row" + (c.gift ? " gift" : "") + (c.translated ? " translated" : "")}>
                <div className="chat-av" style={{ background: AVATARS[c.avIdx] }}></div>
                <div className="chat-msg">
                  <b style={{ color: c.color }}>{c.user}</b>
                  <span>{c.msg}</span>
                  {c.translated && (
                    <span className="tr">
                      <span style={{ fontFamily: "var(--f-mono)", fontSize: 9, opacity: 0.7, marginRight: 4 }}>KO ↘</span>
                      {c.translated}
                    </span>
                  )}
                </div>
              </div>
            ))}
          </div>
          <div className="hearts">
            {hearts.map((h) => (
              <span key={h.id} className="heart" style={{ "--dx": h.dx + "px", color: h.hue } as React.CSSProperties}>♥</span>
            ))}
          </div>
          <div className="live-dock">
            <div className="live-input">메시지 입력...</div>
            <div className="live-icons">
              <span className="live-icon" style={{ color: "#FFC857" }}><Icon name="gift" size={14} /></span>
              <span className="live-icon" style={{ color: "#FF2D87" }}><Icon name="heart" size={14} /></span>
            </div>
          </div>
        </div>
      </div>

      <div className="panel panel-1">
        <div className="panel-title">
          <span className="ic"><Icon name="translate" size={12} /></span>
          실시간 번역
        </div>
        <div style={{ fontSize: 12, color: "#B6B6C8", lineHeight: 1.5 }}>
          <span style={{ color: "#7A7A90" }}>JP · </span>
          こんばんは<br />
          <span style={{ color: "#00E5FF" }}>↘ 안녕하세요</span>
        </div>
      </div>

      <div className="panel panel-2">
        <div className="panel-title">
          <span className="ic"><Icon name="gift" size={12} /></span>
          오늘 선물 목표
        </div>
        <div className="gift-bar">
          <span style={{ fontFamily: "var(--f-mono)" }}>{Math.floor(giftProgress)}%</span>
          <div className="gift-bar-track">
            <div className="gift-bar-fill" style={{ width: giftProgress + "%" }}></div>
          </div>
        </div>
        <div className="panel-row" style={{ marginTop: 8 }}>
          <span>장미</span><b>×312</b>
        </div>
      </div>

      <div className="panel panel-3">
        <div className="panel-title">
          <span className="ic"><Icon name="link" size={12} /></span>
          연결됨
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: "#00FFA3", boxShadow: "0 0 10px #00FFA3", display: "inline-block" }}></span>
          <span style={{ color: "#F4F4FA" }}>TikTok Live</span>
        </div>
        <div style={{ fontSize: 11, color: "#7A7A90", marginTop: 6, fontFamily: "var(--f-mono)" }}>
          PING 42ms · 안정적
        </div>
      </div>
    </div>
  );
}

// ======================== HERO ========================
function Hero(): React.ReactElement {
  return (
    <section className="hero">
      <div className="container hero-grid">
        <div>
          <div className="pill live">
            <span className="dot"></span>
            TikTok LIVE 방송 툴킷
          </div>
          <h1>라이브 방송을<br /><span className="accent">한 단계 더</span> 영리하게.</h1>
          <p className="hero-sub">Tikke는 TikTok LIVE에 바로 연결되는 데스크탑 방송 툴킷입니다. 채팅·선물·사운드·TTS·TikTok LIVE Studio 오버레이를 한 화면에서 — 더 풍성한 방송을 만들어보세요.</p>
          <div className="hero-actions">
            <a className="btn lg btn-primary" href="https://api.tikke.kr/download">
              <Icon name="download" size={16} /> 지금 다운로드
              <span className="arrow"><Icon name="arrow" size={16} color="#001318" /></span>
            </a>
            <a className="btn lg btn-ghost" href="#how">
              <Icon name="play" size={14} /> 사용법 보기
            </a>
          </div>
          <div className="hero-stats">
            <div className="hero-stat">
              <div className="v">{"< 3분"}</div>
              <div className="l">설치 후 첫 방송까지</div>
            </div>
            <div className="hero-stat">
              <div className="v">38개 언어</div>
              <div className="l">실시간 자동 번역</div>
            </div>
            <div className="hero-stat">
              <div className="v">원클릭</div>
              <div className="l">TikTok Live 자동 연결</div>
            </div>
          </div>
        </div>
        <LivePreview />
      </div>
    </section>
  );
}

// ======================== MARQUEE ========================
const MARQUEE_ITEMS = [
  "채팅 자동 모더레이션",
  "38개 언어 실시간 자막",
  "선물 ・ 팔로우 알림",
  "커스텀 오버레이",
  "원클릭 TikTok Live 연결",
  "저지연 채팅 시그널",
  "글로벌 시청자 인터랙션",
  "방송 통계 대시보드",
];

function Marquee(): React.ReactElement {
  const doubled = [...MARQUEE_ITEMS, ...MARQUEE_ITEMS];
  return (
    <div className="marquee-wrap" style={{ fontFamily: '"Space Grotesk"', lineHeight: "1.5", padding: "22px 0px" }}>
      <div className="marquee">
        {doubled.map((txt, i) => (
          <span key={i} className="item">
            <span className="num">{String(i % MARQUEE_ITEMS.length + 1).padStart(2, "0")}</span>
            {txt}
            <span className="sep" aria-hidden="true"></span>
          </span>
        ))}
      </div>
    </div>
  );
}

// ======================== DEMO ANIMATION ========================
const DEMO_DURATION = 30;
const CHAPTERS = [
  { id: 0, start: 0,  end: 8,  label: "연결" },
  { id: 1, start: 8,  end: 16, label: "실시간 번역" },
  { id: 2, start: 16, end: 22, label: "선물 알림" },
  { id: 3, start: 22, end: 30, label: "오버레이" },
];

function SceneConnect({ localT }: { localT: number }): React.ReactElement {
  const phase = localT < 1.5 ? "idle" : localT < 4 ? "connecting" : "connected";
  const statusColor = phase === "connected" ? "#00F2EA" : phase === "connecting" ? "#F5A623" : "#555";
  const statusLabel = phase === "connected" ? "Connected" : phase === "connecting" ? "Connecting…" : "Disconnected";
  return (
    <div className="demo-scene">
      <div className="demo-app">
        <div className="demo-app-bar">
          <div className="demo-app-dots">
            <span style={{ background: "#FF5F57" }}></span>
            <span style={{ background: "#FFBD2E" }}></span>
            <span style={{ background: "#28C840" }}></span>
          </div>
          <div className="demo-app-title">Tikke</div>
          <div className="demo-app-status">
            <span className="status-dot" style={{ background: statusColor, boxShadow: phase === "connected" ? "0 0 8px " + statusColor : "none" }}></span>
            <span>{statusLabel}</span>
          </div>
        </div>
        <div className="demo-connect-body">
          <div className="connect-logo"><div className="connect-diamond"></div></div>
          <div className="connect-title">TikTok LIVE 연결</div>
          <div className="connect-input-row">
            <span className="connect-at">@</span>
            <span className="connect-handle">
              {"tikke_demo".slice(0, Math.max(0, Math.floor((localT - 0.4) * 4)))}
              {localT > 0.4 && localT < 3.5 && <span className="caret"></span>}
            </span>
          </div>
          {phase === "connecting" && (
            <div className="connect-loading"><div className="loading-bar"></div></div>
          )}
          {phase === "connected" && (
            <div className="connect-success">
              <div className="success-check">✓</div>
              <div className="success-msg">@tikke_demo 라이브 세션에 연결되었습니다</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const TRANS_FEED = [
  { t: 0.3, user: "haruki_jp", flag: "JP", src: "こんばんは〜", dst: "안녕하세요~" },
  { t: 1.8, user: "alex", flag: "EN", src: "what game is this?", dst: "어떤 게임이에요?" },
  { t: 3.5, user: "mei_zh", flag: "ZH", src: "你好,主播!", dst: "안녕하세요, 호스트님!" },
  { t: 5.0, user: "thai_view", flag: "TH", src: "สวัสดีค่ะ", dst: "안녕하세요!" },
];

function SceneTranslate({ localT }: { localT: number }): React.ReactElement {
  const visible = TRANS_FEED.filter((m) => localT >= m.t);
  return (
    <div className="demo-scene">
      <div className="demo-app">
        <div className="demo-app-bar">
          <div className="demo-app-dots">
            <span style={{ background: "#FF5F57" }}></span>
            <span style={{ background: "#FFBD2E" }}></span>
            <span style={{ background: "#28C840" }}></span>
          </div>
          <div className="demo-app-title">Tikke · 실시간 번역</div>
          <div className="demo-app-status">
            <span className="status-dot" style={{ background: "#00F2EA", boxShadow: "0 0 8px #00F2EA" }}></span>
            <span>Connected</span>
          </div>
        </div>
        <div className="demo-translate-body">
          <div className="translate-feed">
            {visible.map((m, i) => (
              <div key={i} className="trans-msg">
                <div className="trans-head">
                  <span className="trans-flag">{m.flag}</span>
                  <b className="trans-user">@{m.user}</b>
                </div>
                <div className="trans-src">{m.src}</div>
                <div className="trans-arrow">↓ KO</div>
                <div className="trans-dst">{m.dst}</div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

const GIFTS = [
  { t: 0.3, name: "kpop_fan", gift: "🌹", count: 5, amount: 5 },
  { t: 1.8, name: "soyeon", gift: "💎", count: 1, amount: 50 },
  { t: 3.2, name: "minji", gift: "🦁", count: 10, amount: 1000 },
  { t: 4.6, name: "tiktok_lvr", gift: "🚀", count: 1, amount: 500 },
];

function SceneGifts({ localT }: { localT: number }): React.ReactElement {
  const visible = GIFTS.filter((g) => localT >= g.t);
  const total = visible.reduce((s, g) => s + g.amount * g.count, 0);
  return (
    <div className="demo-scene">
      <div className="demo-app">
        <div className="demo-app-bar">
          <div className="demo-app-dots">
            <span style={{ background: "#FF5F57" }}></span>
            <span style={{ background: "#FFBD2E" }}></span>
            <span style={{ background: "#28C840" }}></span>
          </div>
          <div className="demo-app-title">Tikke · 선물 알림</div>
          <div className="demo-app-status">
            <span className="status-dot" style={{ background: "#FF0050", boxShadow: "0 0 8px #FF0050" }}></span>
            <span>{total.toLocaleString()} coins</span>
          </div>
        </div>
        <div className="demo-gift-body">
          <div className="gift-feed">
            {visible.map((g, i) => (
              <div key={i} className="gift-row">
                <div className="gift-emoji">{g.gift}</div>
                <div className="gift-info">
                  <b className="gift-user">@{g.name}</b>
                  <span className="gift-meta">×{g.count} · {(g.amount * g.count).toLocaleString()} coins</span>
                </div>
                <div className="gift-spark">✨</div>
              </div>
            ))}
          </div>
          {visible.length > 0 && (
            <div className="gift-summary">
              <div className="gift-sum-label">오늘 누적</div>
              <div className="gift-sum-value">{total.toLocaleString()} <span>coins</span></div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function SceneOverlay({ localT }: { localT: number }): React.ReactElement {
  const showChat = localT >= 0.5;
  const showAlert = localT >= 2.2;
  const showGoal = localT >= 4.0;
  const goalFill = Math.min(72, localT * 14);
  return (
    <div className="demo-scene">
      <div className="demo-obs">
        <div className="obs-bar">
          <div className="obs-bar-left">
            <span className="obs-logo"><span className="tls-dot"></span>TikTok LIVE Studio</span>
            <span className="obs-scene">Scene · Main</span>
          </div>
          <div className="obs-bar-right">
            <span className="obs-rec">● LIVE</span>
            <span className="obs-time">02:14:08</span>
          </div>
        </div>
        <div className="obs-canvas">
          <div className="obs-cam">
            <div className="cam-label">CAM 1</div>
            <div className="cam-host">@tikke_demo</div>
          </div>
          {showChat && (
            <div className="overlay-widget overlay-chat anim-pop">
              <div className="ow-head">CHAT</div>
              <div className="ow-row"><span className="ow-av" style={{ background: "linear-gradient(135deg,#00F2EA,#A78BFA)" }}></span><b>jiwon</b> <span>오늘도 ㅋㅋ</span></div>
              <div className="ow-row"><span className="ow-av" style={{ background: "linear-gradient(135deg,#FF0050,#FFC857)" }}></span><b>minji</b> <span>🔥🔥🔥</span></div>
              <div className="ow-row"><span className="ow-av" style={{ background: "linear-gradient(135deg,#A78BFA,#FF0050)" }}></span><b>haruki</b> <span>こんばんは</span></div>
            </div>
          )}
          {showAlert && (
            <div className="overlay-widget overlay-alert anim-pop">
              <div className="ow-head">NEW GIFT</div>
              <div className="ow-alert-emoji">🦁</div>
              <div className="ow-alert-text"><b>minji</b> ×10</div>
            </div>
          )}
          {showGoal && (
            <div className="overlay-widget overlay-goal anim-pop">
              <div className="ow-head">DAILY GOAL</div>
              <div className="ow-goal-bar">
                <div className="ow-goal-fill" style={{ width: goalFill + "%" }}></div>
              </div>
              <div className="ow-goal-text">{Math.floor(goalFill)}%</div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

function DemoPlayer(): React.ReactElement {
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const rafRef = useRef(0);
  const startedAtRef = useRef(0);
  const baseRef = useRef(0);

  useEffect(() => {
    if (!playing) {
      cancelAnimationFrame(rafRef.current);
      return;
    }
    startedAtRef.current = performance.now();
    baseRef.current = time;
    const tick = (now: number) => {
      const elapsed = (now - startedAtRef.current) / 1000;
      const next = baseRef.current + elapsed;
      if (next >= DEMO_DURATION) {
        setTime(0);
        baseRef.current = 0;
        startedAtRef.current = performance.now();
      } else {
        setTime(next);
      }
      rafRef.current = requestAnimationFrame(tick);
    };
    rafRef.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafRef.current);
  }, [playing]);

  const chapter = CHAPTERS.find((c) => time >= c.start && time < c.end) || CHAPTERS[0];
  const localT = time - chapter.start;

  const fmt = (s: number) => {
    const m = Math.floor(s / 60);
    const ss = Math.floor(s % 60);
    return m.toString().padStart(2, "0") + ":" + ss.toString().padStart(2, "0");
  };

  const jumpTo = useCallback((chapterId: number) => {
    const c = CHAPTERS.find((x) => x.id === chapterId);
    if (c) {
      setTime(c.start);
      baseRef.current = c.start;
      startedAtRef.current = performance.now();
      if (!playing) setPlaying(true);
    }
  }, [playing]);

  return (
    <div className="demo-player">
      <div className="demo-stage">
        {!playing && time === 0 && (
          <div className="demo-poster">
            <button className="play-button" type="button" onClick={() => setPlaying(true)} aria-label="데모 영상 재생">
              <Icon name="play" size={36} color="#001318" />
            </button>
          </div>
        )}
        {chapter.id === 0 && (playing || time > 0) && <SceneConnect localT={localT} />}
        {chapter.id === 1 && (playing || time > 0) && <SceneTranslate localT={localT} />}
        {chapter.id === 2 && (playing || time > 0) && <SceneGifts localT={localT} />}
        {chapter.id === 3 && (playing || time > 0) && <SceneOverlay localT={localT} />}
      </div>

      <div className="demo-overlay-info">
        <div className="sub">30초 데모 / DEMO</div>
        <div className="title">Tikke가 어떻게 방송을 돕는지 보세요.</div>
      </div>

      <div className="demo-controls">
        <div className="video-chapters">
          {CHAPTERS.map((c) => (
            <button
              key={c.id}
              type="button"
              className={"video-chapter" + (chapter.id === c.id ? " active" : "")}
              onClick={() => jumpTo(c.id)}
            >
              {fmt(c.start)} · {c.label}
            </button>
          ))}
        </div>
        <div className="video-timeline" onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          const pct = (e.clientX - r.left) / r.width;
          const newTime = pct * DEMO_DURATION;
          setTime(newTime);
          baseRef.current = newTime;
          startedAtRef.current = performance.now();
        }}>
          <div className="video-timeline-fill" style={{ width: (time / DEMO_DURATION * 100) + "%" }}></div>
          <div className="video-timeline-knob" style={{ left: (time / DEMO_DURATION * 100) + "%" }}></div>
        </div>
        <div className="video-meta">
          <div className="lhs">
            <button className="demo-play-toggle" type="button" onClick={() => setPlaying(!playing)} aria-label={playing ? "Pause" : "Play"}>
              {playing ? "❚❚" : "▶"}
            </button>
            <span>{fmt(time)} / {fmt(DEMO_DURATION)}</span>
            <span style={{ color: "var(--t-3)" }}>1080p</span>
          </div>
          <span style={{ color: "var(--t-3)" }}>{playing ? "Auto-play" : "클릭해서 재생"}</span>
        </div>
      </div>
    </div>
  );
}

function DemoVideo(): React.ReactElement {
  return (
    <section className="video-section" id="demo">
      <div className="container">
        <div className="video-card">
          <div className="video-poster"></div>
          <DemoPlayer />
        </div>
      </div>
    </section>
  );
}

// ======================== FEATURES ========================
const GIFT_DAYS = ["월","화","수","목","금","토","일","오늘"];

function Features(): React.ReactElement {
  return (
    <section className="section" id="features">
      <div className="container">
        <div className="section-eyebrow">
          <Icon name="spark" size={12} /> 기능 / FEATURES
        </div>
        <h2 className="section-title">방송에 필요한 모든 것,<br />하나의 <em>컨트롤 룸</em>에.</h2>
        <p className="section-lead">연결부터 모더레이션, 번역, 시각화까지 — Tikke가 라이브 방송의 잡일을 대신합니다.</p>

        <div className="features-grid">
          <div className="feature lg" style={{ "--c": "var(--cyan)" } as React.CSSProperties}>
            <div className="ic"><Icon name="chat" size={20} /></div>
            <h3>스마트 채팅 패널</h3>
            <p>스팸 필터, 키워드 강조, 답장 보낼 메시지 마킹 — 수천 명이 떠들어도 놓치지 않습니다.</p>
            <div className="visual">
              <div className="visual-chat">
                <div className="row">
                  <span className="av" style={{ background: "linear-gradient(135deg,#00E5FF,#7C3AED)" }}></span>
                  <b style={{ color: "#fff" }}>jiwon</b>
                  <span style={{ color: "#B6B6C8" }}>오늘 방송 어디서 봐요?</span>
                  <span className="tag">답장 대기</span>
                </div>
                <div className="row">
                  <span className="av" style={{ background: "linear-gradient(135deg,#FF2D87,#FFC857)" }}></span>
                  <b style={{ color: "#fff" }}>kpop_fan</b>
                  <span style={{ color: "#B6B6C8" }}>방송 시간 알려주세요!</span>
                  <span className="tag warn">FAQ</span>
                </div>
                <div className="row">
                  <span className="av" style={{ background: "linear-gradient(135deg,#7C3AED,#FF2D87)" }}></span>
                  <b style={{ color: "#fff" }}>spam_bot_42</b>
                  <span style={{ color: "#7A7A90", textDecoration: "line-through" }}>광고링크xxxxx.com</span>
                  <span className="tag bad">차단</span>
                </div>
                <div className="row">
                  <span className="av" style={{ background: "linear-gradient(135deg,#00FFA3,#00E5FF)" }}></span>
                  <b style={{ color: "#fff" }}>haruki_jp</b>
                  <span style={{ color: "#B6B6C8" }}>こんばんは 〜</span>
                  <span className="tag">JP</span>
                </div>
              </div>
            </div>
          </div>

          <div className="feature lg" style={{ "--c": "var(--violet)" } as React.CSSProperties}>
            <div className="ic"><Icon name="translate" size={20} /></div>
            <h3>실시간 번역 자막</h3>
            <p>글로벌 시청자의 채팅을 자동 감지해 한국어로 옮기고, 호스트가 읽기 쉬운 자막으로 정리합니다.</p>
            <div className="visual visual-trans">
              <div className="trans-row">
                <span className="lang">JP → KO/EN</span>
                <span className="src">「最近のおすすめゲームは何ですか？」</span>
                <span className="dst">최근에 추천하는 게임은 무엇인가요?</span>
              </div>
              <div className="trans-row">
                <span className="lang">EN → KO/JA</span>
                <span className="src">"What's your setup?"</span>
                <span className="dst">셋업이 어떻게 되나요?</span>
              </div>
            </div>
          </div>

          <div className="feature md" style={{ "--c": "var(--pink)" } as React.CSSProperties}>
            <div className="ic"><Icon name="link" size={20} /></div>
            <h3>원클릭 라이브 연결</h3>
            <p>계정 인증 한 번이면 라이브 세션을 자동 감지해 연결합니다.</p>
          </div>

          <div className="feature md" style={{ "--c": "var(--pink)" } as React.CSSProperties}>
            <div className="ic"><Icon name="gift" size={20} /></div>
            <h3>선물 ・ 팔로우 알림</h3>
            <p>큰 화면 알림, 사운드, 누적 통계 — 인터랙션을 놓치지 마세요.</p>
            <div className="visual visual-gifts">
              {[40, 75, 30, 90, 55, 70, 100, 60].map((h, i) => (
                <div className="gift-col" key={i}>
                  <div className="bar" style={{ height: h + "%" }}></div>
                  <div className="l">{GIFT_DAYS[i]}</div>
                </div>
              ))}
            </div>
          </div>

          <div className="feature md" style={{ "--c": "var(--cyan)" } as React.CSSProperties}>
            <div className="ic"><Icon name="layout" size={20} /></div>
            <h3>커스텀 오버레이</h3>
            <p>채팅·선물 위젯, 목표 진행바 — 드래그로 화면에 자유롭게 배치.</p>
            <div className="visual visual-overlay">
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8, height: "100%" }}>
                <div className="overlay-tile" style={{ gridRow: "span 2" }}>채팅 위젯<br />380×500</div>
                <div className="overlay-tile">알림 패널<br />340×120</div>
                <div className="overlay-tile" style={{ color: "var(--pink)", borderColor: "rgba(255,45,135,0.4)", background: "rgba(255,45,135,0.05)" }}>목표 바<br />340×80</div>
              </div>
            </div>
          </div>

          <div className="feature sm" style={{ "--c": "var(--gold)" } as React.CSSProperties}>
            <div className="ic"><Icon name="mic" size={20} /></div>
            <h3>TTS 음성 안내</h3>
            <p>채팅·선물·팔로우를 실시간으로 읽어주는 TTS. 다국어 보이스와 MVP 시청자별 전용 보이스까지.</p>
          </div>

          <div className="feature sm" style={{ "--c": "var(--green)" } as React.CSSProperties}>
            <div className="ic"><Icon name="music" size={20} /></div>
            <h3>사운드 라이브러리</h3>
            <p>이벤트별 효과음 라이브러리. 아이템별 트리거 설정 가능.</p>
          </div>

          <div className="feature sm" style={{ "--c": "var(--violet)" } as React.CSSProperties}>
            <div className="ic"><Icon name="command" size={20} /></div>
            <h3>챗 명령어</h3>
            <p>!명령어로 사운드·오버레이·이벤트 트리거. 시청자와의 인터랙션을 자동화합니다.</p>
          </div>
        </div>
      </div>
    </section>
  );
}

// ======================== APP PREVIEW ========================
function AppPreview(): React.ReactElement {
  return (
    <section className="section" id="preview">
      <div className="container">
        <div className="section-eyebrow">
          <Icon name="layout" size={12} /> 앱 미리보기 / PREVIEW
        </div>
        <h2 className="section-title">내 방송을 <em>한 눈</em>에 — Tikke 컨트롤 룸.</h2>
        <p className="section-lead">데스크톱에서 통계를 보면서, 휴대폰에선 방송을. Tikke는 두 화면을 매끄럽게 연결합니다.</p>

        <div className="preview-wrap">
          <div className="preview-grid">
            <div className="preview-window">
              <div className="win-bar">
                <div className="win-dots"><span></span><span></span><span></span></div>
                <div className="win-title">Tikke — 컨트롤 룸</div>
                <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span className="pill live" style={{ padding: "3px 8px", fontSize: 10 }}>
                    <span className="dot"></span> 연결됨
                  </span>
                </div>
              </div>
              <div className="win-body">
                <aside className="app-sidebar">
                  <div className="side-section">방송</div>
                  <div className="side-item active">
                    <Icon name="broadcast" size={14} /> 대시보드
                  </div>
                  <div className="side-item">
                    <Icon name="chat" size={14} /> 채팅 <span className="badge">128</span>
                  </div>
                  <div className="side-item">
                    <Icon name="gift" size={14} /> 선물
                  </div>
                  <div className="side-item">
                    <Icon name="users" size={14} /> 시청자
                  </div>
                  <div className="side-section">설정</div>
                  <div className="side-item">
                    <Icon name="layout" size={14} /> 오버레이
                  </div>
                  <div className="side-item">
                    <Icon name="translate" size={14} /> 번역
                  </div>
                  <div className="side-item">
                    <Icon name="settings" size={14} /> 환경설정
                  </div>
                </aside>
                <main className="app-main">
                  <div className="app-h">
                    <h4>오늘의 방송</h4>
                    <span style={{ fontFamily: "var(--f-mono)", fontSize: 12, color: "var(--t-3)" }}>02:14:08</span>
                  </div>
                  <div className="kpi-grid">
                    <div className="kpi accent">
                      <div className="l">시청자</div>
                      <div className="v">12,480</div>
                      <div className="delta up">▲ 8.2%</div>
                    </div>
                    <div className="kpi">
                      <div className="l">신규 팔로우</div>
                      <div className="v">312</div>
                      <div className="delta up">▲ 12%</div>
                    </div>
                    <div className="kpi">
                      <div className="l">선물</div>
                      <div className="v">1,940</div>
                      <div className="delta up">▲ 24%</div>
                    </div>
                    <div className="kpi">
                      <div className="l">평균 체류</div>
                      <div className="v">8:42</div>
                      <div className="delta dn">▼ 0.4%</div>
                    </div>
                  </div>
                  <div className="chart">
                    <svg viewBox="0 0 400 110" preserveAspectRatio="none">
                      <defs>
                        <linearGradient id="g1" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#00E5FF" stopOpacity="0.5" />
                          <stop offset="100%" stopColor="#00E5FF" stopOpacity="0" />
                        </linearGradient>
                        <linearGradient id="g2" x1="0" y1="0" x2="0" y2="1">
                          <stop offset="0%" stopColor="#FF2D87" stopOpacity="0.45" />
                          <stop offset="100%" stopColor="#FF2D87" stopOpacity="0" />
                        </linearGradient>
                      </defs>
                      {[0, 1, 2, 3].map((i) => (
                        <line key={i} x1="0" y1={20 + i * 22} x2="400" y2={20 + i * 22} stroke="rgba(255,255,255,0.05)" />
                      ))}
                      <path d="M0,80 C30,72 60,60 90,55 C120,50 150,58 180,45 C210,30 240,38 270,28 C300,18 330,32 360,22 L400,18 L400,110 L0,110 Z" fill="url(#g1)" />
                      <path d="M0,80 C30,72 60,60 90,55 C120,50 150,58 180,45 C210,30 240,38 270,28 C300,18 330,32 360,22 L400,18" stroke="#00E5FF" strokeWidth="1.6" fill="none" />
                      <path d="M0,95 C40,88 70,84 110,80 C150,76 190,70 230,62 C270,54 310,48 350,44 L400,40 L400,110 L0,110 Z" fill="url(#g2)" />
                      <path d="M0,95 C40,88 70,84 110,80 C150,76 190,70 230,62 C270,54 310,48 350,44 L400,40" stroke="#FF2D87" strokeWidth="1.4" fill="none" />
                      <circle cx="360" cy="22" r="4" fill="#00E5FF" />
                      <circle cx="360" cy="22" r="9" fill="#00E5FF" opacity="0.2" />
                    </svg>
                  </div>
                  <div style={{ display: "flex", gap: 8, alignItems: "center", fontSize: 12, color: "var(--t-3)" }}>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span style={{ width: 8, height: 2, background: "#00E5FF", borderRadius: 1 }}></span>
                      시청자
                    </span>
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 6 }}>
                      <span style={{ width: 8, height: 2, background: "#FF2D87", borderRadius: 1 }}></span>
                      선물
                    </span>
                    <span style={{ marginLeft: "auto", fontFamily: "var(--f-mono)" }}>지난 2시간</span>
                  </div>
                </main>
              </div>
            </div>

            <div className="phone">
              <div className="phone-notch"></div>
              <div className="phone-screen">
                <div style={{ position: "absolute", top: 38, left: 16, right: 16, display: "flex", justifyContent: "space-between", alignItems: "center", color: "#fff", fontSize: 11, fontFamily: "var(--f-mono)" }}>
                  <span>9:41</span>
                  <span>●●●●</span>
                </div>
                <div style={{ position: "absolute", top: 70, left: 14, right: 14, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
                  <span className="live-tag" style={{ padding: "4px 8px", fontSize: 10 }}>
                    <span className="ld"></span>LIVE
                  </span>
                  <span style={{ background: "rgba(0,0,0,0.5)", color: "#fff", fontFamily: "var(--f-mono)", fontSize: 11, padding: "4px 10px", borderRadius: 999, border: "1px solid rgba(255,255,255,0.15)" }}>
                    <Icon name="users" size={11} color="#00E5FF" /> 12.4K
                  </span>
                </div>
                <div style={{ position: "absolute", top: 110, left: 14, right: 14, display: "flex", alignItems: "center", gap: 10 }}>
                  <div style={{ width: 36, height: 36, borderRadius: "50%", background: "linear-gradient(135deg,#00E5FF,#FF2D87)", border: "2px solid #fff" }}></div>
                  <div style={{ color: "#fff", fontSize: 13 }}>
                    <div style={{ fontWeight: 600 }}>@tikke_demo</div>
                    <div style={{ fontSize: 11, opacity: 0.7 }}>· 게임 / 토크</div>
                  </div>
                </div>
                <div style={{ position: "absolute", top: 200, left: 14, right: 14, padding: "12px 14px", borderRadius: 14, background: "linear-gradient(135deg, rgba(255,45,135,0.6), rgba(124,58,237,0.6))", border: "1px solid rgba(255,255,255,0.2)", backdropFilter: "blur(8px)", color: "#fff" }}>
                  <div style={{ fontSize: 10, fontFamily: "var(--f-mono)", letterSpacing: 0.1, textTransform: "uppercase", opacity: 0.85 }}>🎁 NEW GIFT</div>
                  <div style={{ fontSize: 14, marginTop: 4, fontWeight: 600 }}>kpop_fan → 🌹 ×10</div>
                </div>
                <div style={{ position: "absolute", bottom: 90, left: 14, right: 14, display: "flex", flexDirection: "column", gap: 6, fontSize: 11 }}>
                  {[
                    { u: "minji", m: "🔥🔥🔥", c: "#FF7AB3" },
                    { u: "soyeon", m: "Tikke ✨", c: "#A78BFA" },
                    { u: "haruki", m: "こんばんは〜", c: "#FFC857", t: "👋" },
                  ].map((c, i) => (
                    <div key={i} style={{ padding: "6px 10px", borderRadius: 12, background: "rgba(0,0,0,0.5)", backdropFilter: "blur(8px)", display: "flex", alignItems: "flex-start", gap: 6 }}>
                      <span style={{ width: 16, height: 16, borderRadius: "50%", background: AVATARS[i], flexShrink: 0, display: "inline-block" }}></span>
                      <div>
                        <b style={{ color: c.c, marginRight: 4 }}>{c.u}</b>
                        <span style={{ color: "#fff" }}>{c.m}</span>
                        {c.t && (
                          <div style={{ borderLeft: "2px solid #00E5FF", paddingLeft: 6, marginTop: 2, color: "rgba(167,233,255,0.95)" }}>{c.t}</div>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
                <div style={{ position: "absolute", bottom: 14, left: 14, right: 14, display: "flex", gap: 8, alignItems: "center", padding: "8px 10px", background: "rgba(0,0,0,0.5)", backdropFilter: "blur(8px)", border: "1px solid rgba(255,255,255,0.1)", borderRadius: 14 }}>
                  <div style={{ flex: 1, height: 26, padding: "0 12px", borderRadius: 999, background: "rgba(255,255,255,0.08)", display: "flex", alignItems: "center", color: "rgba(255,255,255,0.6)", fontSize: 10 }}>...</div>
                  <span className="live-icon" style={{ color: "#FFC857", width: 26, height: 26 }}><Icon name="gift" size={13} /></span>
                  <span className="live-icon" style={{ color: "#FF2D87", width: 26, height: 26 }}><Icon name="heart" size={13} /></span>
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ======================== STEPS ========================
const STEPS = [
  { h: "다운로드", p: "Windows · macOS 빌드를 받아 설치합니다.", t: "20초" },
  { h: "앱 실행", p: "처음 실행 시 환경을 자동으로 점검합니다.", t: "10초" },
  { h: "TikTok Live 연결", p: "@닉네임 입력 후 한 번만 인증하면 끝.", t: "30초" },
  { h: "기능 설정", p: "번역, 오버레이, 알림, 단축키를 취향대로.", t: "2분" },
  { h: "방송 시작", p: "Tikke를 켠 상태로 평소처럼 라이브하면 됩니다.", t: "1초" },
];

function StepsSection(): React.ReactElement {
  return (
    <section className="section" id="how">
      <div className="container">
        <div className="section-eyebrow">
          <Icon name="play" size={12} /> 사용 방법 / HOW IT WORKS
        </div>
        <h2 className="section-title">설치 후 <em>3분</em>이면, 방송이 달라집니다.</h2>
        <p className="section-lead">복잡한 설정 없이 — 다섯 단계로 끝납니다.</p>
        <div className="steps">
          {STEPS.map((s, i) => (
            <div className="step" key={i}>
              <div className="step-num">{String(i + 1).padStart(2, "0")}</div>
              <h4>{s.h}</h4>
              <p>{s.p}</p>
              <span className="tag">⏱ {s.t}</span>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ======================== DOWNLOAD ========================
function Download(): React.ReactElement {
  const version = typeof __APP_VERSION__ !== "undefined" ? __APP_VERSION__ : "0.8.2";
  return (
    <section className="section" id="download">
      <div className="container">
        <div className="download">
          <div className="download-grid">
            <div>
              <div className="section-eyebrow" style={{ color: "rgb(209, 51, 233)", letterSpacing: "3.3px", lineHeight: "1.5", fontSize: "13px", opacity: 0.99, padding: "1px", margin: "0px 0px 18px", borderRadius: "128px", borderWidth: 0 }}>
                <Icon name="download" size={12} /> 다운로드 / GET STARTED
              </div>
              <h2>지금 바로 시작하세요.<br /><span className="dl-accent">데스크톱에서, 바로.</span></h2>
              <p>Windows · macOS에서 동작하는 Tikke를 설치하고, TikTok 계정으로 한 번 인증하면 끝. 다음 라이브부터 바로 적용됩니다.</p>
              <div className="download-actions">
                <a className="btn lg btn-primary" href="https://api.tikke.kr/download">
                  <Icon name="download" size={16} /> 최신 버전 받기 (v{version})
                </a>
              </div>
              <div className="download-meta">
                <span>버전 <b>v{version}</b></span>
                <span>업데이트 <b>2026.05.19</b></span>
                <span>크기 <b>168 MB</b></span>
                <span>지원 OS <b>Windows · macOS</b></span>
              </div>
            </div>
            <div className="platforms">
              <a className="platform" href="https://github.com/BNAENTK/tikke-download/releases/latest/download/Tikke.dmg">
                <span className="ic" style={{ color: "#fff" }}><Icon name="apple" size={18} /></span>
                <div className="info">
                  <span className="l">macOS</span>
                  <span className="n">Apple Silicon · Intel</span>
                </div>
                <span className="arrow"><Icon name="arrow" size={14} /></span>
              </a>
              <a className="platform" href="https://github.com/BNAENTK/tikke-download/releases/latest/download/Tikke-Setup.exe">
                <span className="ic" style={{ color: "#6DD5FF" }}><Icon name="windows" size={18} /></span>
                <div className="info">
                  <span className="l">Windows</span>
                  <span className="n">10 · 11 (64-bit)</span>
                </div>
                <span className="arrow"><Icon name="arrow" size={14} /></span>
              </a>
              <a className="platform" href="#">
                <span className="ic" style={{ color: "#A78BFA" }}><Icon name="spark" size={18} /></span>
                <div className="info">
                  <span className="l">변경 사항</span>
                  <span className="n">최근 업데이트 · 이전 버전</span>
                </div>
                <span className="arrow"><Icon name="arrow" size={14} /></span>
              </a>
              <a className="platform" href="#">
                <span className="ic" style={{ color: "#FFC857" }}><Icon name="bell" size={18} /></span>
                <div className="info">
                  <span className="l">업데이트 받기</span>
                  <span className="n">새 빌드 출시 시 알림</span>
                </div>
                <span className="arrow"><Icon name="arrow" size={14} /></span>
              </a>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}

// ======================== PARTNER ========================
function Partner(): React.ReactElement {
  return (
    <section className="section" id="partner" style={{ paddingTop: 0 }}>
      <div className="container">
        <div className="partner">
          <div className="partner-content">
            <div className="partner-chips">
              <span className="partner-chip" style={{ "--c": "#00E5FF" } as React.CSSProperties}>
                <span className="pdot"></span>크리에이터
              </span>
              <span className="partner-chip" style={{ "--c": "#FF2D87" } as React.CSSProperties}>
                <span className="pdot"></span>호스트
              </span>
              <span className="partner-chip" style={{ "--c": "#7C3AED" } as React.CSSProperties}>
                <span className="pdot"></span>에이전트
              </span>
            </div>
            <h3>크리에이터 · 호스트 · 에이전트님을 찾고 있어요.</h3>
            <p>파트너십·협업·가입 관련 문의는 카카오톡 오픈채팅으로 바로 연결됩니다. 궁금한 점, 함께하고 싶은 아이디어 모두 환영입니다.</p>
          </div>
          <a className="btn lg btn-kakao" href="https://open.kakao.com/o/sbGTDIYh" target="_blank" rel="noopener noreferrer">
            <Icon name="kakao" size={18} color="#181600" />
            가입 문의하기
            <span className="arrow"><Icon name="arrow" size={16} color="#181600" /></span>
          </a>
        </div>
      </div>
    </section>
  );
}

// ======================== INVESTORS ========================
function Investors(): React.ReactElement {
  return (
    <section className="section" id="investors">
      <div className="container">
        <div className="section-eyebrow">
          <Icon name="spark" size={12} /> 투자자 정보 / INVESTORS
        </div>
        <h2 className="section-title">TikTok LIVE 크리에이터 이코노미의<br /><em>인프라</em>를 함께 만들어가요.</h2>
        <p className="section-lead">Tikke는 전 세계 수백만 명의 TikTok 방송자를 위한 올인원 컨트롤 룸입니다. 지금 Seed 라운드 파트너를 찾고 있습니다.</p>

        <div className="features-grid" style={{ marginBottom: 32 }}>
          <div className="feature md" style={{ "--c": "var(--cyan)" } as React.CSSProperties}>
            <div className="ic"><Icon name="users" size={20} /></div>
            <h3>시장 규모</h3>
            <p>TikTok MAU 15억. 2024 라이브 선물 수익 $3.8B (+32% YoY). 한국 TikTok 스트리머 180만+. TAM $2.4B.</p>
          </div>
          <div className="feature md" style={{ "--c": "var(--pink)" } as React.CSSProperties}>
            <div className="ic"><Icon name="gift" size={20} /></div>
            <h3>현재 진행 상황</h3>
            <p>v1.0.56 Windows 배포 완료. Phase 1–13 전 기능 구현. Cloudflare Workers + Pages 운영 중. GitHub Actions CI/CD 자동화.</p>
          </div>
          <div className="feature md" style={{ "--c": "var(--gold)" } as React.CSSProperties}>
            <div className="ic"><Icon name="broadcast" size={20} /></div>
            <h3>비즈니스 모델</h3>
            <p>Freemium SaaS. Pro ₩9,900/월 · Agency ₩29,900/월. 플러그인 마켓플레이스 (수수료 30%). MCN 엔터프라이즈 계약.</p>
          </div>
        </div>

        <div className="partner" style={{ flexDirection: "column", gap: 24, alignItems: "flex-start" }}>
          <div style={{ display: "flex", gap: 32, flexWrap: "wrap" }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, letterSpacing: "2px", textTransform: "uppercase", color: "var(--t-3)", marginBottom: 8 }}>Seed Round 목표</div>
              <div style={{ fontSize: 48, fontWeight: 900, lineHeight: 1, background: "linear-gradient(90deg, var(--cyan), var(--pink))", WebkitBackgroundClip: "text", WebkitTextFillColor: "transparent", backgroundClip: "text" }}>₩300M</div>
            </div>
            <div style={{ display: "flex", gap: 20, flexWrap: "wrap", alignItems: "center" }}>
              <div style={{ background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-clr)", borderRadius: 12, padding: "16px 20px" }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: "var(--cyan)" }}>40%</div>
                <div style={{ fontSize: 11, color: "var(--t-3)" }}>제품 & 엔지니어링</div>
              </div>
              <div style={{ background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-clr)", borderRadius: 12, padding: "16px 20px" }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: "var(--pink)" }}>35%</div>
                <div style={{ fontSize: 11, color: "var(--t-3)" }}>크리에이터 마케팅</div>
              </div>
              <div style={{ background: "rgba(255,255,255,0.03)", border: "1px solid var(--border-clr)", borderRadius: 12, padding: "16px 20px" }}>
                <div style={{ fontSize: 20, fontWeight: 800, color: "var(--gold)" }}>25%</div>
                <div style={{ fontSize: 11, color: "var(--t-3)" }}>운영 & 글로벌 확장</div>
              </div>
            </div>
          </div>
          <div style={{ fontSize: 13, color: "var(--t-3)", lineHeight: 1.7 }}>
            목표 런웨이 18개월 · Pro 플랜 론칭 · ARR <strong style={{ color: "var(--t-1)" }}>₩500M</strong> 달성
          </div>
          <div style={{ display: "flex", gap: 12, flexWrap: "wrap", alignItems: "center" }}>
            <a className="btn lg btn-primary" href="https://tikke.kr/pitch/" target="_blank" rel="noopener noreferrer">
              <Icon name="layout" size={16} /> Pitch Deck 보기
              <span className="arrow"><Icon name="arrow" size={16} color="#001318" /></span>
            </a>
            <a className="btn lg btn-ghost" href="https://tikke.kr/onepager/" target="_blank" rel="noopener noreferrer">
              <Icon name="download" size={14} /> One-Pager PDF
            </a>
            <a className="btn lg btn-kakao" href="https://open.kakao.com/me/choiwkyuwon" target="_blank" rel="noopener noreferrer">
              <Icon name="kakao" size={18} color="#181600" />
              카카오톡: choiwkyuwon
            </a>
          </div>
        </div>
      </div>
    </section>
  );
}

// ======================== FAQ ========================
const FAQ_ITEMS = [
  { q: "TikTok Live에서 정말 사용할 수 있나요?", a: "네. Tikke는 TikTok 라이브 인터페이스에 연결되도록 설계되었습니다. 계정 인증 한 번이면 라이브 세션을 자동으로 감지합니다." },
  { q: "모바일에서도 사용할 수 있나요?", a: "현재 Tikke는 Windows와 macOS 데스크탑 앱으로만 제공됩니다. 휴대폰으로 라이브 방송 중이라면, 같은 네트워크의 데스크탑이나 노트북에서 Tikke를 실행해 채팅·번역·통계를 함께 관리하는 방식을 권장합니다. 모바일 전용 앱은 현재 로드맵에 포함되어 있지 않습니다." },
  { q: "지금 사용 가능한가요? 가격 정책은 어떻게 되나요?", a: "지금은 베타 기간으로, 다운로드 후 바로 사용할 수 있습니다. 향후 정식 출시 시점에는 사용 규모와 기능에 따라 무료 / 유료 플랜이 함께 제공될 예정입니다." },
  { q: "별도 앱 설치가 필요한가요?", a: "네, Tikke 데스크탑 앱을 설치해야 합니다. 설치 후 TikTok 계정으로 한 번 로그인하면 그 다음부터는 자동 연결됩니다." },
  { q: "방송 중에 어떤 식으로 사용하나요?", a: "라이브를 켠 상태로 Tikke를 백그라운드에서 실행하세요. 채팅·선물·번역·통계가 별도 창으로 표시되고, 오버레이는 TikTok LIVE Studio에 링크 소스로 추가할 수 있습니다." },
  { q: "내 채팅 데이터는 어디에 저장되나요?", a: "기본적으로 로컬에만 저장됩니다. 클라우드 동기화는 옵션이며, 언제든 데이터를 내보내거나 영구 삭제할 수 있습니다." },
];

function FAQ(): React.ReactElement {
  const [open, setOpen] = useState(0);
  return (
    <section className="section" id="faq">
      <div className="container">
        <div className="section-eyebrow">
          <Icon name="spark" size={12} /> 자주 묻는 질문 / FAQ
        </div>
        <h2 className="section-title">궁금한 것, <em>먼저</em> 답해드릴게요.</h2>
        <p className="section-lead">여기서 답을 못 찾으셨다면 카카오톡 오픈채팅에서 함께 이야기해요.</p>
        <div className="faq-list">
          {FAQ_ITEMS.map((it, i) => (
            <div className={"faq-item" + (open === i ? " open" : "")} key={i}>
              <div className="faq-q" onClick={() => setOpen(open === i ? -1 : i)}>
                <span>{it.q}</span>
                <span className="icon-toggle"><Icon name="plus" size={16} /></span>
              </div>
              <div className="faq-a">{it.a}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}

// ======================== FOOTER ========================
function Footer(): React.ReactElement {
  return (
    <footer className="footer">
      <div className="container">
        <div className="footer-grid">
          <div className="footer-brand">
            <div className="brand">
              <div className="brand-mark"></div>
              <span className="brand-name">TIKKE</span>
            </div>
            <p>TikTok LIVE 스트리머를 위한 데스크탑 방송 툴킷. 채팅·선물·사운드·TTS·오버레이를 한 화면에서.</p>
          </div>
          <div className="footer-col">
            <h5>Product</h5>
            <a href="#features">기능</a>
            <a href="#preview">앱 미리보기</a>
            <a href="#download">다운로드</a>
            <a href="#">변경 사항</a>
          </div>
          <div className="footer-col">
            <h5>Resources</h5>
            <a href="#how">사용 방법</a>
            <a href="#faq">FAQ</a>
            <a href="#">문서</a>
            <a href="#">단축키</a>
          </div>
          <div className="footer-col">
            <h5>Community</h5>
            <a href="https://open.kakao.com/o/sbGTDIYh" target="_blank" rel="noopener noreferrer">카카오톡 오픈채팅</a>
            <a href="#">문의하기</a>
            <a href="#">피드백 보내기</a>
            <a href="#">공지사항</a>
          </div>
        </div>
        <div className="footer-bottom">
          <span>© 2026 Tikke. All rights reserved.</span>
          <div className="socials">
            <a href="https://open.kakao.com/o/sbGTDIYh" target="_blank" rel="noopener noreferrer" aria-label="KakaoTalk"><Icon name="kakao" size={14} /></a>
            <a href="#" aria-label="X"><Icon name="x" size={14} /></a>
          </div>
        </div>
      </div>
    </footer>
  );
}

// ======================== STICKY CTA ========================
function StickyCta(): React.ReactElement {
  return (
    <div className="sticky-cta" aria-hidden="false">
      <div className="brand-mark"></div>
      <div className="sticky-cta-left">
        <span className="sticky-name">TIKKE</span>
        <span className="sticky-tagline">지금 바로 다운로드</span>
      </div>
      <a className="btn sm btn-primary" href="https://api.tikke.kr/download">
        <Icon name="download" size={14} /> 다운로드
      </a>
    </div>
  );
}

// ======================== 인터랙션 (useEffect) ========================
function useInteractions(): void {
  useEffect(() => {
    const reduced = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;

    // OS detection
    const ua = (navigator.userAgent || "").toLowerCase();
    const platform = (navigator.platform || "").toLowerCase();
    const isMac = /mac/.test(platform) || /macintosh|mac os x/.test(ua);
    const isWin = /win/.test(platform) || /windows/.test(ua);
    if (isMac) document.documentElement.classList.add("os-mac");
    else if (isWin) document.documentElement.classList.add("os-win");
    else document.documentElement.classList.add("os-other");

    // Mark recommended platform
    const markRecommended = () => {
      const isMacDoc = document.documentElement.classList.contains("os-mac");
      document.querySelectorAll(".platform").forEach((el) => el.classList.remove("platform-recommended"));
      const platforms = document.querySelectorAll(".platform");
      const target = platforms[isMacDoc ? 0 : 1] as HTMLElement | undefined;
      if (target) target.classList.add("platform-recommended");
    };

    // Global cursor spotlight
    let rafId = 0;
    let lastX = 0, lastY = 0;
    const onMouseMove = (e: MouseEvent) => {
      lastX = e.clientX;
      lastY = e.clientY;
      if (rafId) return;
      rafId = requestAnimationFrame(() => {
        document.documentElement.style.setProperty("--cursor-x", lastX + "px");
        document.documentElement.style.setProperty("--cursor-y", lastY + "px");
        rafId = 0;
      });
    };
    if (!reduced) window.addEventListener("mousemove", onMouseMove, { passive: true });

    // Card tilt + shine
    const TILT_MAX = 10;
    const CARD_SEL = ".feature, .step, .platform, .partner, .panel, .live-card, .download, .preview-wrap, .faq-item";

    const onMove = (e: MouseEvent) => {
      const card = e.currentTarget as HTMLElement;
      const r = card.getBoundingClientRect();
      const x = e.clientX - r.left;
      const y = e.clientY - r.top;
      card.style.setProperty("--mx", ((x / r.width) * 100) + "%");
      card.style.setProperty("--my", ((y / r.height) * 100) + "%");
      card.style.setProperty("--rx", (((y / r.height) - 0.5) * -TILT_MAX * 2).toFixed(2) + "deg");
      card.style.setProperty("--ry", (((x / r.width) - 0.5) * TILT_MAX * 2).toFixed(2) + "deg");
      card.style.setProperty("--shine", "1");
    };
    const onLeave = (e: MouseEvent) => {
      const card = e.currentTarget as HTMLElement;
      card.style.setProperty("--rx", "0deg");
      card.style.setProperty("--ry", "0deg");
      card.style.setProperty("--shine", "0");
    };
    const attachCard = (el: Element) => {
      const h = el as HTMLElement;
      if (h.dataset.fx === "1") return;
      h.dataset.fx = "1";
      h.addEventListener("mousemove", onMove as EventListener, { passive: true });
      h.addEventListener("mouseleave", onLeave as EventListener, { passive: true });
    };

    // Scroll reveal
    const REVEAL_SEL = ".section-eyebrow, .section-title, .section-lead, .feature, .step, .platform, .partner, .faq-item, .hero h1, .hero-sub, .hero-actions, .hero-stats, .pill.live, .live-card, .preview-wrap, .video-card, .download-grid > *";

    const revealObs = ("IntersectionObserver" in window)
      ? new IntersectionObserver((entries) => {
          entries.forEach((ent) => {
            if (ent.isIntersecting) {
              ent.target.classList.add("is-visible");
              revealObs!.unobserve(ent.target);
            }
          });
        }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" })
      : null;

    const markReveal = (el: Element) => {
      const h = el as HTMLElement;
      if (h.dataset.rv === "1") return;
      h.dataset.rv = "1";
      el.classList.add("reveal");
      if (revealObs && !reduced) revealObs.observe(el);
      else el.classList.add("is-visible");
    };

    const scanAll = (root?: Element | Document) => {
      (root || document).querySelectorAll(CARD_SEL).forEach(attachCard);
      (root || document).querySelectorAll(REVEAL_SEL).forEach(markReveal);
    };

    // Sticky CTA
    const setupSticky = () => {
      const hero = document.querySelector(".hero");
      const bar = document.querySelector(".sticky-cta");
      if (!hero || !bar) return;
      new IntersectionObserver(([ent]) => {
        if (ent.isIntersecting) bar.classList.remove("visible");
        else bar.classList.add("visible");
      }, { threshold: 0, rootMargin: "-40% 0px 0px 0px" }).observe(hero);
    };

    scanAll();
    markRecommended();
    setupSticky();

    const mo = new MutationObserver((muts) => {
      for (const m of muts) {
        m.addedNodes.forEach((n) => {
          if (n.nodeType !== 1) return;
          const el = n as Element;
          if (el.matches?.(CARD_SEL)) attachCard(el);
          if (el.matches?.(REVEAL_SEL)) markReveal(el);
          if (el.querySelectorAll != null) scanAll(el);
        });
      }
    });
    mo.observe(document.body, { childList: true, subtree: true });

    return () => {
      window.removeEventListener("mousemove", onMouseMove);
      mo.disconnect();
    };
  }, []);
}

// ======================== 앱 루트 ========================
export function App(): React.ReactElement {
  const path = usePath();
  useInteractions();

  if (path === "/cutoffs") {
    return <LeagueCutoffs />;
  }

  if (path === "/ranking" || path === "/rankings") {
    return <LeagueRankings />;
  }

  if (path === "/voice-clone" || path === "/voice-clone/") {
    return <VoiceClone />;
  }

  if (path === "/auth/callback") {
    return <AuthCallback />;
  }

  return (
    <>
      <div className="ambient"><div className="v"></div></div>
      <div className="grain"></div>
      <div className="cursor-spotlight"></div>

      <Nav />
      <Hero />
      <Marquee />
      <DemoVideo />
      <Features />
      <AppPreview />
      <StepsSection />
      <Download />
      <Partner />
      <Investors />
      <FAQ />
      <Footer />
      <StickyCta />
    </>
  );
}
