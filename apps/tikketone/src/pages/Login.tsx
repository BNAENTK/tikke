// Tikketone 로그인 페이지 — Tikke 스타일
import React, { useState } from "react";

type TikketoneWindow = {
  tikketone?: {
    auth?: {
      signIn: () => Promise<{ user?: { id: string; email: string }; error?: string }>;
    };
  };
};

interface Props {
  onSignedIn: () => void;
}

export function Login({ onSignedIn }: Props): React.ReactElement {
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const supabaseConfigured =
    Boolean(import.meta.env.VITE_SUPABASE_URL) &&
    Boolean(import.meta.env.VITE_SUPABASE_ANON_KEY);

  async function handleSignIn(): Promise<void> {
    setPending(true);
    setError(null);
    try {
      const tt = (window as unknown as TikketoneWindow).tikketone;
      if (!tt?.auth?.signIn) {
        setError("Tikketone API를 찾을 수 없습니다. 앱을 재시작하세요.");
        return;
      }
      const result = await tt.auth.signIn();
      if (result.error) setError(result.error);
      else if (result.user) onSignedIn();
    } catch (err) {
      setError(err instanceof Error ? err.message : "알 수 없는 오류");
    } finally {
      setPending(false);
    }
  }

  return (
    <div
      style={{
        height: "100vh",
        display: "flex",
        flexDirection: "column",
        alignItems: "center",
        justifyContent: "center",
        background: "var(--bg)",
        position: "relative",
        overflow: "hidden",
      }}
    >
      {/* Ambient glow */}
      <div
        style={{
          position: "absolute",
          top: "30%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          width: 600,
          height: 600,
          borderRadius: "50%",
          background: "radial-gradient(circle, rgba(0,229,255,0.08) 0%, transparent 70%)",
          pointerEvents: "none",
        }}
      />
      <div
        style={{
          position: "absolute",
          top: "60%",
          left: "50%",
          transform: "translate(-50%, -50%)",
          width: 500,
          height: 500,
          borderRadius: "50%",
          background: "radial-gradient(circle, rgba(255,45,135,0.05) 0%, transparent 70%)",
          pointerEvents: "none",
        }}
      />

      <div
        style={{
          width: 380,
          background: "var(--surface)",
          border: "1px solid var(--border)",
          borderRadius: 16,
          padding: "40px 32px",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          zIndex: 1,
          animation: "fade-in 0.4s ease",
        }}
      >
        {/* Logo */}
        <DiamondLogo size={56} />
        <div
          style={{
            fontSize: 38,
            fontWeight: 800,
            letterSpacing: -1,
            marginTop: 12,
            background: "var(--brand-gradient)",
            WebkitBackgroundClip: "text",
            WebkitTextFillColor: "transparent",
            backgroundClip: "text",
          }}
        >
          Tikketone
        </div>
        <p style={{ color: "var(--text-muted)", fontSize: 13, marginBottom: 32, marginTop: 4 }}>
          보이스 클로닝 TTS 엔진
        </p>

        {!supabaseConfigured && (
          <div
            style={{
              width: "100%",
              background: "rgba(255,0,80,0.08)",
              border: "1px solid rgba(255,0,80,0.25)",
              borderRadius: 8,
              padding: "10px 14px",
              marginBottom: 20,
              fontSize: 12,
              color: "#FF6B8A",
              lineHeight: 1.5,
            }}
          >
            <strong>환경변수 미설정</strong>
            <br />
            <code style={codeStyle}>.env</code> 파일에{" "}
            <code style={codeStyle}>VITE_SUPABASE_URL</code>,{" "}
            <code style={codeStyle}>VITE_SUPABASE_ANON_KEY</code>를 설정하세요.
          </div>
        )}

        {error && (
          <div
            style={{
              width: "100%",
              background: "rgba(255,0,80,0.08)",
              border: "1px solid rgba(255,0,80,0.25)",
              borderRadius: 8,
              padding: "10px 14px",
              marginBottom: 20,
              fontSize: 12,
              color: "#FF6B8A",
            }}
          >
            {error}
          </div>
        )}

        <button
          onClick={() => void handleSignIn()}
          disabled={pending || !supabaseConfigured}
          style={{
            width: "100%",
            padding: "12px 20px",
            background: supabaseConfigured && !pending ? "var(--primary)" : "rgba(0,229,255,0.15)",
            color: supabaseConfigured && !pending ? "#000" : "rgba(0,229,255,0.4)",
            border: "none",
            borderRadius: 8,
            fontSize: 14,
            fontWeight: 700,
            cursor: supabaseConfigured && !pending ? "pointer" : "not-allowed",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            gap: 8,
            transition: "all 0.15s",
          }}
        >
          {pending ? "로그인 중..." : (<><GoogleIcon />Google로 로그인</>)}
        </button>

        <p
          style={{
            marginTop: 20,
            fontSize: 11,
            color: "var(--text-muted)",
            textAlign: "center",
            lineHeight: 1.6,
          }}
        >
          tikke.kr과 동일한 Google 계정을 사용하세요.<br />
          클로닝한 보이스가 자동 동기화됩니다.
        </p>
      </div>
    </div>
  );
}

const codeStyle: React.CSSProperties = {
  fontSize: 11,
  background: "rgba(0,0,0,0.3)",
  padding: "2px 4px",
  borderRadius: 3,
};

function DiamondLogo({ size = 48 }: { size?: number }): React.ReactElement {
  return (
    <svg width={size} height={size} viewBox="0 0 56 56">
      <defs>
        <linearGradient id="dg" x1="0" y1="0" x2="56" y2="56" gradientUnits="userSpaceOnUse">
          <stop offset="0" stopColor="#00E5FF" />
          <stop offset="0.5" stopColor="#7C3AED" />
          <stop offset="1" stopColor="#FF2D87" />
        </linearGradient>
      </defs>
      <path d="M28 4 L52 28 L28 52 L4 28 Z" fill="url(#dg)" />
    </svg>
  );
}

function GoogleIcon(): React.ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
      <path d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z" fill="#4285F4"/>
      <path d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" fill="#34A853"/>
      <path d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z" fill="#FBBC05"/>
      <path d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" fill="#EA4335"/>
    </svg>
  );
}
