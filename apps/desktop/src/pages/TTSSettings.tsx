import React, { useState, useEffect, useCallback } from "react";
import { useHasLockAccess } from "../hooks/useAccessTier";
import { useTTSStore, type TTSConfig, type TTSProvider, type MvpUser, DEFAULT_MVP_USER } from "../stores/ttsStore";
import { stopTTS } from "../hooks/useTTSEngine";

type StreamChunk = { audioBase64?: string; sampleRate?: number; sentence?: string; done?: boolean; error?: string };

type TikkeWindow = {
  tikke?: {
    settings?: {
      set: (key: string, value: unknown) => Promise<void>;
    };
    tts?: {
      synthesize: (req: Record<string, unknown>) => Promise<{ audioBase64?: string; audioBytes?: Uint8Array<ArrayBuffer>; audioMimeType?: string; audioUrl?: string; useWebSpeech?: boolean; wsVoiceName?: string; error?: string }>;
      synthesizeStreamTikketone: (
        req: { text: string; voiceId?: string; speed?: number },
      ) => Promise<string>;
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
  supertoneCloneVoiceId: "ttsSupertoneCloneVoiceId",
  supertoneStyle: "ttsSupertoneStyle",
  supertoneModel: "ttsSupertoneModel",
  supertoneLanguage: "ttsSupertoneLanguage",
  tikketoneVoiceId: "ttsTikketoneVoiceId",
  qwenVoiceId: "ttsQwenVoiceId",
  qwenModelCustomPath: "ttsQwenModelCustomPath",
  qwenModelBasePath: "ttsQwenModelBasePath",
  tikketonicVoice: "ttsTikketonicVoice",
  tikketonicStyle: "ttsTikketonicStyle",
  tikketonicLang: "ttsTikketonicLang",
  tikketonicSteps: "ttsTikketonicSteps",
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
      tikketoneVoices: () => Promise<{ voices?: { id: string; name: string; createdAt: number; size: number }[]; error?: string }>;
      qwenHealth?: () => Promise<{ ok: boolean; model_loaded: boolean; model_type: string; device: string; error?: string }>;
      qwenVoices?: () => Promise<{ voices?: { voice_id: string; display_name: string; type: string }[]; supported_speakers?: string[]; error?: string }>;
      qwenSynthesize?: (req: { text: string; voiceId?: string; speed?: number; format?: "wav" | "mp3" }) => Promise<{ audioBase64?: string; error?: string }>;
      qwenSaveVoice?: (opts: { voiceId: string; displayName: string; refText: string; wavBuffer: ArrayBuffer }) => Promise<{ ok: boolean; voiceId: string; error?: string }>;
      qwenDeleteVoice?: (voiceId: string) => Promise<{ ok: boolean; error?: string }>;
      qwenGetConfig?: () => Promise<{ model: string; device: string } | null>;
      qwenSwitchModel?: (modelPath: string) => Promise<{ ok: boolean; error?: string }>;
    };
    tikketonic?: {
      status: () => Promise<"stopped" | "starting" | "running" | "error">;
      checkInstalled: () => Promise<boolean>;
      voices: () => Promise<{ id: string; name: string; styles: string[] }[]>;
      install: () => Promise<{ ok: boolean; log: string }>;
      start: () => Promise<{ ok: boolean; status?: string; error?: string }>;
      stop: () => Promise<{ ok: boolean }>;
      onInstallLog: (cb: (line: string) => void) => (() => void);
        onStarted: (cb: (result: { ok: boolean; status?: string; error?: string }) => void) => (() => void);
    };
  };
};

// ── Tikketone Panel (로컬 보이스 클로닝) ──────────────────────────────────────

interface TikketonePanelProps {
  config: TTSConfig;
  update: <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => Promise<void>;
  inputStyle: React.CSSProperties;
}

function TikketonePanel({ config, update, inputStyle }: TikketonePanelProps): React.ReactElement {
  const [voices, setVoices] = React.useState<{ id: string; name: string }[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const tikke = (window as unknown as TikkeWindowFull).tikke;

  async function fetchVoices(): Promise<void> {
    setLoading(true);
    setErr(null);
    const res = await tikke?.tts?.tikketoneVoices();
    if (res?.error) { setErr(res.error); }
    else { setVoices((res?.voices ?? []) as { id: string; name: string }[]); }
    setLoading(false);
  }

  React.useEffect(() => { void fetchVoices(); }, []);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      <div style={{ padding: "10px 14px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)", borderRadius: 8 }}>
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>
          Tikketone 앱에서 클로닝한 보이스를 선택합니다. Tikketone 앱이 실행 중이어야 합니다.
        </div>
        {err && (
          <div style={{ fontSize: 11, color: "var(--secondary)", marginBottom: 8 }}>
            ⚠ {err}
          </div>
        )}
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <select
            value={config.tikketoneVoiceId ?? ""}
            onChange={(e) => void update("tikketoneVoiceId" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])}
            style={{ ...inputStyle, flex: 1 }}
            disabled={voices.length === 0}
          >
            <option value="">— 보이스 선택 —</option>
            {voices.map((v) => (
              <option key={v.id} value={v.id}>{v.name}</option>
            ))}
          </select>
          <button
            onClick={() => void fetchVoices()}
            disabled={loading}
            style={{ padding: "6px 12px", fontSize: 11, borderRadius: 6, border: "1px solid var(--border)", background: "rgba(255,255,255,0.04)", color: "var(--text-muted)", cursor: "pointer" }}
          >
            {loading ? "…" : "🔄"}
          </button>
        </div>
        {voices.length === 0 && !err && !loading && (
          <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 8 }}>
            Tikketone 앱에서 보이스를 먼저 클로닝하세요. (1·참조 음성 → 라이브러리에 저장)
          </div>
        )}
      </div>
    </div>
  );
}

// ── ModelSwitchPanel (Qwen3-TTS 모델 전환) ────────────────────────────────────

interface ModelSwitchPanelProps {
  currentModelPath: string;
  customPath: string;
  basePath: string;
  onCustomPathChange: (v: string) => void;
  onBasePathChange: (v: string) => void;
  onSwitch: (path: string) => Promise<void>;
  switching: boolean;
}

function ModelSwitchPanel({
  currentModelPath,
  customPath,
  basePath,
  onCustomPathChange,
  onBasePathChange,
  onSwitch,
  switching,
}: ModelSwitchPanelProps): React.ReactElement {
  const isCustom = currentModelPath === customPath || currentModelPath.includes("qwen3-tts");
  const isBase = !isCustom;

  const btnBase: React.CSSProperties = {
    flex: 1, padding: "10px 8px", borderRadius: 8, cursor: switching ? "not-allowed" : "pointer",
    fontSize: 12, fontWeight: 600, transition: "background 0.15s",
    display: "flex", flexDirection: "column", alignItems: "center", gap: 3,
  };
  const activeStyle: React.CSSProperties = { ...btnBase, border: "2px solid #2563eb", background: "rgba(37,99,235,0.15)", color: "#60a5fa" };
  const inactiveStyle: React.CSSProperties = { ...btnBase, border: "1px solid var(--border)", background: "rgba(255,255,255,0.03)", color: "var(--text-muted)" };

  const inputStyle2: React.CSSProperties = {
    background: "rgba(255,255,255,0.06)", border: "1px solid var(--border)",
    borderRadius: 6, color: "var(--text)", padding: "5px 8px", fontSize: 11, width: "100%", boxSizing: "border-box",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10, padding: "12px 14px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)", borderRadius: 8 }}>
      <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 2 }}>모델 선택 (전환 시 서버 자동 재시작)</div>

      {/* 두 모델 토글 버튼 */}
      <div style={{ display: "flex", gap: 8 }}>
        <button
          onClick={() => !isCustom && !switching && void onSwitch(customPath)}
          style={isCustom ? activeStyle : inactiveStyle}
          disabled={switching || isCustom}
        >
          <span style={{ fontSize: 18 }}>🎭</span>
          <span>프리셋 보이스</span>
          <span style={{ fontSize: 10, opacity: 0.7 }}>9개 스피커</span>
        </button>
        <button
          onClick={() => !isBase && !switching && void onSwitch(basePath)}
          style={isBase ? activeStyle : inactiveStyle}
          disabled={switching || isBase}
        >
          <span style={{ fontSize: 18 }}>🎙</span>
          <span>보이스 클로닝</span>
          <span style={{ fontSize: 10, opacity: 0.7 }}>내 목소리 사용</span>
        </button>
      </div>

      {switching && (
        <div style={{ fontSize: 11, color: "#60a5fa", textAlign: "center" }}>⏳ 모델 전환 중… 잠시 기다려 주세요.</div>
      )}

      {/* 경로 설정 (접기/펼치기) */}
      <details style={{ fontSize: 11 }}>
        <summary style={{ color: "var(--text-dim)", cursor: "pointer", userSelect: "none" }}>⚙ 모델 경로 설정</summary>
        <div style={{ display: "flex", flexDirection: "column", gap: 6, marginTop: 8 }}>
          <div>
            <div style={{ color: "var(--text-muted)", marginBottom: 3 }}>프리셋 모델 경로</div>
            <input type="text" value={customPath} onChange={(e) => onCustomPathChange(e.target.value)} style={inputStyle2} placeholder="C:/models/qwen3-tts" />
          </div>
          <div>
            <div style={{ color: "var(--text-muted)", marginBottom: 3 }}>클로닝 모델 경로</div>
            <input type="text" value={basePath} onChange={(e) => onBasePathChange(e.target.value)} style={inputStyle2} placeholder="C:/models/tikketone-base" />
          </div>
        </div>
      </details>
    </div>
  );
}

// ── Qwen3-TTS Panel (로컬 서버) ───────────────────────────────────────────────

interface Qwen3TTSPanelProps {
  config: TTSConfig;
  update: <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => Promise<void>;
  inputStyle: React.CSSProperties;
}

function Qwen3TTSPanel({ config, update, inputStyle }: Qwen3TTSPanelProps): React.ReactElement {
  const [voices, setVoices] = React.useState<{ voice_id: string; display_name: string; type: string }[]>([]);
  const [health, setHealth] = React.useState<{ ok: boolean; model_loaded: boolean; model_type: string; device: string } | null>(null);
  const [loading, setLoading] = React.useState(false);
  const [err, setErr] = React.useState<string | null>(null);
  const [showRecord, setShowRecord] = React.useState(false);
  const [switching, setSwitching] = React.useState(false);
  const [currentModelPath, setCurrentModelPath] = React.useState("");
  const tikke = (window as unknown as TikkeWindowFull).tikke;

  const customPath = (config as unknown as Record<string, string>).qwenModelCustomPath || "C:/models/qwen3-tts";
  const basePath = (config as unknown as Record<string, string>).qwenModelBasePath || "C:/models/tikketone-base";

  async function fetchStatus(): Promise<void> {
    setLoading(true);
    setErr(null);
    try {
      // config JSON에서 현재 모델 경로 읽기
      const cfg = await tikke?.tts?.qwenGetConfig?.();
      if (cfg?.model) setCurrentModelPath(cfg.model);

      const h = await tikke?.tts?.qwenHealth?.();
      setHealth(h ?? null);
      if (h?.model_loaded) {
        const v = await tikke?.tts?.qwenVoices?.();
        if (v?.error) setErr(v.error);
        else setVoices(v?.voices ?? []);
      } else {
        setErr(h?.error ?? "서버가 실행 중이지 않습니다. (port 18186)");
      }
    } catch (e) {
      setErr(String(e));
    }
    setLoading(false);
  }

  // 현재 선택된 voiceId가 모델 타입과 호환 안 되면 첫 호환 보이스로 자동 변경
  React.useEffect(() => {
    if (!health?.model_type || voices.length === 0) return;
    const wantType = health.model_type === "base" ? "clone" : "preset";
    const compatible = voices.filter((v) => v.type === wantType);
    if (compatible.length === 0) return;
    const current = voices.find((v) => v.voice_id === config.qwenVoiceId);
    if (!current || current.type !== wantType) {
      void update("qwenVoiceId" as keyof TTSConfig, compatible[0].voice_id as TTSConfig[keyof TTSConfig]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [health?.model_type, voices.length]);

  // 마운트 시 서버 준비될 때까지 자동 폴링 (최대 60초)
  React.useEffect(() => {
    let cancelled = false;
    let tries = 0;
    const poll = async (): Promise<void> => {
      if (cancelled) return;
      await fetchStatus();
      // 현재 상태 직접 읽기 — closure 안 health 사용 시 stale 가능성
      const h = await tikke?.tts?.qwenHealth?.().catch(() => null);
      if (h?.model_loaded) return;
      if (tries++ < 30) {
        setTimeout(() => void poll(), 2000);
      }
    };
    void poll();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function handleSwitchModel(modelPath: string): Promise<void> {
    setSwitching(true);
    setErr(null);
    setVoices([]);
    setHealth(null);
    const res = await tikke?.tts?.qwenSwitchModel?.(modelPath);
    if (!res?.ok) {
      setErr(res?.error ?? "전환 실패");
      setSwitching(false);
      return;
    }
    // 서버 재시작 대기 (모델 로딩 최대 60초)
    let tries = 0;
    const poll = async (): Promise<void> => {
      const h = await tikke?.tts?.qwenHealth?.().catch(() => null);
      if (h?.model_loaded) {
        setSwitching(false);
        setCurrentModelPath(modelPath);
        await fetchStatus();
      } else if (tries++ < 30) {
        setTimeout(() => void poll(), 2000);
      } else {
        setErr("서버 시작 타임아웃. 수동으로 새로고침하세요.");
        setSwitching(false);
      }
    };
    setTimeout(() => void poll(), 3000);
  }

  const isBooting = !health?.model_loaded && (loading || !!err?.match(/fetch failed|ECONNREFUSED|미연결|timeout/i));
  const statusColor = health?.model_loaded ? "#39d353" : (isBooting ? "#60a5fa" : "var(--secondary)");
  const statusText = health?.model_loaded
    ? `✅ 준비됨 (${health.device})`
    : (isBooting ? "⏳ 서버 부팅 중… (모델 로딩 6~10초)" : "⚠ 서버 미연결");

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* 모델 전환 패널 */}
      <ModelSwitchPanel
        currentModelPath={currentModelPath}
        customPath={customPath}
        basePath={basePath}
        onCustomPathChange={(v) => void update("qwenModelCustomPath" as keyof TTSConfig, v as TTSConfig[keyof TTSConfig])}
        onBasePathChange={(v) => void update("qwenModelBasePath" as keyof TTSConfig, v as TTSConfig[keyof TTSConfig])}
        onSwitch={handleSwitchModel}
        switching={switching}
      />

      {/* 서버 상태 + 목소리 선택 */}
      <div style={{ padding: "10px 14px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)", borderRadius: 8 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 8 }}>
          <span style={{ fontSize: 11, color: statusColor }}>{statusText}</span>
          <button
            onClick={() => void fetchStatus()}
            disabled={loading || switching}
            style={{ padding: "4px 10px", fontSize: 11, borderRadius: 6, border: "1px solid var(--border)", background: "rgba(255,255,255,0.04)", color: "var(--text-muted)", cursor: "pointer" }}
          >
            {loading ? "…" : "🔄"}
          </button>
        </div>
        {err && !isBooting && (
          <div style={{ fontSize: 11, color: "var(--secondary)", marginBottom: 8 }}>⚠ {err}</div>
        )}
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>
          목소리 선택
          {health?.model_type && (
            <span style={{ marginLeft: 6, color: "var(--text-dim)" }}>
              · {health.model_type === "base" ? "클론 보이스만 가능" : "프리셋 보이스만 가능"}
            </span>
          )}
        </div>
        <select
          value={config.qwenVoiceId ?? "default"}
          onChange={(e) => void update("qwenVoiceId" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])}
          style={{ ...inputStyle, width: "100%" }}
          disabled={voices.length === 0 || switching}
        >
          {(() => {
            if (voices.length === 0) {
              return <option value="default">— 서버 연결 후 목록 로드 —</option>;
            }
            // 모델 타입에 호환되는 보이스만 필터링
            const compatible = voices.filter((v) => {
              if (!health?.model_type) return true;
              if (health.model_type === "base") return v.type === "clone";
              if (health.model_type === "custom_voice") return v.type === "preset";
              return true;
            });
            if (compatible.length === 0) {
              return <option value="">— 호환되는 보이스 없음 (모델 전환 또는 보이스 추가) —</option>;
            }
            return compatible.map((v) => (
              <option key={v.voice_id} value={v.voice_id}>
                {v.display_name} ({v.type})
              </option>
            ));
          })()}
        </select>
        <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 8 }}>
          port 18186 · {currentModelPath || "모델 경로 로딩 중…"}
        </div>
      </div>

      {/* 내 목소리 추가 (클로닝 모드일 때만 활성화) */}
      <button
        onClick={() => setShowRecord((v) => !v)}
        disabled={switching}
        style={{ padding: "7px 14px", borderRadius: 6, border: "1px solid var(--border)", background: showRecord ? "rgba(37,99,235,0.15)" : "rgba(255,255,255,0.04)", color: showRecord ? "#60a5fa" : "var(--text-muted)", cursor: switching ? "not-allowed" : "pointer", fontSize: 12, textAlign: "left" }}
      >
        🎙 내 목소리 추가 {showRecord ? "▲" : "▼"}
      </button>
      {showRecord && (
        <VoiceRecordPanel
          modelType={health?.model_type ?? ""}
          onSaved={() => void fetchStatus()}
        />
      )}
    </div>
  );
}

// ── VoiceRecordPanel (Qwen3-TTS 목소리 녹음 + 저장) ──────────────────────────

// 보이스 클로닝 참조 텍스트 기본값 — 다양한 발음 + 자연스러운 운율 포함 (~180자)
const DEFAULT_REF_TEXT =
  "안녕하세요, 저는 오늘 여러분께 제 목소리를 들려드리려고 합니다. " +
  "평소에 자주 사용하는 자연스러운 말투로 또박또박 읽어주시면 좋은 결과가 나옵니다. " +
  "너무 빠르지도 너무 느리지도 않게, 일상에서 대화하듯이 편안하게 읽어주세요. " +
  "음높이 변화도 자연스럽게 살리고, 다양한 발음을 골고루 포함하면 더 좋은 목소리가 만들어집니다. 감사합니다.";

interface VoiceRecordPanelProps {
  modelType: string; // "custom_voice" | "base" | ""
  onSaved: () => void; // 저장 완료 후 목소리 목록 새로고침
}

function VoiceRecordPanel({ modelType, onSaved }: VoiceRecordPanelProps): React.ReactElement {
  const tikke = (window as unknown as TikkeWindowFull).tikke;

  const [voiceId, setVoiceId] = React.useState("");
  const [displayName, setDisplayName] = React.useState("");
  const [refText, setRefText] = React.useState(DEFAULT_REF_TEXT);
  const [recording, setRecording] = React.useState(false);
  const [recorded, setRecorded] = React.useState<ArrayBuffer | null>(null);
  const [recordSec, setRecordSec] = React.useState(0);
  const [saving, setSaving] = React.useState(false);
  const [status, setStatus] = React.useState<string | null>(null);

  // 클론 목소리 목록 (삭제용)
  const [cloneVoices, setCloneVoices] = React.useState<{ voice_id: string; display_name: string }[]>([]);
  const [loadingVoices, setLoadingVoices] = React.useState(false);

  const mediaRecorderRef = React.useRef<MediaRecorder | null>(null);
  const chunksRef = React.useRef<Blob[]>([]);
  const timerRef = React.useRef<ReturnType<typeof setInterval> | null>(null);

  // 클론 보이스 목록 로드
  async function fetchCloneVoices(): Promise<void> {
    setLoadingVoices(true);
    try {
      const res = await tikke?.tts?.qwenVoices?.();
      const all = res?.voices ?? [];
      setCloneVoices(all.filter((v) => v.type === "clone"));
    } catch { /* ignore */ }
    setLoadingVoices(false);
  }

  React.useEffect(() => { void fetchCloneVoices(); }, []);

  async function startRecording(): Promise<void> {
    setStatus(null);
    setRecorded(null);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      chunksRef.current = [];
      const mr = new MediaRecorder(stream, { mimeType: "audio/webm;codecs=opus" });
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunksRef.current.push(e.data); };
      mr.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        void encodeToWav();
      };
      mr.start(100);
      mediaRecorderRef.current = mr;
      setRecording(true);
      setRecordSec(0);
      timerRef.current = setInterval(() => setRecordSec((s) => s + 1), 1000);
    } catch (e) {
      setStatus(`마이크 오류: ${String(e)}`);
    }
  }

  function stopRecording(): void {
    if (timerRef.current) { clearInterval(timerRef.current); timerRef.current = null; }
    mediaRecorderRef.current?.stop();
    setRecording(false);
  }

  async function encodeToWav(): Promise<void> {
    const blob = new Blob(chunksRef.current, { type: "audio/webm" });
    const arrayBuf = await blob.arrayBuffer();
    // AudioContext로 디코딩 후 PCM → WAV 인코딩
    const ctx = new AudioContext();
    try {
      const decoded = await ctx.decodeAudioData(arrayBuf);
      const wav = pcmToWav(decoded);
      setRecorded(wav);
      setStatus(`녹음 완료 (${decoded.duration.toFixed(1)}초, ${decoded.sampleRate}Hz)`);
    } catch (e) {
      setStatus(`오디오 디코딩 실패: ${String(e)}`);
    } finally {
      await ctx.close();
    }
  }

  function pcmToWav(buffer: AudioBuffer): ArrayBuffer {
    const numCh = 1; // mono
    const sampleRate = buffer.sampleRate;
    // mix down to mono
    const raw = buffer.getChannelData(0);
    const numSamples = raw.length;
    const byteLength = 44 + numSamples * 2;
    const out = new ArrayBuffer(byteLength);
    const view = new DataView(out);
    function writeStr(offset: number, s: string): void {
      for (let i = 0; i < s.length; i++) view.setUint8(offset + i, s.charCodeAt(i));
    }
    writeStr(0, "RIFF");
    view.setUint32(4, byteLength - 8, true);
    writeStr(8, "WAVE");
    writeStr(12, "fmt ");
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);         // PCM
    view.setUint16(22, numCh, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numCh * 2, true);
    view.setUint16(32, numCh * 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, "data");
    view.setUint32(40, numSamples * 2, true);
    for (let i = 0; i < numSamples; i++) {
      const s = Math.max(-1, Math.min(1, raw[i]));
      view.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7FFF, true);
    }
    return out;
  }

  async function saveVoice(): Promise<void> {
    if (!recorded) { setStatus("먼저 녹음하세요."); return; }
    if (!voiceId.trim()) { setStatus("보이스 ID를 입력하세요."); return; }
    setSaving(true);
    setStatus(null);
    const res = await tikke?.tts?.qwenSaveVoice?.({
      voiceId: voiceId.trim(),
      displayName: displayName.trim() || voiceId.trim(),
      refText: refText.trim(),
      wavBuffer: recorded,
    });
    setSaving(false);
    if (res?.ok) {
      setStatus(`✅ 저장됨 (${res.voiceId})`);
      setRecorded(null);
      setVoiceId("");
      setDisplayName("");
      setRefText("");
      await fetchCloneVoices();
      onSaved();
    } else {
      setStatus(`❌ ${res?.error ?? "저장 실패"}`);
    }
  }

  async function deleteVoice(id: string): Promise<void> {
    const res = await tikke?.tts?.qwenDeleteVoice?.(id);
    if (res?.ok) {
      await fetchCloneVoices();
      onSaved();
    } else {
      setStatus(`삭제 실패: ${res?.error ?? ""}`);
    }
  }

  const boxStyle: React.CSSProperties = {
    padding: "10px 14px",
    background: "rgba(255,255,255,0.03)",
    border: "1px solid var(--border)",
    borderRadius: 8,
  };
  const labelStyle: React.CSSProperties = { fontSize: 11, color: "var(--text-muted)", marginBottom: 4 };
  const inputStyle2: React.CSSProperties = {
    background: "rgba(255,255,255,0.06)",
    border: "1px solid var(--border)",
    borderRadius: 6,
    color: "var(--text)",
    padding: "6px 10px",
    fontSize: 12,
    width: "100%",
    boxSizing: "border-box",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      {/* base 모델 아닐 때 경고 */}
      {modelType && modelType !== "base" && (
        <div style={{ padding: "8px 12px", background: "rgba(255,180,0,0.08)", border: "1px solid rgba(255,180,0,0.3)", borderRadius: 8, fontSize: 11, color: "#ffb400" }}>
          ⚠ 보이스 클로닝은 <strong>base</strong> 모델이 필요합니다. 현재 모델: <strong>{modelType}</strong>.
          config/tts_config.json → "model": "C:/models/tikketone-base" 로 변경 후 서버 재시작.
        </div>
      )}

      {/* 녹음 영역 */}
      <div style={boxStyle}>
        <div style={{ ...labelStyle, marginBottom: 10 }}>🎙 내 목소리 녹음 (5~15초 권장)</div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {!recording ? (
            <button
              onClick={() => void startRecording()}
              style={{ padding: "7px 16px", borderRadius: 6, border: "none", background: "#e63946", color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 600 }}
            >
              ● 녹음 시작
            </button>
          ) : (
            <button
              onClick={stopRecording}
              style={{ padding: "7px 16px", borderRadius: 6, border: "none", background: "#444", color: "#fff", cursor: "pointer", fontSize: 12, fontWeight: 600 }}
            >
              ■ 정지 ({recordSec}s)
            </button>
          )}
          {recorded && !recording && (
            <span style={{ fontSize: 11, color: "#39d353" }}>✅ 녹음됨</span>
          )}
        </div>
        {status && (
          <div style={{ fontSize: 11, marginTop: 8, color: status.startsWith("✅") ? "#39d353" : status.startsWith("❌") ? "var(--secondary)" : "var(--text-muted)" }}>
            {status}
          </div>
        )}
      </div>

      {/* 참조 텍스트 (대본) */}
      <div style={boxStyle}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 4 }}>
          <div style={labelStyle}>📜 녹음용 대본 (이 문장을 읽으면서 녹음하세요)</div>
          <button
            onClick={() => setRefText(DEFAULT_REF_TEXT)}
            style={{ padding: "2px 8px", fontSize: 10, borderRadius: 4, border: "1px solid var(--border)", background: "rgba(255,255,255,0.04)", color: "var(--text-muted)", cursor: "pointer" }}
          >
            기본값
          </button>
        </div>
        <textarea
          value={refText}
          onChange={(e) => setRefText(e.target.value)}
          rows={6}
          style={{ ...inputStyle2, minHeight: 130, resize: "vertical", lineHeight: 1.6, fontFamily: "inherit" }}
        />
        <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 4, textAlign: "right" }}>
          {refText.length}자
        </div>
      </div>

      {/* 보이스 정보 */}
      <div style={boxStyle}>
        <div style={{ display: "flex", gap: 8 }}>
          <div style={{ flex: 1 }}>
            <div style={labelStyle}>보이스 ID (영문/숫자/_)</div>
            <input
              type="text"
              value={voiceId}
              onChange={(e) => setVoiceId(e.target.value.replace(/[^a-zA-Z0-9_가-힣]/g, ""))}
              placeholder="my_voice"
              style={inputStyle2}
            />
          </div>
          <div style={{ flex: 1 }}>
            <div style={labelStyle}>표시 이름</div>
            <input
              type="text"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="내 목소리"
              style={inputStyle2}
            />
          </div>
        </div>
        <button
          onClick={() => void saveVoice()}
          disabled={saving || !recorded || !voiceId.trim()}
          style={{ marginTop: 10, padding: "7px 20px", borderRadius: 6, border: "none", background: (!recorded || !voiceId.trim()) ? "rgba(255,255,255,0.08)" : "#2563eb", color: "#fff", cursor: (!recorded || !voiceId.trim()) ? "not-allowed" : "pointer", fontSize: 12, fontWeight: 600 }}
        >
          {saving ? "저장 중…" : "💾 저장"}
        </button>
      </div>

      {/* 등록된 클론 보이스 목록 */}
      {(cloneVoices.length > 0 || loadingVoices) && (
        <div style={boxStyle}>
          <div style={{ ...labelStyle, marginBottom: 8 }}>등록된 클론 보이스</div>
          {loadingVoices ? (
            <div style={{ fontSize: 11, color: "var(--text-dim)" }}>불러오는 중…</div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
              {cloneVoices.map((v) => (
                <div key={v.voice_id} style={{ display: "flex", justifyContent: "space-between", alignItems: "center", padding: "4px 8px", background: "rgba(255,255,255,0.03)", borderRadius: 4 }}>
                  <span style={{ fontSize: 12 }}>{v.display_name} <span style={{ fontSize: 10, color: "var(--text-dim)" }}>({v.voice_id})</span></span>
                  <button
                    onClick={() => void deleteVoice(v.voice_id)}
                    style={{ padding: "3px 10px", fontSize: 11, borderRadius: 4, border: "1px solid rgba(220,50,50,0.4)", background: "rgba(220,50,50,0.1)", color: "#e05", cursor: "pointer" }}
                  >
                    삭제
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

// ── Tikketonic Panel ────────────────────────────────────────────────────────

const TIKKETONIC_VOICES = ["M1","M2","M3","M4","M5","F1","F2","F3","F4","F5"];
const TIKKETONIC_LANGS = [
  { code: "ko", label: "한국어" }, { code: "en", label: "English" },
  { code: "ja", label: "日本語" }, { code: "zh", label: "中文" },
  { code: "es", label: "Español" }, { code: "fr", label: "Français" },
  { code: "de", label: "Deutsch" }, { code: "it", label: "Italiano" },
  { code: "pt", label: "Português" }, { code: "ru", label: "Русский" },
  { code: "na", label: "자동 감지" },
];

interface TikketonicPanelProps {
  config: TTSConfig;
  update: <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => Promise<void>;
  inputStyle: React.CSSProperties;
}

// 정품 voice 감정 스타일 영문명 → 한글 표시명. 미등록은 원본 유지.
const STYLE_KO: Record<string, string> = {
  Neutral: "중립", Normal: "기본", Default: "기본",
  Happy: "행복", Joy: "기쁨", Cheerful: "쾌활", Excited: "신남", Playful: "장난기",
  Sad: "슬픔", Sorrow: "비탄", Depressed: "우울",
  Angry: "분노", Mad: "화남", Annoyed: "짜증",
  Fear: "두려움", Fearful: "공포", Anxious: "불안", Nervous: "긴장",
  Surprised: "놀람", Shocked: "충격",
  Curious: "호기심", Suspicious: "의심", Doubtful: "회의",
  Triumphant: "의기양양", Confident: "자신감", Proud: "자랑스러움",
  Calm: "차분", Relaxed: "편안", Gentle: "부드러움", Soft: "포근",
  Serious: "진지", Stern: "단호",
  Whisper: "속삭임", Shout: "외침", Yell: "고함",
  Sleepy: "졸림", Tired: "피곤", Bored: "지루함",
  Disgusted: "역겨움", Shy: "수줍음", Embarrassed: "당황",
  Romantic: "로맨틱", Sarcastic: "비꼼", Sympathetic: "공감", Empathetic: "공감",
};
function styleKo(name: string): string { return STYLE_KO[name] ?? name; }

const PARSE_TAIL_BYTES = 1024;
function parseProgress(log: string): number {
  const tail = log.length > PARSE_TAIL_BYTES ? log.slice(-PARSE_TAIL_BYTES) : log;
  const lines = tail.split("\n");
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

function TikketonicPanel({ config, update, inputStyle }: TikketonicPanelProps): React.ReactElement {
  const [installed, setInstalled] = React.useState<boolean | null>(null);
  const [busy, setBusy] = React.useState(false);
  const [progress, setProgress] = React.useState(0);
  const [errMsg, setErrMsg] = React.useState("");
  const [commVoices, setCommVoices] = React.useState<{ id: string; name: string; styles: string[] }[]>([]);
  const [loggingIn, setLoggingIn] = React.useState(false);
  const [loginMsg, setLoginMsg] = React.useState("");

  const tikke = (window as unknown as TikkeWindowFull).tikke;

  async function handleSupertoneLogin(): Promise<void> {
    setLoggingIn(true); setLoginMsg("");
    const r = await (tikke as unknown as { tts?: { supertoneLogin?: () => Promise<{ token?: string; error?: string }> } })?.tts?.supertoneLogin?.();
    setLoggingIn(false);
    setLoginMsg(r?.token ? "✓ 로그인됨" : (r?.error ?? "로그인 실패"));
  }

  React.useEffect(() => {
    void tikke?.tikketonic?.checkInstalled?.().then((ok) => setInstalled(!!ok));
    const unsubLog = tikke?.tikketonic?.onInstallLog?.((line) => {
      setProgress((prev) => { const p = parseProgress(line); return p > 0 ? p : prev; });
    });
    // Tikke voice 목록 — 사전 베이크된 매니페스트 (로그인 불필요)
    void tikke?.tikketonic?.voices?.().then((list) => { if (list?.length) setCommVoices(list); });
    return () => { unsubLog?.(); };
  }, []);

  const statusColor = errMsg ? "#FF2D87" : busy ? "#FFC857" : installed ? "#00FFA3" : "#7A7A90";
  const statusLabel = busy ? "모델 다운로드 중..." : errMsg ? "오류" : installed === false ? "모델 없음" : installed ? "준비됨" : "확인 중...";

  async function handleDownload(): Promise<void> {
    setBusy(true); setErrMsg(""); setProgress(0);
    const res = await tikke?.tikketonic?.install?.();
    setBusy(false); setProgress(0);
    if (res?.ok) { setInstalled(true); }
    else { setErrMsg("다운로드 실패. 📁 로그 확인"); }
  }

  // 선택된 Tikke voice (프리셋이면 undefined) + 스타일 목록
  const selComm = commVoices.find((v) => v.id === config.tikketonicVoice);
  const commStyles = selComm?.styles ?? [];
  // voice 바뀌어 현재 스타일이 그 voice에 없으면 기본으로 리셋
  React.useEffect(() => {
    const cur = config.tikketonicStyle;
    if (cur && !commStyles.includes(cur)) {
      void update("tikketonicStyle" as keyof TTSConfig, "" as TTSConfig[keyof TTSConfig]);
    }
  }, [config.tikketonicVoice, config.tikketonicStyle, selComm]);

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
      {/* 상태 + 모델 다운로드 */}
      <div style={{ padding: "10px 14px", background: "rgba(255,255,255,0.03)", border: "1px solid var(--border)", borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: statusColor, boxShadow: installed && !busy ? `0 0 8px ${statusColor}` : "none", display: "inline-block", flexShrink: 0 }} />
          <span style={{ fontSize: 12, fontWeight: 700, flex: 1 }}>Tikketonic — {statusLabel}</span>
          <button onClick={() => void (tikke as unknown as { tikketonic?: { openLog?: () => Promise<unknown> } })?.tikketonic?.openLog?.()}
            title="로그 폴더 열기"
            style={{ padding: "4px 10px", fontSize: 11, fontWeight: 600, borderRadius: 5, cursor: "pointer", background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
            📁 로그
          </button>
          {installed === false && (
            <button onClick={() => void handleDownload()} disabled={busy}
              style={{ padding: "4px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: busy ? "not-allowed" : "pointer", background: "rgba(124,58,237,0.15)", border: "1px solid rgba(124,58,237,0.4)", color: "#A78BFA" }}>
              {busy ? "..." : "⬇ 모델 다운로드 (~400MB)"}
            </button>
          )}
        </div>
        {errMsg && <div style={{ fontSize: 11, color: "var(--secondary)", whiteSpace: "pre-wrap" }}>{errMsg}</div>}
        {busy && (
          <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
            <div style={{ display: "flex", justifyContent: "space-between", fontSize: 10, color: "var(--text-dim)" }}>
              <span>모델 다운로드 중...</span>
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
          온디바이스 · Python 불필요 · 첫 다운로드(~400MB) 후 완전 오프라인 · 31개 언어
        </div>
      </div>

      {/* 음성 설정 */}
      <div style={{ display: "flex", gap: 10 }}>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성</div>
          <select value={config.tikketonicVoice ?? "M1"} onChange={(e) => void update("tikketonicVoice" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])} style={{ ...inputStyle, width: "100%" }}>
            <optgroup label="내장">
              {TIKKETONIC_VOICES.map(v => <option key={v} value={v}>{v.startsWith("M") ? `🎤 ${v} (남성)` : `🎙 ${v} (여성)`}</option>)}
            </optgroup>
            {commVoices.length > 0 && (
              <optgroup label="Tikke">
                {commVoices.map(v => <option key={v.id} value={v.id}>{`✨ ${v.name}K`}</option>)}
              </optgroup>
            )}
          </select>
        </div>
        <div style={{ flex: 1 }}>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>언어</div>
          <select value={config.tikketonicLang ?? "ko"} onChange={(e) => void update("tikketonicLang" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])} style={{ ...inputStyle, width: "100%" }}>
            {TIKKETONIC_LANGS.map(l => <option key={l.code} value={l.code}>{l.label}</option>)}
          </select>
        </div>
      </div>

      {/* Tikke voice 선택 시 — Supertone 로그인 필요 (임베딩 발급용 토큰) */}
      {selComm && (
        <div style={{ padding: "8px 12px", background: "rgba(124,58,237,0.08)", border: "1px solid rgba(124,58,237,0.3)", borderRadius: 8, display: "flex", alignItems: "center", gap: 10 }}>
          <span style={{ fontSize: 11, color: "var(--text-muted)", flex: 1 }}>Tikke voice는 Tikketonic 로그인이 필요합니다.</span>
          {loginMsg && <span style={{ fontSize: 11, color: loginMsg.startsWith("✓") ? "#00FFA3" : "var(--secondary)" }}>{loginMsg}</span>}
          <button onClick={() => void handleSupertoneLogin()} disabled={loggingIn}
            style={{ padding: "4px 12px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: loggingIn ? "not-allowed" : "pointer", background: "rgba(124,58,237,0.15)", border: "1px solid rgba(124,58,237,0.4)", color: "#A78BFA" }}>
            {loggingIn ? "로그인 중..." : "🔑 Tikketonic 로그인"}
          </button>
          <button onClick={() => void (tikke as unknown as { tts?: { supertoneLogout?: () => Promise<unknown> } })?.tts?.supertoneLogout?.().then(() => setLoginMsg("로그아웃됨"))}
            style={{ padding: "4px 10px", fontSize: 11, fontWeight: 600, borderRadius: 5, cursor: "pointer", background: "rgba(255,255,255,0.04)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>
            로그아웃(임시)
          </button>
        </div>
      )}

      {/* 감정 스타일 — Tikke voice가 멀티 스타일일 때만 */}
      {commStyles.length > 0 && (
        <div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>감정 스타일</div>
          <select value={config.tikketonicStyle ?? ""} onChange={(e) => void update("tikketonicStyle" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])} style={{ ...inputStyle, width: "100%" }}>
            <option value="">기본</option>
            {commStyles.map(s => <option key={s} value={s}>{styleKo(s)}</option>)}
          </select>
        </div>
      )}

      {/* 품질 */}
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 60 }}>품질 (steps)</span>
        <input type="range" min={5} max={12} step={1} value={config.tikketonicSteps ?? 8}
          onChange={(e) => void update("tikketonicSteps" as keyof TTSConfig, Number(e.target.value) as TTSConfig[keyof TTSConfig])}
          style={{ flex: 1, accentColor: "var(--primary)" }} />
        <span style={{ fontSize: 11, color: "var(--text-dim)", minWidth: 24 }}>{config.tikketonicSteps ?? 8}</span>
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

// ── SupertoneClonePanel ────────────────────────────────────────────────────────

interface SupertoneClonePanelProps {
  config: TTSConfig;
  update: <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => Promise<void>;
  inputStyle: React.CSSProperties;
}

const SUPERTONE_CLONE_VOICES_CACHE_KEY = "supertoneCustomVoicesCache";

function SupertoneClonePanel({ config, update, inputStyle }: SupertoneClonePanelProps): React.ReactElement {
  type VoiceStyle = { id: string; name: string };
  type Voice = { id: string; name: string; styles: VoiceStyle[] };

  const [voices, setVoices] = React.useState<Voice[]>([]);
  const [loading, setLoading] = React.useState(false);
  const [error, setError] = React.useState("");

  type SupTikke = { tts?: { supertoneCustomVoices: (token: string) => Promise<{ items?: unknown[]; error?: string }> } };
  const tikke = (window as unknown as { tikke?: SupTikke }).tikke;

  const isLoggedIn = !!config.supertoneToken;

  React.useEffect(() => {
    if (!isLoggedIn) return;
    const cached = sessionStorage.getItem(SUPERTONE_CLONE_VOICES_CACHE_KEY);
    if (cached) {
      try { setVoices(JSON.parse(cached)); return; } catch {}
    }
    setLoading(true);
    setError("");
    const doLoad = async () => {
      try {
        const result = await tikke?.tts?.supertoneCustomVoices(config.supertoneToken);
        if (!result || result.error) { setError(result?.error ?? "불러오기 실패"); return; }
        if (!result.items?.length) { setError("클로닝된 음성이 없습니다. Supertone Play에서 먼저 생성하세요."); return; }
        type RawVoice = { id: string; name: string; styles?: { id: string; style: string }[] };
        const list = (result.items as RawVoice[]).map(v => ({
          id: v.id,
          name: v.name,
          styles: (v.styles ?? []).map(s => ({ id: s.id, name: s.style })),
        }));
        setVoices(list);
        sessionStorage.setItem(SUPERTONE_CLONE_VOICES_CACHE_KEY, JSON.stringify(list));
      } catch (e) { setError(String(e)); }
      setLoading(false);
    };
    void doLoad();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isLoggedIn, config.supertoneToken]);

  const selectedVoice = voices.find(v => v.id === config.supertoneCloneVoiceId);

  if (!isLoggedIn) {
    return (
      <div style={{ fontSize: 12, color: "var(--text-muted)", padding: "10px", background: "rgba(96,165,250,0.05)", borderRadius: 6, border: "1px solid rgba(96,165,250,0.15)" }}>
        먼저 🎙 감정 표현 AI 음성 탭에서 로그인하세요.
      </div>
    );
  }

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
      <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6, padding: "8px 10px", background: "rgba(96,165,250,0.05)", borderRadius: 6, border: "1px solid rgba(96,165,250,0.15)" }}>
        Supertone Play에서 클로닝한 본인 음성으로 합성.
      </div>

      {error && (
        <div style={{ fontSize: 11, color: "#f87171", padding: "5px 10px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 5 }}>
          {error}
        </div>
      )}

      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <label style={{ fontSize: 11, color: "var(--text-muted)" }}>클로닝 음성 {loading && "(로딩 중...)"}</label>
        <select
          value={config.supertoneCloneVoiceId ?? ""}
          onChange={(e) => void update("supertoneCloneVoiceId" as keyof TTSConfig, e.target.value as TTSConfig[keyof TTSConfig])}
          style={inputStyle}
        >
          <option value="">음성 선택...</option>
          {voices.map(v => (
            <option key={v.id} value={v.id}>{v.name}</option>
          ))}
        </select>
      </div>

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

      <button
        onClick={() => {
          sessionStorage.removeItem(SUPERTONE_CLONE_VOICES_CACHE_KEY);
          setVoices([]);
          setError("");
          setLoading(true);
          const doReload = async () => {
            try {
              const result = await tikke?.tts?.supertoneCustomVoices(config.supertoneToken);
              if (!result || result.error) { setError(result?.error ?? "불러오기 실패"); return; }
              type RawVoice = { id: string; name: string; styles?: { id: string; style: string }[] };
              const list = (result.items as RawVoice[] ?? []).map(v => ({
                id: v.id, name: v.name,
                styles: (v.styles ?? []).map(s => ({ id: s.id, name: s.style })),
              }));
              setVoices(list);
              sessionStorage.setItem(SUPERTONE_CLONE_VOICES_CACHE_KEY, JSON.stringify(list));
            } catch (e) { setError(String(e)); }
            setLoading(false);
          };
          void doReload();
        }}
        style={{ padding: "5px 12px", fontSize: 11, borderRadius: 6, cursor: "pointer", background: "rgba(96,165,250,0.1)", border: "1px solid rgba(96,165,250,0.3)", color: "#60A5FA", alignSelf: "flex-start" }}
      >
        새로고침
      </button>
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
    } else if (config.provider === "tikketone") {
      // Tikketone — 문장 단위 스트리밍으로 첫 청크부터 즉시 재생
      try {
        const tikke = (window as unknown as TikkeWindow).tikke;
        if (!tikke?.tts) { setTestError("TTS IPC 없음. 앱 재시작 필요."); return; }

        if (!tikke.tts.synthesizeStreamTikketone) {
          // 구버전 preload — 일반 합성으로 fallback
          const r = await tikke.tts.synthesize({ provider: "tikketone", text: testText, tikketoneVoiceId: config.tikketoneVoiceId });
          if (r.error) { setTestError(r.error); return; }
          if (r.audioBase64) await playBase64Audio(r.audioBase64, config.volume, 1.0, 1.0);
          return;
        }

        const audioCtx = new AudioContext();
        let nextStart = audioCtx.currentTime;
        let hasError = false;

        const invId = await tikke.tts.synthesizeStreamTikketone(
          { text: testText, voiceId: config.tikketoneVoiceId, speed: config.rate },
        );

        const chunkHandler = async (e: Event) => {
          const raw = (e as CustomEvent<string>).detail;
          const chunk: StreamChunk = typeof raw === "string" ? JSON.parse(raw) as StreamChunk : raw as unknown as StreamChunk;
          if (chunk.error) {
            if (!hasError) { hasError = true; setTestError(chunk.error); void audioCtx.close(); }
            return;
          }
          if (chunk.audioBase64) {
            try {
              const binary = atob(chunk.audioBase64);
              const bytes = new Uint8Array(binary.length);
              for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
              const buf = await audioCtx.decodeAudioData(bytes.buffer.slice(0));
              const src = audioCtx.createBufferSource();
              src.buffer = buf;
              const gain = audioCtx.createGain();
              gain.gain.value = config.volume;
              src.connect(gain);
              gain.connect(audioCtx.destination);
              const startAt = Math.max(nextStart, audioCtx.currentTime + 0.02);
              src.start(startAt);
              nextStart = startAt + buf.duration;
            } catch (err) {
              if (!hasError) { hasError = true; setTestError(`재생 오류: ${String(err)}`); }
            }
          }
          if (chunk.done) {
            window.removeEventListener(`tikketone-chunk-${invId}`, chunkHandler);
            void audioCtx.close();
          }
        };
        window.addEventListener(`tikketone-chunk-${invId}`, chunkHandler);
      } catch (err) {
        setTestError(`Tikketone 오류: ${String(err)}`);
      }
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
        qwenVoiceId: config.qwenVoiceId,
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
      } else if (result.audioBytes && result.audioMimeType) {
        const audioCtx = new AudioContext();
        try {
          const audioBuffer = await audioCtx.decodeAudioData(new Uint8Array(result.audioBytes).buffer);
          const source = audioCtx.createBufferSource();
          source.buffer = audioBuffer;
          source.playbackRate.value = config.rate;
          source.detune.value = (config.pitch - 1.0) * 1200;
          const gain = audioCtx.createGain();
          gain.gain.value = config.volume;
          source.connect(gain);
          gain.connect(audioCtx.destination);
          await new Promise<void>((resolve) => { source.onended = () => resolve(); source.start(0); });
        } catch (err) {
          setTestError(`오디오 재생 실패: ${String(err)}`);
        } finally {
          void audioCtx.close();
        }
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
    const entries = Object.entries(CONFIG_KEY_MAP) as [keyof TTSConfig, string][];
    await Promise.all(entries.map(([k]) => saveSetting(k, config[k])));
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
              if (v === "supertone" && !hasLockAccess) {
                alert("🔒 권한 없음");
                return;
              }
              void update("provider", v);
            }}
            style={{ ...inputStyle, width: "100%" }}
          >
            <option value="webspeech">🌐 웹 브라우저 (Web Speech API)</option>
            <option value="tiktok">🎵 TikTok TTS (틱톡 + Edge Neural 음성)</option>
            <option value="supertone" disabled={!hasLockAccess}>🎙 감정 표현 AI 음성 🔒{!hasLockAccess ? " (권한 없음)" : ""}</option>
            <option value="supertone-clone" disabled={!hasLockAccess}>🎭 감정 표현 AI 음성 (클로닝) 🔒{!hasLockAccess ? " (권한 없음)" : ""}</option>
            <option value="tikketone">🔮 Tikketone 🔒 (로컬 보이스 클로닝)</option>
            <option value="tikketonic" disabled={!hasLockAccess}>⚡ Tikketonic 🔒 (로컬 온디바이스 · 31개 언어){!hasLockAccess ? " (권한 없음)" : ""}</option>
            <option value="qwen3-tts">🧠 Qwen3-TTS 🔒 (로컬 GPU · 9개 스피커)</option>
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

        {/* Supertone 클로닝 TTS */}
        {config.provider === "supertone-clone" && (
          <SupertoneClonePanel config={config} update={update} inputStyle={inputStyle} />
        )}

        {config.provider === "tikketone" && (
          <TikketonePanel config={config} update={update} inputStyle={inputStyle} />
        )}

        {config.provider === "tikketonic" && (
          <TikketonicPanel config={config} update={update} inputStyle={inputStyle} />
        )}

        {config.provider === "qwen3-tts" && (
          <Qwen3TTSPanel config={config} update={update} inputStyle={inputStyle} />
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
                          if (v === "supertone" && !hasLockAccess) { alert("🔒 권한 없음"); return; }
                          updateMvpUser(mvpUser.uniqueId, { provider: v });
                        }} style={{ ...inputStyle, width: "100%" }}>
                          <option value="tiktok">🎵 TikTok TTS (틱톡 + Edge Neural 음성)</option>
                          <option value="supertone" disabled={!hasLockAccess}>🎙 감정 표현 AI 음성 🔒{!hasLockAccess ? " (권한 없음)" : ""}</option>
                          <option value="supertone-clone" disabled={!hasLockAccess}>🎭 감정 표현 AI 음성 (클로닝) 🔒{!hasLockAccess ? " (권한 없음)" : ""}</option>
                          <option value="tikketone">🔮 Tikketone 🔒 (로컬 보이스 클로닝)</option>
                          <option value="tikketonic" disabled={!hasLockAccess}>⚡ Tikketonic 🔒{!hasLockAccess ? " (권한 없음)" : ""}</option>
                          <option value="qwen3-tts">🧠 Qwen3-TTS 🔒 (로컬 GPU)</option>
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

      <Toggle label="모든 시청자 (All Users)" value={config.allowNormal} onChange={(v) => void update("allowNormal", v)} description="⚠️ 체크 시 아래 그룹 설정 모두 무시되고 누구나 허용됨. 슈퍼팬/구독자만 들리게 하려면 반드시 OFF." />
      <Toggle label="팔로워 (Followers)" value={config.allowFollowers} onChange={(v) => void update("allowFollowers", v)} />
      <Toggle label="슈퍼팬 / 구독자 (Super Fans / Subscribers)" value={config.allowSubscribers} onChange={(v) => void update("allowSubscribers", v)} description="TikTok subscription badge 보유자. badgeSceneType 4/7 또는 URL /sub_ 자동 감지." />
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
