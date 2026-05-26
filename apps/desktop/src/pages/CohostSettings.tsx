// 가상 코호스트 AI 설정 — API 키, 페르소나, 트리거, 음성, 테스트
import React, { useEffect, useState, useCallback } from "react";

type TriggerMode = "keyword" | "interval" | "auto";
type Provider = "gemini" | "groq";

type TikkeWindow = {
  tikke?: {
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    cohost?: {
      test: () => Promise<{ ok: boolean; output?: string; error?: string }>;
      getLast: () => Promise<{ input: string; output: string; ts: number; error?: string } | null>;
      onSpeak: (cb: (req: { text: string; voiceProvider: string; voiceId: string }) => void) => () => void;
    };
    openExternal?: (url: string) => Promise<void>;
  };
};

const KEY_ISSUE_URLS: Record<Provider, string> = {
  gemini: "https://aistudio.google.com/app/apikey",
  groq: "https://console.groq.com/keys",
};

interface SettingsApi {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<void>;
}

function GreetSection({ settings }: { settings?: SettingsApi }): React.ReactElement {
  const [enabled, setEnabled] = useState(false);
  const [minTier, setMinTier] = useState("regular");
  const [gapSec, setGapSec] = useState(10);
  const [persona, setPersona] = useState("");

  useEffect(() => {
    if (!settings) return;
    void (async () => {
      const v = await Promise.all([
        settings.get("cohostGreetEnabled"),
        settings.get("cohostGreetMinTier"),
        settings.get("cohostGreetGapSec"),
        settings.get("cohostGreetPersona"),
      ]);
      setEnabled(!!v[0]);
      setMinTier(String(v[1] ?? "regular"));
      setGapSec(Number(v[2] ?? 10));
      setPersona(String(v[3] ?? ""));
    })();
  }, [settings]);

  const save = (k: string, v: unknown): void => { void settings?.set(k, v); };

  const inputStyle: React.CSSProperties = { background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none", width: "100%" };

  return (
    <section style={{ marginTop: 24, padding: 16, background: enabled ? "rgba(167,139,250,0.05)" : "var(--surface)", border: `1px solid ${enabled ? "rgba(167,139,250,0.3)" : "var(--border)"}`, borderRadius: 10 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
        <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", flex: 1 }}>
          <input type="checkbox" checked={enabled}
            onChange={(e) => { setEnabled(e.target.checked); save("cohostGreetEnabled", e.target.checked); }} />
          <span style={{ fontSize: 14, fontWeight: 700 }}>🎬 단골 입장 자동 인사 (N5)</span>
        </label>
      </div>
      <p style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 12 }}>
        단골/VIP/레전드 시청자 입장 시 CRM 데이터(닉네임/방문 횟수/누적 후원/태그/메모)를 LLM에 전달 → 맞춤 환영 멘트 자동 TTS. 본인이 안 봐도 자동 응대.
      </p>
      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10, marginBottom: 10 }}>
        <div>
          <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>최소 등급</label>
          <select value={minTier} onChange={(e) => { setMinTier(e.target.value); save("cohostGreetMinTier", e.target.value); }} style={inputStyle}>
            <option value="regular">단골 이상</option>
            <option value="vip">VIP 이상</option>
            <option value="legend">레전드만</option>
          </select>
        </div>
        <div>
          <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>인사 최소 간격 (초)</label>
          <input type="number" min={3} max={120} value={gapSec}
            onChange={(e) => { const v = Number(e.target.value); setGapSec(v); save("cohostGreetGapSec", v); }}
            style={inputStyle} />
        </div>
      </div>
      <div>
        <label style={{ fontSize: 11, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>인사 페르소나 (별도)</label>
        <textarea value={persona} rows={3}
          onChange={(e) => { setPersona(e.target.value); save("cohostGreetPersona", e.target.value); }}
          style={{ ...inputStyle, resize: "vertical", fontFamily: "inherit" }} />
      </div>
      <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 6 }}>
        같은 시청자는 30분 내 중복 인사 X. 도배 방지.
      </div>
    </section>
  );
}

const KEYS = {
  enabled: "cohostEnabled",
  provider: "cohostProvider",
  apiKey: "cohostApiKey",
  persona: "cohostPersona",
  triggerMode: "cohostTriggerMode",
  triggerWord: "cohostTriggerWord",
  intervalSec: "cohostIntervalSec",
  minChatGapSec: "cohostMinChatGapSec",
  maxResponseChars: "cohostMaxResponseChars",
  voiceProvider: "cohostVoiceProvider",
  voiceId: "cohostVoiceId",
} as const;

const DEFAULT_PERSONA = "당신은 친근하고 재치 있는 라이브 방송 보조 진행자입니다. 시청자 채팅에 짧고 자연스러운 한국어로 응답하세요. 1~2문장 이내. 이모지 사용 가능하지만 절제. 라이브 분위기를 띄우는 데 집중.";

const EDGE_VOICES = [
  { id: "ko-KR-SunHiNeural", label: "선희 (여, 차분)" },
  { id: "ko-KR-InJoonNeural", label: "인준 (남, 친근)" },
  { id: "ko-KR-HyunsuNeural", label: "현수 (남, 활기)" },
  { id: "ko-KR-JiMinNeural", label: "지민 (여, 명랑)" },
];

export function CohostSettings(): React.ReactElement {
  const [enabled, setEnabled] = useState(false);
  const [provider, setProvider] = useState<Provider>("gemini");
  const [apiKey, setApiKey] = useState("");
  const [persona, setPersona] = useState(DEFAULT_PERSONA);
  const [triggerMode, setTriggerMode] = useState<TriggerMode>("keyword");
  const [triggerWord, setTriggerWord] = useState("코호스트");
  const [intervalSec, setIntervalSec] = useState(90);
  const [minChatGapSec, setMinChatGapSec] = useState(8);
  const [maxResponseChars, setMaxResponseChars] = useState(80);
  const [voiceProvider, setVoiceProvider] = useState<"edge" | "tikketonic">("edge");
  const [voiceId, setVoiceId] = useState("ko-KR-SunHiNeural");

  const [testing, setTesting] = useState(false);
  const [lastResp, setLastResp] = useState<{ input: string; output: string; ts: number; error?: string } | null>(null);
  const [testResult, setTestResult] = useState<string | null>(null);

  const settings = (window as unknown as TikkeWindow).tikke?.settings;
  const cohost = (window as unknown as TikkeWindow).tikke?.cohost;

  // 설정 로드
  useEffect(() => {
    if (!settings) return;
    void (async () => {
      const v = await Promise.all([
        settings.get(KEYS.enabled),
        settings.get(KEYS.provider),
        settings.get(KEYS.apiKey),
        settings.get(KEYS.persona),
        settings.get(KEYS.triggerMode),
        settings.get(KEYS.triggerWord),
        settings.get(KEYS.intervalSec),
        settings.get(KEYS.minChatGapSec),
        settings.get(KEYS.maxResponseChars),
        settings.get(KEYS.voiceProvider),
        settings.get(KEYS.voiceId),
      ]);
      setEnabled(!!v[0]);
      setProvider(((String(v[1] ?? "gemini")) as Provider));
      setApiKey(String(v[2] ?? ""));
      setPersona(String(v[3] ?? DEFAULT_PERSONA));
      setTriggerMode((String(v[4] ?? "keyword")) as TriggerMode);
      setTriggerWord(String(v[5] ?? "코호스트"));
      setIntervalSec(Number(v[6] ?? 90));
      setMinChatGapSec(Number(v[7] ?? 8));
      setMaxResponseChars(Number(v[8] ?? 80));
      setVoiceProvider(((String(v[9] ?? "edge")) as "edge" | "tikketonic"));
      setVoiceId(String(v[10] ?? "ko-KR-SunHiNeural"));
    })();
  }, [settings]);

  // 마지막 응답 폴링
  useEffect(() => {
    if (!cohost) return;
    const tick = (): void => {
      cohost.getLast().then((r) => setLastResp(r)).catch(() => {});
    };
    tick();
    const h = setInterval(tick, 5_000);
    return () => clearInterval(h);
  }, [cohost]);

  // TTS speak 이벤트 → Web Speech / Edge TTS iframe / Tikketonic 등 — 일단 콘솔 로그
  useEffect(() => {
    if (!cohost) return;
    const unsub = cohost.onSpeak(async (req) => {
      console.log("[cohost] speak:", req);
      try {
        // Web Speech API 폴백 — 가장 간단한 즉시 재생
        if (typeof window !== "undefined" && "speechSynthesis" in window) {
          const utter = new SpeechSynthesisUtterance(req.text);
          utter.lang = "ko-KR";
          utter.rate = 1.05;
          window.speechSynthesis.speak(utter);
        }
      } catch (err) {
        console.warn("[cohost] speak fallback error:", err);
      }
    });
    return unsub;
  }, [cohost]);

  const save = useCallback(<K extends keyof typeof KEYS>(key: K, value: unknown): void => {
    void settings?.set(KEYS[key], value);
  }, [settings]);

  async function handleTest(): Promise<void> {
    if (!cohost) return;
    setTesting(true);
    setTestResult(null);
    try {
      const r = await cohost.test();
      setTestResult(r.ok ? `✓ ${r.output}` : `✗ ${r.error}`);
    } catch (e) {
      setTestResult(`✗ ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      setTesting(false);
    }
  }

  const inputStyle: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6,
    padding: "8px 12px", color: "var(--text)", fontSize: 13, outline: "none", width: "100%",
  };

  return (
    <div style={{ padding: 24, color: "var(--text)", maxWidth: 880, margin: "0 auto", height: "100%", overflowY: "auto" }}>
      <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>🤖 가상 코호스트 AI</h2>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 20 }}>
        AI가 채팅 흐름을 보고 자동으로 짧은 멘트를 던지는 보조 진행자. 키워드/주기/자동 모드 선택 가능. 응답은 PC 스피커로 재생됩니다.
      </p>

      {/* 마스터 스위치 */}
      <div style={{
        display: "flex", alignItems: "center", gap: 12, padding: 16, marginBottom: 18,
        background: enabled ? "rgba(0,242,234,0.06)" : "var(--surface)",
        border: `1px solid ${enabled ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
        borderRadius: 10,
      }}>
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer", flex: 1 }}>
          <input type="checkbox" checked={enabled}
            onChange={(e) => { setEnabled(e.target.checked); save("enabled", e.target.checked); }}
            style={{ width: 18, height: 18, cursor: "pointer" }} />
          <span style={{ fontSize: 15, fontWeight: 700 }}>
            {enabled ? "✓ 코호스트 활성" : "코호스트 비활성"}
          </span>
        </label>
        <button onClick={() => void handleTest()} disabled={testing || !apiKey.trim()}
          style={{
            padding: "8px 16px", fontSize: 12, fontWeight: 700, borderRadius: 6,
            background: testing ? "var(--surface-2)" : "rgba(167,139,250,0.15)",
            border: "1px solid rgba(167,139,250,0.4)",
            color: testing ? "var(--text-muted)" : "#A78BFA",
            cursor: testing || !apiKey.trim() ? "not-allowed" : "pointer",
            opacity: !apiKey.trim() ? 0.5 : 1,
          }}>
          {testing ? "테스트 중…" : "🧪 테스트 발사"}
        </button>
      </div>

      {testResult && (
        <div style={{ padding: 12, marginBottom: 16, background: "var(--surface)", borderRadius: 8, border: "1px solid var(--border)", fontSize: 13 }}>
          {testResult}
        </div>
      )}

      {/* LLM Provider */}
      <section style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: "block", marginBottom: 8 }}>LLM 제공자 (둘 다 무료)</label>
        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          {([
            { v: "gemini" as const, lbl: "🆓 Gemini 2.0 Flash", desc: "Google · 무료 15 RPM · 1500 RPD · 한국어 ★★★★★" },
            { v: "groq" as const, lbl: "⚡ Groq Llama 3.3 70B", desc: "초고속 · 무료 30 RPM · 14400 RPD · 한국어 ★★★★" },
          ]).map((opt) => (
            <div key={opt.v} style={{ flex: 1, display: "flex", flexDirection: "column", gap: 4 }}>
              <button onClick={() => { setProvider(opt.v); save("provider", opt.v); }}
                style={{
                  padding: "10px 12px", borderRadius: 8, cursor: "pointer", textAlign: "left",
                  background: provider === opt.v ? "rgba(167,139,250,0.1)" : "var(--surface)",
                  border: `1px solid ${provider === opt.v ? "rgba(167,139,250,0.4)" : "var(--border)"}`,
                  color: provider === opt.v ? "#A78BFA" : "var(--text)",
                }}>
                <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>{opt.lbl}</div>
                <div style={{ fontSize: 10, color: "var(--text-muted)", lineHeight: 1.3 }}>{opt.desc}</div>
              </button>
              <button
                onClick={() => { void (window as unknown as TikkeWindow).tikke?.openExternal?.(KEY_ISSUE_URLS[opt.v]); }}
                style={{
                  padding: "5px 10px", fontSize: 11, fontWeight: 700, borderRadius: 6, cursor: "pointer",
                  background: "rgba(0,242,234,0.08)", border: "1px solid rgba(0,242,234,0.3)",
                  color: "#00F2EA", display: "flex", alignItems: "center", justifyContent: "center", gap: 4,
                }}>
                🔑 API 키 발급받기 ↗
              </button>
            </div>
          ))}
        </div>
      </section>

      {/* API 키 */}
      <section style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: "block", marginBottom: 6 }}>
          {provider === "gemini" ? "Google AI Studio API 키" : "Groq API 키"}
        </label>
        <input type="password" value={apiKey}
          onChange={(e) => { setApiKey(e.target.value); save("apiKey", e.target.value); }}
          placeholder={provider === "gemini" ? "AIza..." : "gsk_..."}
          style={inputStyle} />
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
          {provider === "gemini" && "aistudio.google.com/app/apikey 에서 무료 발급 (Google 계정만 필요). 1분당 15회 / 1일 1500회."}
          {provider === "groq" && "console.groq.com/keys 에서 무료 발급. 1분당 30회 / 1일 14400회. 초고속 응답."}
        </div>
      </section>

      {/* 페르소나 */}
      <section style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: "block", marginBottom: 6 }}>페르소나 (시스템 프롬프트)</label>
        <textarea value={persona} rows={4}
          onChange={(e) => { setPersona(e.target.value); save("persona", e.target.value); }}
          style={{ ...inputStyle, resize: "vertical", fontFamily: "inherit", lineHeight: 1.5 }} />
        <div style={{ display: "flex", gap: 8, marginTop: 6 }}>
          <button onClick={() => { setPersona(DEFAULT_PERSONA); save("persona", DEFAULT_PERSONA); }}
            style={{ padding: "4px 10px", fontSize: 11, borderRadius: 4, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer" }}>
            기본값 복원
          </button>
        </div>
      </section>

      {/* 트리거 모드 */}
      <section style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: "block", marginBottom: 8 }}>트리거 방식</label>
        <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
          {([
            { v: "keyword" as const, lbl: "🔑 키워드", desc: "특정 단어 포함된 채팅만" },
            { v: "interval" as const, lbl: "⏱️ 주기", desc: "N초마다 자동 응답" },
            { v: "auto" as const, lbl: "⚡ 자동", desc: "모든 채팅에 응답 (간격 제한)" },
          ]).map((opt) => (
            <button key={opt.v} onClick={() => { setTriggerMode(opt.v); save("triggerMode", opt.v); }}
              style={{
                flex: 1, padding: "10px 12px", borderRadius: 8, cursor: "pointer", textAlign: "left",
                background: triggerMode === opt.v ? "rgba(0,242,234,0.1)" : "var(--surface)",
                border: `1px solid ${triggerMode === opt.v ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
                color: triggerMode === opt.v ? "var(--primary)" : "var(--text)",
              }}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 2 }}>{opt.lbl}</div>
              <div style={{ fontSize: 10, color: "var(--text-muted)" }}>{opt.desc}</div>
            </button>
          ))}
        </div>

        {triggerMode === "keyword" && (
          <div>
            <label style={{ fontSize: 12, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>트리거 키워드</label>
            <input type="text" value={triggerWord}
              onChange={(e) => { setTriggerWord(e.target.value); save("triggerWord", e.target.value); }}
              placeholder="예: 코호스트, AI" style={inputStyle} />
          </div>
        )}
        {triggerMode === "interval" && (
          <div>
            <label style={{ fontSize: 12, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>응답 간격 (초)</label>
            <input type="number" min={30} max={600} step={10} value={intervalSec}
              onChange={(e) => { const v = Number(e.target.value); setIntervalSec(v); save("intervalSec", v); }}
              style={{ ...inputStyle, maxWidth: 200 }} />
          </div>
        )}
      </section>

      {/* 제약 */}
      <section style={{ marginBottom: 20 }}>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <div>
            <label style={{ fontSize: 12, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>응답 최소 간격 (초)</label>
            <input type="number" min={3} max={120} value={minChatGapSec}
              onChange={(e) => { const v = Number(e.target.value); setMinChatGapSec(v); save("minChatGapSec", v); }}
              style={inputStyle} />
            <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>너무 자주 말 안 하게 제한</div>
          </div>
          <div>
            <label style={{ fontSize: 12, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>응답 최대 글자수</label>
            <input type="number" min={20} max={200} value={maxResponseChars}
              onChange={(e) => { const v = Number(e.target.value); setMaxResponseChars(v); save("maxResponseChars", v); }}
              style={inputStyle} />
            <div style={{ fontSize: 10, color: "var(--text-dim)", marginTop: 2 }}>토큰 비용 + TTS 길이 제한</div>
          </div>
        </div>
      </section>

      {/* 음성 */}
      <section style={{ marginBottom: 20 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: "block", marginBottom: 8 }}>🔊 음성</label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 2fr", gap: 12 }}>
          <select value={voiceProvider}
            onChange={(e) => { const v = e.target.value as "edge" | "tikketonic"; setVoiceProvider(v); save("voiceProvider", v); }}
            style={inputStyle}>
            <option value="edge">Edge TTS (무료)</option>
            <option value="tikketonic">Tikketonic (보이스 클로닝)</option>
          </select>
          {voiceProvider === "edge" && (
            <select value={voiceId}
              onChange={(e) => { setVoiceId(e.target.value); save("voiceId", e.target.value); }}
              style={inputStyle}>
              {EDGE_VOICES.map((v) => <option key={v.id} value={v.id}>{v.label}</option>)}
            </select>
          )}
          {voiceProvider === "tikketonic" && (
            <input type="text" value={voiceId}
              onChange={(e) => { setVoiceId(e.target.value); save("voiceId", e.target.value); }}
              placeholder="voiceId" style={inputStyle} />
          )}
        </div>
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 6 }}>
          현재는 Web Speech API 폴백으로 즉시 재생됩니다. 추후 Edge TTS / Tikketonic 통합 시 자동 전환.
        </div>
      </section>

      {/* N5 — AI 자동 인사 */}
      <GreetSection settings={settings} />

      {/* 마지막 응답 */}
      {lastResp && (
        <section style={{ marginTop: 24, padding: 14, background: "var(--surface)", borderRadius: 8, border: "1px solid var(--border)" }}>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6, letterSpacing: "0.1em", textTransform: "uppercase" }}>
            마지막 응답 ({new Date(lastResp.ts).toLocaleTimeString("ko-KR")})
          </div>
          {lastResp.error
            ? <div style={{ fontSize: 13, color: "#FF0050" }}>⚠ {lastResp.error}</div>
            : <div style={{ fontSize: 13, color: "var(--text)", whiteSpace: "pre-wrap", lineHeight: 1.5 }}>{lastResp.output}</div>}
        </section>
      )}
    </div>
  );
}
