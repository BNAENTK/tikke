// 설정 페이지 — 로그인, Python 환경, 모델 다운로드, 엔진 초기화
import React, { useEffect, useState } from "react";
import { appState } from "../stores/appStore";

interface AuthUser { id: string; email: string }
interface PythonStatus { available: boolean; version?: string; path?: string; packagesInstalled: Record<string, boolean> }
interface ModelInfo { engine: string; name: string; sizeGB: number; downloaded: boolean }

type TikketoneWindow = {
  tikketone?: {
    auth: {
      signIn: () => Promise<{ user?: AuthUser; error?: string }>;
      signOut: () => Promise<{ ok: boolean }>;
      getUser: () => Promise<AuthUser | null>;
    };
    engine: {
      initialize: (type: "qwen3" | "fish" | "cosyvoice") => Promise<{ ok: boolean; error?: string }>;
      status: () => Promise<Parameters<typeof appState.setEngineStatus>[0]>;
      getGpuInfo: () => Promise<{ available: boolean; name?: string; vram?: number }>;
    };
    model: {
      pythonStatus: () => Promise<PythonStatus>;
      info: (engine: "qwen3" | "fish" | "cosyvoice") => Promise<ModelInfo>;
      installPackages: (engine: "qwen3" | "fish" | "cosyvoice") => Promise<{ ok: boolean; error?: string }>;
      download: (engine: "qwen3" | "fish" | "cosyvoice") => Promise<{ ok: boolean; error?: string }>;
      onInstallLog: (handler: (line: string) => void) => () => void;
      onDownloadProgress: (handler: (data: { pct: number; msg: string }) => void) => () => void;
    };
  };
};

const card: React.CSSProperties = {
  background: "var(--surface)",
  border: "1px solid var(--border)",
  borderRadius: 12,
  padding: 18,
  marginBottom: 12,
};

const sectionLabel: React.CSSProperties = {
  fontSize: 11,
  fontWeight: 700,
  color: "var(--text-muted)",
  textTransform: "uppercase",
  letterSpacing: "0.07em",
  marginBottom: 12,
};

export function SettingsPage(): React.ReactElement {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [signingIn, setSigningIn] = useState(false);
  const [pythonStatus, setPythonStatus] = useState<PythonStatus | null>(null);
  const [gpuInfo, setGpuInfo] = useState<{ available: boolean; name?: string; vram?: number } | null>(null);
  const [selectedEngine, setSelectedEngine] = useState<"qwen3" | "fish" | "cosyvoice">("cosyvoice");
  const [engineStatus, setEngineStatusLocal] = useState(appState.getEngineStatus());
  const [initializing, setInitializing] = useState(false);
  const [modelInfos, setModelInfos] = useState<Record<string, ModelInfo>>({});
  const [installing, setInstalling] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [logLines, setLogLines] = useState<string[]>([]);
  const [downloadProgress, setDownloadProgress] = useState<{ pct: number; msg: string } | null>(null);

  const tt = (window as unknown as TikketoneWindow).tikketone;

  useEffect(() => {
    const unsub = appState.subscribe(() => setEngineStatusLocal(appState.getEngineStatus()));
    load();
    return unsub;
  }, []);

  async function load() {
    if (!tt) return;
    const [u, py, gpu, q, f, c] = await Promise.all([
      tt.auth.getUser(),
      tt.model.pythonStatus(),
      tt.engine.getGpuInfo(),
      tt.model.info("qwen3"),
      tt.model.info("fish"),
      tt.model.info("cosyvoice"),
    ]);
    setUser(u);
    setPythonStatus(py);
    setGpuInfo(gpu);
    setModelInfos({ qwen3: q, fish: f, cosyvoice: c });
  }

  async function handleSignIn() {
    if (!tt) return;
    setSigningIn(true);
    const result = await tt.auth.signIn();
    if (result.user) setUser(result.user);
    setSigningIn(false);
  }

  async function handleSignOut() {
    if (!tt) return;
    await tt.auth.signOut();
    setUser(null);
  }

  async function handleInstall(engine: "qwen3" | "fish" | "cosyvoice") {
    if (!tt) return;
    setInstalling(engine);
    setLogLines([]);
    const unsub = tt.model.onInstallLog((line) => setLogLines((prev) => [...prev.slice(-50), line]));
    const result = await tt.model.installPackages(engine);
    unsub();
    setInstalling(null);
    if (!result.ok) alert(result.error ?? "설치 실패");
    else { setPythonStatus(await tt.model.pythonStatus()); }
  }

  async function handleDownload(engine: "qwen3" | "fish" | "cosyvoice") {
    if (!tt) return;
    setDownloading(engine);
    setDownloadProgress({ pct: 0, msg: "시작..." });
    const unsub = tt.model.onDownloadProgress((d) => setDownloadProgress(d));
    const result = await tt.model.download(engine);
    unsub();
    setDownloading(null);
    setDownloadProgress(null);
    if (!result.ok) alert(result.error ?? "다운로드 실패");
    else {
      const info = await tt.model.info(engine);
      setModelInfos((prev) => ({ ...prev, [engine]: info }));
    }
  }

  async function handleInitialize() {
    if (!tt) return;
    setInitializing(true);
    const result = await tt.engine.initialize(selectedEngine);
    // 성공/실패 관계없이 항상 실제 엔진 상태 동기화
    const status = await tt.engine.status();
    appState.setEngineStatus(status);
    if (!result.ok) alert(result.error ?? "초기화 실패");
    setInitializing(false);
  }

  const allPkgInstalled = pythonStatus?.available &&
    Object.values(pythonStatus.packagesInstalled).every(Boolean);

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto" }}>
      <h1 style={{ fontSize: 18, fontWeight: 700, marginBottom: 20 }}>설정</h1>

      {/* ── 계정 ── */}
      <div style={card}>
        <div style={sectionLabel}>계정</div>
        {user ? (
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600, color: "var(--success)" }}>✓ 로그인됨</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>{user.email}</div>
              <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 1 }}>ID: {user.id.slice(0, 8)}...</div>
            </div>
            <button onClick={handleSignOut} style={{ padding: "6px 14px", borderRadius: 7, fontSize: 12, border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer", background: "transparent" }}>
              로그아웃
            </button>
          </div>
        ) : (
          <div>
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 12, lineHeight: 1.5 }}>
              tikke.kr과 동일한 Google 계정으로 로그인하면 클로닝된 보이스를 자동으로 동기화합니다.
            </div>
            <button
              onClick={handleSignIn}
              disabled={signingIn}
              style={{ padding: "9px 20px", borderRadius: 8, background: "linear-gradient(135deg,#a855f7,#ec4899)", color: "#fff", fontSize: 13, fontWeight: 700, border: "none", cursor: "pointer", opacity: signingIn ? 0.6 : 1 }}
            >
              {signingIn ? "로그인 중..." : "Google로 로그인"}
            </button>
          </div>
        )}
      </div>

      {/* ── GPU ── */}
      <div style={card}>
        <div style={sectionLabel}>GPU</div>
        {gpuInfo === null ? (
          <div style={{ fontSize: 12, color: "var(--text-dim)" }}>확인 중...</div>
        ) : gpuInfo.available ? (
          <div style={{ fontSize: 13, color: "var(--success)", fontWeight: 600 }}>
            ✓ {gpuInfo.name} — {gpuInfo.vram?.toLocaleString()} MB VRAM
          </div>
        ) : (
          <div style={{ fontSize: 12, color: "var(--error)" }}>✕ NVIDIA GPU 없음 — 사용 불가</div>
        )}
      </div>

      {/* ── Python ── */}
      <div style={card}>
        <div style={sectionLabel}>Python 환경</div>
        {pythonStatus === null ? (
          <div style={{ fontSize: 12, color: "var(--text-dim)" }}>확인 중...</div>
        ) : !pythonStatus.available ? (
          <div>
            <div style={{ fontSize: 12, color: "var(--error)", marginBottom: 8 }}>✕ Python 3.x 없음</div>
            <a href="https://python.org" target="_blank" style={{ fontSize: 12, color: "var(--primary)" }}>python.org에서 설치 →</a>
          </div>
        ) : (
          <div>
            <div style={{ fontSize: 12, color: "var(--success)", marginBottom: 10 }}>✓ {pythonStatus.version} ({pythonStatus.path})</div>
            <div style={{ marginBottom: 12 }}>
              {Object.entries(pythonStatus.packagesInstalled).map(([pkg, installed]) => (
                <span key={pkg} style={{
                  display: "inline-flex", alignItems: "center", gap: 4,
                  margin: "0 6px 6px 0", padding: "3px 8px", borderRadius: 20,
                  fontSize: 11, fontWeight: 600,
                  background: installed ? "rgba(52,211,153,0.1)" : "rgba(248,113,113,0.1)",
                  color: installed ? "var(--success)" : "var(--error)",
                }}>
                  {installed ? "✓" : "✕"} {pkg}
                </span>
              ))}
            </div>
            {!allPkgInstalled && (
              <div style={{ display: "flex", gap: 8 }}>
                {(["qwen3", "fish", "cosyvoice"] as const).map((engine) => (
                  <button
                    key={engine}
                    onClick={() => handleInstall(engine)}
                    disabled={installing === engine}
                    style={{ padding: "7px 14px", borderRadius: 7, fontSize: 11, fontWeight: 600, border: "1px solid var(--primary-border)", background: "var(--primary-dim)", color: "var(--primary)", cursor: "pointer", opacity: installing === engine ? 0.6 : 1 }}
                  >
                    {installing === engine ? "설치 중..." : `${engine === "qwen3" ? "Qwen3" : engine === "fish" ? "Fish" : "CosyVoice"} 패키지 설치`}
                  </button>
                ))}
              </div>
            )}
            {logLines.length > 0 && (
              <div style={{ marginTop: 10, maxHeight: 120, overflowY: "auto", background: "var(--bg)", borderRadius: 6, padding: 8, fontSize: 10, fontFamily: "monospace", color: "var(--text-dim)", lineHeight: 1.5 }}>
                {logLines.map((l, i) => <div key={i}>{l}</div>)}
              </div>
            )}
          </div>
        )}
      </div>

      {/* ── 모델 ── */}
      <div style={card}>
        <div style={sectionLabel}>모델 다운로드</div>
        {(["qwen3", "fish", "cosyvoice"] as const).map((engine) => {
          const info = modelInfos[engine];
          const isDownloading = downloading === engine;
          return (
            <div key={engine} style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 0", borderBottom: engine !== "cosyvoice" ? "1px solid var(--border)" : "none" }}>
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>{engine === "qwen3" ? "Qwen3-TTS (0.6B)" : engine === "fish" ? "Fish Speech 1.5" : "CosyVoice2"}</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
                  ~{engine === "qwen3" ? "1.5" : engine === "fish" ? "0.5" : "2.0"}GB · HuggingFace 자동 다운로드
                </div>
                {isDownloading && downloadProgress && (
                  <div style={{ marginTop: 6 }}>
                    <div style={{ height: 3, background: "var(--surface-3)", borderRadius: 2, overflow: "hidden", marginBottom: 4 }}>
                      <div style={{ height: "100%", width: `${downloadProgress.pct}%`, background: "var(--primary)", transition: "width 0.3s" }} />
                    </div>
                    <div style={{ fontSize: 10, color: "var(--text-dim)" }}>{downloadProgress.msg.slice(0, 80)}</div>
                  </div>
                )}
              </div>
              {info?.downloaded ? (
                <span style={{ fontSize: 11, color: "var(--success)", fontWeight: 600 }}>✓ 다운로드됨</span>
              ) : (
                <button
                  onClick={() => handleDownload(engine)}
                  disabled={isDownloading || !pythonStatus?.available}
                  style={{ padding: "7px 14px", borderRadius: 7, fontSize: 11, fontWeight: 600, background: "linear-gradient(135deg,#a855f7,#ec4899)", color: "#fff", border: "none", cursor: "pointer", opacity: (isDownloading || !pythonStatus?.available) ? 0.5 : 1, whiteSpace: "nowrap" }}
                >
                  {isDownloading ? `${downloadProgress?.pct ?? 0}%` : "↓ 다운로드"}
                </button>
              )}
            </div>
          );
        })}
      </div>

      {/* ── 엔진 초기화 ── */}
      <div style={card}>
        <div style={sectionLabel}>TTS 엔진 초기화</div>
        <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
          {(["qwen3", "fish", "cosyvoice"] as const).map((engine) => (
            <button
              key={engine}
              onClick={() => setSelectedEngine(engine)}
              style={{
                padding: "7px 16px", borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: "pointer",
                border: `1px solid ${selectedEngine === engine ? "var(--primary-border)" : "var(--border)"}`,
                background: selectedEngine === engine ? "var(--primary-dim)" : "transparent",
                color: selectedEngine === engine ? "var(--primary)" : "var(--text-muted)",
              }}
            >
              {engine === "qwen3" ? "Qwen3-TTS" : engine === "fish" ? "Fish Speech" : "CosyVoice2"}
            </button>
          ))}
        </div>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", background: "var(--surface-2)", borderRadius: 8 }}>
          <span style={{ fontSize: 12 }}>
            상태: <span style={{
              fontWeight: 600,
              color: engineStatus.status === "ready" ? "var(--success)"
                : initializing ? "var(--warning)"
                : engineStatus.status === "error" ? "var(--error)"
                : "var(--text-muted)",
            }}>
              {initializing ? "초기화 중..." : engineStatus.status === "ready" ? `준비됨 — ${engineStatus.engine === "cosyvoice" ? "CosyVoice 2" : engineStatus.engine === "fish" ? "Fish Speech" : engineStatus.engine === "qwen3" ? "Qwen3-TTS" : engineStatus.engine}` : engineStatus.status === "error" ? "오류 (초기화 실패)" : "대기"}
            </span>
          </span>
          <button
            onClick={handleInitialize}
            disabled={initializing || !gpuInfo?.available || !(modelInfos[selectedEngine]?.downloaded)}
            style={{ padding: "7px 16px", borderRadius: 7, background: "linear-gradient(135deg,#a855f7,#ec4899)", color: "#fff", fontSize: 12, fontWeight: 700, border: "none", cursor: "pointer", opacity: (initializing || !gpuInfo?.available || !(modelInfos[selectedEngine]?.downloaded)) ? 0.5 : 1 }}
          >
            {initializing ? "초기화 중..." : "초기화"}
          </button>
        </div>
        {!(modelInfos[selectedEngine]?.downloaded) && (
          <div style={{ marginTop: 8, fontSize: 11, color: "var(--warning)" }}>모델을 먼저 다운로드하세요.</div>
        )}
      </div>

      {/* ── Tikke 연동 ── */}
      <div style={card}>
        <div style={sectionLabel}>Tikke 연동</div>
        <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>
          <div>포트: <span style={{ color: "var(--primary)", fontWeight: 600 }}>18183</span></div>
          <div style={{ marginTop: 4, color: "var(--text-dim)" }}>Tikke TTS 설정 → Tikketone 선택 시 자동 연동.</div>
        </div>
      </div>
    </div>
  );
}
