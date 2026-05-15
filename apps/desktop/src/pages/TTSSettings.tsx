import React, { useState, useEffect, useCallback } from "react";
import { useTTSStore, type TTSConfig, type TTSProvider } from "../stores/ttsStore";
import { stopTTS } from "../hooks/useTTSEngine";

type TypecastActor = { actor_id: string; name: { en?: string; ko?: string } };

type TikkeWindow = {
  tikke?: {
    settings?: {
      set: (key: string, value: unknown) => Promise<void>;
    };
    tts?: {
      synthesize: (req: Record<string, unknown>) => Promise<{ audioBase64?: string; error?: string }>;
      typecastActors: () => Promise<{ actors?: TypecastActor[]; error?: string }>;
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
  naverClientId: "ttsNaverClientId",
  naverClientSecret: "ttsNaverClientSecret",
  naverSpeaker: "ttsNaverSpeaker",
  mvpProvider: "ttsMvpProvider",
  mvpVoiceName: "ttsMvpVoiceName",
  mvpTiktokVoiceId: "ttsMvpTiktokVoiceId",
  mvpNaverClientId: "ttsMvpNaverClientId",
  mvpNaverClientSecret: "ttsMvpNaverClientSecret",
  mvpNaverSpeaker: "ttsMvpNaverSpeaker",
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
  allowNormal: "ttsAllowNormal",
  allowFollowers: "ttsAllowFollowers",
  allowSubscribers: "ttsAllowSubscribers",
  allowModerators: "ttsAllowModerators",
  allowTeamMembers: "ttsAllowTeamMembers",
  teamMembersMinLevel: "ttsTeamMembersMinLevel",
  allowTopGifters: "ttsAllowTopGifters",
  topGiftersTopN: "ttsTopGiftersTopN",
  allowMvpUsers: "ttsAllowMvpUsers",
  mvpUsersList: "ttsMvpUsersList",
  edgeVoiceName: "ttsEdgeVoiceName",
  mvpEdgeVoiceName: "ttsMvpEdgeVoiceName",
  typecastApiKey: "ttsTypecastApiKey",
  typecastActorId: "ttsTypecastActorId",
  mvpTypecastActorId: "ttsMvpTypecastActorId",
  mvpRate: "ttsMvpRate",
  mvpPitch: "ttsMvpPitch",
  mvpVolume: "ttsMvpVolume",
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
    group: "영어 (일반)",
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
    group: "영어 (캐릭터/특수)",
    voices: [
      { value: "en_male_funny", label: "en_male_funny — Funny Guy" },
      { value: "en_female_emotional", label: "en_female_emotional — Peaceful" },
      { value: "en_male_narration", label: "en_male_narration — Narrator" },
      { value: "en_us_ghostface", label: "en_us_ghostface — Ghostface (Scream)" },
      { value: "en_us_c3po", label: "en_us_c3po — C-3PO" },
      { value: "en_us_stitch", label: "en_us_stitch — Stitch" },
      { value: "en_us_stormtrooper", label: "en_us_stormtrooper — Stormtrooper" },
      { value: "en_us_rocket", label: "en_us_rocket — Rocket" },
    ],
  },
  {
    group: "노래",
    voices: [
      { value: "en_random_singing", label: "en_random_singing — 랜덤 노래" },
      { value: "en_female_f08_salut_damour", label: "en_female_f08_salut_damour — Salut d'amour" },
      { value: "en_male_m03_lobby", label: "en_male_m03_lobby — Lobby" },
      { value: "en_female_f08_warmy_breeze", label: "en_female_f08_warmy_breeze — Warmy Breeze" },
      { value: "en_male_m03_sunshine_soon", label: "en_male_m03_sunshine_soon — Sunshine Soon" },
    ],
  },
  {
    group: "일본어",
    voices: [
      { value: "jp_001", label: "jp_001 — 일본어 여성 1" },
      { value: "jp_003", label: "jp_003 — 일본어 여성 2" },
      { value: "jp_005", label: "jp_005 — 일본어 여성 3" },
      { value: "jp_006", label: "jp_006 — 일본어 남성" },
    ],
  },
  {
    group: "기타 언어",
    voices: [
      { value: "fr_001", label: "fr_001 — 프랑스어 남성 1" },
      { value: "fr_002", label: "fr_002 — 프랑스어 남성 2" },
      { value: "de_001", label: "de_001 — 독일어 여성" },
      { value: "de_002", label: "de_002 — 독일어 남성" },
      { value: "es_002", label: "es_002 — 스페인어 남성" },
      { value: "es_mx_002", label: "es_mx_002 — 멕시코 스페인어 남성" },
      { value: "br_003", label: "br_003 — 포르투갈어 BR 여성 1" },
      { value: "br_004", label: "br_004 — 포르투갈어 BR 여성 2" },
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
      { value: "ko-KR-BongJinNeural", label: "BongJin — 남성 2" },
      { value: "ko-KR-GookMinNeural", label: "GookMin — 남성 3" },
      { value: "ko-KR-HyunsuNeural", label: "Hyunsu — 남성 4" },
      { value: "ko-KR-JiMinNeural", label: "JiMin — 여성 2" },
      { value: "ko-KR-SeoHyeonNeural", label: "SeoHyeon — 여성 3" },
      { value: "ko-KR-SoonBokNeural", label: "SoonBok — 여성 4" },
      { value: "ko-KR-YuJinNeural", label: "YuJin — 여성 5" },
    ],
  },
  {
    group: "영어",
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
    group: "일본어",
    voices: [
      { value: "ja-JP-NanamiNeural", label: "Nanami — 여성" },
      { value: "ja-JP-KeitaNeural", label: "Keita — 남성" },
    ],
  },
  {
    group: "중국어",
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

async function saveSetting(key: keyof TTSConfig, value: unknown): Promise<void> {
  const tikke = (window as unknown as TikkeWindow).tikke;
  await tikke?.settings?.set(CONFIG_KEY_MAP[key], value);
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
    };
  };
};

interface TikTokLoginPanelProps {
  config: TTSConfig;
  update: <K extends keyof TTSConfig>(key: K, value: TTSConfig[K]) => Promise<void>;
  inputStyle: React.CSSProperties;
}

function TikTokLoginPanel({ config, update, inputStyle }: TikTokLoginPanelProps): React.ReactElement {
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
          {TIKTOK_VOICES.map((group) => (
            <optgroup key={group.group} label={group.group}>
              {group.voices.map((v) => (
                <option key={v.value} value={v.value}>{v.label}</option>
              ))}
            </optgroup>
          ))}
        </select>
      </div>
    </div>
  );
}

// ── Main Page ─────────────────────────────────────────────────────────────────

export function TTSSettings(): React.ReactElement {
  const { config, queue, speaking, currentItem, setConfig, clearQueue, mvpQueue, mvpSpeaking, mvpCurrentItem, clearMvpQueue } = useTTSStore();
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  const [testText, setTestText] = useState("안녕하세요! TTS 테스트입니다.");
  const [testError, setTestError] = useState("");
  const [mvpTestError, setMvpTestError] = useState("");
  const [mvpUserInput, setMvpUserInput] = useState("");
  const [typecastActors, setTypecastActors] = useState<TypecastActor[]>([]);
  const [typecastLoading, setTypecastLoading] = useState(false);
  const [typecastActorError, setTypecastActorError] = useState("");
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

  const loadTypecastActors = useCallback(async () => {
    if (typecastLoading || typecastActors.length > 0) return;
    setTypecastLoading(true);
    setTypecastActorError("");
    const tikke = (window as unknown as TikkeWindow).tikke;
    const res = await tikke?.tts?.typecastActors();
    setTypecastLoading(false);
    if (res?.error) { setTypecastActorError(res.error); return; }
    setTypecastActors(res?.actors ?? []);
  }, [typecastLoading, typecastActors.length]);

  useEffect(() => {
    if (config.provider === "typecast" || config.mvpProvider === "typecast") {
      void loadTypecastActors();
    }
  }, [config.provider, config.mvpProvider, loadTypecastActors]);

  async function update<K extends keyof TTSConfig>(key: K, value: TTSConfig[K]): Promise<void> {
    setConfig({ [key]: value });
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
      // tiktok, naver, edge 모두 IPC 경로 — edge는 main process hidden window에서 합성
      const tikke = (window as unknown as TikkeWindow).tikke;
      if (!tikke?.tts?.synthesize) return;
      const result = await tikke.tts.synthesize({
        provider: config.provider,
        text: testText,
        tiktokSessionId: config.tiktokSessionId,
        tiktokVoiceId: config.tiktokVoiceId,
        naverClientId: config.naverClientId,
        naverClientSecret: config.naverClientSecret,
        naverSpeaker: config.naverSpeaker,
        edgeVoiceName: config.edgeVoiceName,
        typecastActorId: config.typecastActorId,
      });
      if (result.error) { setTestError(result.error); return; }
      if (result.audioBase64) {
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

  async function handleMvpTestSpeak(): Promise<void> {
    if (!testText.trim()) return;
    setMvpTestError("");
    const effectiveProvider = config.mvpProvider || config.provider;
    const mvpRate = config.mvpRate ?? config.rate;
    const mvpPitch = config.mvpPitch ?? config.pitch;
    const mvpVolume = config.mvpVolume ?? config.volume;

    if (effectiveProvider === "webspeech") {
      speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(testText);
      utterance.rate = mvpRate;
      utterance.pitch = mvpPitch;
      utterance.volume = mvpVolume;
      const allVoices = speechSynthesis.getVoices();
      const voiceName = config.mvpVoiceName || config.voiceName;
      if (voiceName) {
        const voice = allVoices.find((v) => v.name === voiceName);
        if (voice) utterance.voice = voice;
        else utterance.lang = "ko-KR";
      } else {
        utterance.lang = "ko-KR";
      }
      speechSynthesis.speak(utterance);
    } else {
      const tikke = (window as unknown as TikkeWindow).tikke;
      if (!tikke?.tts?.synthesize) return;
      const result = await tikke.tts.synthesize({
        provider: effectiveProvider,
        text: testText,
        tiktokSessionId: config.tiktokSessionId,
        tiktokVoiceId: config.mvpTiktokVoiceId || config.tiktokVoiceId,
        naverClientId: config.mvpNaverClientId || config.naverClientId,
        naverClientSecret: config.mvpNaverClientSecret || config.naverClientSecret,
        naverSpeaker: config.mvpNaverSpeaker || config.naverSpeaker,
        edgeVoiceName: config.mvpEdgeVoiceName || config.edgeVoiceName,
        typecastActorId: config.mvpTypecastActorId || config.typecastActorId,
      });
      if (result.error) { setMvpTestError(result.error); return; }
      if (result.audioBase64) {
        try {
          await playBase64Audio(result.audioBase64, mvpVolume, mvpRate, mvpPitch);
        } catch (err) {
          setMvpTestError(`오디오 재생 실패: ${String(err)}`);
        }
      } else {
        setMvpTestError("오디오 데이터를 받지 못했습니다.");
      }
    }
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
            onChange={(e) => void update("provider", e.target.value as TTSProvider)}
            style={{ ...inputStyle, width: "100%" }}
          >
            <option value="webspeech">🌐 웹 브라우저 (Web Speech API)</option>
            <option value="tiktok">🎵 TikTok TTS (틱톡 내장 음성)</option>
            <option value="naver">🟢 네이버 CLOVA Voice</option>
            <option value="edge">🔵 Microsoft Edge TTS (Neural, 무료)</option>
            <option value="typecast">🎙 Typecast TTS (감정 표현 AI)</option>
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
          <TikTokLoginPanel config={config} update={update} inputStyle={inputStyle} />
        )}

        {/* Naver CLOVA Voice */}
        {/* Microsoft Edge TTS */}
        {config.provider === "edge" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6, padding: "8px 10px", background: "rgba(96,165,250,0.05)", borderRadius: 6, border: "1px solid rgba(96,165,250,0.15)" }}>
              Microsoft Edge Read Aloud Neural TTS. API 키 불필요. 고품질 Neural 음성 지원.
            </div>
            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성 선택</div>
              <select
                value={config.edgeVoiceName}
                onChange={(e) => { setConfig({ edgeVoiceName: e.target.value }); void update("edgeVoiceName", e.target.value); }}
                style={{ ...inputStyle, width: "100%" }}
              >
                {EDGE_VOICES.map((g) => (
                  <optgroup key={g.group} label={g.group}>
                    {g.voices.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                  </optgroup>
                ))}
              </select>
            </div>
          </div>
        )}

        {config.provider === "naver" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6, padding: "8px 10px", background: "rgba(0,242,234,0.05)", borderRadius: 6, border: "1px solid rgba(0,242,234,0.15)" }}>
              네이버 클라우드 플랫폼 → CLOVA Voice API에서 Client ID와 Client Secret을 발급받아 입력하세요.
            </div>
            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>Client ID</div>
              <input type="text" value={config.naverClientId} placeholder="네이버 Client ID"
                onChange={(e) => setConfig({ naverClientId: e.target.value })}
                onBlur={(e) => void update("naverClientId", e.target.value)}
                style={{ ...inputStyle, width: "100%" }} />
            </div>
            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>Client Secret</div>
              <input type="password" value={config.naverClientSecret} placeholder="네이버 Client Secret"
                onChange={(e) => setConfig({ naverClientSecret: e.target.value })}
                onBlur={(e) => void update("naverClientSecret", e.target.value)}
                style={{ ...inputStyle, width: "100%" }} />
            </div>
            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성 (Speaker)</div>
              <select value={config.naverSpeaker}
                onChange={(e) => { setConfig({ naverSpeaker: e.target.value }); void update("naverSpeaker", e.target.value); }}
                style={{ ...inputStyle, width: "100%" }}>
                <optgroup label="한국어 여성 (감성 지원)">
                  <option value="vara">vara — 새벽 ✨</option>
                  <option value="vmikyung">vmikyung — 미경 ✨</option>
                  <option value="vdain">vdain — 다인 ✨</option>
                  <option value="vyuna">vyuna — 유나 ✨</option>
                  <option value="vgoeun">vgoeun — 고은 ✨</option>
                </optgroup>
                <optgroup label="한국어 남성 (감성 지원)">
                  <option value="vdaeseong">vdaeseong — 대성 ✨</option>
                </optgroup>
                <optgroup label="한국어 여성">
                  <option value="nara">nara — 나라 (기본)</option>
                  <option value="njihyun">njihyun — 지현</option>
                  <option value="nnarae">nnarae — 나래</option>
                  <option value="njiyun">njiyun — 지윤</option>
                  <option value="nsoyeon">nsoyeon — 소연</option>
                  <option value="nsunhee">nsunhee — 순희</option>
                  <option value="nkyunglee">nkyunglee — 경리</option>
                  <option value="nsujin">nsujin — 수진</option>
                  <option value="njooah">njooah — 주아</option>
                  <option value="napple">napple — 애플</option>
                  <option value="nara_call">nara_call — 나라 (상담원)</option>
                </optgroup>
                <optgroup label="한국어 남성">
                  <option value="nminsang">nminsang — 민상</option>
                  <option value="ntaejin">ntaejin — 태진</option>
                  <option value="ndonghyun">ndonghyun — 동현</option>
                </optgroup>
                <optgroup label="한국어 어린이">
                  <option value="nmamman">nmamman — 맘만</option>
                  <option value="nhajun">nhajun — 하준</option>
                </optgroup>
                <optgroup label="영어">
                  <option value="clara">clara — 클라라 (여성)</option>
                  <option value="matt">matt — 매트 (남성)</option>
                </optgroup>
                <optgroup label="중국어">
                  <option value="meimei">meimei — 메이메이 (여성)</option>
                  <option value="liangliang">liangliang — 량량 (남성)</option>
                  <option value="chiahua">chiahua — 치아화 (대만 여성)</option>
                  <option value="kuanlin">kuanlin — 관린 (대만 남성)</option>
                </optgroup>
                <optgroup label="스페인어">
                  <option value="carmen">carmen — 카르멘 (여성)</option>
                  <option value="jose">jose — 호세 (남성)</option>
                </optgroup>
              </select>
            </div>
          </div>
        )}

        {config.provider === "typecast" && (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6, padding: "8px 10px", background: "rgba(167,139,250,0.05)", borderRadius: 6, border: "1px solid rgba(167,139,250,0.15)" }}>
              API 키 불필요. 익명 무료 계정으로 자동 연결. 캐릭터를 선택하세요.
            </div>
            <div style={{ display: "flex", gap: 6 }}>
              <button
                onClick={async () => {
                  setTypecastLoading(true);
                  setTypecastActorError("");
                  const tikke = (window as unknown as TikkeWindow).tikke;
                  const res = await tikke?.tts?.typecastActors();
                  setTypecastLoading(false);
                  if (res?.error) { setTypecastActorError(res.error); return; }
                  setTypecastActors(res?.actors ?? []);
                }}
                disabled={typecastLoading}
                style={{
                  padding: "6px 14px", fontSize: 12, fontWeight: 700, borderRadius: 5,
                  cursor: typecastLoading ? "not-allowed" : "pointer",
                  background: "rgba(167,139,250,0.12)", border: "1px solid rgba(167,139,250,0.3)", color: "#A78BFA",
                }}
              >
                {typecastLoading ? "로딩 중..." : "캐릭터 목록 불러오기"}
              </button>
              {typecastActors.length > 0 && (
                <span style={{ fontSize: 11, color: "var(--text-muted)", alignSelf: "center" }}>{typecastActors.length}개</span>
              )}
            </div>
            {typecastActorError && (
              <div style={{ fontSize: 11, color: "#f87171", padding: "5px 10px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 5 }}>{typecastActorError}</div>
            )}
            <div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>캐릭터 선택</div>
              {typecastActors.length > 0 ? (
                <select
                  value={config.typecastActorId}
                  onChange={(e) => { setConfig({ typecastActorId: e.target.value }); void update("typecastActorId", e.target.value); }}
                  style={{ ...inputStyle, width: "100%" }}
                >
                  <option value="">캐릭터 선택...</option>
                  {typecastActors.map((a) => (
                    <option key={a.actor_id} value={a.actor_id}>{a.name.ko ?? a.name.en ?? a.actor_id}</option>
                  ))}
                </select>
              ) : (
                <div style={{ fontSize: 11, color: config.typecastActorId ? "var(--primary)" : "var(--text-dim)", padding: "6px 0" }}>
                  {config.typecastActorId
                    ? `✓ 저장됨: ${config.typecastActorId} (목록 불러오면 이름 표시)`
                    : "목록을 불러온 후 캐릭터를 선택하세요."}
                </div>
              )}
            </div>
          </div>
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
        <Toggle label="MVP 사용자 (MVP Users)" value={config.allowMvpUsers} onChange={(v) => void update("allowMvpUsers", v)} description="목록에 있는 사용자만 허용" />
        {config.allowMvpUsers && (
          <div style={{ display: "flex", flexDirection: "column", gap: 8, marginLeft: 12 }}>
            {/* 유저 목록 */}
            <div style={{ padding: "10px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, display: "flex", flexDirection: "column", gap: 8 }}>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>MVP 사용자 목록 (@없이 uniqueId 입력)</div>
              {/* 입력 + 추가 버튼 */}
              <div style={{ display: "flex", gap: 6 }}>
                <input
                  type="text"
                  value={mvpUserInput}
                  onChange={(e) => setMvpUserInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter" || e.key === ",") {
                      e.preventDefault();
                      const id = mvpUserInput.trim().replace(/^@/, "").toLowerCase();
                      if (!id) return;
                      const list = config.mvpUsersList.split(",").map((u) => u.trim().toLowerCase()).filter(Boolean);
                      if (!list.includes(id)) {
                        void update("mvpUsersList", [...list, id].join(","));
                      }
                      setMvpUserInput("");
                    }
                  }}
                  placeholder="uniqueId 입력 후 Enter"
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button
                  onClick={() => {
                    const id = mvpUserInput.trim().replace(/^@/, "").toLowerCase();
                    if (!id) return;
                    const list = config.mvpUsersList.split(",").map((u) => u.trim().toLowerCase()).filter(Boolean);
                    if (!list.includes(id)) {
                      void update("mvpUsersList", [...list, id].join(","));
                    }
                    setMvpUserInput("");
                  }}
                  disabled={!mvpUserInput.trim()}
                  style={{
                    padding: "6px 14px", fontSize: 12, fontWeight: 700, borderRadius: 5,
                    cursor: mvpUserInput.trim() ? "pointer" : "not-allowed",
                    background: mvpUserInput.trim() ? "rgba(0,242,234,0.12)" : "rgba(0,242,234,0.04)",
                    border: "1px solid rgba(0,242,234,0.3)",
                    color: mvpUserInput.trim() ? "var(--primary)" : "rgba(0,242,234,0.3)",
                    flexShrink: 0,
                  }}
                >
                  추가
                </button>
              </div>
              {/* 태그 목록 */}
              {config.mvpUsersList.trim() && (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 5 }}>
                  {config.mvpUsersList.split(",").map((u) => u.trim().toLowerCase()).filter(Boolean).map((id) => (
                    <div key={id} style={{
                      display: "inline-flex", alignItems: "center", gap: 5,
                      padding: "3px 8px 3px 10px",
                      background: "rgba(0,242,234,0.08)", border: "1px solid rgba(0,242,234,0.25)",
                      borderRadius: 99, fontSize: 12, color: "var(--primary)", fontFamily: "monospace",
                    }}>
                      @{id}
                      <button
                        onClick={() => {
                          const next = config.mvpUsersList.split(",").map((u) => u.trim().toLowerCase()).filter((u) => u && u !== id);
                          void update("mvpUsersList", next.join(","));
                        }}
                        style={{ background: "none", border: "none", color: "rgba(0,242,234,0.5)", cursor: "pointer", padding: "0 2px", fontSize: 13, lineHeight: 1, display: "flex", alignItems: "center" }}
                      >
                        ×
                      </button>
                    </div>
                  ))}
                </div>
              )}
              {!config.mvpUsersList.trim() && (
                <div style={{ fontSize: 11, color: "var(--text-dim)" }}>추가된 사용자 없음</div>
              )}
            </div>

            {/* MVP 전용 TTS 엔진 */}
            <div style={{ padding: "10px 14px", background: "var(--surface-2)", border: "1px solid rgba(0,242,234,0.2)", borderRadius: 8, display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)" }}>MVP 전용 TTS 엔진</div>
              <div>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성 엔진</div>
                <select
                  value={config.mvpProvider}
                  onChange={(e) => void update("mvpProvider", e.target.value as "" | import("../stores/ttsStore").TTSProvider)}
                  style={{ ...inputStyle, width: "100%" }}
                >
                  <option value="">기본 엔진 사용 (별도 설정 없음)</option>
                  <option value="webspeech">🌐 웹 브라우저 (Web Speech API)</option>
                  <option value="tiktok">🎵 TikTok TTS</option>
                  <option value="naver">🟢 네이버 CLOVA Voice</option>
                  <option value="edge">🔵 Microsoft Edge TTS</option>
                  <option value="typecast">🎙 Typecast TTS</option>
                </select>
              </div>

              {config.mvpProvider === "webspeech" && (
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성 선택</div>
                  <select value={config.mvpVoiceName} onChange={(e) => void update("mvpVoiceName", e.target.value)} style={{ ...inputStyle, width: "100%" }}>
                    <option value="">기본 음성</option>
                    {voices.filter((v) => v.lang.startsWith("ko") || v.lang.startsWith("en")).map((v) => (
                      <option key={v.name} value={v.name}>{v.name} ({v.lang})</option>
                    ))}
                  </select>
                </div>
              )}

              {config.mvpProvider === "tiktok" && (
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>TikTok 음성</div>
                  <select value={config.mvpTiktokVoiceId} onChange={(e) => void update("mvpTiktokVoiceId", e.target.value)} style={{ ...inputStyle, width: "100%" }}>
                    {TIKTOK_VOICES.map((g) => (
                      <optgroup key={g.group} label={g.group}>
                        {g.voices.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>
              )}

              {config.mvpProvider === "naver" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>Client ID</div>
                    <input type="text" value={config.mvpNaverClientId} placeholder="네이버 Client ID"
                      onChange={(e) => setConfig({ mvpNaverClientId: e.target.value })}
                      onBlur={(e) => void update("mvpNaverClientId", e.target.value)}
                      style={{ ...inputStyle, width: "100%" }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>Client Secret</div>
                    <input type="password" value={config.mvpNaverClientSecret} placeholder="네이버 Client Secret"
                      onChange={(e) => setConfig({ mvpNaverClientSecret: e.target.value })}
                      onBlur={(e) => void update("mvpNaverClientSecret", e.target.value)}
                      style={{ ...inputStyle, width: "100%" }} />
                  </div>
                  <div>
                    <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성 (Speaker)</div>
                    <select value={config.mvpNaverSpeaker}
                      onChange={(e) => { setConfig({ mvpNaverSpeaker: e.target.value }); void update("mvpNaverSpeaker", e.target.value); }}
                      style={{ ...inputStyle, width: "100%" }}>
                      <optgroup label="한국어 여성 (감성 지원)">
                        <option value="vara">vara — 새벽 ✨</option>
                        <option value="vmikyung">vmikyung — 미경 ✨</option>
                        <option value="vdain">vdain — 다인 ✨</option>
                        <option value="vyuna">vyuna — 유나 ✨</option>
                        <option value="vgoeun">vgoeun — 고은 ✨</option>
                      </optgroup>
                      <optgroup label="한국어 남성 (감성 지원)">
                        <option value="vdaeseong">vdaeseong — 대성 ✨</option>
                      </optgroup>
                      <optgroup label="한국어 여성">
                        <option value="nara">nara — 나라</option>
                        <option value="njihyun">njihyun — 지현</option>
                        <option value="nnarae">nnarae — 나래</option>
                        <option value="njiyun">njiyun — 지윤</option>
                        <option value="nsoyeon">nsoyeon — 소연</option>
                        <option value="nsunhee">nsunhee — 순희</option>
                        <option value="njooah">njooah — 주아</option>
                        <option value="napple">napple — 애플</option>
                      </optgroup>
                      <optgroup label="한국어 남성">
                        <option value="nminsang">nminsang — 민상</option>
                        <option value="ntaejin">ntaejin — 태진</option>
                        <option value="ndonghyun">ndonghyun — 동현</option>
                      </optgroup>
                      <optgroup label="영어">
                        <option value="clara">clara — 클라라 (여성)</option>
                        <option value="matt">matt — 매트 (남성)</option>
                      </optgroup>
                      <optgroup label="중국어">
                        <option value="meimei">meimei — 메이메이 (여성)</option>
                        <option value="liangliang">liangliang — 량량 (남성)</option>
                        <option value="chiahua">chiahua — 치아화 (대만 여성)</option>
                        <option value="kuanlin">kuanlin — 관린 (대만 남성)</option>
                      </optgroup>
                      <optgroup label="스페인어">
                        <option value="carmen">carmen — 카르멘 (여성)</option>
                        <option value="jose">jose — 호세 (남성)</option>
                      </optgroup>
                    </select>
                  </div>
                </div>
              )}

              {config.mvpProvider === "edge" && (
                <div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>음성 선택</div>
                  <select
                    value={config.mvpEdgeVoiceName || "ko-KR-SunHiNeural"}
                    onChange={(e) => { setConfig({ mvpEdgeVoiceName: e.target.value }); void update("mvpEdgeVoiceName", e.target.value); }}
                    style={{ ...inputStyle, width: "100%" }}
                  >
                    {EDGE_VOICES.map((g) => (
                      <optgroup key={g.group} label={g.group}>
                        {g.voices.map((v) => <option key={v.value} value={v.value}>{v.label}</option>)}
                      </optgroup>
                    ))}
                  </select>
                </div>
              )}

              {config.mvpProvider === "typecast" && (
                <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                  <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
                    API 키는 기본 TTS 엔진 설정과 공유됩니다. 캐릭터만 별도 선택하세요.
                  </div>
                  {typecastActors.length > 0 ? (
                    <div>
                      <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>MVP 캐릭터</div>
                      <select
                        value={config.mvpTypecastActorId}
                        onChange={(e) => { setConfig({ mvpTypecastActorId: e.target.value }); void update("mvpTypecastActorId", e.target.value); }}
                        style={{ ...inputStyle, width: "100%" }}
                      >
                        <option value="">기본 캐릭터 사용</option>
                        {typecastActors.map((a) => (
                          <option key={a.actor_id} value={a.actor_id}>{a.name.ko ?? a.name.en ?? a.actor_id}</option>
                        ))}
                      </select>
                    </div>
                  ) : (
                    <div style={{ fontSize: 11, color: "var(--text-dim)" }}>기본 엔진 탭에서 캐릭터 목록을 먼저 불러오세요.</div>
                  )}
                </div>
              )}

              {/* MVP 속도/음높이/볼륨 슬라이더 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                <SliderRow
                  label="속도"
                  value={config.mvpRate ?? 1.0}
                  min={0.5} max={2.0} step={0.05}
                  displayValue={(config.mvpRate ?? 1.0).toFixed(2)}
                  onChange={(v) => setConfig({ mvpRate: v })}
                  onCommit={(v) => void update("mvpRate", v)}
                />
                <SliderRow
                  label="음높이"
                  value={config.mvpPitch ?? 1.0}
                  min={0} max={2.0} step={0.05}
                  displayValue={(config.mvpPitch ?? 1.0).toFixed(2)}
                  onChange={(v) => setConfig({ mvpPitch: v })}
                  onCommit={(v) => void update("mvpPitch", v)}
                />
                <SliderRow
                  label="볼륨"
                  value={config.mvpVolume ?? 1.0}
                  min={0} max={1.0} step={0.01}
                  displayValue={`${Math.round((config.mvpVolume ?? 1.0) * 100)}%`}
                  onChange={(v) => setConfig({ mvpVolume: v })}
                  onCommit={(v) => void update("mvpVolume", v)}
                />
              </div>

              {/* MVP TTS 테스트 */}
              <div style={{ display: "flex", flexDirection: "column", gap: 6, borderTop: "1px solid var(--border)", paddingTop: 10 }}>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>위 테스트 텍스트로 MVP 엔진 테스트</div>
                <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
                  <button
                    onClick={() => void handleMvpTestSpeak()}
                    disabled={!testText.trim() || !config.mvpProvider}
                    style={{
                      padding: "6px 16px",
                      background: (testText.trim() && config.mvpProvider) ? "rgba(0,242,234,0.12)" : "rgba(0,242,234,0.04)",
                      border: "1px solid rgba(0,242,234,0.3)",
                      borderRadius: 6,
                      color: (testText.trim() && config.mvpProvider) ? "var(--primary)" : "rgba(0,242,234,0.3)",
                      cursor: (testText.trim() && config.mvpProvider) ? "pointer" : "not-allowed",
                      fontSize: 12,
                      fontWeight: 600,
                      flexShrink: 0,
                    }}
                  >
                    ▷ MVP 테스트
                  </button>
                  {!config.mvpProvider && (
                    <span style={{ fontSize: 11, color: "var(--text-muted)" }}>엔진 선택 후 사용 가능</span>
                  )}
                </div>
                {mvpTestError && (
                  <div style={{ fontSize: 11, color: "#f87171", padding: "5px 10px", background: "rgba(248,113,113,0.08)", border: "1px solid rgba(248,113,113,0.2)", borderRadius: 5 }}>
                    {mvpTestError}
                  </div>
                )}
              </div>
            </div>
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
