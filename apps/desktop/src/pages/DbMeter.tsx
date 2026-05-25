// dB 측정기 설정 및 모니터링 페이지
import React, { useEffect, useState } from "react";
import { useDbMeterStore } from "../stores/dbMeterStore";

type SoundFile = { id: string; name: string; filePath: string };

type TikkeWindow = {
  tikke?: {
    settings?: { set: (key: string, value: unknown) => Promise<void>; get: (key: string) => Promise<unknown> };
    clipboard?: { write: (text: string) => Promise<void> };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    sound?: {
      listFiles: () => Promise<SoundFile[]>;
      addFile: (file: SoundFile) => Promise<{ error?: string }>;
      openDialog: () => Promise<{ canceled: boolean; paths: string[] }>;
      newId: () => Promise<string>;
      readBuffer: (id: string) => Promise<ArrayBuffer | null>;
    };
  };
};

const DB_MIN = -60;
const DB_MAX = 0;

function dbToPercent(db: number): number {
  if (!isFinite(db)) return 0;
  return Math.max(0, Math.min(100, ((db - DB_MIN) / (DB_MAX - DB_MIN)) * 100));
}

function dbColor(db: number, threshold: number): string {
  if (!isFinite(db)) return "#4ade80";
  if (db >= threshold) return "#FF0050";
  if (db >= threshold - 10) return "#facc15";
  return "#4ade80";
}

export function DbMeter(): React.ReactElement {
  const store = useDbMeterStore();
  const [overlayUrl, setOverlayUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [bgOpacity, setBgOpacity] = useState(0.85);
  const [soundFiles, setSoundFiles] = useState<SoundFile[]>([]);
  const [adding, setAdding] = useState(false);

  const tikke = (window as unknown as TikkeWindow).tikke;

  function refreshFiles(): void {
    tikke?.sound?.listFiles().then((files) => setSoundFiles(files)).catch(() => {});
  }

  useEffect(() => {
    tikke?.cloudOverlay?.getUrls().then((urls) => setOverlayUrl(urls["dB 측정기"] ?? "")).catch(() => {});
    refreshFiles();
    void tikke?.settings?.get("dbmeterBgOpacity").then((v) => { if (typeof v === "number") setBgOpacity(v); });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tikke]);

  function finalUrl(): string {
    if (!overlayUrl) return "";
    if (bgOpacity === 0.85) return overlayUrl;
    const sep = overlayUrl.includes("?") ? "&" : "?";
    return `${overlayUrl}${sep}bgOpacity=${bgOpacity}`;
  }

  async function handleAddFile(): Promise<void> {
    if (!tikke?.sound) return;
    setAdding(true);
    try {
      const result = await tikke.sound.openDialog();
      if (result.canceled || result.paths.length === 0) return;
      for (const filePath of result.paths) {
        const id = await tikke.sound.newId();
        const name = filePath.split(/[\\/]/).pop() ?? filePath;
        await tikke.sound.addFile({ id, name, filePath, volume: 1, createdAt: Date.now() } as SoundFile & { volume: number; createdAt: number });
      }
      refreshFiles();
    } finally {
      setAdding(false);
    }
  }

  function save(key: string, value: unknown): void {
    void tikke?.settings?.set(key, value);
  }

  function setEnabled(v: boolean): void {
    store.setEnabled(v);
    save("dbMeterEnabled", v);
  }

  function setThreshold(v: number): void {
    store.setThreshold(v);
    save("dbMeterThreshold", v);
  }

  function setAlarmEnabled(v: boolean): void {
    store.setAlarmEnabled(v);
    save("dbMeterAlarmEnabled", v);
  }

  function setCooldown(v: number): void {
    store.setAlarmCooldownMs(v);
    save("dbMeterAlarmCooldownMs", v);
  }

  function setAlarmSound(id: string): void {
    store.setAlarmSoundId(id);
    save("dbMeterAlarmSoundId", id);
  }

  function setAlarmVolume(v: number): void {
    store.setAlarmVolume(v);
    save("dbMeterAlarmVolume", v);
  }

  function toggleAlarmPaused(): void {
    store.setAlarmPaused(!store.alarmPaused);
  }

  function testAlarmSound(): void {
    if (store.alarmSoundId === "default") {
      const ctx = new AudioContext();
      const gain0 = Math.max(0.001, 0.6 * store.alarmVolume);
      const now = ctx.currentTime;
      [880, 1100, 880, 1100].forEach((freq, i) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.frequency.value = freq;
        osc.type = "square";
        const t = now + i * 0.18;
        gain.gain.setValueAtTime(gain0, t);
        gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
        osc.start(t);
        osc.stop(t + 0.17);
      });
    } else if (tikke?.sound?.readBuffer) {
      const vol = Math.max(0, Math.min(1, store.alarmVolume));
      tikke.sound.readBuffer(store.alarmSoundId).then((data) => {
        if (!data) return;
        const raw = data as unknown;
        let arrayBuf: ArrayBuffer;
        if (ArrayBuffer.isView(raw)) {
          const v = raw as Uint8Array;
          arrayBuf = v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer;
        } else {
          arrayBuf = raw as ArrayBuffer;
        }
        const ctx = new AudioContext();
        ctx.decodeAudioData(arrayBuf, (decoded) => {
          const src = ctx.createBufferSource();
          const gain = ctx.createGain();
          gain.gain.value = vol;
          src.buffer = decoded;
          src.connect(gain);
          gain.connect(ctx.destination);
          src.start();
          src.onended = () => void ctx.close();
        });
      }).catch(() => {});
    }
  }

  function copyUrl(): void {
    void tikke?.clipboard?.write(finalUrl()).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  const { currentDb, peakDb, threshold, alarming } = store;
  const fillPct = dbToPercent(currentDb);
  const peakPct = dbToPercent(peakDb);
  const threshPct = dbToPercent(threshold);
  const color = dbColor(currentDb, threshold);

  const card: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)",
    borderRadius: 10, padding: "18px 20px", marginBottom: 16,
  };
  const label: React.CSSProperties = {
    fontSize: 11, fontWeight: 700, color: "var(--text-muted)",
    textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 8, display: "block",
  };

  return (
    <div style={{ padding: "24px 28px", overflowY: "auto", flex: 1 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 20 }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.5, marginBottom: 4 }}>dB 측정기</h1>
          <p style={{ color: "var(--text-muted)", fontSize: 12 }}>마이크 음량을 실시간으로 측정하고 임계값 초과 시 알람을 울립니다.</p>
        </div>
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
          <span style={{ fontSize: 13, color: "var(--text-muted)", fontWeight: 600 }}>
            {store.enabled ? "측정 중" : "비활성"}
          </span>
          <button
            onClick={() => setEnabled(!store.enabled)}
            style={{
              width: 44, height: 24, borderRadius: 12, border: "none", cursor: "pointer",
              background: store.enabled ? "var(--primary)" : "var(--border)",
              position: "relative", transition: "background 0.2s",
            }}
          >
            <div style={{
              position: "absolute", top: 4,
              left: store.enabled ? 23 : 4,
              width: 16, height: 16, borderRadius: "50%",
              background: store.enabled ? "#000" : "var(--text-muted)",
              transition: "left 0.2s",
            }} />
          </button>
        </label>
      </div>

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        {/* 왼쪽 열 */}
        <div style={{ display: "flex", flexDirection: "column", gap: 16 }}>

          {/* 실시간 게이지 — 정사각형 */}
          <div style={{
            ...card, marginBottom: 0,
            width: 200, height: 200,
            boxSizing: "border-box",
            display: "flex", flexDirection: "column",
            border: alarming ? "1px solid rgba(255,0,80,0.5)" : "1px solid var(--border)",
          }}>
            <span style={label}>실시간 레벨</span>

            {/* 세로 바 + 수치 */}
            <div style={{ flex: 1, display: "flex", gap: 10, alignItems: "flex-end" }}>

              {/* 세로 바 게이지 */}
              <div style={{ position: "relative", width: 28, flex: "0 0 28px", alignSelf: "stretch", background: "var(--surface-2)", borderRadius: 8, overflow: "hidden" }}>
                {/* 배경 그라디언트 — 아래(초록)→위(빨강) */}
                <div style={{ position: "absolute", inset: 0, background: "linear-gradient(to top, #4ade80 0%, #4ade80 60%, #facc15 75%, #FF0050 100%)", opacity: 0.15 }} />
                {/* 채움 바 (아래에서 위로) */}
                <div style={{
                  position: "absolute", left: 0, right: 0, bottom: 0,
                  height: `${fillPct}%`,
                  background: color,
                  borderRadius: 8,
                  transition: "height 0.05s, background 0.15s",
                  boxShadow: alarming ? `0 0 10px ${color}` : "none",
                }} />
                {/* 피크 인디케이터 */}
                {isFinite(peakDb) && (
                  <div style={{
                    position: "absolute", left: 2, right: 2,
                    bottom: `${peakPct}%`,
                    height: 2, borderRadius: 1,
                    background: "#fff", opacity: 0.9,
                  }} />
                )}
                {/* 임계값 마커 */}
                <div style={{
                  position: "absolute", left: 0, right: 0,
                  bottom: `${threshPct}%`,
                  height: 2,
                  background: "rgba(255,0,80,0.8)",
                }} />
              </div>

              {/* 수치 + 보조 정보 */}
              <div style={{ flex: 1, display: "flex", flexDirection: "column", justifyContent: "flex-end", gap: 2 }}>
                {alarming && (
                  <span style={{ fontSize: 10, fontWeight: 700, color: "#FF0050" }}>⚠ 임계값 초과</span>
                )}
                <span style={{ fontSize: 28, fontWeight: 800, fontFamily: "monospace", color, transition: "color 0.15s", lineHeight: 1 }}>
                  {isFinite(currentDb) ? currentDb.toFixed(1) : "—"}
                </span>
                <span style={{ fontSize: 11, color: "var(--text-muted)" }}>dBFS</span>
                {isFinite(peakDb) && (
                  <span style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>
                    peak {peakDb.toFixed(1)}
                  </span>
                )}
                <span style={{ fontSize: 10, color: "rgba(255,0,80,0.6)", marginTop: 2 }}>
                  thr {threshold}
                </span>
              </div>
            </div>
          </div>

          {/* 오버레이 URL */}
          <div style={card}>
            <span style={label}>오버레이 URL</span>
            <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10, lineHeight: 1.6 }}>
              TikTok LIVE Studio → 레이어 추가 → 링크 소스에 아래 URL을 입력하세요.
            </p>

            {/* 배경 투명도 슬라이더 */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10, padding: "8px 10px", background: "rgba(0,242,234,0.04)", border: "1px solid rgba(0,242,234,0.15)", borderRadius: 7 }}>
              <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 80, fontWeight: 600 }}>🎚 배경 투명도</span>
              <input type="range" min={0} max={1} step={0.05} value={bgOpacity}
                onChange={(e) => setBgOpacity(Number(e.target.value))}
                onMouseUp={(e) => { void tikke?.settings?.set("dbmeterBgOpacity", Number((e.target as HTMLInputElement).value)); }}
                style={{ flex: 1, accentColor: "var(--primary)" }} />
              <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 36, textAlign: "right" }}>{Math.round(bgOpacity * 100)}%</span>
            </div>

            <div style={{ display: "flex", gap: 8 }}>
              <input readOnly value={finalUrl()} style={{
                flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)",
                borderRadius: 7, padding: "8px 12px", color: "var(--text)",
                fontSize: 11, fontFamily: "monospace", outline: "none",
              }} />
              <button
                onClick={copyUrl}
                disabled={!overlayUrl}
                style={{
                  padding: "8px 14px", background: "rgba(0,242,234,0.12)",
                  border: "1px solid rgba(0,242,234,0.3)", borderRadius: 7,
                  color: copied ? "#34D399" : "var(--primary)",
                  fontSize: 12, fontWeight: 700, cursor: overlayUrl ? "pointer" : "not-allowed",
                  whiteSpace: "nowrap",
                }}
              >
                {copied ? "✓ 복사됨" : "복사"}
              </button>
            </div>
          </div>
        </div>

        {/* 오른쪽 열 */}
        <div style={{ flex: "1 1 300px" }}>

          {/* 임계값 설정 */}
          <div style={card}>
            <span style={label}>임계값 설정</span>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 8 }}>
              <input
                type="range" min={DB_MIN} max={-5} step={1}
                value={threshold}
                onChange={(e) => setThreshold(Number(e.target.value))}
                style={{ flex: 1, accentColor: "#FF0050", height: 4 }}
              />
              <span style={{ fontSize: 14, fontWeight: 700, fontFamily: "monospace", color: "#FF0050", minWidth: 60, textAlign: "right" }}>
                {threshold} dBFS
              </span>
            </div>
            <p style={{ fontSize: 11, color: "var(--text-dim)" }}>
              이 레벨을 초과하면 알람이 울립니다. 일반 대화 수준: -30~-20 dB
            </p>
          </div>

          {/* 알람 설정 */}
          <div style={card}>
            <span style={label}>알람 설정</span>

            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", paddingBottom: 10, marginBottom: 10, borderBottom: "1px solid var(--border)" }}>
              <span style={{ fontSize: 13 }}>알람 활성화</span>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                {store.alarmEnabled && (
                  <button
                    onClick={toggleAlarmPaused}
                    title={store.alarmPaused ? "알람 재개" : "알람 일시 정지"}
                    style={{
                      padding: "3px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer",
                      borderRadius: 6, border: "none",
                      background: store.alarmPaused
                        ? "rgba(250,204,21,0.2)"
                        : "rgba(255,255,255,0.07)",
                      color: store.alarmPaused ? "#facc15" : "var(--text-muted)",
                      transition: "background 0.15s, color 0.15s",
                    }}
                  >
                    {store.alarmPaused ? "⏸ 정지 중" : "⏸ 일시 정지"}
                  </button>
                )}
                <button
                  onClick={() => setAlarmEnabled(!store.alarmEnabled)}
                  style={{
                    width: 40, height: 22, borderRadius: 11, border: "none", cursor: "pointer",
                    background: store.alarmEnabled ? "var(--primary)" : "var(--border)",
                    position: "relative", transition: "background 0.2s",
                  }}
                >
                  <div style={{
                    position: "absolute", top: 3,
                    left: store.alarmEnabled ? 21 : 3,
                    width: 16, height: 16, borderRadius: "50%",
                    background: store.alarmEnabled ? "#000" : "var(--text-muted)",
                    transition: "left 0.2s",
                  }} />
                </button>
              </div>
            </div>

            <div style={{ marginBottom: 12 }}>
              <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 6 }}>
                <span style={label}>알람 소리</span>
                <div style={{ display: "flex", gap: 6 }}>
                  <button
                    onClick={testAlarmSound}
                    style={{
                      padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: "pointer",
                      background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)",
                      borderRadius: 6, color: "#FF0050",
                    }}
                  >
                    ▶ 테스트
                  </button>
                  <button
                    onClick={() => void handleAddFile()}
                    disabled={adding}
                    style={{
                      padding: "4px 10px", fontSize: 11, fontWeight: 700, cursor: adding ? "not-allowed" : "pointer",
                      background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)",
                      borderRadius: 6, color: "var(--primary)", opacity: adding ? 0.5 : 1,
                    }}
                  >
                    {adding ? "추가 중..." : "+ 파일 추가"}
                  </button>
                </div>
              </div>
              <select
                value={store.alarmSoundId}
                onChange={(e) => setAlarmSound(e.target.value)}
                style={{
                  width: "100%", background: "var(--surface-2)", border: "1px solid var(--border)",
                  borderRadius: 7, padding: "8px 12px", color: "var(--text)",
                  fontSize: 13, outline: "none", marginBottom: 10,
                }}
              >
                <option value="default">기본 알람 (내장)</option>
                {soundFiles.map((f) => (
                  <option key={f.id} value={f.id}>{f.name}</option>
                ))}
              </select>

              <div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 4 }}>
                  <span style={{ ...label, marginBottom: 0 }}>알람 볼륨</span>
                  <span style={{ fontSize: 12, color: "var(--text-muted)", fontFamily: "monospace" }}>
                    {Math.round(store.alarmVolume * 100)}%
                  </span>
                </div>
                <input
                  type="range" min={0} max={1} step={0.05}
                  value={store.alarmVolume}
                  onChange={(e) => setAlarmVolume(Number(e.target.value))}
                  style={{ width: "100%", accentColor: "#FF0050", height: 4 }}
                />
              </div>
            </div>

            <div>
              <span style={{ ...label, marginBottom: 6 }}>알람 쿨다운</span>
              <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                <input
                  type="range" min={500} max={10000} step={500}
                  value={store.alarmCooldownMs}
                  onChange={(e) => setCooldown(Number(e.target.value))}
                  style={{ flex: 1, accentColor: "var(--primary)", height: 4 }}
                />
                <span style={{ fontSize: 12, color: "var(--text-muted)", minWidth: 50, textAlign: "right", fontFamily: "monospace" }}>
                  {(store.alarmCooldownMs / 1000).toFixed(1)}s
                </span>
              </div>
              <p style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>
                같은 알람이 이 시간 안에 반복 울리지 않습니다.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
