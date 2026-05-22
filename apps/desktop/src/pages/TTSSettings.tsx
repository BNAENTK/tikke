import React, { useState, useEffect, useCallback } from "react";
import { useHasLockAccess } from "../hooks/useAccessTier";
import { useTTSStore, type TTSConfig, type TTSProvider, type MvpUser, DEFAULT_MVP_USER } from "../stores/ttsStore";
import { stopTTS } from "../hooks/useTTSEngine";

type TikkeWindow = {
  tikke?: {
    settings?: {
      set: (key: string, value: unknown) => Promise<void>;
    };
    tts?: {
      synthesize: (req: Record<string, unknown>) => Promise<{ audioBase64?: string; audioUrl?: string; useWebSpeech?: boolean; wsVoiceName?: string; error?: string }>;
    };
  };
};

// ── Helpers ───────────────────────────────────────────────────────────────────

const CONFIG_KEY_MAP: Record<keyof TTSConfig, string> = {
  enabled: "ttsEnabled",
  provider: "ttsProvider",
  voiceName: "ttsVoiceName",
  rate: "ttsRate",
  pitch: "ttsPitch",
  volume: "ttsVolume",
  tiktokSessionId: "ttsTiktokSessionId",
  tiktokVoiceId: "ttsTiktokVoiceId",
  readUsername: "ttsReadUsername",
  eventChat: "ttsEventChat",
  eventGift: "ttsEventGift",
  eventFollow: "ttsEventFollow",
  eventMember: "ttsEventMember",
  eventShare: "ttsEventShare",
  eventSubscribe: "ttsEventSubscribe",
  giftMinDiamonds: "ttsGiftMinDiamonds",
  maxTextLength: "ttsMaxTextLength",
  profanityFilter: "ttsProfanityFilter",
  filterEmoji: "ttsFilterEmoji",
  allowNormal: "ttsAllowNormal",
  allowFollowers: "ttsAllowFollowers",
  allowSubscribers: "ttsAllowSubscribers",
  allowModerators: "ttsAllowModerators",
  allowTeamMembers: "ttsAllowTeamMembers",
  teamMembersMinLevel: "ttsTeamMembersMinLevel",
  allowTopGifters: "ttsAllowTopGifters",
  topGiftersTopN: "ttsTopGiftersTopN",
  allowMvpUsers: "ttsAllowMvpUsers",
  mvpUsers: "ttsMvpUsers",
  blockedUsers: "ttsBlockedUsers",
  edgeVoiceName: "ttsEdgeVoiceName",
  googleSpeechV2Key: "ttsGoogleSpeechV2Key",
  googleSpeechV2Lang: "ttsGoogleSpeechV2Lang",
  googleSpeechV2Gender: "ttsGoogleSpeechV2Gender",
  googleSpeechV2Speed: "ttsGoogleSpeechV2Speed",
  googleSpeechV2Pitch: "ttsGoogleSpeechV2Pitch",
  supertoneToken: "ttsSupertoneToken",
  supertoneVoiceId: "ttsSupertoneVoiceId",
  supertoneStyle: "ttsSupertoneStyle",
  supertoneModel: "ttsSupertoneModel",
  supertoneLanguage: "ttsSupertoneLanguage",
  supertonic3Voice: "ttsSupertonic3Voice",
  supertonic3Lang: "ttsSupertonic3Lang",
  supertonic3Steps: "ttsSupertonic3Steps",
};

const TIKTOK_VOICES: { group: string; voices: { value: string; label: string }[] }[] = [
  {
    group: "한국어",
    voices: [
      { value: "kr_002", label: "kr_002 — 한국어 남성" },
      { value: "kr_003", label: "kr_003 — 한국어 여성" },
      { value: "kr_004", label: "kr_004 — 한국어 남성 2" },
    ],
  },
  {
    group: "Google Speech API v2 (한국어)",
    voices: [
      { value: "gspeech:ko-KR:female", label: "Default Voice (한국어 여성)" },
      { value: "gspeech:ko-KR:male",   label: "한국어 남성" },
    ],
  },
  {
    group: "Google Speech API v2 한글X",
    voices: [
      { value: "gspeech:en-US:female", label: "English (US) Female 한글X" },
      { value: "gspeech:en-US:male",   label: "English (US) Male 한글X" },
      { value: "gspeech:ja-JP:female", label: "日本語 Female 한글X" },
      { value: "gspeech:zh-CN:female", label: "中文 Female 한글X" },
    ],
  },
  {
    group: "Google TTS 한글X",
    voices: [
      { value: "google:en-US", label: "Google US English 한글X" },
      { value: "google:en-GB", label: "Google UK English Female 한글X" },
      { value: "google:en-GB-male", label: "Google UK English Male 한글X" },
      { value: "google:de", label: "Google Deutsch 한글X" },
      { value: "google:es", label: "Google español 한글X" },
      { value: "google:es-US", label: "Google español de Estados Unidos 한글X" },
      { value: "google:fr", label: "Google français 한글X" },
      { value: "google:hi", label: "Google हिन्दी 한글X" },
      { value: "google:id", label: "Google Bahasa Indonesia 한글X" },
      { value: "google:it", label: "Google italiano 한글X" },
      { value: "google:ja", label: "Google 日本語 한글X" },
      { value: "google:nl", label: "Google Nederlands 한글X" },
      { value: "google:pl", label: "Google polski 한글X" },
      { value: "google:pt-BR", label: "Google português do Brasil 한글X" },
      { value: "google:ru", label: "Google русский 한글X" },
      { value: "google:zh-CN", label: "Google 普通话（中国大陆）한글X" },
      { value: "google:zh-HK", label: "Google 粤語（香港）한글X" },
      { value: "google:zh-TW", label: "Google 國語（臺灣）한글X" },
    ],
  },
  {
    group: "영어 (일반) 한글X",
    voices: [
      { value: "en_us_001", label: "en_us_001 — US 여성 1" },
      { value: "en_us_002", label: "en_us_002 — US 여성 2" },
      { value: "en_us_006", label: "en_us_006 — US 남성 1" },
      { value: "en_us_007", label: "en_us_007 — US 남성 2" },
      { value: "en_us_009", label: "en_us_009 — US 남성 3" },
      { value: "en_us_010", label: "en_us_010 — US 남성 4" },
      { value: "en_au_001", label: "en_au_001 — AU 여성" },
      { value: "en_au_002", label: "en_au_002 — AU 남성" },
      { value: "en_uk_001", label: "en_uk_001 — UK 남성 1" },
      { value: "en_uk_003", label: "en_uk_003 — UK 남성 2" },
    ],
  },
  {
    group: "영어 (캐릭터/특수) 한글X",
    voices: [
      { value: "en_male_funny", label: "en_male_funny — Wacky" },
      { value: "en_female_emotional", label: "en_female_emotional — Peaceful" },
      { value: "en_male_narration", label: "en_male_narration — Narrator" },
      { value: "en_male_cody", label: "en_male_cody — Serious" },
    ],
  },
  {
    group: "영어 (Disney/특수 캐릭터) 한글X",
    voices: [
      { value: "en_us_ghostface", label: "en_us_ghostface — Ghost Face" },
      { value: "en_us_chewbacca", label: "en_us_chewbacca — Chewbacca" },
      { value: "en_us_c3po", label: "en_us_c3po — C-3PO" },
      { value: "en_us_stitch", label: "en_us_stitch — Stitch" },
      { value: "en_us_stormtrooper", label: "en_us_stormtrooper — Stormtrooper" },
      { value: "en_us_rocket", label: "en_us_rocket — Rocket" },
      { value: "en_female_madam_leota", label: "en_female_madam_leota — Madame Leota" },
      { value: "en_male_ghosthost", label: "en_male_ghosthost — Ghost Host" },
      { value: "en_male_pirate", label: "en_male_pirate — Pirate" },
    ],
  },
  {
    group: "노래 (보컬) 한글X",
    voices: [
      { value: "en_random_singing", label: "en_random_singing — Random Singing" },
      { value: "en_female_f08_salut_damour", label: "en_female_f08_salut_damour — Alto" },
      { value: "en_male_m03_lobby", label: "en_male_m03_lobby — Tenor" },
      { value: "en_male_m03_sunshine_soon", label: "en_male_m03_sunshine_soon — Sunshine Soon" },
      { value: "en_female_f08_warmy_breeze", label: "en_female_f08_warmy_breeze — Warmy Breeze" },
      { value: "en_female_ht_f08_glorious", label: "en_female_ht_f08_glorious — Glorious" },
      { value: "en_male_sing_funny_it_goes_up", label: "en_male_sing_funny_it_goes_up — It Goes Up" },
      { value: "en_male_m2_xhxs_m03_silly", label: "en_male_m2_xhxs_m03_silly — Chipmunk" },
      { value: "en_female_ht_f08_wonderful_world", label: "en_female_ht_f08_wonderful_world — Dramatic" },
    ],
  },
  {
    group: "일본어 한글X",
    voices: [
      { value: "jp_001", label: "jp_001 — 일본어 여성 1" },
      { value: "jp_003", label: "jp_003 — 일본어 여성 2" },
      { value: "jp_005", label: "jp_005 — 일본어 여성 3" },
      { value: "jp_006", label: "jp_006 — 일본어 남성" },
    ],
  },
  {
    group: "기타 언어 한글X",
    voices: [
      { value: "fr_001", label: "fr_001 — 프랑스어 남성 1" },
      { value: "fr_002", label: "fr_002 — 프랑스어 남성 2" },
      { value: "de_001", label: "de_001 — 독일어 여성" },
      { value: "de_002", label: "de_002 — 독일어 남성" },
      { value: "es_002", label: "es_002 — 스페인어 남성" },
      { value: "es_mx_002", label: "es_mx_002 — 멕시코 스페인어 남성" },
      { value: "br_001", label: "br_001 — 포르투갈어 BR 여성 1" },
      { value: "br_003", label: "br_003 — 포르투갈어 BR 여성 2" },
      { value: "br_004", label: "br_004 — 포르투갈어 BR 여성 3" },
      { value: "br_005", label: "br_005 — 포르투갈어 BR 남성" },
      { value: "id_001", label: "id_001 — 인도네시아어 여성" },
    ],
  },
];

const EDGE_VOICES: { group: string; voices: { value: string; label: string }[] }[] = [
  {
    group: "한국어",
    voices: [
      { value: "ko-KR-SunHiNeural", label: "SunHi — 여성 (기본)" },
      { value: "ko-KR-InJoonNeural", label: "InJoon — 남성" },
      { value: "ko-KR-HyunsuNeural", label: "Hyunsu — 남성 2" },
    ],
  },
  {
    group: "영어 한글X",
    voices: [
      { value: "en-US-AriaNeural", label: "Aria — US 여성" },
      { value: "en-US-JennyNeural", label: "Jenny — US 여성 2" },
      { value: "en-US-GuyNeural", label: "Guy — US 남성" },
      { value: "en-US-DavisNeural", label: "Davis — US 남성 2" },
      { value: "en-GB-SoniaNeural", label: "Sonia — UK 여성" },
      { value: "en-GB-RyanNeural", label: "Ryan — UK 남성" },
    ],
  },
  {
    group: "일본어 한글X",
    voices: [
      { value: "ja-JP-NanamiNeural", label: "Nanami — 여성" },
      { value: "ja-JP-KeitaNeural", label: "Keita — 남성" },
    ],
  },
  {
    group: "중국어 한글X",
    voices: [
      { value: "zh-CN-XiaoxiaoNeural", label: "Xiaoxiao — 여성 (표준어)" },
      { value: "zh-CN-YunxiNeural", label: "Yunxi — 남성 (표준어)" },
      { value: "zh-TW-HsiaoChenNeural", label: "HsiaoChen — 여성 (번체)" },
    ],
  },
];


async function playBase64Audio(base64: string, volume: number, rate: number, pitch: number): Promise<void> {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  const audioCtx = new AudioContext();
  try {
    const audioBuffer = await audioCtx.decodeAudioData(bytes.buffer);
    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = rate;
    source.detune.value = (pitch - 1.0) * 1200;
    const gain = audioCtx.createGain();
    gain.gain.value = volume;
    source.connect(gain);
    gain.connect(audioCtx.destination);
    await new Promise<void>((resolve, reject) => {
      source.onended = () => resolve();
      source.addEventListener("error", () => reject(new Error("재생 중 오류")));
      source.start(0);
    });
  } finally {
    void audioCtx.close();
  }
}

function MvpTestButton({ mvpUser, testText, config }: { mvpUser: MvpUser; testText: string; config: TTSConfig }): React.ReactElement {
  const [err, setErr] = React.useState("");
  const [busy, setBusy] = React.useState(false);

  async function handleTest(): Promise<void> {
    if (!testText.trim() || busy) return;
    setErr(""); setBusy(true);
    const effectiveProvider = (mvpUser.provider || config.provider) as string;
    try {
      if (effectiveProvider === "webspeech") {
        speechSynthesis.cancel();
        const u = new SpeechSynthesisUtterance(testText);
        u.rate = mvpUser.rate; u.pitch = mvpUser.pitch; u.volume = mvpUser.volume; u.lang = "ko-KR";
        const v = speechSynthesis.getVoices().find((v) => v.name === (mvpUser.voiceName || ""));
        if (v) u.voice = v;
        speechSynthesis.speak(u);
      } else {
        const tikke = (window as unknown as TikkeWindow).tikke;
        if (!tikke?.tts?.synthesize) return;
        const result = await tikke.tts.synthesize({
          provider: effectiveProvider,
          text: testText,
          tiktokSessionId: config.tiktokSessionId,
          tiktokVoiceId: mvpUser.tiktokVoiceId || config.tiktokVoiceId,
          edgeVoiceName: mvpUser.edgeVoiceName || config.edgeVoiceName,
          rate: mvpUser.rate,
          pitch: mvpUser.pitch,
          supertoneToken: config.supertoneToken,
          supertoneVoiceId: mvpUser.supertoneVoiceId || config.supertoneVoiceId,
          supertoneStyle: mvpUser.supertoneStyle || config.supertoneStyle,
          supertoneModel: mvpUser.supertoneModel || config.supertoneModel,
          supertoneLanguage: mvpUser.supertoneLanguage || config.supertoneLanguage,
        });
        if (result.error) { setErr(result.error); return; }
        if (result.audioBase64) await playBase64Audio(result.audioBase64, mvpUser.volume, mvpUser.rate, mvpUser.pitch);
      }
    } catch (e) { setErr(String(e)); }
    finally { setBusy(false); }
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
      <button
        onClick={() => void handleTest()}
        disabled={!testText.trim() || busy}
        style={{
          padding: "6px 14px", fontSize: 11, fontWeight: 700, borderRadius: 5,
          cursor: busy ? "wait" : "pointer",
          background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)",
          color: "var(--primary)",
        }}
      >{busy ? "재생 중..." : "▷ 테스트"}</button>
      {err && <div style={{ fontSize: 11, color: "#f87171" }}>{err}</div>}
    </div>
  );
}

async function saveSetting(key: keyof TTSConfig, value: unknown): Promise<void> {
  const tikke = (window as unknown as TikkeWindow).tikke;
  const stored = Array.isArray(value) ? JSON.stringify(value) : value;
  await tikke?.settings?.set(CONFIG_KEY_MAP[key], stored);
}

function formatTime(ts: number): string {
  return new Date(ts).toLocaleTimeString("ko-KR", {
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
}

// ── Sub-components ────────────────────────────────────────────────────────────

interface ToggleProps {
  label: string;
  value: boolean;
  onChange: (v: boolean) => void;
  description?: string;
}

function Toggle({ label, value, onChange, description }: ToggleProps): React.ReactElement {
  return (
    <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", padding: "10px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8 }}>
      <div>
        <div style={{ fontSize: 13, color: "var(--text)", fontWeight: 500 }}>{label}</div>
        {description && <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>{description}</div>}
      </div>
      <button
        onClick={() => onChange(!value)}
        style={{
          width: 42,
          height: 24,
          borderRadius: 12,
          border: "none",
          background: value ? "var(--primary)" : "rgba(255,255,255,0.1)",
          cursor: "pointer",
          position: "relative",
          flexShrink: 0,
          transition: "background 0.15s",
        }}
      >
        <div
          style={{
            width: 18,
            height: 18,
            borderRadius: "50%",
            background: "#fff",
            position: "absolute",
            top: 3,
            left: value ? 21 : 3,
            transition: "left 0.15s",
          }}
        />
      </button>
    </div>
  );
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  displayValue: string;
  onChange: (v: number) => void;
  onCommit: (v: number) => void;
}

function SliderRow({ label, value, min, max, step, displayValue, onChange, onCommit }: SliderRowProps): React.ReactElement {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: 12, padding: "10px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8 }}>
      <span style={{ fontSize: 13, color: "var(--text)", minWidth: 60 }}>{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(parseFloat(e.target.value))}
        onMouseUp={(e) => onCommit(parseFloat((e.target as HTMLInputElement).value))}
        onTouchEnd={(e) => onCommit(parseFloat((e.target as HTMLInputElement).value))}
        style={{ flex: 1, accentColor: "var(--primary)", cursor: "pointer" }}
      />
      <span style={{ fontSize: 12, color: "var(--text-muted)", minWidth: 36, textAlign: "right" }}>{displayValue}</span>
    </div>
  );
}

// ── TikTok Login Panel ────────────────────────────────────────────────────────

type TikkeWindowFull = {
  tikke?: {
    settings?: { set: (key: string, value: unknown) => Promise<void> };
    tts?: {
      tiktokLogin: () => Promise<{ sessionId?: string; error?: string }>;
      supertoneLogin: () => Promise<{ token?: string; error?: string }>;
    };
    supertonic3?: {
      status: () => Promise<"stopped" | "starting" | "running" | "error">;
      checkInstalled: () => Promise<boolean>;
      install: () => Promise<{ ok: boolean; log: string }>;
      start: () => Promise<{ ok: boolean; status?: string; error?: string }>;
      stop: () => Promise<{ ok: boolean }>;
      onInstallLog: (cb: (line: string) => void) => (() => void);
        onStarted: (cb: (result: { ok: boolean; status?: string; error?: string }) => void) => (() => void);
    };
  };
};

// ── Supertonic 3 Panel ────────────────────────────────────────────────────────

const SUPERTONIC3_VOICES = ["M1","M2","M3","M4","M5","F1","F2","F3","F4","F5"];
const SUPERTONIC3_LANGS = [
  { code: "ko", label: "한국어" }, { code: "en", label: "English" },
  { code: "ja", label: "日本語" }, { code: "zh", label: "中文" },
  { code: "es", label: "Español" }, { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" }, { code: "it", label: "Italiano" },
  { code: "pt", label: "Português" }, { code: "ru", label: "Русский" },
  { code: "na", label: "자동 감지" },
];

interface Supertonic3PanelProps {
  config: TTSConfig;
  update: <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => Promise<void>;
  inputStyle: React.CSSProperties;
}

function parseProgress(log: string): number {
  // tqdm 형식에서 퍼센트 추출: "N%" 또는 "N/M"
  const lines = log.split("\n");
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i];
    const pctMatch = line.match(/(\d+)%/);
    if (pctMatch) return Math.min(100, parseInt(pctMatch[1]));
    const fracMatch = line.match(/(\d+)\/(\d+)/);
    if (fracMatch) {
      const cur = parseInt(fracMatch[1]), total = parseInt(fracMatch[2]);
      if (total > 0) return Math.min(100, Math.round(cur / total * 100));
    }
  }
  return 0;
}

function Supertonic3Panel({ config, update, inputStyle }: Supertonic3PanelProps): React.ReactElement {
  const [serverStatus, setServerStatus] = React.useState<"stopped"|"starting"|"running"|"error">("stopped");
  const [busy, setBusy] = React.useState(false);
  const [phase, setPhase] = React.useState<"idle"|"installing"|"starting">("idle");
  const [installLog, setInstallLog] = React.useState("");
  const [progress, setProgress] = React.useState(0);
  const [errMsg, setErrMsg] = React.useState("");

  const tikke = (window as unknown as TikkeWindowFull).tikke;

  React.useEffect(() => {
    void tikke?.supertonic3?.status?.().then((st) => { if (st) setServerStatus(st); });
    const unsubLog = tikke?.supertonic3?.onInstallLog?.((line) => {
      setInstallLog((prev) => {
        const next = prev + line;
        setProgress(parseProgress(next));
        return next;
      });
    });
    const unsubStarted = tikke?.supertonic3?.onStarted?.((result) => {
      setPhase("idle"); setBusy(false); setProgress(0);
      if (result.ok) { setServerStatus("running"); setErrMsg(""); }
      else { setServerStatus("error"); setErrMsg(result.error ?? "시작 실패"); }
    });
    return () => { unsubLog?.(); unsubStarted?.(); };
  }, []);

  const statusColor = serverStatus === "running" ? "#00FFA3" : serverStatus === "starting" ? "#FFC857" : serverStatus === "error" ? "#FF2D87" : "#7A7A90";
  const statusLabel = serverStatus === "running" ? "실행 중" : phase === "installing" ? "설치 중..." : phase === "starting" ? "모델 로딩..." : serverStatus === "error" ? "오류" : "정지";

  async function handleStart(): Promise<void> {
    setBusy(true); setErrMsg(""); setInstallLog(""); setServerStatus("starting");
    setPhase("installing");
    // IPC 즉시 반환 — 실제 완료는 onStarted 이벤트로 수신
    const res = await tikke?.supertonic3?.start?.();
    if (res?.status === "starting") {
      // 정상: 백그라운드 진행 중, onStarted 이벤트 대기
      setPhase("starting");
    } else {
      // 오류 (이미 실행 중 등)
      setPhase("idle"); setBusy(false);
      if (res?.ok) setServerStatus("running");
      else { setServerStatus("error"); setErrMsg(res?.error ?? "시작 실패"); }
    }
  }

  async function handleStop(): Promise<void> {
    await tikke?.supertonic3?.stop?.();
    setServerStatus("stopped"); setPhase("idle"); setInstallLog("");
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* 서버 상태 */}
      <div style={{ padding: "10px 14px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)", borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: statusColor, boxShadow: serverStatus === "running" ? `0 0 8px ${statusColor}` : "none", display: "inline-block", flexShrink: 0 }} />
          <span style={{ fontSize: 12, fontWeight: 700, flex: 1 }}>Supertonic 3 — {statusLabel}</span>
          {serverStatus !== "running" ? (
            <button onClick={() => void handleStart()} disabled={busy}
              style={{ padding: "4px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: busy ? "not-allowed" : "pointer", background: "rgba(0,255,163,0.1)", border: "1px solid rgba(0,255,163,0.3)", color: "#00FFA3" }}>
              {busy ? "..." : "▶ 시작"}
            </button>
          ) : (
            <button onClick={() => void handleStop()}
              style={{ padding: "4px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: "pointer", background: "rgba(255,45,135,0.1)", border: "1px solid rgba(255,45,135,0.3)", color: "var(--secondary)" }}>
              ■ 정지
            </button>
          )}
        </div>
        {errMsg && <div style={{ fontSize: 11, color: "var(--secondary)", whiteSpace: "pre-wrap" }}>{errMsg}</div>}
        {busy && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-dim)" }}>
              <span>{phase === "installing" ? "설치 / 다운로드 중..." : "서버 시작 중..."}</span>
              {progress > 0 && <span>{progress}%</span>}
            </div>
            <div style={{ height: 4, background: "rgba(255,255,255,0.08)", borderRadius: 2, overflow: "hidden" }}>
              <div style={{
                height: "100%", borderRadius: 2,
                background: "linear-gradient(90deg, var(--primary), #7C3AED)",
                width: progress > 0 ? `${progress}%` : "100%",
                transition: progress > 0 ? "width 0.3s ease" : "none",
                animation: progress === 0 ? "supertonic-indeterminate 1.5s ease-in-out infinite" : "none",
              }} />
            </div>
          </div>
        )}
        <div style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.5 }}>
          Python 필요 · 미설치 시 자동 설치 진행 · 첫 시작 시 모델 ~400MB 다운로드 (이후 완전 오프라인)
        </div>
      </div>

      {/* 음성 설정 */}
      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>내장 음성</div>
          <select value={config.supertonic3Voice ?? "M1"} onChange={(e) => void update("supertonic3Voice" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])} style={{ ...inputStyle, width: "100%" }}>
            {SUPERTONIC3_VOICES.map(v => <option key={v} value={v}>{v.startsWith("M") ? `🎤 ${v} (남성)` : `🎙 ${v} (여성)`}</option>)}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>언어</div>
          <select value={config.supertonic3Lang ?? "ko"} onChange={(e) => void update("supertonic3Lang" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])} style={{ ...inputStyle, width: "100%" }}>
            {SUPERTONIC3_LANGS.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </div>
      </div>

      {/* 품질 */}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 60 }}>품질 (steps)</span>
        <input type="range" min={5} max={12} step={1} value={config.supertonic3Steps ?? 8}
          onChange={(e) => void update("supertonic3Steps" as keyof TTSConfig, Number(e.target.value) as TTSConfig[keyof TTSConfig])}
          style={{ flex: 1, accentColor: "var(--primary)" }} />
        <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 24 }}>{config.supertonic3Steps ?? 8}</span>
      </div>
      <div style={{ fontSize: 11, color: "var(--text-dim)" }}>5 = 빠름/저품질 · 12 = 느림/고품질 (기본 8)</div>
    </div>
  );
}

// ── Supertone Panel ───────────────────────────────────────────────────────────

interface SupertonePanelProps {
  config: TTSConfig;
  update: <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => Promise<void>;
  inputStyle: React.CSSProperties;
  externalVoices?: { id: string; name: string; styles: { id: string; name: string }[] }[];
}

const SUPERTONE_VOICES_CACHE_KEY = "supertoneVoicesCache";

function SupertonePanel({ config, update, inputStyle, externalVoices }: SupertonePanelProps): React.ReactElement {
  type VoiceStyle = { id: string; name: string };
  type Voice = { id: string; name: string; styles: VoiceStyle[] };

  const [loginStatus, setLoginStatus] = React.useState<"idle" | "loading" | "ok" | "error">("idle");
  const [loginError, setLoginError] = React.useState("");
  const [voices, setVoices] = React.useState<Voice[]>(externalVoices ?? []);
  const [loadingVoices, setLoadingVoices] = React.useState(false);

  // externalVoices가 로드되면 동기화
  React.useEffect(() => {
    if (externalVoices && externalVoices.length > 0) setVoices(externalVoices);
  }, [externalVoices]);

  type SupTikke = { tts?: { supertoneLogin: () => Promise<{ token?: string; error?: string }>; supertoneVoices: () => Promise<{ items?: unknown[]; error?: string }> } };
  const tikke = (window as unknown as { tikke?: SupTikke }).tikke;

  // 음성 목록 로드 — CORS 우회를 위해 IPC 경유
  React.useEffect(() => {
    const cached = sessionStorage.getItem(SUPERTONE_VOICES_CACHE_KEY);
    if (cached) {
      try { setVoices(JSON.parse(cached)); return; } catch {}
    }
    setLoadingVoices(true);
    const doLoad = async () => {
      try {
        const result = await tikke?.tts?.supertoneVoices();
        if (!result || result.error || !result.items) return;
        type RawVoice = { id: string; name: string; styles?: { id: string; style: string }[] };
        const list = (result.items as RawVoice[]).map(v => ({
          id: v.id,
          name: v.name,
          styles: (v.styles ?? []).map(s => ({ id: s.id, name: s.style })),
        }));
        setVoices(list);
        sessionStorage.setItem(SUPERTONE_VOICES_CACHE_KEY, JSON.stringify(list));
      } catch {}
      setLoadingVoices(false);
    };
    void doLoad();
  }, [tikke]);

  const selectedVoice = voices.find(v => v.id === config.supertoneVoiceId);
  // 음성 변경 시 또는 UUID 스타일 → 스타일 초기화
  React.useEffect(() => {
    const s = config.supertoneStyle;
    if (!s) return;
    const isUUID = s.length > 20;
    const validStyles = selectedVoice?.styles.map(st => st.name) ?? [];
    const isInvalid = isUUID || (validStyles.length > 0 && !validStyles.includes(s));
    if (isInvalid) void update("supertoneStyle" as keyof TTSConfig, "" as TTSConfig[keyof TTSConfig]);
  }, [config.supertoneVoiceId, config.supertoneStyle, selectedVoice]);

  const handleLogin = async () => {
    setLoginStatus("loading");
    setLoginError("");
    const result = await tikke?.tts?.supertoneLogin();
    if (result?.token) {
      setLoginStatus("ok");
      void update("supertoneToken" as keyof TTSConfig, result.token as TTSConfig[keyof TTSConfig]);
    } else {
      setLoginStatus("error");
      setLoginError(result?.error ?? "로그인 실패");
    }
  };

  const isLoggedIn = !!config.supertoneToken;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* 설명 */}
      <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6, padding: "8px 10px", background: "rgba(96,165,250,0.05)", borderRadius: 6, border: "1px solid rgba(96,165,250,0.15)" }}>
        감정 표현 AI 음성. 한국어·영어·일본어 지원. 로그인 후 사용 가능.
      </div>

      {/* 로그인 상태 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
        {isLoggedIn
          ? <span style={{ fontSize: 12, color: "#34D399" }}>✓ 연결됨</span>
          : <span style={{ fontSize: 12, color: "var(--text-muted)" }}>로그인 필요</span>
        }
        <button
          onClick={() => void handleLogin()}
          disabled={loginStatus === "loading"}
          style={{ padding: "5px 14px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(96,165,250,0.15)", border: "1px solid rgba(96,165,250,0.4)", color: "#60A5FA" }}
        >
          {loginStatus === "loading" ? "로그인 중..." : isLoggedIn ? "재로그인" : "로그인"}
        </button>
        {isLoggedIn && (
          <button
            onClick={() => void update("supertoneToken" as keyof TTSConfig, "" as TTSConfig[keyof TTSConfig])}
            style={{ padding: "5px 10px", fontSize: 11, borderRadius: 6, cursor: "pointer", background: "rgba(239,68,68,0.1)", border: "1px solid rgba(239,68,68,0.3)", color: "#f87171" }}
          >로그아웃</button>
        )}
      </div>

      {loginStatus === "error" && (
        <div style={{ fontSize: 11, color: "#f87171", padding: "5px 10px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 5 }}>
          {loginError}
        </div>
      )}

      {/* 음성 선택 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <label style={{ fontSize: 11, color: "var(--text-muted)" }}>음성 {loadingVoices && "(로딩 중...)"}</label>
        <select
          value={config.supertoneVoiceId ?? ""}
          onChange={(e) => void update("supertoneVoiceId" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])}
          style={inputStyle}
        >
          <option value="">음성 선택...</option>
          {voices.map(v => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
      </div>

      {/* 스타일 선택 */}
      {selectedVoice && selectedVoice.styles.length > 0 && (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          <label style={{ fontSize: 11, color: "var(--text-muted)" }}>감정 스타일</label>
          <select
            value={config.supertoneStyle ?? ""}
            onChange={(e) => void update("supertoneStyle" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])}
            style={inputStyle}
          >
            <option value="">기본 (default)</option>
            {selectedVoice.styles.map(s => (
              <option key={s.id} value={s.name}>{s.name}</option>
            ))}
          </select>
        </div>
      )}

      {/* 언어 + 모델 */}
      <div style={{ display: "flex", gap: 8 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
          <label style={{ fontSize: 11, color: "var(--text-muted)" }}>언어</label>
          <select
            value={config.supertoneLanguage ?? "ko"}
            onChange={(e) => void update("supertoneLanguage" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])}
            style={inputStyle}
          >
            <option value="ko">🇰🇷 한국어</option>
            <option value="en">🇺🇸 English</option>
            <option value="ja">🇯🇵 日本語</option>
          </select>
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
          <label style={{ fontSize: 11, color: "var(--text-muted)" }}>모델</label>
          <select
            value={config.supertoneModel ?? "sona_speech_1"}
            onChange={(e) => void update("supertoneModel" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])}
            style={inputStyle}
          >
            <option value="sona_speech_1">sona_speech_1</option>
            <option value="sona_speech_2">sona_speech_2</option>
            <option value="sona_speech_2_flash">sona_speech_2_flash</option>
          </select>
        </div>
      </div>
    </div>
  );
}

interface TikTokLoginPanelProps {
  config: TTSConfig;
  update: <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => Promise<void>;
  inputStyle: React.CSSProperties;
  webSpeechVoices: SpeechSynthesisVoice[];
}

function TikTokLoginPanel({ config, update, inputStyle, webSpeechVoices }: TikTokLoginPanelProps): React.ReactElement {
  const [loginStatus, setLoginStatus] = useState<"idle" | "loading" | "ok" | "error">("idle");
  const [loginError, setLoginError] = useState("");

  async function handleLogin(): Promise<void> {
    const tikke = (window as unknown as TikkeWindowFull).tikke;
    if (!tikke?.tts?.tiktokLogin) return;
    setLoginStatus("loading");
    setLoginError("");
    const result = await tikke.tts.tiktokLogin();
    if (result.sessionId) {
      await update("tiktokSessionId", result.sessionId);
      setLoginStatus("ok");
    } else {
      setLoginStatus("error");
      setLoginError(result.error ?? "알 수 없는 오류");
    }
  }

  const isLoggedIn = config.tiktokSessionId.length > 10;

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
      {/* 로그인 상태 */}
      <div style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "space-between",
        padding: "10px 14px",
        background: isLoggedIn ? "rgba(52,211,153,0.06)" : "rgba(167,139,250,0.05)",
        border: `1px solid ${isLoggedIn ? "rgba(52,211,153,0.2)" : "rgba(167,139,250,0.15)"}`,
        borderRadius: 8,
      }}>
        <div>
          <div style={{ fontSize: 13, color: isLoggedIn ? "#34D399" : "var(--text-muted)", fontWeight: 600 }}>
            {isLoggedIn ? "✓ TikTok 로그인됨" : "TikTok 미로그인"}
          </div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 2 }}>
            {isLoggedIn ? "TTS 음성을 사용할 수 있습니다." : "버튼을 눌러 로그인하세요."}
          </div>
        </div>
        <button
          onClick={() => void handleLogin()}
          disabled={loginStatus === "loading"}
          style={{
            padding: "7px 16px",
            background: loginStatus === "loading" ? "rgba(167,139,250,0.05)" : "rgba(167,139,250,0.15)",
            border: "1px solid rgba(167,139,250,0.3)",
            borderRadius: 6,
            color: loginStatus === "loading" ? "var(--text-muted)" : "#A78BFA",
            cursor: loginStatus === "loading" ? "not-allowed" : "pointer",
            fontSize: 12,
            fontWeight: 600,
            flexShrink: 0,
          }}
        >
          {loginStatus === "loading" ? "로그인 중..." : isLoggedIn ? "재로그인" : "🔑 TikTok 로그인"}
        </button>
      </div>

      {loginStatus === "error" && (
        <div style={{ fontSize: 11, color: "#f87171", padding: "5px 10px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 5 }}>
          {loginError}
        </div>
      )}

      {/* 음성 선택 */}
      <div>
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성 모델</div>
        <select
          value={config.tiktokVoiceId}
          onChange={(e) => void update("tiktokVoiceId", e.target.value)}
          style={{ ...inputStyle, width: "100%" }}
        >
          {/* ── 초록: 한국어 가능 ── */}
          {EDGE_VOICES.filter(g => !g.group.includes("한글X")).map((g) => g.voices.map((v) => (
            <option key={v.value} value={v.value} style={{ color: "#4ade80" }}>🔵 {v.label}</option>
          )))}
          {TIKTOK_VOICES.filter(g => !g.group.includes("한글X")).map((g) => g.voices.map((v) => (
            <option key={v.value} value={v.value} style={{ color: "#4ade80" }}>{v.label}</option>
          )))}
          {/* ── 빨강: 한글 불가 ── */}
          {EDGE_VOICES.filter(g => g.group.includes("한글X")).map((g) => g.voices.map((v) => (
            <option key={v.value} value={v.value} style={{ color: "#f87171" }}>🔵 {v.label}</option>
          )))}
          {TIKTOK_VOICES.filter(g => g.group.includes("한글X")).map((g) => g.voices.map((v) => (
            <option key={v.value} value={v.value} style={{ color: "#f87171" }}>{v.label}</option>
          )))}
          {webSpeechVoices.length > 0 && (
            <optgroup label="🌐 Web Speech API (브라우저)">
              {webSpeechVoices.map((v) => (
                <option key={v.name} value={`webspeech:${v.name}`}>
                  {v.name} ({v.lang})
                </option>
              ))}
            </optgroup>
          )}
        </select>
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

function useLockAccessSafe(): boolean {
  try { return useHasLockAccess(); } catch { return false; }
}

export function TTSSettings(): React.ReactElement {
  const hasLockAccess = useLockAccessSafe();
  const { config, queue, speaking, currentItem, setConfig, clearQueue, mvpQueue, mvpSpeaking, mvpCurrentItem, clearMvpQueue } = useTTSStore();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [supertoneVoices, setSupertoneVoices] = useState<{ id: string; name: string; styles: { id: string; name: string }[] }[]>([]);
  const [testText, setTestText] = useState("안녕하세요! TTS 테스트입니다.");
  const [testError, setTestError] = useState("");
  const [mvpUserInput, setMvpUserInput] = useState("");
  const [blockedUserInput, setBlockedUserInput] = useState("");
  const [expandedMvpId, setExpandedMvpId] = useState<string | null>(null);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");

  const loadVoices = useCallback(() => {
    const all = speechSynthesis.getVoices();
    if (all.length > 0) setVoices(all);
  }, []);

  useEffect(() => {
    loadVoices();
    speechSynthesis.addEventListener("voiceschanged", loadVoices);
    return () => speechSynthesis.removeEventListener("voiceschanged", loadVoices);
  }, [loadVoices]);

  // Supertone 음성 목록 로드 (TTSSettings 레벨 — MVP에서도 사용)
  useEffect(() => {
    const cached = sessionStorage.getItem(SUPERTONE_VOICES_CACHE_KEY);
    if (cached) { try { setSupertoneVoices(JSON.parse(cached)); return; } catch {} }
    const tikkeW = (window as unknown as { tikke?: { tts?: { supertoneVoices: () => Promise<{ items?: unknown[] }> } } }).tikke;
    tikkeW?.tts?.supertoneVoices().then(result => {
      if (!result?.items) return;
      type RV = { id: string; name: string; styles?: { id: string; style: string }[] };
      const list = (result.items as RV[]).map(v => ({ id: v.id, name: v.name, styles: (v.styles ?? []).map(s => ({ id: s.id, name: s.style })) }));
      setSupertoneVoices(list);
      sessionStorage.setItem(SUPERTONE_VOICES_CACHE_KEY, JSON.stringify(list));
    }).catch(() => {});
  }, []);

  async function update<K extends keyof TTSConfig>(key: K, value: TTSConfig[K]): Promise<void> {
    setConfig({ [key]: value });
    // useTTSStore 즉시 반영 → useTTSEngine.configRef 동기화 (재시작 없이 음성 변경 적용)
    useTTSStore.getState().setConfig({ [key]: value });
    await saveSetting(key, value);
  }

  async function handleTestSpeak(): Promise<void> {
    if (!testText.trim()) return;
    setTestError("");

    if (config.provider === "webspeech") {
      speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(testText);
      utterance.rate = config.rate;
      utterance.pitch = config.pitch;
      utterance.volume = config.volume;
      const allVoices = speechSynthesis.getVoices();
      if (config.voiceName) {
        const voice = allVoices.find((v) => v.name === config.voiceName);
        if (voice) {
          utterance.voice = voice;
        } else {
          utterance.lang = "ko-KR";
        }
      } else {
        utterance.lang = "ko-KR";
      }
      speechSynthesis.speak(utterance);
    } else {
      // tiktok, naver, edge, google-cloud 모두 IPC 경로
      const tikke = (window as unknown as TikkeWindow).tikke;
      if (!tikke?.tts?.synthesize) return;
      const result = await tikke.tts.synthesize({
        provider: config.provider,
        text: testText,
        tiktokSessionId: config.tiktokSessionId,
        tiktokVoiceId: config.tiktokVoiceId,
        edgeVoiceName: config.edgeVoiceName,
        googleSpeechV2Key: config.googleSpeechV2Key,
        googleSpeechV2Lang: config.googleSpeechV2Lang,
        googleSpeechV2Gender: config.googleSpeechV2Gender,
        googleSpeechV2Speed: config.googleSpeechV2Speed,
        googleSpeechV2Pitch: config.googleSpeechV2Pitch,
        rate: config.rate,
        pitch: config.pitch,
        supertoneToken: config.supertoneToken,
        supertoneVoiceId: config.supertoneVoiceId,
        supertoneStyle: config.supertoneStyle,
        supertoneModel: config.supertoneModel,
        supertoneLanguage: config.supertoneLanguage,
      });
      if (result.error) { setTestError(result.error); return; }
      if (result.useWebSpeech) {
        speechSynthesis.cancel();
        const allVoices = speechSynthesis.getVoices();
        const targetName = result.wsVoiceName
          ?? allVoices.find((v) => v.name === "Google 한국어")?.name
          ?? allVoices.find((v) => v.name.startsWith("Google") && v.lang.startsWith("ko"))?.name
          ?? "";
        const utterance = new SpeechSynthesisUtterance(testText);
        utterance.volume = config.volume;
        utterance.rate = config.rate;
        utterance.pitch = config.pitch;
        const voice = targetName ? allVoices.find((v) => v.name === targetName) : null;
        if (voice) utterance.voice = voice;
        else utterance.lang = "ko-KR";
        speechSynthesis.speak(utterance);
        return;
      }
      if (result.audioUrl) {
        const audio = new Audio(result.audioUrl);
        audio.volume = config.volume;
        await audio.play().catch((e) => setTestError(`재생 실패: ${String(e)}`));
      } else if (result.audioBase64) {
        try {
          await playBase64Audio(result.audioBase64, config.volume, config.rate, config.pitch);
        } catch (err) {
          setTestError(`오디오 재생 실패: ${String(err)}`);
        }
      } else {
        setTestError("오디오 데이터를 받지 못했습니다.");
      }
    }
  }

  function updateMvpUser(uniqueId: string, patch: Partial<MvpUser>): void {
    const next = config.mvpUsers.map((u) => u.uniqueId === uniqueId ? { ...u, ...patch } : u);
    void update("mvpUsers", next);
  }

  async function handleSaveAll(): Promise<void> {
    setSaveStatus("saving");
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (tikke?.settings) {
      const entries = Object.entries(CONFIG_KEY_MAP) as [keyof TTSConfig, string][];
      await Promise.all(entries.map(([k, dbKey]) => tikke.settings!.set(dbKey, config[k])));
    }
    setSaveStatus("saved");
    setTimeout(() => setSaveStatus("idle"), 2000);
  }

  function handleStop(): void {
    stopTTS();
  }

  function handleClear(): void {
    stopTTS();
    clearQueue();
    clearMvpQueue();
  }

  const sectionTitle = (title: string): React.ReactElement => (
    <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.5, marginTop: 8 }}>{title}</div>
  );

  const inputStyle: React.CSSProperties = {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: 5,
    padding: "6px 10px",
    color: "var(--text)",
    fontSize: 12,
    outline: "none",
  };

  return (
    <div style={{ padding: 24, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 14 }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between" }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 2 }}>TTS 설정</h1>
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
            텍스트 음성 변환 (TikTok TTS)
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {(speaking || queue.length > 0 || mvpSpeaking || mvpQueue.length > 0) && (
            <button
              onClick={handleClear}
              style={{ padding: "7px 14px", background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 6, color: "var(--secondary)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}
            >
              ■ 전체 중지
            </button>
          )}
          <button
            onClick={() => void handleSaveAll()}
            disabled={saveStatus === "saving"}
            style={{
              padding: "7px 16px",
              background: saveStatus === "saved" ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.1)",
              border: `1px solid ${saveStatus === "saved" ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
              borderRadius: 6,
              color: saveStatus === "saved" ? "#34D399" : "var(--primary)",
              cursor: saveStatus === "saving" ? "not-allowed" : "pointer",
              fontSize: 12, fontWeight: 700,
            }}
          >
            {saveStatus === "saving" ? "저장 중..." : saveStatus === "saved" ? "✓ 저장됨" : "설정 저장"}
          </button>
        </div>
      </div>

      {/* Now speaking */}
      {(speaking || queue.length > 0 || mvpSpeaking || mvpQueue.length > 0) && (
        <div style={{ padding: "10px 14px", background: "rgba(167,139,250,0.08)", border: "1px solid rgba(167,139,250,0.2)", borderRadius: 8, display: "flex", flexDirection: "column", gap: 4 }}>
          {currentItem && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "#A78BFA", flexShrink: 0 }}>▶ 일반</span>
              <span style={{ fontSize: 12, color: "var(--text)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{currentItem.text}</span>
            </div>
          )}
          {queue.length > 0 && (
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>일반 대기 {queue.length}개</div>
          )}
          {mvpCurrentItem && (
            <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
              <span style={{ fontSize: 11, fontWeight: 700, color: "var(--primary)", flexShrink: 0 }}>▶ MVP</span>
              <span style={{ fontSize: 12, color: "var(--text)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{mvpCurrentItem.text}</span>
            </div>
          )}
          {mvpQueue.length > 0 && (
            <div style={{ fontSize: 11, color: "var(--text-muted)" }}>MVP 대기 {mvpQueue.length}개</div>
          )}
        </div>
      )}

      {/* Main toggle */}
      {sectionTitle("기본 설정")}
      <Toggle
        label="TTS 활성화"
        value={config.enabled}
        onChange={(v) => void update("enabled", v)}
        description="비활성화하면 모든 TTS 읽기가 중단됩니다"
      />

      {/* Provider + Voice settings */}
      {sectionTitle("TTS 엔진")}

      <div style={{ padding: "10px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, display: "flex", flexDirection: "column", gap: 12 }}>
        <div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>음성 엔진 선택</div>
          <select
            value={config.provider}
            onChange={(e) => {
              const v = e.target.value as TTSProvider;
              if ((v === "supertone" || v === "supertonic3") && !hasLockAccess) {
                alert("🔒 VIP/관리자 전용 기능입니다.");
                return;
              }
              void update("provider", v);
            }}
            style={{ ...inputStyle, width: "100%" }}
          >
            <option value="webspeech">🌐 웹 브라우저 (Web Speech API)</option>
            <option value="tiktok">🎵 TikTok TTS (틱톡 + Edge Neural 음성)</option>
            <option value="supertone" disabled={!hasLockAccess}>🎙 감정 표현 AI 음성 🔒{!hasLockAccess ? " (VIP 전용)" : ""}</option>
            <option value="tikketone">🔮 Tikketone 🔒 (로컬 보이스 클로닝)</option>
            <option value="supertonic3" disabled={!hasLockAccess}>⚡ Supertonic 3 🔒{!hasLockAccess ? " (VIP 전용)" : " (로컬 온디바이스 · 31개 언어)"}</option>
          </select>
        </div>

        {/* Web Speech API */}
        {config.provider === "webspeech" && (
          <div>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>음성 선택</div>
            <select
              value={config.voiceName}
              onChange={(e) => void update("voiceName", e.target.value)}
              style={{ ...inputStyle, width: "100%" }}
            >
              <option value="">기본 음성</option>
              {voices.filter((v) => v.lang.startsWith("ko") || v.lang.startsWith("en")).map((v) => (
                <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>
              ))}
              {voices.filter((v) => !v.lang.startsWith("ko") && !v.lang.startsWith("en")).map((v) => (
                <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>
              ))}
            </select>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
              {voices.length === 0 ? "음성 목록 로딩 중..." : `${voices.length}개 사용 가능`}
            </div>
          </div>
        )}

        {/* TikTok TTS */}
        {config.provider === "tiktok" && (
          <TikTokLoginPanel config={config} update={update} inputStyle={inputStyle} webSpeechVoices={voices} />
        )}

        {/* Supertone TTS */}
        {config.provider === "supertone" && (
          <SupertonePanel config={config} update={update} inputStyle={inputStyle} externalVoices={supertoneVoices} />
        )}

        {config.provider === "supertonic3" && (
          <Supertonic3Panel config={config} update={update} inputStyle={inputStyle} />
        )}

      </div>

      <SliderRow
        label="속도"
        value={config.rate}
        min={0.5} max={2.0} step={0.05}
        displayValue={config.rate.toFixed(2)}
        onChange={(v) => setConfig({ rate: v })}
        onCommit={(v) => void update("rate", v)}
      />
      <SliderRow
        label="음높이"
        value={config.pitch}
        min={0} max={2.0} step={0.05}
        displayValue={config.pitch.toFixed(2)}
        onChange={(v) => setConfig({ pitch: v })}
        onCommit={(v) => void update("pitch", v)}
      />
      <SliderRow
        label="볼륨"
        value={config.volume}
        min={0} max={1.0} step={0.01}
        displayValue={`${Math.round(config.volume * 100)}%`}
        onChange={(v) => setConfig({ volume: v })}
        onCommit={(v) => void update("volume", v)}
      />

      {/* TikTok 미로그인 경고 */}
      {config.provider === "tiktok" && !config.tiktokSessionId && (
        <div style={{ fontSize: 12, color: "#fbbf24", padding: "8px 12px", background: "rgba(251,191,36,0.08)", border: "1px solid rgba(251,191,36,0.25)", borderRadius: 7 }}>
          ⚠ TikTok 로그인이 필요합니다. 위의 "TTS 엔진" 섹션에서 먼저 로그인하세요.
        </div>
      )}

      {/* Test */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "flex", gap: 8 }}>
          <input
            type="text"
            value={testText}
            onChange={(e) => setTestText(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void handleTestSpeak(); }}
            style={{ ...inputStyle, flex: 1 }}
            placeholder="테스트 텍스트..."
          />
          <button
            onClick={() => void handleTestSpeak()}
            disabled={!testText.trim()}
            style={{
              padding: "6px 16px",
              background: testText.trim() ? "rgba(167,139,250,0.15)" : "rgba(167,139,250,0.05)",
              border: "1px solid rgba(167,139,250,0.3)",
              borderRadius: 6,
              color: testText.trim() ? "#A78BFA" : "rgba(167,139,250,0.3)",
              cursor: testText.trim() ? "pointer" : "not-allowed",
              fontSize: 12,
              fontWeight: 600,
              flexShrink: 0,
            }}
          >
            ▷ 테스트
          </button>
          <button
            onClick={handleStop}
            style={{ padding: "6px 14px", background: "transparent", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}
          >
            ■ 중지
          </button>
        </div>
        {testError && (
          <div style={{ fontSize: 11, color: "#f87171", padding: "5px 10px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 5 }}>
            {testError}
          </div>
        )}
      </div>

      {/* Allowed Users */}
      {sectionTitle("허용된 사용자 (Allowed Users)")}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <Toggle label="MVP 사용자" value={config.allowMvpUsers} onChange={(v) => void update("allowMvpUsers", v)} description="사용자별 개별 TTS 엔진·음성 설정" />
        {config.allowMvpUsers && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginLeft: 12 }}>
            {/* 추가 입력 */}
            <div style={{ display: "flex", gap: 6 }}>
              <input
                type="text"
                value={mvpUserInput}
                onChange={(e) => setMvpUserInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key !== "Enter") return;
                  e.preventDefault();
                  const id = mvpUserInput.trim().replace(/^@/, "");
                  if (!id || config.mvpUsers.some((u) => u.uniqueId === id)) return;
                  void update("mvpUsers", [...config.mvpUsers, { ...DEFAULT_MVP_USER, uniqueId: id }]);
                  setMvpUserInput("");
                  setExpandedMvpId(id);
                }}
                placeholder="uniqueId 입력 후 Enter"
                style={{ ...inputStyle, flex: 1 }}
              />
              <button
                onClick={() => {
                  const id = mvpUserInput.trim().replace(/^@/, "");
                  if (!id || config.mvpUsers.some((u) => u.uniqueId === id)) return;
                  void update("mvpUsers", [...config.mvpUsers, { ...DEFAULT_MVP_USER, uniqueId: id }]);
                  setMvpUserInput("");
                  setExpandedMvpId(id);
                }}
                disabled={!mvpUserInput.trim()}
                style={{ padding: "6px 14px", fontSize: 12, fontWeight: 700, borderRadius: 5, cursor: mvpUserInput.trim() ? "pointer" : "not-allowed", background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.3)", color: "var(--primary)", flexShrink: 0 }}
              >추가</button>
            </div>

            {config.mvpUsers.length === 0 && (
              <div style={{ fontSize: 11, color: "var(--text-dim)", padding: "8px 0" }}>추가된 MVP 사용자 없음</div>
            )}

            {/* 사용자별 카드 */}
            {config.mvpUsers.map((mvpUser) => {
              const isOpen = expandedMvpId === mvpUser.uniqueId;
              return (
                <div key={mvpUser.uniqueId} style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, overflow: "hidden" }}>
                  {/* 헤더 */}
                  <div
                    onClick={() => setExpandedMvpId(isOpen ? null : mvpUser.uniqueId)}
                    style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 12px", cursor: "pointer", userSelect: "none" }}
                  >
                    <span style={{ fontFamily: "monospace", fontSize: 12, color: "var(--primary)", flex: 1 }}>@{mvpUser.uniqueId}</span>
                    {mvpUser.provider && (
                      <span style={{ fontSize: 10, padding: "2px 6px", borderRadius: 4, background: "rgba(0,242,234,0.1)", color: "var(--primary)" }}>
                        {mvpUser.provider === "supertone" ? "premium" : mvpUser.provider}
                      </span>
                    )}
                    <button
                      onClick={(e) => { e.stopPropagation(); void update("mvpUsers", config.mvpUsers.filter((u) => u.uniqueId !== mvpUser.uniqueId)); }}
                      style={{ background: "none", border: "none", color: "rgba(255,0,80,0.5)", cursor: "pointer", fontSize: 14, padding: "0 4px" }}
                    >✕</button>
                    <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{isOpen ? "▲" : "▼"}</span>
                  </div>

                  {/* 설정 패널 */}
                  {isOpen && (
                    <div style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 10 }}>
                      {/* 엔진 */}
                      <div>
                        <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성 엔진</div>
                        <select value={mvpUser.provider} onChange={(e) => {
                          const v = e.target.value as TTSProvider | "";
                          if ((v === "supertone" || v === "supertonic3") && !hasLockAccess) { alert("🔒 VIP/관리자 전용 기능입니다."); return; }
                          updateMvpUser(mvpUser.uniqueId, { provider: v });
                        }} style={{ ...inputStyle, width: "100%" }}>
                          <option value="">기본 엔진 사용</option>
                          <option value="webspeech">🌐 웹 브라우저 (Web Speech API)</option>
                          <option value="tiktok">🎵 TikTok TTS (틱톡 + Edge Neural 음성)</option>
                          <option value="supertone" disabled={!hasLockAccess}>🎙 감정 표현 AI 음성 🔒{!hasLockAccess ? " (VIP 전용)" : ""}</option>
                          <option value="tikketone">🔮 Tikketone 🔒 (로컬 보이스 클로닝)</option>
                          <option value="supertonic3" disabled={!hasLockAccess}>⚡ Supertonic 3 🔒{!hasLockAccess ? " (VIP 전용)" : ""}</option>
                        </select>
                      </div>

                      {/* 음성 선택 — 엔진별 */}
                      {mvpUser.provider === "tiktok" && (
                        <div>
                          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성</div>
                          <select value={mvpUser.tiktokVoiceId || "ko-KR-InJoonNeural"} onChange={(e) => updateMvpUser(mvpUser.uniqueId, { tiktokVoiceId: e.target.value })} style={{ ...inputStyle, width: "100%" }}>
                            {EDGE_VOICES.filter(g => !g.group.includes("한글X")).map((g) => g.voices.map((v) => (
                              <option key={v.value} value={v.value} style={{ color: "#4ade80" }}>🔵 {v.label}</option>
                            )))}
                            {TIKTOK_VOICES.filter(g => !g.group.includes("한글X")).map((g) => g.voices.map((v) => (
                              <option key={v.value} value={v.value} style={{ color: "#4ade80" }}>{v.label}</option>
                            )))}
                            {EDGE_VOICES.filter(g => g.group.includes("한글X")).map((g) => g.voices.map((v) => (
                              <option key={v.value} value={v.value} style={{ color: "#f87171" }}>🔵 {v.label}</option>
                            )))}
                            {TIKTOK_VOICES.filter(g => g.group.includes("한글X")).map((g) => g.voices.map((v) => (
                              <option key={v.value} value={v.value} style={{ color: "#f87171" }}>{v.label}</option>
                            )))}
                          </select>
                        </div>
                      )}
                      {mvpUser.provider === "webspeech" && (
                        <div>
                          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성</div>
                          <select value={mvpUser.voiceName} onChange={(e) => updateMvpUser(mvpUser.uniqueId, { voiceName: e.target.value })} style={{ ...inputStyle, width: "100%" }}>
                            <option value="">기본 음성</option>
                            {voices.filter((v) => v.lang.startsWith("ko")).map((v) => <option key={v.name} value={v.name}>{v.name}</option>)}
                          </select>
                        </div>
                      )}

                      {/* Supertone 음성·스타일·언어 */}
                      {mvpUser.provider === "supertone" && (() => {
                        const mvpVoiceId = mvpUser.supertoneVoiceId || config.supertoneVoiceId;
                        const mvpSelectedVoice = supertoneVoices.find((v: { id: string; name: string; styles: { id: string; name: string }[] }) => v.id === mvpVoiceId);
                        return (
                          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
                            <div>
                              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성</div>
                              <select value={mvpVoiceId} onChange={(e) => updateMvpUser(mvpUser.uniqueId, { supertoneVoiceId: e.target.value, supertoneStyle: "" })} style={{ ...inputStyle, width: "100%" }}>
                                <option value="">전역 설정 사용 ({config.supertoneVoiceId ? supertoneVoices.find((v: { id: string; name: string }) => v.id === config.supertoneVoiceId)?.name ?? config.supertoneVoiceId : "미설정"})</option>
                                {supertoneVoices.map((v: { id: string; name: string }) => <option key={v.id} value={v.id}>{v.name}</option>)}
                              </select>
                            </div>
                            {mvpSelectedVoice && mvpSelectedVoice.styles.length > 0 && (
                              <div>
                                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>감정 스타일</div>
                                <select value={mvpUser.supertoneStyle || ""} onChange={(e) => updateMvpUser(mvpUser.uniqueId, { supertoneStyle: e.target.value })} style={{ ...inputStyle, width: "100%" }}>
                                  <option value="">기본 (default)</option>
                                  {mvpSelectedVoice.styles.map((s: { id: string; name: string }) => <option key={s.id} value={s.name}>{s.name}</option>)}
                                </select>
                              </div>
                            )}
                            <div style={{ display: "flex", gap: 8 }}>
                              <div style={{ flex: 1 }}>
                                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>언어</div>
                                <select value={mvpUser.supertoneLanguage || "ko"} onChange={(e) => updateMvpUser(mvpUser.uniqueId, { supertoneLanguage: e.target.value })} style={{ ...inputStyle, width: "100%" }}>
                                  <option value="ko">🇰🇷 한국어</option>
                                  <option value="en">🇺🇸 English</option>
                                  <option value="ja">🇯🇵 日本語</option>
                                </select>
                              </div>
                              <div style={{ flex: 1 }}>
                                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>모델</div>
                                <select value={mvpUser.supertoneModel || ""} onChange={(e) => updateMvpUser(mvpUser.uniqueId, { supertoneModel: e.target.value })} style={{ ...inputStyle, width: "100%" }}>
                                  <option value="">전역 설정 사용</option>
                                  <option value="sona_speech_1">sona_speech_1</option>
                                  <option value="sona_speech_2">sona_speech_2</option>
                                  <option value="sona_speech_2_flash">sona_speech_2_flash</option>
                                </select>
                              </div>
                            </div>
                          </div>
                        );
                      })()}

                      {/* 속도·음높이·볼륨 */}
                      <div style={{ display: "flex", gap: 12, flexWrap: "wrap" }}>
                        {([
                          { label: "속도", key: "rate" as const, min: 0.5, max: 2.0, step: 0.05, fmt: (v: number) => v.toFixed(2) },
                          { label: "음높이", key: "pitch" as const, min: 0, max: 2.0, step: 0.05, fmt: (v: number) => v.toFixed(2) },
                          { label: "볼륨", key: "volume" as const, min: 0, max: 1.0, step: 0.05, fmt: (v: number) => `${Math.round(v * 100)}%` },
                        ]).map(({ label, key, min, max, step, fmt }) => (
                          <div key={key} style={{ display: "flex", alignItems: "center", gap: 6, flex: 1, minWidth: 140 }}>
                            <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 36 }}>{label}</span>
                            <input type="range" min={min} max={max} step={step} value={mvpUser[key]}
                              onChange={(e) => updateMvpUser(mvpUser.uniqueId, { [key]: Number(e.target.value) })}
                              style={{ flex: 1, accentColor: "var(--primary)" }} />
                            <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 32 }}>{fmt(mvpUser[key])}</span>
                          </div>
                        ))}
                      </div>

                      {/* 테스트 버튼 */}
                      <MvpTestButton mvpUser={mvpUser} testText={testText} config={config} />
                    </div>
                  )}
                </div>
              );
            })}

          </div>
        )}
      </div>
      {/* 차단 시청자 */}
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", textTransform: "uppercase", letterSpacing: 0.5, marginTop: 8 }}>TTS 차단 시청자</div>
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 2 }}>
          목록에 추가된 시청자는 TTS가 읽히지 않습니다.
        </div>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            type="text"
            value={blockedUserInput}
            onChange={(e) => setBlockedUserInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key !== "Enter") return;
              e.preventDefault();
              const id = blockedUserInput.trim().replace(/^@/, "");
              if (!id || (config.blockedUsers ?? []).some((u) => u.toLowerCase() === id.toLowerCase())) return;
              void update("blockedUsers", [...(config.blockedUsers ?? []), id]);
              setBlockedUserInput("");
            }}
            placeholder="uniqueId 입력 후 Enter"
            style={{ ...inputStyle, flex: 1 }}
          />
          <button
            onClick={() => {
              const id = blockedUserInput.trim().replace(/^@/, "");
              if (!id || (config.blockedUsers ?? []).some((u) => u.toLowerCase() === id.toLowerCase())) return;
              void update("blockedUsers", [...(config.blockedUsers ?? []), id]);
              setBlockedUserInput("");
            }}
            disabled={!blockedUserInput.trim()}
            style={{ padding: "6px 14px", fontSize: 12, fontWeight: 700, borderRadius: 5, cursor: blockedUserInput.trim() ? "pointer" : "not-allowed", background: "rgba(248,113,113,0.12)", border: "1px solid rgba(248,113,113,0.3)", color: "#f87171", flexShrink: 0 }}
          >차단 추가</button>
        </div>
        {(config.blockedUsers ?? []).length === 0 ? (
          <div style={{ fontSize: 11, color: "var(--text-dim)", padding: "4px 0" }}>차단된 시청자 없음</div>
        ) : (
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {(config.blockedUsers ?? []).map((uid) => (
              <div key={uid} style={{ display: "flex", alignItems: "center", gap: 4, padding: "3px 8px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 99, fontSize: 11 }}>
                <span style={{ color: "#f87171", fontFamily: "monospace" }}>@{uid}</span>
                <button
                  onClick={() => void update("blockedUsers", (config.blockedUsers ?? []).filter((u) => u !== uid))}
                  style={{ background: "none", border: "none", color: "rgba(248,113,113,0.6)", cursor: "pointer", fontSize: 13, padding: "0 2px", lineHeight: 1 }}
                >✕</button>
              </div>
            ))}
          </div>
        )}
      </div>

      <Toggle label="일반 시청자 (Normal)" value={config.allowNormal} onChange={(v) => void update("allowNormal", v)} description="팔로우/구독 없는 일반 시청자" />
      <Toggle label="팔로워 (Followers)" value={config.allowFollowers} onChange={(v) => void update("allowFollowers", v)} />
      <Toggle label="구독자 (Subscribers)" value={config.allowSubscribers} onChange={(v) => void update("allowSubscribers", v)} />
      <Toggle label="모더레이터 (Moderators)" value={config.allowModerators} onChange={(v) => void update("allowModerators", v)} />
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <Toggle label="팀 멤버 (Team Members)" value={config.allowTeamMembers} onChange={(v) => void update("allowTeamMembers", v)} />
        {config.allowTeamMembers && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, marginLeft: 12 }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)", flex: 1 }}>Min. Level</span>
            <input
              type="number" min={1} max={99}
              value={config.teamMembersMinLevel}
              onChange={(e) => void update("teamMembersMinLevel", parseInt(e.target.value, 10) || 1)}
              style={{ ...inputStyle, width: 60, textAlign: "center" }}
            />
          </div>
        )}
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <Toggle label="상위 선물러 (Top Gifters)" value={config.allowTopGifters} onChange={(v) => void update("allowTopGifters", v)} />
        {config.allowTopGifters && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, padding: "8px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, marginLeft: 12 }}>
            <span style={{ fontSize: 12, color: "var(--text-muted)", flex: 1 }}>Top N</span>
            <input
              type="number" min={1} max={100}
              value={config.topGiftersTopN}
              onChange={(e) => void update("topGiftersTopN", parseInt(e.target.value, 10) || 3)}
              style={{ ...inputStyle, width: 60, textAlign: "center" }}
            />
          </div>
        )}
      </div>

      {/* Event toggles */}
      {sectionTitle("이벤트 설정")}
      <Toggle label="채팅 읽기" value={config.eventChat} onChange={(v) => void update("eventChat", v)} />
      <Toggle label="선물 읽기" value={config.eventGift} onChange={(v) => void update("eventGift", v)} />
      <Toggle label="팔로우 알림" value={config.eventFollow} onChange={(v) => void update("eventFollow", v)} />
      <Toggle label="입장 알림" value={config.eventMember} onChange={(v) => void update("eventMember", v)} />
      <Toggle label="공유 알림" value={config.eventShare} onChange={(v) => void update("eventShare", v)} />
      <Toggle label="구독 알림" value={config.eventSubscribe} onChange={(v) => void update("eventSubscribe", v)} />

      {/* Options */}
      {sectionTitle("읽기 옵션")}
      <Toggle
        label="닉네임 포함"
        value={config.readUsername}
        onChange={(v) => void update("readUsername", v)}
        description="이벤트 읽기 시 닉네임을 먼저 읽습니다"
      />
      <Toggle
        label="비속어 필터"
        value={config.profanityFilter}
        onChange={(v) => void update("profanityFilter", v)}
        description="채팅에서 비속어를 ***로 대체합니다"
      />
      <Toggle
        label="이모지 필터"
        value={config.filterEmoji}
        onChange={(v) => void update("filterEmoji", v)}
        description="이모지를 제거하고 텍스트만 읽습니다"
      />

      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>선물 최소 다이아</div>
          <input
            type="number"
            min={0}
            value={config.giftMinDiamonds}
            onChange={(e) => void update("giftMinDiamonds", parseInt(e.target.value, 10) || 0)}
            style={{ ...inputStyle, width: "100%" }}
          />
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>최대 텍스트 길이</div>
          <input
            type="number"
            min={20}
            max={300}
            value={config.maxTextLength}
            onChange={(e) => void update("maxTextLength", parseInt(e.target.value, 10) || 100)}
            style={{ ...inputStyle, width: "100%" }}
          />
        </div>
      </div>

      {/* Queue */}
      {sectionTitle(`대기열 (${queue.length}개)`)}
      {queue.length === 0 ? (
        <div style={{ padding: "16px 0", textAlign: "center", color: "var(--text-muted)", fontSize: 12 }}>
          대기 중인 TTS가 없습니다.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
          {queue.slice(0, 10).map((item) => (
            <div key={item.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 12px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6 }}>
              <span style={{ fontSize: 10, padding: "1px 6px", borderRadius: 99, background: "rgba(167,139,250,0.1)", color: "#A78BFA", flexShrink: 0 }}>
                {item.eventType}
              </span>
              <span style={{ fontSize: 12, color: "var(--text)", flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{item.text}</span>
              <span style={{ fontSize: 10, color: "var(--text-muted)", flexShrink: 0 }}>{formatTime(item.timestamp)}</span>
            </div>
          ))}
          {queue.length > 10 && (
            <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center" }}>
              +{queue.length - 10}개 더 대기 중
            </div>
          )}
        </div>
      )}
    </div>
  );
}
