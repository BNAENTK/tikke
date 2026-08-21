// 유튜브 음원 추출 — URL 입력 → yt-dlp 로컬 변환 → mp3 저장 + 슬라이더 편집기로 구간 잘라내기
import React, { useEffect, useRef, useState } from "react";
import { useYtMp3Store, ytShowInFolder, type YtDoneItem } from "../stores/ytmp3Store";

function soundUrl(filePath: string): string {
  return `tikke-sound://x/${filePath.replace(/\\/g, "/").split("/").map(encodeURIComponent).join("/")}`;
}

function fmtSec(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m}:${s < 10 ? "0" : ""}${s.toFixed(1)}`;
}

export function YtMp3(): React.ReactElement {
  const { installed, installing, url, extracting, progress, log, error, results, editing,
    setUrl, setError, setEditing, init, install, extract, cancelExtract } = useYtMp3Store();
  const logRef = useRef<HTMLDivElement>(null);

  useEffect(() => { init(); }, [init]);

  useEffect(() => {
    if (logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [log]);

  const inputStyle: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "10px 12px", color: "var(--text)", fontSize: 13, outline: "none" };

  return (
    <div style={{ display: "flex", flexDirection: "column", flex: 1, minHeight: 0 }}>
      <div style={{ padding: "20px 24px 12px", flexShrink: 0 }}>
        <h2 style={{ fontSize: 16, fontWeight: 800, margin: 0 }}>유튜브 음원 추출</h2>
        <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>
          유튜브 링크를 붙여넣으면 mp3로 변환해 다운로드 폴더에 저장합니다. 저작권을 준수해 사용하세요.
        </div>
      </div>

      <div style={{ padding: "0 24px 24px", overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 12 }}>
        {/* 구성요소 설치 */}
        {installed === false && (
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "16px 18px" }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>필수 구성요소 다운로드</div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 10 }}>
              음원 추출에 필요한 필수 구성요소(~110MB)를 다운로드합니다. 최초 1회만 필요합니다.
            </div>
            <button onClick={() => void install()} disabled={installing} style={{
              padding: "9px 18px", fontSize: 13, fontWeight: 700, borderRadius: 7, cursor: installing ? "wait" : "pointer",
              background: "var(--primary)", color: "#000", border: "none", opacity: installing ? 0.6 : 1,
            }}>{installing ? "다운로드 중..." : "⬇ 필수 구성요소 다운로드"}</button>
          </div>
        )}

        {/* 구성요소가 있어도 손상됐을 수 있다 — 사용자가 직접 다시 받을 길을 남긴다.
            예전엔 설치됨으로 보이면 버튼이 아예 사라져, 추출만 계속 실패하는 상태에서 손쓸 수가 없었다. */}
        {installed === true && (
          <div style={{ display: "flex", justifyContent: "flex-end" }}>
            <button onClick={() => void install(true)} disabled={installing} style={{
              padding: "4px 10px", fontSize: 11, fontWeight: 600, borderRadius: 5,
              cursor: installing ? "wait" : "pointer", background: "transparent",
              border: "1px solid var(--border)", color: "var(--text-muted)",
            }}>{installing ? "다시 받는 중..." : "구성요소 다시 설치"}</button>
          </div>
        )}

        {/* URL 입력 + 추출 */}
        {installed === true && (
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "16px 18px", display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                value={url}
                onChange={(e) => setUrl(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void extract(); }}
                placeholder="https://www.youtube.com/watch?v=..."
                disabled={extracting}
                style={{ ...inputStyle, flex: 1, fontFamily: "monospace", fontSize: 12 }}
              />
              {!extracting ? (
                <button onClick={() => void extract()} disabled={!url.trim()} style={{
                  padding: "9px 20px", fontSize: 13, fontWeight: 800, borderRadius: 7, cursor: url.trim() ? "pointer" : "not-allowed",
                  background: url.trim() ? "var(--primary)" : "var(--surface-2)", color: url.trim() ? "#000" : "var(--text-dim)", border: "none", whiteSpace: "nowrap",
                }}>🎧 MP3 추출</button>
              ) : (
                <button onClick={cancelExtract} style={{
                  padding: "9px 20px", fontSize: 13, fontWeight: 700, borderRadius: 7, cursor: "pointer",
                  background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)", color: "var(--secondary)", whiteSpace: "nowrap",
                }}>✕ 취소</button>
              )}
            </div>

            {extracting && (
              <div>
                <div style={{ height: 6, background: "var(--surface-2)", borderRadius: 3, overflow: "hidden" }}>
                  <div style={{ height: "100%", width: `${progress}%`, background: "var(--primary)", borderRadius: 3, transition: "width 0.2s linear" }} />
                </div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>{progress.toFixed(0)}% — 다운로드 후 mp3 변환까지 잠시 걸립니다</div>
              </div>
            )}
          </div>
        )}

        {/* 에러 */}
        {error && (
          <div style={{ background: "rgba(255,0,80,0.06)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 8, padding: "10px 14px", fontSize: 12, color: "var(--secondary)" }}>
            {error}
          </div>
        )}

        {/* 잘라내기 편집기 */}
        {editing && <TrimEditor item={editing} />}

        {/* 결과 목록 */}
        {results.length > 0 && (
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "12px 14px", display: "flex", flexDirection: "column", gap: 6 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "var(--text-muted)" }}>완료된 파일</div>
            {results.map((r) => (
              <div key={r.filePath} style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 12, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={r.name}>🎵 {r.name}</span>
                <button onClick={() => setEditing(r)} style={{
                  padding: "4px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", whiteSpace: "nowrap",
                  background: editing?.filePath === r.filePath ? "rgba(251,191,36,0.15)" : "rgba(251,191,36,0.08)",
                  border: "1px solid rgba(251,191,36,0.3)", color: "#FBBF24",
                }}>✂ 잘라내기</button>
                <button onClick={() => ytShowInFolder(r.filePath)} style={{
                  padding: "4px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", whiteSpace: "nowrap",
                  background: "rgba(0,242,234,0.08)", border: "1px solid rgba(0,242,234,0.25)", color: "var(--primary)",
                }}>📂 폴더 열기</button>
              </div>
            ))}
          </div>
        )}

        {/* 로그 */}
        {(installing || extracting || log) && (
          <div ref={logRef} style={{
            background: "rgba(0,0,0,0.35)", border: "1px solid var(--border)", borderRadius: 8,
            padding: "10px 12px", fontSize: 10, fontFamily: "monospace", color: "var(--text-dim)",
            whiteSpace: "pre-wrap", wordBreak: "break-all", maxHeight: 160, overflowY: "auto",
          }}>{log || "..."}</div>
        )}
      </div>
    </div>
  );
}

// ── 구간 잘라내기 편집기 — 재생 슬라이더 + 시작/끝 핸들 드래그 ────────────────
function TrimEditor({ item }: { item: YtDoneItem }): React.ReactElement {
  const { setEditing, setError, trim } = useYtMp3Store();
  const audioRef = useRef<HTMLAudioElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [duration, setDuration] = useState(0);
  const [current, setCurrent] = useState(0);
  const [selStart, setSelStart] = useState(0);
  const [selEnd, setSelEnd] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [saving, setSaving] = useState(false);
  const [loadError, setLoadError] = useState(false);
  const [volume, setVolume] = useState(100);
  const dragRef = useRef<"start" | "end" | null>(null);
  const probingRef = useRef(false); // duration Infinity 폴백 시킹 중
  // 재생 정지 판정은 timeupdate 콜백에서 최신 selEnd 필요 — ref 미러
  const selRef = useRef({ start: 0, end: 0 });
  selRef.current = { start: selStart, end: selEnd };

  // 파일 바뀌면 초기화
  useEffect(() => {
    setDuration(0); setCurrent(0); setSelStart(0); setSelEnd(0); setPlaying(false); setLoadError(false);
    probingRef.current = false;
    audioRef.current?.load();
  }, [item.filePath]);

  // 볼륨 즉시 반영 (미리듣기)
  useEffect(() => {
    const a = audioRef.current;
    if (a) a.volume = Math.max(0, Math.min(1, volume / 100));
  }, [volume]);

  // loadedmetadata + durationchange 공용 — Infinity면 끝으로 시킹해 실제 길이 유도
  function handleDuration(): void {
    const a = audioRef.current;
    if (!a || duration > 0) return;
    if (!isFinite(a.duration) || a.duration === 0) {
      if (!probingRef.current) {
        probingRef.current = true;
        a.currentTime = 1e7;
      }
      return;
    }
    if (probingRef.current) { probingRef.current = false; a.currentTime = 0; }
    setDuration(a.duration);
    setSelStart(0);
    setSelEnd(a.duration);
  }

  function handleTimeUpdate(): void {
    const a = audioRef.current;
    if (!a || probingRef.current) return;
    setCurrent(a.currentTime);
    // 선택 끝 도달 → 정지 + 시작점 복귀
    if (!a.paused && a.currentTime >= selRef.current.end) {
      a.pause();
      a.currentTime = selRef.current.start;
      setPlaying(false);
    }
  }

  function togglePlay(): void {
    const a = audioRef.current;
    if (!a || duration === 0) return;
    if (playing) { a.pause(); setPlaying(false); return; }
    // 선택 구간 밖이면 시작점부터
    if (a.currentTime < selStart || a.currentTime >= selEnd) a.currentTime = selStart;
    void a.play().then(() => setPlaying(true)).catch(() => {});
  }

  function posToTime(clientX: number): number {
    const el = trackRef.current;
    if (!el || duration === 0) return 0;
    const rect = el.getBoundingClientRect();
    const pctv = Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
    return pctv * duration;
  }

  function handleTrackPointerDown(e: React.PointerEvent): void {
    if (dragRef.current) return;
    const t = posToTime(e.clientX);
    const a = audioRef.current;
    if (a) { a.currentTime = t; setCurrent(t); }
  }

  function handleHandleDown(which: "start" | "end") {
    return (e: React.PointerEvent): void => {
      e.stopPropagation();
      dragRef.current = which;
      (e.target as HTMLElement).setPointerCapture(e.pointerId);
    };
  }

  function handlePointerMove(e: React.PointerEvent): void {
    if (!dragRef.current) return;
    const t = posToTime(e.clientX);
    if (dragRef.current === "start") setSelStart(Math.min(t, selEnd - 0.1));
    else setSelEnd(Math.max(t, selStart + 0.1));
  }

  function handlePointerUp(): void { dragRef.current = null; }

  async function handleSave(): Promise<void> {
    if (saving || duration === 0) return;
    setSaving(true);
    const r = await trim(item, selStart, selEnd, volume);
    setSaving(false);
    if (r.ok) setEditing(null);
    else setError(r.error ?? "잘라내기 실패");
  }

  const pct = (v: number): string => duration > 0 ? `${(v / duration) * 100}%` : "0%";

  return (
    <div style={{ background: "var(--surface)", border: "1px solid rgba(251,191,36,0.35)", borderRadius: 10, padding: "14px 16px", display: "flex", flexDirection: "column", gap: 10 }}>
      <audio
        ref={audioRef}
        src={soundUrl(item.filePath)}
        onLoadedMetadata={handleDuration}
        onDurationChange={handleDuration}
        onTimeUpdate={handleTimeUpdate}
        onEnded={() => setPlaying(false)}
        onError={() => setLoadError(true)}
      />

      <div style={{ display: "flex", alignItems: "center", gap: 8, minWidth: 0 }}>
        <span style={{ flex: 1, minWidth: 0, fontSize: 12, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }} title={item.name}>✂ {item.name}</span>
        <button onClick={() => setEditing(null)} style={{ padding: "3px 9px", fontSize: 11, borderRadius: 5, cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>닫기</button>
      </div>

      {loadError ? (
        <div style={{ fontSize: 11, color: "var(--secondary)", padding: "12px 0", textAlign: "center" }}>
          오디오를 불러오지 못했습니다. 파일이 이동/삭제됐거나 앱 재시작이 필요합니다.
        </div>
      ) : duration === 0 ? (
        <div style={{ fontSize: 11, color: "var(--text-dim)", padding: "12px 0", textAlign: "center" }}>오디오 로딩 중...</div>
      ) : (
        <>
          {/* 타임라인: 트랙 + 선택 구간 + 핸들 + 재생 위치 */}
          <div
            ref={trackRef}
            onPointerDown={handleTrackPointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            style={{ position: "relative", height: 44, background: "var(--surface-2)", borderRadius: 8, cursor: "pointer", touchAction: "none", userSelect: "none" }}
          >
            {/* 선택 구간 하이라이트 */}
            <div style={{ position: "absolute", top: 0, bottom: 0, left: pct(selStart), width: `calc(${pct(selEnd)} - ${pct(selStart)})`, background: "rgba(251,191,36,0.18)", border: "1px solid rgba(251,191,36,0.45)", borderRadius: 6, pointerEvents: "none" }} />
            {/* 재생 위치 */}
            <div style={{ position: "absolute", top: 2, bottom: 2, left: pct(current), width: 2, background: "var(--primary)", pointerEvents: "none" }} />
            {/* 시작 핸들 */}
            <div onPointerDown={handleHandleDown("start")} style={{
              position: "absolute", top: -4, bottom: -4, left: pct(selStart), width: 14, marginLeft: -7,
              cursor: "ew-resize", display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              <div style={{ width: 5, height: "100%", background: "#FBBF24", borderRadius: 3 }} />
            </div>
            {/* 끝 핸들 */}
            <div onPointerDown={handleHandleDown("end")} style={{
              position: "absolute", top: -4, bottom: -4, left: pct(selEnd), width: 14, marginLeft: -7,
              cursor: "ew-resize", display: "flex", alignItems: "center", justifyContent: "center",
            }}>
              <div style={{ width: 5, height: "100%", background: "#FBBF24", borderRadius: 3 }} />
            </div>
          </div>

          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <button onClick={togglePlay} style={{
              padding: "7px 16px", fontSize: 13, fontWeight: 800, borderRadius: 7, cursor: "pointer", border: "none",
              background: playing ? "rgba(251,191,36,0.15)" : "rgba(0,242,234,0.15)", color: playing ? "#FBBF24" : "var(--primary)",
            }}>{playing ? "⏸ 정지" : "▶ 구간 재생"}</button>
            <span style={{ fontSize: 11, color: "var(--text-muted)", fontVariantNumeric: "tabular-nums" }}>
              {fmtSec(selStart)} ~ {fmtSec(selEnd)} <span style={{ color: "var(--text-dim)" }}>(길이 {fmtSec(Math.max(0, selEnd - selStart))} / 전체 {fmtSec(duration)})</span>
            </span>
            <div style={{ flex: 1 }} />
            <button onClick={() => void handleSave()} disabled={saving} style={{
              padding: "7px 18px", fontSize: 13, fontWeight: 800, borderRadius: 7, cursor: saving ? "wait" : "pointer", border: "none",
              background: "var(--primary)", color: "#000", opacity: saving ? 0.6 : 1,
            }}>{saving ? "저장 중..." : "✂ 선택 구간 저장"}</button>
          </div>
          {/* 볼륨 — 미리듣기 즉시 반영, 100% 아니면 저장 파일에도 적용 */}
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)", width: 64 }}>🔊 볼륨</span>
            <input type="range" min={0} max={100} value={volume} onChange={(e) => setVolume(Number(e.target.value))}
              style={{ flex: 1, accentColor: "var(--primary)" }} />
            <span style={{ fontSize: 11, color: "var(--text-dim)", width: 40, fontVariantNumeric: "tabular-nums" }}>{volume}%</span>
          </div>
          <div style={{ fontSize: 10, color: "var(--text-dim)" }}>
            노란 핸들을 드래그해 구간 선택. 트랙 클릭으로 재생 위치 이동. 저장 시 새 mp3 파일로 만들어집니다.
            볼륨을 100% 미만으로 두면 저장되는 파일에도 그 볼륨이 적용됩니다.
          </div>
        </>
      )}
    </div>
  );
}
