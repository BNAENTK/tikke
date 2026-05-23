// 참조 음성 — Supertone 스타일 다중 대사 녹음 (캐릭터 이름 + 대사별 개별 녹음 + 합산 저장)
import React, { useRef, useState } from "react";
import { tt } from "../lib/tt";
import { blobToWav, concatenateWavBuffers } from "../lib/wav";

const SCRIPTS = [
  "안녕하세요, 저는 지금 목소리를 등록하고 있습니다.",
  "오늘 날씨가 정말 맑고 화창하네요.",
  "라이브 방송 중에 시청자 여러분 감사합니다.",
  "파란 하늘 아래 바람이 살며시 불어옵니다.",
  "커피 한 잔과 함께 즐거운 하루 보내세요.",
  "여러분의 응원 덕분에 힘이 납니다, 고맙습니다.",
  "천천히 또렷하게 읽으면 품질이 더 좋아집니다.",
  "서울의 봄은 벚꽃과 함께 찾아옵니다.",
];

const RECORD_SECS = 8;
const MIN_REQUIRED = 3;
const CIRC = 2 * Math.PI * 14;

interface Props {
  onSaved: () => void;
}

export function RefAudioPanel({ onSaved }: Props): React.ReactElement {
  const [charName, setCharName] = useState("내 목소리");
  const [recordings, setRecordings] = useState<(Uint8Array | null)[]>(Array(SCRIPTS.length).fill(null));
  const [previewUrls, setPreviewUrls] = useState<(string | null)[]>(Array(SCRIPTS.length).fill(null));
  const [activeIdx, setActiveIdx] = useState<number | null>(null);
  const [countdown, setCountdown] = useState(RECORD_SECS);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const mediaRecRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const activeIdxRef = useRef<number | null>(null);
  activeIdxRef.current = activeIdx;

  const doneCount = recordings.filter(Boolean).length;
  const canSave = doneCount >= MIN_REQUIRED && charName.trim().length > 0;

  function clearTimer(): void {
    if (timerRef.current) {
      clearInterval(timerRef.current);
      timerRef.current = null;
    }
  }

  function stopCurrentRecording(): void {
    clearTimer();
    if (mediaRecRef.current && mediaRecRef.current.state !== "inactive") {
      mediaRecRef.current.stop();
    }
    setActiveIdx(null);
    setCountdown(RECORD_SECS);
  }

  async function startRecording(idx: number): Promise<void> {
    // 이미 녹음 중이면 중지 후 같은 슬롯이면 탈출
    if (activeIdx !== null) {
      stopCurrentRecording();
      if (activeIdx === idx) return;
      // 다른 슬롯 → 약간 대기 후 새 녹음 시작
      await new Promise((r) => setTimeout(r, 150));
    }

    setError(null);

    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (err) {
      setError(`마이크 접근 실패: ${String(err)}`);
      return;
    }

    const rec = new MediaRecorder(stream);
    chunksRef.current = [];
    rec.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };

    rec.onstop = async () => {
      stream.getTracks().forEach((t) => t.stop());
      const blob = new Blob(chunksRef.current, { type: rec.mimeType || "audio/webm" });
      try {
        const wav = await blobToWav(blob);
        // 기존 previewUrl 해제
        setPreviewUrls((prev) => {
          if (prev[idx]) URL.revokeObjectURL(prev[idx]!);
          return prev;
        });
        const url = URL.createObjectURL(new Blob([wav.buffer as ArrayBuffer], { type: "audio/wav" }));
        setRecordings((prev) => {
          const next = [...prev];
          next[idx] = wav;
          return next;
        });
        setPreviewUrls((prev) => {
          const next = [...prev];
          next[idx] = url;
          return next;
        });
      } catch (err) {
        setError(`녹음 인코딩 실패: ${String(err)}`);
      }
    };

    rec.start();
    mediaRecRef.current = rec;
    setActiveIdx(idx);
    setCountdown(RECORD_SECS);

    let remaining = RECORD_SECS;
    timerRef.current = setInterval(() => {
      remaining -= 1;
      setCountdown(remaining);
      if (remaining <= 0) {
        stopCurrentRecording();
      }
    }, 1000);
  }

  async function handleSave(): Promise<void> {
    if (!canSave) return;
    setBusy(true);
    setError(null);

    const validBuffers = recordings.filter((r): r is Uint8Array => r !== null);
    const combined = concatenateWavBuffers(validBuffers);

    const res = await tt()?.voice.addFromBuffer(combined, charName.trim(), "", "wav");
    if (res?.ok) {
      // 상태 초기화
      previewUrls.forEach((u) => { if (u) URL.revokeObjectURL(u); });
      setRecordings(Array(SCRIPTS.length).fill(null));
      setPreviewUrls(Array(SCRIPTS.length).fill(null));
      setCharName("내 목소리");
      onSaved();
    } else {
      setError(res?.error ?? "저장 실패");
    }
    setBusy(false);
  }

  const progressPct = (doneCount / SCRIPTS.length) * 100;
  const countdownProgress = countdown / RECORD_SECS;

  return (
    <div className="tt-card">
      <div className="tt-section-title">1 · 캐릭터 목소리 등록</div>

      {/* 캐릭터 이름 */}
      <div style={{ marginBottom: 16 }}>
        <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 6 }}>
          캐릭터 이름
        </label>
        <input
          className="tt-input"
          value={charName}
          onChange={(e) => setCharName(e.target.value)}
          placeholder="예: 내 목소리, 방송 캐릭터"
          style={{ fontSize: 14 }}
        />
      </div>

      {/* 진행도 */}
      <div style={{ marginBottom: 14 }}>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 6 }}>
          <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
            녹음 진행도
          </span>
          <span style={{ fontSize: 11, fontWeight: 700, color: doneCount >= MIN_REQUIRED ? "var(--primary)" : "var(--text-muted)" }}>
            {doneCount} / {SCRIPTS.length}
            {doneCount >= MIN_REQUIRED && " ✓ 저장 가능"}
          </span>
        </div>
        <div style={{ height: 4, background: "var(--border)", borderRadius: 2, overflow: "hidden" }}>
          <div
            style={{
              height: "100%",
              width: `${progressPct}%`,
              background: doneCount >= MIN_REQUIRED ? "var(--primary)" : "var(--text-dim)",
              borderRadius: 2,
              transition: "width 0.3s ease",
            }}
          />
        </div>
        <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 4 }}>
          최소 {MIN_REQUIRED}개 이상 녹음 후 저장 가능합니다.
        </div>
      </div>

      {/* 대사 목록 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 16 }}>
        {SCRIPTS.map((script, idx) => {
          const isActive = activeIdx === idx;
          const isDone = recordings[idx] !== null;
          const previewUrl = previewUrls[idx];

          return (
            <div
              key={idx}
              style={{
                padding: "12px 14px",
                background: isActive ? "rgba(0,229,255,0.06)" : isDone ? "rgba(52,211,153,0.04)" : "var(--surface-2)",
                border: `1px solid ${isActive ? "var(--primary)" : isDone ? "rgba(52,211,153,0.35)" : "var(--border)"}`,
                borderRadius: 10,
                boxShadow: isActive ? "0 0 0 1px var(--primary), 0 0 16px rgba(0,229,255,0.06)" : "none",
                transition: "border-color 0.2s, background 0.2s, box-shadow 0.2s",
              }}
            >
              <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
                {/* 번호 */}
                <div
                  style={{
                    minWidth: 22, height: 22, borderRadius: "50%",
                    background: isDone ? "rgba(52,211,153,0.2)" : isActive ? "rgba(0,229,255,0.15)" : "var(--surface-3)",
                    border: `1px solid ${isDone ? "rgba(52,211,153,0.5)" : isActive ? "var(--primary)" : "var(--border)"}`,
                    display: "flex", alignItems: "center", justifyContent: "center",
                    fontSize: 10, fontWeight: 700,
                    color: isDone ? "#34d399" : isActive ? "var(--primary)" : "var(--text-dim)",
                    flexShrink: 0, marginTop: 1,
                  }}
                >
                  {isDone ? "✓" : idx + 1}
                </div>

                {/* 대사 텍스트 */}
                <div style={{ flex: 1, fontSize: 13, lineHeight: 1.6, color: isActive ? "var(--text)" : isDone ? "var(--text-muted)" : "var(--text-dim)" }}>
                  {script}

                  {/* 카운트다운 (녹음 중에만) */}
                  {isActive && (
                    <div style={{ display: "flex", alignItems: "center", gap: 8, marginTop: 8 }}>
                      <div style={{ position: "relative", width: 32, height: 32, flexShrink: 0, display: "flex", alignItems: "center", justifyContent: "center" }}>
                        <svg width="32" height="32" style={{ position: "absolute", transform: "rotate(-90deg)" }}>
                          <circle cx="16" cy="16" r="14" fill="none" stroke="var(--border)" strokeWidth="2" />
                          <circle
                            cx="16" cy="16" r="14" fill="none"
                            stroke="var(--primary)" strokeWidth="2"
                            strokeLinecap="round"
                            strokeDasharray={CIRC}
                            strokeDashoffset={CIRC * countdownProgress}
                            style={{ transition: "stroke-dashoffset 0.9s linear" }}
                          />
                        </svg>
                        <span style={{ fontSize: 11, fontWeight: 700, color: "var(--primary)", zIndex: 1 }}>{countdown}</span>
                      </div>
                      <div style={{ display: "flex", gap: 3 }}>
                        {[0, 1, 2].map((i) => (
                          <span
                            key={i}
                            style={{
                              display: "inline-block", width: 3, height: 12, borderRadius: 2,
                              background: "var(--primary)",
                              animation: `wave-pulse ${0.8 + i * 0.15}s ease-in-out infinite ${i * 0.1}s`,
                            }}
                          />
                        ))}
                      </div>
                      <span style={{ fontSize: 11, color: "var(--text-muted)" }}>녹음 중…</span>
                    </div>
                  )}
                </div>

                {/* 버튼 그룹 */}
                <div style={{ display: "flex", gap: 6, alignItems: "center", flexShrink: 0 }}>
                  {/* 미리듣기 */}
                  {previewUrl && !isActive && (
                    <audio
                      src={previewUrl}
                      style={{ display: "none" }}
                      id={`preview-${idx}`}
                    />
                  )}
                  {previewUrl && !isActive && (
                    <button
                      title="미리듣기"
                      onClick={() => {
                        const el = document.getElementById(`preview-${idx}`) as HTMLAudioElement | null;
                        if (el) { el.currentTime = 0; void el.play(); }
                      }}
                      style={{
                        width: 28, height: 28, borderRadius: 6,
                        background: "var(--surface-3)", border: "1px solid var(--border)",
                        color: "var(--text-muted)", fontSize: 12,
                        display: "flex", alignItems: "center", justifyContent: "center",
                        cursor: "pointer",
                      }}
                    >
                      ▶
                    </button>
                  )}

                  {/* 녹음/중지 버튼 */}
                  <button
                    onClick={() => {
                      if (isActive) { stopCurrentRecording(); }
                      else { void startRecording(idx); }
                    }}
                    disabled={activeIdx !== null && !isActive}
                    title={isActive ? "녹음 중지" : isDone ? "다시 녹음" : "녹음 시작"}
                    style={{
                      width: 28, height: 28, borderRadius: 6,
                      background: isActive ? "rgba(248,113,113,0.15)" : isDone ? "rgba(52,211,153,0.1)" : "var(--surface-3)",
                      border: `1px solid ${isActive ? "rgba(248,113,113,0.5)" : isDone ? "rgba(52,211,153,0.35)" : "var(--border)"}`,
                      color: isActive ? "#f87171" : isDone ? "#34d399" : "var(--text-muted)",
                      fontSize: 12,
                      display: "flex", alignItems: "center", justifyContent: "center",
                      cursor: activeIdx !== null && !isActive ? "not-allowed" : "pointer",
                      opacity: activeIdx !== null && !isActive ? 0.35 : 1,
                      transition: "opacity 0.2s",
                    }}
                  >
                    {isActive ? "⏹" : isDone ? "🔄" : "🎤"}
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {/* 저장 버튼 */}
      <button
        className="tt-btn-primary"
        style={{ width: "100%", opacity: canSave ? 1 : 0.4, cursor: canSave ? "pointer" : "not-allowed" }}
        onClick={() => void handleSave()}
        disabled={!canSave || busy}
      >
        {busy
          ? "저장 중…"
          : canSave
          ? `라이브러리에 저장 (${doneCount}개 녹음)`
          : `최소 ${MIN_REQUIRED}개 녹음 필요 (현재 ${doneCount}개)`}
      </button>

      {error && (
        <div
          style={{
            marginTop: 10, padding: "8px 12px",
            background: "rgba(248,113,113,0.08)",
            border: "1px solid rgba(248,113,113,0.3)",
            borderRadius: 8, fontSize: 12, color: "var(--error)",
          }}
        >
          {error}
        </div>
      )}
    </div>
  );
}
