import React, { useState, useEffect, useCallback } from "react";
import { t, useLang } from "../i18n";
import { SLOT_MACHINE_CONFIG } from "../config/slotMachineOverlay";

interface OverlayStatus {
  running: boolean;
  httpPort: number;
  wsPort: number;
  clientCount: number;
}

interface OverlayMessage {
  type: string;
  payload?: unknown;
  text?: string;
  url?: string;
  intensity?: number;
  durationMs?: number;
}

type OverlayRuleType = "marquee" | "fireworks" | "slotmachine" | "sound" | "tts" | "video";

interface OverlayRule {
  id: string;
  triggerType: string;
  overlayType: OverlayRuleType;
  condition: { giftName?: string; giftId?: number; minDiamonds?: number; senderId?: string };
  config: {
    textTemplate?: string; durationMs?: number; intensity?: number;
    prizes?: string[]; slotItems?: { label: string; weight?: number }[];
    spinDurationMs?: number; showMs?: number; title?: string;
    soundId?: string;
    videoFile?: string; videoDurationMs?: number; streakMode?: "final" | "every";
    maxTriggersPerStream?: number;
  };
  maxTriggersPerStream: number;
  enabled: boolean;
  createdAt: number;
}


type TikkeWindow = {
  tikke?: {
    clipboard?: {
      write: (text: string) => Promise<void>;
    };
    settings?: {
      getAll: () => Promise<Record<string, unknown>>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    overlay?: {
      getStatus: () => Promise<OverlayStatus>;
      getUrls: () => Promise<Record<string, string>>;
      send: (msg: OverlayMessage) => Promise<void>;
    };
    overlayRules?: {
      list: () => Promise<OverlayRule[]>;
      add: (rule: OverlayRule) => Promise<{ error?: string }>;
      delete: (id: string) => Promise<void>;
      toggle: (id: string, enabled: boolean) => Promise<void>;
      newId: () => Promise<string>;
      setGlobalEnabled: (enabled: boolean) => Promise<void>;
    };
    videoFx?: {
      list: () => Promise<VideoFxEntry[]>;
      add: () => Promise<{ canceled?: boolean; error?: string; entry?: VideoFxEntry }>;
      delete: (id: string) => Promise<void>;
    };
  };
};

interface VideoFxEntry { id: string; name: string; file: string }

function getOverlay(): NonNullable<NonNullable<TikkeWindow["tikke"]>["overlay"]> | null {
  return (window as unknown as TikkeWindow).tikke?.overlay ?? null;
}

function getOverlayRules(): NonNullable<NonNullable<TikkeWindow["tikke"]>["overlayRules"]> | null {
  return (window as unknown as TikkeWindow).tikke?.overlayRules ?? null;
}

// ── URL Row ───────────────────────────────────────────────────────────────────

interface UrlRowProps {
  label: string;
  url: string;
}

function UrlRow({ label, url }: UrlRowProps): React.ReactElement {
  const [copied, setCopied] = useState(false);

  function copy(): void {
    const cb = (window as unknown as TikkeWindow).tikke?.clipboard;
    if (!cb) return;
    void cb.write(url).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  return (
    <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 7 }}>
      <span style={{ fontSize: 12, color: "var(--text-muted)", minWidth: 70, flexShrink: 0 }}>{label}</span>
      <code style={{ flex: 1, fontSize: 11, color: "var(--primary)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{url}</code>
      <button
        onClick={copy}
        style={{
          padding: "4px 10px",
          background: copied ? "rgba(52,211,153,0.15)" : "rgba(0,242,234,0.08)",
          border: `1px solid ${copied ? "rgba(52,211,153,0.3)" : "rgba(0,242,234,0.2)"}`,
          borderRadius: 5,
          color: copied ? "#34D399" : "var(--primary)",
          cursor: "pointer",
          fontSize: 11,
          fontWeight: 600,
          flexShrink: 0,
          minWidth: 52,
        }}
      >
        {copied ? "✓" : "복사"}
      </button>
    </div>
  );
}

// ── Test Button ───────────────────────────────────────────────────────────────

interface TestBtnProps {
  label: string;
  onClick: () => Promise<void>;
  color?: string;
}

function TestBtn({ label, onClick, color = "var(--primary)" }: TestBtnProps): React.ReactElement {
  const [busy, setBusy] = useState(false);
  async function handle(): Promise<void> {
    setBusy(true);
    try { await onClick(); } catch {}
    setTimeout(() => setBusy(false), 600);
  }
  return (
    <button
      onClick={() => void handle()}
      disabled={busy}
      style={{
        padding: "7px 14px",
        background: `${color}18`,
        border: `1px solid ${color}44`,
        borderRadius: 6,
        color,
        cursor: busy ? "not-allowed" : "pointer",
        fontSize: 12,
        fontWeight: 600,
        opacity: busy ? 0.6 : 1,
      }}
    >
      {busy ? "✓" : label}
    </button>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

const LOCAL_LABELS: Record<string, string> = {
  chat: "채팅", gift: "선물", marquee: "자막 롤",
  video: "영상", fireworks: "불꽃", translation: "번역 자막",
};

const EVENT_TYPE_OPTIONS = [
  { value: "gift", label: "선물" }, { value: "follow", label: "팔로우" },
  { value: "subscribe", label: "구독" }, { value: "member", label: "입장" }, { value: "*", label: "모든 이벤트" },
];

function RulesList(): React.ReactElement {
  const [rules, setRules] = useState<OverlayRule[]>([]);
  const [globalEnabled, setGlobalEnabled] = useState(true);
  const [showForm, setShowForm] = useState(false);
  const [triggerType, setTriggerType] = useState("gift");
  const [overlayType, setOverlayType] = useState<OverlayRuleType>("marquee");
  const [textTemplate, setTextTemplate] = useState("{nickname}님이 {giftName} 보내셨습니다!");
  const [durationMs, setDurationMs] = useState("6000");
  const [intensity, setIntensity] = useState("3");
  const [minDiamonds, setMinDiamonds] = useState("");
  const [giftName, setGiftName] = useState("");
  const [slotPrizes, setSlotPrizes] = useState(
    SLOT_MACHINE_CONFIG.items.map(i => `${i.icon ?? ""}${i.label}${i.weight !== 1 ? ` (${i.weight})` : ""}`).join("\n")
  );
  const [slotTitle, setSlotTitle] = useState(SLOT_MACHINE_CONFIG.title);
  const [slotSpinMs, setSlotSpinMs] = useState(String(SLOT_MACHINE_CONFIG.animation.spinDurationMs));
  const [soundId, setSoundId] = useState("");
  const [senderId, setSenderId] = useState("");
  const [videos, setVideos] = useState<VideoFxEntry[]>([]);
  const [videoId, setVideoId] = useState("");
  const [videoDurationMs, setVideoDurationMs] = useState("");
  const [streakMode, setStreakMode] = useState<"final" | "every">("every");
  const [maxTriggers, setMaxTriggers] = useState("0");
  const [saving, setSaving] = useState(false);

  const getVideoFx = () => (window as unknown as TikkeWindow).tikke?.videoFx ?? null;

  useEffect(() => {
    getOverlayRules()?.list().then(setRules).catch(() => {});
    getVideoFx()?.list().then(setVideos).catch(() => {});
  }, []);

  async function handleUploadVideo(): Promise<void> {
    const api = getVideoFx();
    if (!api) return;
    const r = await api.add();
    if (r.error) { alert(r.error); return; }
    if (r.entry) { setVideos((prev) => [...prev, r.entry as VideoFxEntry]); setVideoId(r.entry.id); }
  }

  async function handleAdd(): Promise<void> {
    const api = getOverlayRules();
    if (!api) return;
    setSaving(true);
    const id = await api.newId();
    const condition = {
      ...(giftName.trim() ? { giftName: giftName.trim() } : {}),
      ...(minDiamonds ? { minDiamonds: parseInt(minDiamonds) } : {}),
      ...(senderId.trim() ? { senderId: senderId.trim().replace(/^@/, "") } : {}),
    };
    const maxTriggersNum = parseInt(maxTriggers) || 0;
    let config: OverlayRule["config"] = { maxTriggersPerStream: maxTriggersNum };
    if (overlayType === "marquee") {
      config = { ...config, textTemplate: textTemplate || undefined, durationMs: parseInt(durationMs) || 6000 };
    } else if (overlayType === "fireworks") {
      config = { ...config, intensity: parseInt(intensity) || 3, durationMs: parseInt(durationMs) || 3000 };
    } else if (overlayType === "slotmachine") {
      const slotItems = slotPrizes.split("\n").map(s => s.trim()).filter(Boolean).map(line => {
        const wMatch = line.match(/\((\d+)\)\s*$/);
        const weight = wMatch ? parseInt(wMatch[1]) : 10;
        const label = line.replace(/\s*\(\d+\)\s*$/, "").trim();
        return { label, weight };
      });
      config = {
        ...config,
        slotItems,
        prizes: slotItems.map(i => i.label),
        spinDurationMs: parseInt(slotSpinMs) || SLOT_MACHINE_CONFIG.animation.spinDurationMs,
        showMs: SLOT_MACHINE_CONFIG.animation.showResultMs,
        title: slotTitle || SLOT_MACHINE_CONFIG.title,
      };
    } else if (overlayType === "sound") {
      config = { ...config, soundId: soundId.trim() || undefined };
    } else if (overlayType === "video") {
      const v = videos.find((x) => x.id === videoId);
      if (!v) { alert("재생할 영상을 선택하세요."); setSaving(false); return; }
      config = { ...config, videoFile: v.file, videoDurationMs: videoDurationMs ? parseInt(videoDurationMs) : undefined, streakMode };
    } else if (overlayType === "tts") {
      config = { ...config, textTemplate: textTemplate || undefined };
    }
    const rule: OverlayRule = {
      id, triggerType, overlayType, condition, config,
      maxTriggersPerStream: maxTriggersNum,
      enabled: true, createdAt: Date.now(),
    };
    await api.add(rule);
    setRules((prev) => [...prev, rule]);
    setShowForm(false);
    setSaving(false);
  }

  async function handleDelete(id: string): Promise<void> {
    await getOverlayRules()?.delete(id);
    setRules((prev) => prev.filter((r) => r.id !== id));
  }

  async function handleToggle(id: string, enabled: boolean): Promise<void> {
    await getOverlayRules()?.toggle(id, enabled);
    setRules((prev) => prev.map((r) => r.id === id ? { ...r, enabled } : r));
  }

  const inputStyle: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 5, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none", width: "100%" };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
        <button
          onClick={() => {
            const next = !globalEnabled;
            setGlobalEnabled(next);
            void getOverlayRules()?.setGlobalEnabled(next);
          }}
          style={{
            padding: "6px 12px", borderRadius: 6, cursor: "pointer", fontSize: 12, fontWeight: 700,
            background: globalEnabled ? "rgba(52,211,153,0.12)" : "rgba(255,0,80,0.1)",
            border: `1px solid ${globalEnabled ? "rgba(52,211,153,0.35)" : "rgba(255,0,80,0.3)"}`,
            color: globalEnabled ? "#34D399" : "var(--secondary)",
          }}
        >
          {globalEnabled ? t("규칙 ON") : t("규칙 OFF")}
        </button>
        {!showForm && (
          <button onClick={() => setShowForm(true)} style={{ flex: 1, padding: "6px 0", background: "transparent", border: "1px dashed rgba(0,242,234,0.3)", borderRadius: 7, color: "var(--primary)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>
            {t("+ 규칙 추가")}
          </button>
        )}
      </div>
      {showForm && (
        <div style={{ background: "var(--surface)", border: "1px solid rgba(0,242,234,0.2)", borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("트리거")}</div><select value={triggerType} onChange={(e) => setTriggerType(e.target.value)} style={inputStyle}>{EVENT_TYPE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}</select></div>
            <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("액션 타입")}</div><select value={overlayType} onChange={(e) => setOverlayType(e.target.value as OverlayRuleType)} style={inputStyle}><option value="marquee">{t("마퀴 텍스트")}</option><option value="fireworks">{t("불꽃 효과")}</option><option value="slotmachine">{t("🎰 벌칙머신")}</option><option value="sound">{t("🔊 사운드 재생")}</option><option value="video">{t("🎬 영상 재생")}</option><option value="tts">{t("🗣 TTS 읽기")}</option></select></div>
          </div>

          {/* 공통 조건 */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("선물 이름 (비워두면 전체)")}</div><input type="text" value={giftName} onChange={(e) => setGiftName(e.target.value)} style={inputStyle} placeholder={t("장미, 왕관 등")} /></div>
            <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("최소 다이아")}</div><input type="number" min={0} value={minDiamonds} onChange={(e) => setMinDiamonds(e.target.value)} style={inputStyle} placeholder={t("없음")} /></div>
          </div>
          <div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("보낸 시청자 아이디 (비워두면 전체 시청자)")}</div>
            <input type="text" value={senderId} onChange={(e) => setSenderId(e.target.value)} style={inputStyle} placeholder={t("@tiktok_id — 이 시청자가 보낼 때만 발동")} />
          </div>

          {/* 마퀴 설정 */}
          {overlayType === "marquee" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("텍스트 템플릿")}</div><input type="text" value={textTemplate} onChange={(e) => setTextTemplate(e.target.value)} style={inputStyle} placeholder={t("{nickname}님이 {giftName} 보내셨습니다!")} /></div>
              <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("지속시간(ms)")}</div><input type="number" value={durationMs} onChange={(e) => setDurationMs(e.target.value)} style={inputStyle} /></div>
            </div>
          )}

          {/* 불꽃 설정 */}
          {overlayType === "fireworks" && (
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("강도")}</div><input type="number" min={1} max={10} value={intensity} onChange={(e) => setIntensity(e.target.value)} style={inputStyle} /></div>
              <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>지속시간(ms)</div><input type="number" value={durationMs} onChange={(e) => setDurationMs(e.target.value)} style={inputStyle} /></div>
            </div>
          )}

          {/* 벌칙머신 설정 */}
          {overlayType === "slotmachine" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("제목")}</div><input type="text" value={slotTitle} onChange={(e) => setSlotTitle(e.target.value)} style={inputStyle} placeholder={t("선물 룰렛")} /></div>
              <div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("항목 목록 (한 줄에 하나)")}</div>
                <textarea value={slotPrizes} onChange={(e) => setSlotPrizes(e.target.value)} rows={4} style={{ ...inputStyle, resize: "none", lineHeight: 1.5 }} placeholder={"벌칙 1\n벌칙 2\n행운 🍀"} />
              </div>
              <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("스핀 시간(ms)")}</div><input type="number" value={slotSpinMs} onChange={(e) => setSlotSpinMs(e.target.value)} style={inputStyle} /></div>
            </div>
          )}

          {/* 사운드 설정 */}
          {overlayType === "sound" && (
            <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("사운드 ID (사운드 라이브러리에서 복사)")}</div><input type="text" value={soundId} onChange={(e) => setSoundId(e.target.value)} style={inputStyle} placeholder="sound-id" /></div>
          )}

          {/* 영상 설정 */}
          {overlayType === "video" && (
            <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
              <div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("재생할 영상")}</div>
                <div style={{ display: "flex", gap: 6 }}>
                  <select value={videoId} onChange={(e) => setVideoId(e.target.value)} style={{ ...inputStyle, flex: 1 }}>
                    <option value="">{t("영상 선택...")}</option>
                    {videos.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
                  </select>
                  <button onClick={() => void handleUploadVideo()} style={{ padding: "5px 12px", background: "var(--primary)", color: "#000", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 12, fontWeight: 700, flexShrink: 0 }}>{t("+ 업로드")}</button>
                  {videoId && <button onClick={() => { void getVideoFx()?.delete(videoId); setVideos((prev) => prev.filter((v) => v.id !== videoId)); setVideoId(""); }} style={{ padding: "5px 10px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 5, color: "var(--secondary)", cursor: "pointer", fontSize: 12, flexShrink: 0 }}>{t("삭제")}</button>}
                </div>
              </div>
              <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
                <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("재생 시간(ms) — 비워두면 영상 끝까지")}</div><input type="number" min={0} value={videoDurationMs} onChange={(e) => setVideoDurationMs(e.target.value)} style={inputStyle} placeholder={t("영상 길이만큼")} /></div>
                <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("연타 선물 처리")}</div><select value={streakMode} onChange={(e) => setStreakMode(e.target.value as "final" | "every")} style={inputStyle}><option value="every">{t("연타 중에도 매번 재생")}</option><option value="final">{t("연타 끝나면 1회 재생")}</option></select></div>
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{t("영상은")} <b>{t("영상 오버레이")}</b>{t('(오버레이 목록의 "영상") 브라우저 소스에서 재생됩니다. mp4/webm, 200MB 이하. Tikke와 방송 프로그램이 같은 PC여야 합니다.')}</div>
            </div>
          )}

          {/* TTS 설정 */}
          {overlayType === "tts" && (
            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>
                {t("TTS 텍스트")} <span style={{ opacity: 0.6 }}>({"{nickname}"} {"{giftName}"} {"{diamondCount}"} 사용 가능)</span>
              </div>
              <input type="text" value={textTemplate} onChange={(e) => setTextTemplate(e.target.value)} style={inputStyle} placeholder="{nickname}님이 {giftName} 보내셨습니다!" />
            </div>
          )}

          {/* 공통 — 방송당 최대 */}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
            <div><div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("방송당 최대 횟수 (0=무제한)")}</div><input type="number" min={0} value={maxTriggers} onChange={(e) => setMaxTriggers(e.target.value)} style={inputStyle} /></div>
          </div>

          <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
            <button onClick={() => setShowForm(false)} style={{ padding: "5px 14px", background: "transparent", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}>{t("취소")}</button>
            <button onClick={() => void handleAdd()} disabled={saving} style={{ padding: "5px 14px", background: "var(--primary)", color: "#000", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>{saving ? "..." : "추가"}</button>
          </div>
        </div>
      )}
      {rules.length === 0 && !showForm && (
        <div style={{ textAlign: "center", padding: "24px 0", color: "var(--text-muted)", fontSize: 13 }}>{t("규칙이 없습니다. 이벤트 발생 시 자동으로 오버레이를 트리거하는 규칙을 추가하세요.")}</div>
      )}
      {rules.map((rule) => (
        <div key={rule.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, opacity: rule.enabled ? 1 : 0.5 }}>
          <span style={{ fontSize: 11, padding: "2px 7px", borderRadius: 99, background: "rgba(0,242,234,0.1)", color: "var(--primary)", fontWeight: 700 }}>{rule.triggerType.toUpperCase()}</span>
          {(() => {
            const typeColors: Record<string, string> = { fireworks: "#FB923C", slotmachine: "#FFD700", sound: "#34D399", tts: "#A78BFA", video: "#F472B6" };
            const typeLabels: Record<string, string> = { marquee: "마퀴", fireworks: "불꽃", slotmachine: "🎰 벌칙", sound: "🔊 사운드", tts: "🗣 TTS", video: "🎬 영상" };
            const c = typeColors[rule.overlayType] ?? "var(--primary)";
            return <span style={{ fontSize: 11, padding: "2px 7px", borderRadius: 99, background: `${c}18`, color: c, fontWeight: 600 }}>→ {typeLabels[rule.overlayType] ?? rule.overlayType}</span>;
          })()}
          <span style={{ flex: 1, fontSize: 11, color: "var(--text-muted)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {rule.overlayType === "slotmachine" ? (rule.config.title ?? "벌칙머신") :
             rule.overlayType === "sound" ? (rule.config.soundId ?? "사운드 미설정") :
             rule.overlayType === "video" ? (videos.find((v) => v.file === rule.config.videoFile)?.name ?? rule.config.videoFile ?? "영상 미설정") :
             rule.config.textTemplate ?? (rule.overlayType === "fireworks" ? `강도 ${rule.config.intensity ?? 3}` : "")}
          </span>
          {rule.condition.giftName && <span style={{ fontSize: 10, color: "#FB923C" }}>🎁 {rule.condition.giftName}</span>}
          {rule.condition.senderId && <span style={{ fontSize: 10, color: "#F472B6" }}>@{rule.condition.senderId}</span>}
          {rule.condition.minDiamonds !== undefined && <span style={{ fontSize: 10, color: "#A78BFA" }}>≥{rule.condition.minDiamonds}💎</span>}
          {(rule.maxTriggersPerStream ?? 0) > 0 && <span style={{ fontSize: 10, color: "var(--text-muted)" }}>max {rule.maxTriggersPerStream}</span>}
          <button onClick={() => void handleToggle(rule.id, !rule.enabled)} style={{ padding: "3px 8px", background: rule.enabled ? "rgba(52,211,153,0.1)" : "transparent", border: `1px solid ${rule.enabled ? "rgba(52,211,153,0.3)" : "var(--border)"}`, borderRadius: 4, color: rule.enabled ? "#34D399" : "var(--text-muted)", cursor: "pointer", fontSize: 10, fontWeight: 700 }}>{rule.enabled ? "ON" : "OFF"}</button>
          <button onClick={() => void handleDelete(rule.id)} style={{ padding: "3px 8px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 4, color: "var(--secondary)", cursor: "pointer", fontSize: 11 }}>✕</button>
        </div>
      ))}
    </div>
  );
}

export function OverlaySettings(): React.ReactElement {
  useLang();   // 언어를 구독해야 바꿨을 때 다시 그려진다
  const [status, setStatus] = useState<OverlayStatus | null>(null);
  const [urls, setUrls] = useState<Record<string, string>>({});
  const [roomKey, setRoomKey] = useState("");
  const [roomKeyInput, setRoomKeyInput] = useState("");
  const [roomKeySaved, setRoomKeySaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<"rules" | "cloud">("cloud");

  const load = useCallback(async () => {
    const tikke = (window as unknown as TikkeWindow & { tikke?: { cloudOverlay?: { getUrls: () => Promise<Record<string, string>>; getRoomKey: () => Promise<string>; setRoomKey: (k: string) => Promise<void> } } }).tikke;
    try {
      if (tikke?.overlay) {
        const [s, u] = await Promise.all([tikke.overlay.getStatus(), tikke.overlay.getUrls()]);
        setStatus(s);
        setUrls(u);
      }
      if (tikke?.cloudOverlay) {
        const [, rk] = await Promise.all([
          tikke.cloudOverlay.getUrls(),
          tikke.cloudOverlay.getRoomKey(),
        ]);
        setRoomKey(rk);
        setRoomKeyInput(rk);
      }
    } catch (err) {
      console.error("[overlay-settings] load error:", err);
    }
  }, []);

  async function handleRoomKeySave(): Promise<void> {
    const k = roomKeyInput.trim().toLowerCase().replace(/[^a-z0-9]/g, "");
    if (!k || k.length < 8) return;
    const tikke = (window as unknown as TikkeWindow & { tikke?: { cloudOverlay?: { setRoomKey: (k: string) => Promise<void>; getUrls: () => Promise<Record<string, string>> } } }).tikke;
    await tikke?.cloudOverlay?.setRoomKey(k);
    setRoomKey(k);
    setRoomKeyInput(k);
    setRoomKeySaved(true);
    setTimeout(() => setRoomKeySaved(false), 2000);
    // URLs now managed in EventOverlay; no reload needed here
  }

  async function handleGenerateNewKey(): Promise<void> {
    const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
    const newKey = Array.from({ length: 12 }, () => chars[Math.floor(Math.random() * chars.length)]).join("");
    const tikke = (window as unknown as TikkeWindow & { tikke?: { cloudOverlay?: { setRoomKey: (k: string) => Promise<void> } } }).tikke;
    await tikke?.cloudOverlay?.setRoomKey(newKey);
    setRoomKey(newKey);
    setRoomKeyInput(newKey);
    setRoomKeySaved(true);
    setTimeout(() => setRoomKeySaved(false), 2000);
  }

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => clearInterval(timer);
  }, [load]);

  const sectionTitle = (title: string): React.ReactElement => (
    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.5, marginTop: 8 }}>{title}</div>
  );

  const inputStyle: React.CSSProperties = {
    flex: 1,
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: 5,
    padding: "7px 10px",
    color: "var(--text)",
    fontSize: 12,
    outline: "none",
  };

  return (
    <div style={{ padding: 24, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Header */}
      <div>
        <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 2 }}>{t("오버레이 설정")}</h1>
        <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
          {t("TikTok LIVE Studio 링크 소스용 로컬 오버레이 서버")}
        </p>
      </div>

      {error && (
        <div style={{ padding: "8px 12px", background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 6, fontSize: 12, color: "var(--secondary)" }}>
          {error}
        </div>
      )}

      {/* Tabs */}
      <div style={{ display: "flex", borderBottom: "1px solid var(--border)" }}>
        {(["cloud", "rules"] as const).map((tabId) => (
          <button key={tabId} onClick={() => setTab(tabId)} style={{ padding: "7px 18px", background: tab === tabId ? "rgba(0,242,234,0.1)" : "transparent", border: "none", borderBottom: `2px solid ${tab === tabId ? "var(--primary)" : "transparent"}`, color: tab === tabId ? "var(--primary)" : "var(--text-muted)", cursor: "pointer", fontSize: 13, fontWeight: tab === tabId ? 700 : 400 }}>
            {tabId === "cloud" ? t("☁ 클라우드 (HTTPS)") : t("오버레이 규칙")}
          </button>
        ))}
      </div>

      {tab === "rules" && <RulesList />}

      {tab === "cloud" && (
        <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ padding: "10px 14px", background: "rgba(0,242,234,0.05)", border: "1px solid rgba(0,242,234,0.15)", borderRadius: 8, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>
            {t("HTTPS로 안전하게 이벤트가 전달됩니다. TikTok LIVE Studio 지원.")}<br/>
            {t("Tikke가 실행 중일 때 이벤트가 전송됩니다.")}
          </div>
          {/* 방 키 관리 */}
          <div style={{ padding: "12px 14px", background: "rgba(167,139,250,0.05)", border: "1px solid rgba(167,139,250,0.2)", borderRadius: 8 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: "#A78BFA", marginBottom: 8, textTransform: "uppercase", letterSpacing: "0.06em" }}>
              {t("방 키 (Room Key)")}
            </div>
            <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 8, lineHeight: 1.6 }}>
              {t("TikTok LIVE Studio URL의")} <code style={{ color: "var(--text-muted)" }}>?room=</code> {t("뒤에 있는 키입니다.")}<br />
              {t("앱을 업데이트했다면 아래 URL을 복사해 TikTok LIVE Studio를 업데이트하세요.")}
            </div>
            <div style={{ display: "flex", gap: 8 }}>
              <input
                value={roomKeyInput}
                onChange={(e) => setRoomKeyInput(e.target.value)}
                placeholder={t("기존 방 키 입력 (예: kuxo0bckfr82)")}
                style={{ ...inputStyle, flex: 1, fontFamily: "monospace", fontSize: 12 }}
              />
              <button
                onClick={() => void handleRoomKeySave()}
                style={{ padding: "7px 14px", background: roomKeySaved ? "rgba(52,211,153,0.15)" : "rgba(167,139,250,0.12)", border: `1px solid ${roomKeySaved ? "rgba(52,211,153,0.4)" : "rgba(167,139,250,0.3)"}`, borderRadius: 6, color: roomKeySaved ? "#34D399" : "#A78BFA", fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}
              >
                {roomKeySaved ? t("✓ 저장됨") : t("저장")}
              </button>
              <button
                onClick={() => { if (window.confirm("새 키를 생성하면 TikTok LIVE Studio 모든 오버레이 URL을 교체해야 합니다. 계속할까요?")) void handleGenerateNewKey(); }}
                style={{ padding: "7px 14px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 6, color: "#FF0050", fontSize: 12, fontWeight: 700, cursor: "pointer", whiteSpace: "nowrap" }}
              >
                {t("🔄 새 키 생성")}
              </button>
            </div>
            {roomKey && (
              <div style={{ marginTop: 6, fontSize: 11, color: "var(--text-dim)" }}>
                {t("현재 방 키:")} <code style={{ color: "var(--primary)" }}>{roomKey}</code>
              </div>
            )}
          </div>

          <div style={{ fontSize: 11, color: "var(--text-muted)", padding: "8px 12px", background: "var(--surface-2)", borderRadius: 6, lineHeight: 1.6 }}>
            {t("💡 이벤트 오버레이 탭에서 URL 복사 · 테스트 전송 · 카드별 설정(⚙)을 이용하세요.")}
          </div>
        </div>
      )}

    </div>
  );
}
