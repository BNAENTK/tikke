// 클라우드 릴레이 설정 — TikTok LIVE Studio 호환 오버레이 연결 관리
import React, { useState, useEffect, useCallback } from "react";

const RELAY_BASE = "https://tikke-worker.logoros11.workers.dev";
const OVERLAY_BASE = "https://tikke-web.pages.dev/overlay";

interface RelayStatus {
  relayUrl: string;
  roomId: string;
  hasToken: boolean;
  lastSuccessAt: number | null;
  lastErrorAt: number | null;
  lastError: string | null;
  sending: boolean;
}

type TikkeWindow = {
  tikke?: {
    relay?: {
      init:            () => Promise<unknown>;
      status:          () => Promise<RelayStatus>;
      testGift:        () => Promise<{ ok: boolean; error?: string }>;
      testChat:        () => Promise<{ ok: boolean; error?: string }>;
      regenerate:      () => Promise<{ ok: boolean; roomId?: string; error?: string }>;
      checkConnection: () => Promise<{ ok: boolean; clientCount?: number; error?: string }>;
    };
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    clipboard?: { write: (text: string) => Promise<void> };
  };
};

const OVERLAYS = [
  { id: "chat",         name: "💬 채팅" },
  { id: "gift",         name: "🎁 선물" },
  { id: "slot-machine", name: "🎰 벌칙머신" },
  { id: "marquee",      name: "📜 자막 롤" },
  { id: "fireworks",    name: "🎆 불꽃" },
  { id: "translation",  name: "🌐 번역 자막" },
  { id: "menu-board",   name: "🎛 메뉴판" },
  { id: "timer",        name: "⏱ 타이머" },
];

export function CloudRelaySettings(): React.ReactElement {
  const [status, setStatus]     = useState<RelayStatus | null>(null);
  const [log, setLog]           = useState<string[]>([]);
  const [copied, setCopied]     = useState<string | null>(null);
  const [busy, setBusy]         = useState(false);
  const [connCheck, setConnCheck] = useState<string | null>(null);

  const tikke = (window as unknown as TikkeWindow).tikke;

  const addLog = (msg: string) => {
    const ts = new Date().toLocaleTimeString("ko-KR");
    setLog((prev) => [`[${ts}] ${msg}`, ...prev].slice(0, 30));
  };

  const refreshStatus = useCallback(async () => {
    const s = await tikke?.relay?.status();
    if (s) setStatus(s as RelayStatus);
  }, [tikke]);

  useEffect(() => {
    void refreshStatus();
    const t = setInterval(() => void refreshStatus(), 5000);
    return () => clearInterval(t);
  }, [refreshStatus]);

  async function handleInit() {
    setBusy(true);
    addLog("릴레이 초기화 중...");
    await tikke?.relay?.init();
    await refreshStatus();
    addLog("릴레이 초기화 완료");
    setBusy(false);
  }

  async function handleTestGift() {
    setBusy(true);
    addLog("테스트 gift 이벤트 전송...");
    const result = await tikke?.relay?.testGift();
    if (result?.ok) addLog("✅ gift 전송 성공 (Worker 수신 확인)");
    else addLog(`❌ gift 전송 실패: ${result?.error ?? "알 수 없음"}`);
    await refreshStatus();
    setBusy(false);
  }

  async function handleTestChat() {
    setBusy(true);
    addLog("테스트 chat 이벤트 전송...");
    const result = await tikke?.relay?.testChat();
    if (result?.ok) addLog("✅ chat 전송 성공 (Worker 수신 확인)");
    else addLog(`❌ chat 전송 실패: ${result?.error ?? "알 수 없음"}`);
    await refreshStatus();
    setBusy(false);
  }

  async function handleCheckConnection() {
    setBusy(true);
    addLog("연결 확인 중...");
    const result = await tikke?.relay?.checkConnection();
    if (result?.ok) {
      const msg = `✅ 연결됨 — 현재 오버레이 연결 수: ${result.clientCount ?? 0}`;
      addLog(msg); setConnCheck(msg);
    } else {
      const msg = `❌ 연결 실패: ${result?.error ?? "알 수 없음"}`;
      addLog(msg); setConnCheck(msg);
    }
    setBusy(false);
  }

  async function handleRegenerate() {
    if (!confirm("roomId를 재생성하면 기존 오버레이 URL이 모두 무효화됩니다. 계속하시겠습니까?")) return;
    setBusy(true);
    addLog("roomId 재생성 중...");
    const result = await tikke?.relay?.regenerate();
    if (result?.ok) addLog(`✅ 새 roomId: ${result.roomId}`);
    else addLog(`❌ 재생성 실패: ${result?.error}`);
    await refreshStatus();
    setBusy(false);
  }

  function copyText(text: string, key: string) {
    tikke?.clipboard?.write(text).then(() => {
      setCopied(key);
      setTimeout(() => setCopied(null), 1800);
    }).catch(() => {});
  }

  function overlayUrl(id: string): string {
    if (!status?.roomId) return "roomId 없음";
    return `${OVERLAY_BASE}/${id}.html?room=${status.roomId}`;
  }

  const inputStyle: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "5px 10px", color: "var(--text-muted)",
    fontSize: 11, outline: "none", flex: 1,
    overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap",
  };

  const btnStyle = (color = "var(--primary)", disabled = false): React.CSSProperties => ({
    padding: "7px 16px", borderRadius: 6, fontSize: 12, fontWeight: 700,
    cursor: disabled ? "not-allowed" : "pointer",
    background: `${color}18`, border: `1px solid ${color}44`, color,
    opacity: disabled ? 0.5 : 1,
  });

  return (
    <div style={{ padding: 24, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 20 }}>
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 4 }}>클라우드 릴레이</h1>
        <p style={{ fontSize: 13, color: "var(--text-muted)" }}>
          TikTok LIVE Studio용 https 오버레이 연결 설정
        </p>
      </div>

      {/* 상태 카드 */}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>릴레이 상태</div>

        {[
          { label: "릴레이 URL", value: status?.relayUrl || RELAY_BASE },
          { label: "Room ID",   value: status?.roomId || "미생성" },
          { label: "토큰",      value: status?.hasToken ? "✅ 저장됨" : "❌ 없음" },
          { label: "마지막 성공", value: status?.lastSuccessAt ? new Date(status.lastSuccessAt).toLocaleTimeString("ko-KR") : "—" },
          { label: "마지막 오류", value: status?.lastError ?? "—" },
        ].map(({ label, value }) => (
          <div key={label} style={{ display: "flex", gap: 10, alignItems: "center" }}>
            <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 80, flexShrink: 0 }}>{label}</span>
            <span style={{ fontSize: 12, color: "var(--text)", fontFamily: "monospace", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{value}</span>
          </div>
        ))}

        {connCheck && (
          <div style={{ fontSize: 11, padding: "5px 10px", borderRadius: 6, background: connCheck.startsWith("✅") ? "rgba(52,211,153,0.1)" : "rgba(255,0,80,0.08)", color: connCheck.startsWith("✅") ? "#34D399" : "#f87171", border: `1px solid ${connCheck.startsWith("✅") ? "rgba(52,211,153,0.3)" : "rgba(255,0,80,0.2)"}` }}>
            {connCheck}
          </div>
        )}
      </div>

      {/* 컨트롤 버튼 */}
      <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
        <button style={btnStyle("var(--primary)", busy)} disabled={busy} onClick={() => void handleInit()}>🔌 초기화</button>
        <button style={btnStyle("#34D399", busy)} disabled={busy} onClick={() => void handleCheckConnection()}>📡 연결 확인</button>
        <button style={btnStyle("#FF0050", busy)} disabled={busy} onClick={() => void handleTestGift()}>🎁 테스트 Gift</button>
        <button style={btnStyle("#60A5FA", busy)} disabled={busy} onClick={() => void handleTestChat()}>💬 테스트 Chat</button>
        <button style={btnStyle("#F97316", busy)} disabled={busy} onClick={() => void handleRegenerate()}>🔄 roomId 재생성</button>
      </div>

      {/* 오버레이 URL 목록 */}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em", marginBottom: 4 }}>
          TikTok LIVE Studio 오버레이 URL
        </div>
        {OVERLAYS.map(({ id, name }) => (
          <div key={id} style={{ display: "flex", gap: 6, alignItems: "center" }}>
            <span style={{ fontSize: 12, minWidth: 100, flexShrink: 0 }}>{name}</span>
            <input readOnly value={overlayUrl(id)} style={inputStyle} />
            <button
              onClick={() => copyText(overlayUrl(id), id)}
              disabled={!status?.roomId}
              style={{
                padding: "4px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: status?.roomId ? "pointer" : "not-allowed", flexShrink: 0,
                background: copied === id ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.1)",
                border: `1px solid ${copied === id ? "rgba(52,211,153,0.3)" : "rgba(0,242,234,0.25)"}`,
                color: copied === id ? "#34D399" : "var(--primary)",
              }}
            >
              {copied === id ? "✓" : "복사"}
            </button>
          </div>
        ))}
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
          ⚠ writerToken은 URL에 포함되지 않습니다. 오버레이 URL만 TikTok LIVE Studio에 추가하세요.
        </div>
      </div>

      {/* 로그 */}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: 16, display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: "0.06em" }}>로그</div>
        <div style={{ fontFamily: "monospace", fontSize: 11, color: "var(--text-muted)", display: "flex", flexDirection: "column", gap: 2, maxHeight: 160, overflowY: "auto" }}>
          {log.length === 0 ? <span style={{ color: "var(--text-dim)" }}>로그 없음</span> : log.map((l, i) => (
            <span key={i} style={{ color: l.includes("✅") ? "#34D399" : l.includes("❌") ? "#f87171" : "var(--text-muted)" }}>{l}</span>
          ))}
        </div>
      </div>
    </div>
  );
}
