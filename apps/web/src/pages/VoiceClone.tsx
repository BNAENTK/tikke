// 보이스 클로닝 페이지 — tikke.kr/voice-clone
import React, { useEffect, useRef, useState } from "react";

const WORKER = "https://api.tikke.kr";
const SB_URL = "https://ihdubmvdpggiecnmhpsu.supabase.co";
const SB_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc";

interface Voice {
  id: string;
  name: string;
  engine: string;
  status: "pending" | "processing" | "ready" | "error";
  created_at: string;
  size_bytes: number;
  error_message?: string;
}

function useGoogleUser() {
  const [userId, setUserId] = useState<string | null>(() => localStorage.getItem("tt_user_id"));
  const [email, setEmail] = useState<string | null>(() => localStorage.getItem("tt_user_email"));

  async function signIn() {
    const { createClient } = await import("@supabase/supabase-js");
    const supabase = createClient(SB_URL, SB_KEY);
    const { error } = await supabase.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo: `${window.location.origin}/voice-clone` },
    });
    if (error) alert(error.message);
  }

  // Tikketone 앱에서 access_token을 URL fragment로 전달한 경우 자동 로그인
  useEffect(() => {
    const hash = window.location.hash.slice(1);
    if (!hash) return;
    const params = new URLSearchParams(hash);
    const accessToken = params.get("access_token");
    const userId = params.get("user_id");
    const userEmail = params.get("email");
    if (accessToken && userId) {
      localStorage.setItem("tt_user_id", userId);
      localStorage.setItem("tt_user_email", userEmail ?? "");
      setUserId(userId);
      setEmail(userEmail);
      // URL hash 제거
      history.replaceState(null, "", window.location.pathname);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        const { createClient } = await import("@supabase/supabase-js");
        const supabase = createClient(SB_URL, SB_KEY);
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.user) {
          setUserId(session.user.id);
          setEmail(session.user.email ?? null);
          localStorage.setItem("tt_user_id", session.user.id);
          localStorage.setItem("tt_user_email", session.user.email ?? "");
        }
      } catch {}
    })();
  }, []);

  return { userId, email, signIn };
}

export function VoiceClone(): React.ReactElement {
  const { userId, email, signIn } = useGoogleUser();
  const [voices, setVoices] = useState<Voice[]>([]);
  const [uploading, setUploading] = useState(false);
  const [voiceName, setVoiceName] = useState("");
  const [engine, setEngine] = useState<"qwen3" | "fish">("qwen3");
  const [audioFile, setAudioFile] = useState<File | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (userId) loadVoices();
    const id = setInterval(() => { if (userId) loadVoices(); }, 5000);
    return () => clearInterval(id);
  }, [userId]);

  async function loadVoices() {
    if (!userId) return;
    try {
      const res = await fetch(`${WORKER}/voices/list?user_id=${encodeURIComponent(userId)}`);
      if (res.ok) setVoices(await res.json() as Voice[]);
    } catch {}
  }

  async function handleUpload() {
    if (!audioFile || !voiceName.trim() || !userId) return;
    setUploading(true);
    setError(null);
    setSuccess(null);

    try {
      // 1. DB 레코드 생성
      const createRes = await fetch(`${WORKER}/voices/create`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ user_id: userId, name: voiceName.trim(), engine }),
      });
      if (!createRes.ok) throw new Error("보이스 레코드 생성 실패");
      const voice = await createRes.json() as Voice;

      // 2. 업로드 URL 요청
      const urlRes = await fetch(`${WORKER}/voices/upload-url`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ voice_id: voice.id, user_id: userId, filename: audioFile.name }),
      });
      if (!urlRes.ok) throw new Error("업로드 URL 생성 실패");
      const { uploadUrl } = await urlRes.json() as { uploadUrl: string };

      // 3. 오디오 업로드
      const uploadRes = await fetch(uploadUrl, {
        method: "PUT",
        headers: { "Content-Type": audioFile.type || "audio/wav" },
        body: audioFile,
      });
      if (!uploadRes.ok) throw new Error("오디오 업로드 실패");

      // 4. DB 상태 업데이트 (audio_r2_key 저장)
      await fetch(`${WORKER}/voices/status`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: voice.id,
          status: "pending",
          audio_r2_key: `${userId}/${voice.id}/audio.wav`,
        }),
      });

      setSuccess(`"${voiceName}" 업로드 완료. Tikketone 앱에서 처리 후 사용 가능합니다.`);
      setVoiceName("");
      setAudioFile(null);
      if (fileRef.current) fileRef.current.value = "";
      await loadVoices();
    } catch (err) {
      setError(String(err));
    }
    setUploading(false);
  }

  async function handleDelete(voiceId: string) {
    if (!confirm("이 보이스를 삭제할까요?")) return;
    await fetch(`${WORKER}/voices/${voiceId}`, { method: "DELETE" });
    await loadVoices();
  }

  const s: Record<string, React.CSSProperties> = {
    page: { minHeight: "100vh", background: "#0a0a14", color: "#f1f0f8", fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', 'Noto Sans KR', sans-serif", padding: "0 0 80px" },
    header: { padding: "32px 24px 24px", borderBottom: "1px solid rgba(255,255,255,0.08)" },
    logo: { display: "flex", alignItems: "center", gap: 10, marginBottom: 24 },
    logoIcon: { width: 32, height: 32, borderRadius: 8, background: "linear-gradient(135deg,#a855f7,#ec4899)", display: "flex", alignItems: "center", justifyContent: "center", fontWeight: 900, fontSize: 16, color: "#fff" },
    logoText: { fontWeight: 800, fontSize: 20, letterSpacing: "-0.5px" },
    container: { maxWidth: 720, margin: "0 auto", padding: "0 24px" },
    card: { background: "#13131f", border: "1px solid rgba(255,255,255,0.08)", borderRadius: 16, padding: 24, marginTop: 24 },
    label: { fontSize: 12, fontWeight: 600, color: "rgba(241,240,248,0.55)", marginBottom: 6, display: "block" },
    input: { width: "100%", padding: "10px 14px", borderRadius: 10, background: "#1a1a2e", border: "1px solid rgba(255,255,255,0.1)", color: "#f1f0f8", fontSize: 14, outline: "none", boxSizing: "border-box" as const },
    btn: { padding: "11px 24px", borderRadius: 10, background: "linear-gradient(135deg,#a855f7,#ec4899)", color: "#fff", fontSize: 14, fontWeight: 700, border: "none", cursor: "pointer" },
  };

  function badgeStyle(status: string): React.CSSProperties {
    return {
      display: "inline-flex", alignItems: "center", gap: 4,
      padding: "3px 10px", borderRadius: 20, fontSize: 11, fontWeight: 600,
      background: status === "ready" ? "rgba(52,211,153,0.15)"
        : status === "pending" ? "rgba(251,191,36,0.12)"
        : status === "processing" ? "rgba(168,85,247,0.15)"
        : "rgba(248,113,113,0.12)",
      color: status === "ready" ? "#34d399"
        : status === "pending" ? "#fbbf24"
        : status === "processing" ? "#a855f7"
        : "#f87171",
    };
  }


  if (!userId) {
    return (
      <div style={s.page}>
        <div style={s.header}>
          <div style={s.logo}>
            <div style={s.logoIcon}>T</div>
            <span style={s.logoText}>Tikketone</span>
          </div>
        </div>
        <div style={{ ...s.container, textAlign: "center", paddingTop: 80 }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>🎙</div>
          <h1 style={{ fontSize: 24, fontWeight: 700, marginBottom: 8 }}>보이스 클로닝</h1>
          <p style={{ color: "rgba(241,240,248,0.55)", marginBottom: 32, lineHeight: 1.6 }}>
            내 목소리를 AI로 클로닝하고<br />Tikketone 앱에서 TTS로 사용하세요
          </p>
          <button style={s.btn} onClick={signIn}>
            Google로 로그인
          </button>
        </div>
      </div>
    );
  }

  return (
    <div style={s.page}>
      <div style={s.header}>
        <div style={s.logo}>
          <div style={s.logoIcon}>T</div>
          <span style={s.logoText}>Tikketone</span>
          <span style={{ marginLeft: "auto", fontSize: 12, color: "rgba(241,240,248,0.4)" }}>{email}</span>
        </div>
      </div>

      <div style={s.container}>
        {/* 업로드 카드 */}
        <div style={s.card}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 4 }}>새 보이스 클로닝</h2>
          <p style={{ fontSize: 12, color: "rgba(241,240,248,0.45)", marginBottom: 20, lineHeight: 1.5 }}>
            10~30초 분량의 음성을 업로드하세요. Tikketone 앱에서 자동으로 처리됩니다.
          </p>

          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>보이스 이름</label>
            <input
              style={s.input}
              placeholder="예: 내 목소리, 방송용 TTS"
              value={voiceName}
              onChange={(e) => setVoiceName(e.target.value)}
            />
          </div>

          <div style={{ marginBottom: 14 }}>
            <label style={s.label}>엔진</label>
            <div style={{ display: "flex", gap: 8 }}>
              {(["qwen3", "fish"] as const).map((e) => (
                <button
                  key={e}
                  onClick={() => setEngine(e)}
                  style={{
                    padding: "7px 16px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer",
                    border: `1px solid ${engine === e ? "rgba(168,85,247,0.4)" : "rgba(255,255,255,0.1)"}`,
                    background: engine === e ? "rgba(168,85,247,0.15)" : "transparent",
                    color: engine === e ? "#a855f7" : "rgba(241,240,248,0.55)",
                  }}
                >
                  {e === "qwen3" ? "Qwen3-TTS" : "Fish Speech"}
                </button>
              ))}
            </div>
          </div>

          <div style={{ marginBottom: 20 }}>
            <label style={s.label}>참조 오디오 (WAV / MP3, 최대 50MB)</label>
            <input
              ref={fileRef}
              type="file"
              accept="audio/*"
              style={{ ...s.input, padding: "8px 14px" }}
              onChange={(e) => setAudioFile(e.target.files?.[0] ?? null)}
            />
            {audioFile && (
              <div style={{ fontSize: 11, color: "rgba(241,240,248,0.4)", marginTop: 6 }}>
                {audioFile.name} ({(audioFile.size / 1024 / 1024).toFixed(1)} MB)
              </div>
            )}
          </div>

          <button
            style={{ ...s.btn, opacity: (!audioFile || !voiceName.trim() || uploading) ? 0.5 : 1 }}
            disabled={!audioFile || !voiceName.trim() || uploading}
            onClick={handleUpload}
          >
            {uploading ? "업로드 중..." : "업로드 및 클로닝 시작"}
          </button>

          {error && <div style={{ marginTop: 12, fontSize: 12, color: "#f87171", padding: "8px 12px", background: "rgba(248,113,113,0.08)", borderRadius: 8 }}>{error}</div>}
          {success && <div style={{ marginTop: 12, fontSize: 12, color: "#34d399", padding: "8px 12px", background: "rgba(52,211,153,0.08)", borderRadius: 8 }}>{success}</div>}
        </div>

        {/* 안내 카드 */}
        <div style={{ ...s.card, background: "rgba(168,85,247,0.05)", border: "1px solid rgba(168,85,247,0.15)" }}>
          <h3 style={{ fontSize: 13, fontWeight: 700, marginBottom: 8, color: "#a855f7" }}>📌 사용 방법</h3>
          <ol style={{ fontSize: 12, color: "rgba(241,240,248,0.6)", lineHeight: 1.8, paddingLeft: 16 }}>
            <li>위에서 음성 파일 업로드</li>
            <li>Tikketone 앱 실행 → 설정에서 같은 Google 계정으로 로그인</li>
            <li>Tikketone이 자동으로 클로닝 처리 (RTX GPU 필요)</li>
            <li>완료 후 보이스 라이브러리에서 선택</li>
            <li>Tikke 앱 TTS 설정에서 Tikketone 선택</li>
          </ol>
        </div>

        {/* 내 보이스 목록 */}
        {voices.length > 0 && (
          <div style={s.card}>
            <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>내 보이스 ({voices.length})</h2>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {voices.map((v) => (
                <div key={v.id} style={{
                  display: "flex", alignItems: "center", gap: 12,
                  padding: "12px 14px",
                  background: "#1a1a2e",
                  borderRadius: 10,
                  border: "1px solid rgba(255,255,255,0.06)",
                }}>
                  <div style={{ fontSize: 22 }}>🎤</div>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 3 }}>{v.name}</div>
                    <div style={{ fontSize: 11, color: "rgba(241,240,248,0.4)" }}>
                      {v.engine === "qwen3" ? "Qwen3-TTS" : "Fish Speech"} · {new Date(v.created_at).toLocaleDateString("ko-KR")}
                    </div>
                    {v.status === "error" && v.error_message && (
                      <div style={{ fontSize: 11, color: "#f87171", marginTop: 2 }}>{v.error_message}</div>
                    )}
                  </div>
                  <div style={badgeStyle(v.status)}>
                    {v.status === "ready" ? "✓ 준비됨"
                      : v.status === "pending" ? "⏳ 대기"
                      : v.status === "processing" ? "🔄 처리 중"
                      : "✕ 오류"}
                  </div>
                  <button
                    onClick={() => handleDelete(v.id)}
                    style={{ padding: "5px 10px", borderRadius: 7, border: "none", background: "rgba(248,113,113,0.1)", color: "#f87171", fontSize: 11, cursor: "pointer" }}
                  >
                    삭제
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
