import React, { useCallback, useEffect, useState } from "react";
import { t, useLang, useLangStore } from "../i18n";
import { SUBTITLE_FONTS, buildFontFamily, buildFontCssUrls, FONT_PREVIEW_TEXT, fontPreviewText } from "../config/fonts";
import { FontSelect } from "../components/FontSelect";
// eslint-disable-next-line @typescript-eslint/no-unused-vars
import { useTranslationStore } from "../stores/translationStore";
import { useTranslationEngine } from "../hooks/useTranslationEngine";
import { useLiveStore } from "../stores/liveStore";
import type { TranslationProviderName } from "../providers";

type TikkeWindow = {
  tikke?: {
    clipboard?: { write: (text: string) => Promise<void> };
    settings?: {
      getAll: () => Promise<Record<string, unknown>>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    overlay?: {
      getUrls: () => Promise<Record<string, string>>;
      send: (msg: unknown) => Promise<unknown>;
      onClientChange?: (cb: (payload: { overlayId: string; connected: boolean }) => void) => (() => void);
    };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>>; broadcast: (msg: unknown) => Promise<void> };
    translate?: (text: string, source: string, target: string) => Promise<{ text: string; error?: string }>;
    translationDiag?: () => Promise<{
      chromeRunning: boolean; overlayClients: number;
      lastSttAt: number; lastSttOriginal: string; lastSttTransLangs: number;
      cloudHealth: "ok" | "degraded" | "down" | "idle";
    }>;
    openExternal?: (url: string) => Promise<void>;
  };
};

const LANGS: { key: "langEn" | "langJa" | "langZhCN" | "langZhTW" | "langFr" | "langAr" | "langTh" | "langDe" | "langEs" | "langPt" | "langRu" | "langVi" | "langId"; flag: string; label: string }[] = [
  { key: "langEn",   flag: "🇺🇸", label: "영어" },
  { key: "langJa",   flag: "🇯🇵", label: "일본어" },
  { key: "langZhCN", flag: "🇨🇳", label: "중국어 (간체)" },
  { key: "langZhTW", flag: "🇹🇼", label: "중국어 (번체)" },
  { key: "langFr",   flag: "🇫🇷", label: "프랑스어" },
  { key: "langAr",   flag: "🇸🇦", label: "아랍어" },
  { key: "langTh",   flag: "🇹🇭", label: "태국어" },
  { key: "langDe",   flag: "🇩🇪", label: "독일어" },
  { key: "langEs",   flag: "🇪🇸", label: "스페인어" },
  { key: "langPt",   flag: "🇧🇷", label: "포르투갈어" },
  { key: "langRu",   flag: "🇷🇺", label: "러시아어" },
  { key: "langVi",   flag: "🇻🇳", label: "베트남어" },
  { key: "langId",   flag: "🇮🇩", label: "인도네시아어" },
];

// 원어(내가 말하는 언어). 원어로 고른 언어는 번역 대상에서 빠지고 원문 자리로 올라간다.
type SourceLang = "ko" | "en" | "ja" | "zh-CN";
const SOURCE_LANGS: { id: SourceLang; flag: string; label: string; langKey?: typeof LANGS[number]["key"] }[] = [
  { id: "ko",    flag: "🇰🇷", label: "한국어" },
  { id: "en",    flag: "🇺🇸", label: "영어",         langKey: "langEn" },
  { id: "ja",    flag: "🇯🇵", label: "일본어",       langKey: "langJa" },
  { id: "zh-CN", flag: "🇨🇳", label: "중국어",       langKey: "langZhCN" },
];

const PROVIDERS: { id: TranslationProviderName; label: string }[] = [
  { id: "google",  label: "Google Translate" },
];

function saveSetting(key: string, value: unknown): void {
  const tikke = (window as unknown as TikkeWindow).tikke;
  void tikke?.settings?.set(key, value);
}

function sendStyleConfig(config: ReturnType<typeof useTranslationStore.getState>["config"]): void {
  const tikke = (window as unknown as TikkeWindow).tikke;
  // 로컬/클라우드 단일 출처 — 클라우드(TTLS)도 풀스타일 즉시 반영
  const style = {
    srcLang: config.sourceLang,
    showOriginal: config.showOriginal,
    showFlags: config.showFlags,
    typewriter: config.typewriter,
    stackLines: config.stackLines,
    maxLines: config.maxLines,
    enabledLangs: {
      en: config.langEn, ja: config.langJa,
      "zh-CN": config.langZhCN, "zh-TW": config.langZhTW,
      fr: config.langFr, ar: config.langAr, th: config.langTh,
      de: config.langDe, es: config.langEs, pt: config.langPt,
      ru: config.langRu, vi: config.langVi, id: config.langId,
    },
    fontSizes: {
      ko: config.fontSizeKo,
      en: config.fontSizeEn, ja: config.fontSizeJa,
      "zh-CN": config.fontSizeZhCN, "zh-TW": config.fontSizeZhTW,
      fr: config.fontSizeFr, ar: config.fontSizeAr, th: config.fontSizeTh,
      de: config.fontSizeDe, es: config.fontSizeEs, pt: config.fontSizePt,
      ru: config.fontSizeRu, vi: config.fontSizeVi, id: config.fontSizeId,
    },
    colors: {
      ko: config.colorKo,
      en: config.colorEn, ja: config.colorJa,
      "zh-CN": config.colorZhCN, "zh-TW": config.colorZhTW,
      fr: config.colorFr, ar: config.colorAr, th: config.colorTh,
      de: config.colorDe, es: config.colorEs, pt: config.colorPt,
      ru: config.colorRu, vi: config.colorVi, id: config.colorId,
    },
    strokeWidth: config.strokeWidth,
    shadowBlur: config.shadowBlur,
    shadowColor: config.shadowColor,
    bgOpacity: config.bgOpacity,
    interimOpacity: config.interimOpacity,
    displayTimeoutMs: config.displayTimeoutMs,
    textAlign: config.textAlign,
  };
  void tikke?.overlay?.send({ type: "translation_config", style });
  // 클라우드 오버레이에도 동일 풀스타일 전송
  void tikke?.cloudOverlay?.broadcast({ type: "translation_config", style });
}

// 자막 폰트는 translationStore가 아니라 fontCaption* 설정에 있어 별도로 push한다
function sendFontConfig(fontLatin: string, fontKorean: string): void {
  const tikke = (window as unknown as TikkeWindow).tikke;
  const style = { fontLatin, fontKorean };
  void tikke?.overlay?.send({ type: "translation_config", style });
  void tikke?.cloudOverlay?.broadcast({ type: "translation_config", style });
}

export function TranslationOverlay(): React.ReactElement {
  useLang();   // 언어를 구독해야 바꿨을 때 다시 그려진다
  const {
    currentSubtitle, history,
    config, setConfig,
  } = useTranslationStore();

  const { translate, translationError } = useTranslationEngine();
  const srcMeta = SOURCE_LANGS.find((l) => l.id === config.sourceLang) ?? SOURCE_LANGS[0];

  const [cloudUrl,   setCloudUrl]   = useState("");
  const [testText,   setTestText]   = useState("안녕하세요! 번역 테스트입니다.");
  const [diagResult, setDiagResult] = useState<{ step: string; ok: boolean; msg: string }[]>([]);
  const [diagRunning,setDiagRunning]= useState(false);
  const [saveStatus, setSaveStatus] = useState<"idle" | "saving" | "saved">("idle");
  const [copyStatus, setCopyStatus] = useState<"idle" | "copied">("idle");
  const [chromeOpened, setChromeOpened] = useState(false);
  // 로컬 WS 연결/해제 이벤트로 Chrome 창 실제 감지
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    const unsub = tikke?.overlay?.onClientChange?.((payload) => {
      if (payload.overlayId === "translation") {
        setChromeOpened(payload.connected);
      }
    });
    return () => { unsub?.(); };
  }, []);
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.cloudOverlay?.getUrls().then((urls) => setCloudUrl(urls["번역 자막"] ?? "")).catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  function updateConfig(partial: Partial<typeof config>): void {
    const next = { ...config, ...partial };
    setConfig(partial);
    for (const [k, v] of Object.entries(partial)) {
      const settingKey = "translation" + k.charAt(0).toUpperCase() + k.slice(1);
      saveSetting(settingKey, v);
    }
    sendStyleConfig(next);
  }

  async function handleSaveAll(): Promise<void> {
    setSaveStatus("saving");
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (tikke?.settings) {
      const entries = Object.entries(config) as [string, unknown][];
      await Promise.all(
        entries.map(([k, v]) => {
          const dbKey = "translation" + k.charAt(0).toUpperCase() + k.slice(1);
          return tikke.settings!.set(dbKey, v);
        }),
      );
    }
    setSaveStatus("saved");
    setTimeout(() => setSaveStatus("idle"), 2000);
  }

  const handleTestTranslate = useCallback(() => {
    if (testText.trim()) translate(testText.trim());
  }, [testText, translate]);

  async function runDiag(): Promise<void> {
    setDiagRunning(true);
    setDiagResult([]);
    const steps: { step: string; ok: boolean; msg: string }[] = [];

    try {
      const tikke = (window as unknown as TikkeWindow).tikke;
      if (!tikke?.translate) throw new Error("tikke.translate IPC 없음");
      const result = await tikke.translate("안녕하세요", "ko", "en");
      if (result.error) throw new Error(result.error);
      steps.push({ step: "① 번역 엔진", ok: !!result.text, msg: result.text ? `성공: "${result.text}"` : "텍스트 없음" });
    } catch (err) {
      steps.push({ step: "① 번역 엔진", ok: false, msg: `실패: ${err instanceof Error ? err.message : String(err)}` });
    }
    setDiagResult([...steps]);

    try {
      const tikke = (window as unknown as TikkeWindow).tikke;
      if (!tikke?.overlay) throw new Error("tikke.overlay IPC 없음");
      await tikke.overlay.send({
        type: "translation",
        payload: {
          subtitle: { original: "진단 테스트", translations: { en: "Diagnostic test", ja: "診断テスト", "zh-CN": "诊断测试" } },
          style: { showOriginal: true, enabledLangs: { en: true, ja: true, "zh-CN": true }, fontSizes: { ko: 28, en: 24, ja: 22, "zh-CN": 22 }, colors: { ko: "#fff", en: "#A7F3D0", ja: "#BAE6FD", "zh-CN": "#FDE68A" }, strokeWidth: 2, shadowBlur: 6, shadowColor: "#000", displayTimeoutMs: 8000 },
        },
      });
      steps.push({ step: "② 오버레이 IPC 전송", ok: true, msg: "전송 성공 (TikTok LIVE Studio 연결 시 표시됨)" });
    } catch (err) {
      steps.push({ step: "② 오버레이 IPC 전송", ok: false, msg: `실패: ${err instanceof Error ? err.message : String(err)}` });
    }
    setDiagResult([...steps]);

    // ①②가 통과해도 자막이 안 나오는 경우가 있다 — 음성이 Chrome 창에서 여기까지 오는지 본다.
    // 마이크 권한이 막히면 STT 결과가 아예 안 들어온다(실제 신고 사례).
    try {
      const tikke = (window as unknown as TikkeWindow).tikke;
      if (!tikke?.translationDiag) throw new Error("앱 업데이트 필요");
      const d = await tikke.translationDiag();
      const ageSec = d.lastSttAt ? Math.round((Date.now() - d.lastSttAt) / 1000) : -1;
      if (!d.chromeRunning) {
        steps.push({ step: "③ 자막 창(Chrome)", ok: false, msg: "실행 중이 아님 — 위 [자막 시작] 을 눌러 주세요" });
      } else if (ageSec < 0) {
        steps.push({ step: "③ 음성 인식", ok: false, msg: "인식된 음성이 아직 없음 (자막 시작 후 아직 말하지 않았다면 정상) — 한마디 하고 다시 진단해도 그대로면 Chrome 창 주소창 왼쪽 자물쇠 → 마이크 [허용] 확인" });
      } else if (ageSec > 120) {
        steps.push({ step: "③ 음성 인식", ok: false, msg: `마지막 인식이 ${ageSec}초 전 — 마이크가 끊겼을 수 있습니다. Chrome 창 마이크 권한을 확인하세요` });
      } else if (d.lastSttTransLangs === 0) {
        steps.push({ step: "③ 음성 인식", ok: false, msg: `인식은 되는데 번역이 비어 있음(${ageSec}초 전 "${d.lastSttOriginal}") — 표시 언어를 하나 이상 체크했는지 확인하세요` });
      } else {
        steps.push({ step: "③ 음성 인식 → 번역", ok: true, msg: `정상 (${ageSec}초 전 "${d.lastSttOriginal}" → ${d.lastSttTransLangs}개 언어)` });
      }
      const cloudOk = d.cloudHealth === "ok" || d.cloudHealth === "idle";
      steps.push({
        step: "④ 클라우드 송출",
        ok: cloudOk,
        msg: cloudOk ? `정상 (수신 중인 오버레이 ${d.overlayClients}개)` : `이상: ${d.cloudHealth} — 방화벽/백신이 api.tikke.kr 접속을 막는지 확인하세요`,
      });
    } catch (err) {
      steps.push({ step: "③ 자막 창 상태", ok: false, msg: `확인 실패: ${err instanceof Error ? err.message : String(err)}` });
    }
    setDiagResult([...steps]);
    setDiagRunning(false);
  }

  const card = {
    background: "var(--surface)",
    border: "1px solid var(--border)",
    borderRadius: 10,
    padding: "18px 20px",
    marginBottom: 16,
  };
  const label = {
    fontSize: 11, fontWeight: 700 as const,
    color: "var(--text-muted)",
    textTransform: "uppercase" as const,
    letterSpacing: "0.08em",
    marginBottom: 8, display: "block",
  };
  const inputStyle = {
    background: "var(--surface-2)", border: "1px solid var(--border)",
    borderRadius: 7, padding: "8px 12px",
    color: "var(--text)", fontSize: 13, outline: "none", width: "100%",
  };
  const selectStyle = { ...inputStyle };

  return (
    <div style={{ padding: "24px 28px", overflowY: "auto", flex: 1 }}>
      <div style={{ marginBottom: 20, display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.5, marginBottom: 4 }}>{t("번역 자막")}</h1>
          <p style={{ color: "var(--text-muted)", fontSize: 12 }}>
            {t("TikTok LIVE Studio에서 한국어 음성을 실시간 번역해 자막으로 표시합니다.")}
            {t("음성 인식은 TikTok 내장 Web Speech API를 사용합니다 (API 키 불필요).")}
          </p>
        </div>
        <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
          <button
            onClick={() => void (window as unknown as { tikke?: { openExternal?: (url: string) => Promise<void> } }).tikke?.openExternal?.("https://tikke.kr/guide/translation.html")}
            style={{ padding: "7px 12px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(255,255,255,0.05)", border: "1px solid var(--border)", color: "var(--text-muted)" }}
          >{t("📖 가이드")}</button>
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
            {saveStatus === "saving" ? "저장 중..." : saveStatus === "saved" ? "✓ 저장됨" : t("설정 저장")}
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        {/* ── 왼쪽 열 ── */}
        <div style={{ flex: "1 1 300px" }}>

          {/* 오버레이 URL */}
          <div style={card}>
            <span style={label}>{t("오버레이 URL")}</span>

            <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
              <input readOnly value={cloudUrl} style={{ ...inputStyle, fontFamily: "monospace", fontSize: 11 }} />
              <button
                onClick={() => {
                  void (window as unknown as TikkeWindow).tikke?.clipboard?.write(cloudUrl).then(() => {
                    setCopyStatus("copied");
                    setTimeout(() => setCopyStatus("idle"), 2000);
                  });
                }}
                disabled={!cloudUrl}
                style={{
                  padding: "8px 14px", whiteSpace: "nowrap",
                  background: copyStatus === "copied" ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.12)",
                  border: `1px solid ${copyStatus === "copied" ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
                  borderRadius: 7,
                  color: copyStatus === "copied" ? "#34D399" : "var(--primary)",
                  fontSize: 12, fontWeight: 700, cursor: cloudUrl ? "pointer" : "not-allowed",
                }}
              >{copyStatus === "copied" ? "✓ 복사됨" : t("복사")}</button>
            </div>

            {cloudUrl && (
              <>
                <style>{`
                  @keyframes tikke-pulse {
                    0%,100% { box-shadow: 0 0 0 0 rgba(0,242,234,0.5); border-color: rgba(0,242,234,0.6); }
                    50%     { box-shadow: 0 0 0 6px rgba(0,242,234,0); border-color: rgba(0,242,234,0.3); }
                  }
                  .tikke-blink { animation: tikke-pulse 1.4s ease-in-out infinite; }
                `}</style>
                <TranslationStartButton cloudUrl={cloudUrl} chromeOpened={chromeOpened} />
                <p style={{ fontSize: 11, color: "var(--text-dim)", lineHeight: 1.6 }}>
                  <strong style={{ color: "var(--primary)" }}>{t("🎙️ 자막 시작")}</strong> {t("클릭 → Tikke가 작은 Chrome 창을 자동 실행 (마이크 권한 자동 허용).")}<br/>
                  {t("Chrome이 음성 인식 + 번역 + 자막 송출을 담당. 직접 Chrome 열 필요 없음.")}<br/>
                  <strong style={{ color: "#FBBF24" }}>TikTok LIVE Studio:</strong> {t("위 URL을 브라우저 소스로 추가 → 자막 표시.")}<br/>
                  <strong>{t("■ 자막 정지")}</strong>{t("로 Chrome 창 종료.")}
                </p>
              </>
            )}
          </div>

          {/* 테스트 패널 */}
          <div style={card}>
            <span style={label}>{t("번역 테스트")}</span>
            <input
              value={testText}
              onChange={(e) => setTestText(e.target.value)}
              placeholder={t("번역할 한국어 텍스트")}
              style={{ ...inputStyle, marginBottom: 8 }}
              onKeyDown={(e) => { if (e.key === "Enter") handleTestTranslate(); }}
            />
            <div style={{ display: "flex", gap: 8 }}>
              <button
                onClick={handleTestTranslate}
                style={{ flex: 1, padding: "9px 0", background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 7, color: "var(--primary)", fontWeight: 700, fontSize: 13, cursor: "pointer" }}
              >
                {t("번역 → 오버레이 전송")}
              </button>
              <button
                onClick={() => void (window as unknown as TikkeWindow).tikke?.overlay?.send({ type: "clear" })}
                style={{ padding: "9px 14px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 7, color: "var(--text-muted)", fontSize: 12, cursor: "pointer" }}
              >
                {t("지우기")}
              </button>
            </div>

            {translationError && (
              <div style={{ marginTop: 8, padding: "8px 12px", background: "rgba(251,146,60,0.08)", border: "1px solid rgba(251,146,60,0.25)", borderRadius: 6, fontSize: 12, color: "#FB923C" }}>
                ⚠ {translationError}
              </div>
            )}

            <div style={{ display: "flex", gap: 8, marginTop: 8 }}>
              <button
                onClick={() => void runDiag()}
                disabled={diagRunning}
                style={{ flex: 1, padding: "8px 0", background: "rgba(167,139,250,0.08)", border: "1px solid rgba(167,139,250,0.25)", borderRadius: 7, color: "#A78BFA", fontSize: 11, fontWeight: 700, cursor: diagRunning ? "not-allowed" : "pointer", opacity: diagRunning ? 0.6 : 1 }}
              >
                {diagRunning ? t("⏳ 진단 중...") : t("🔍 파이프라인 진단")}
              </button>
            </div>

            {diagResult.length > 0 && (
              <div style={{ marginTop: 8, display: "flex", flexDirection: "column", gap: 4 }}>
                {diagResult.map((r, i) => (
                  <div key={i} style={{ padding: "7px 10px", borderRadius: 6, fontSize: 12, lineHeight: 1.5, background: r.ok ? "rgba(52,211,153,0.08)" : "rgba(255,0,80,0.08)", border: `1px solid ${r.ok ? "rgba(52,211,153,0.25)" : "rgba(255,0,80,0.25)"}`, color: r.ok ? "#34D399" : "var(--secondary)" }}>
                    <strong>{r.step}</strong> — {r.msg}
                  </div>
                ))}
              </div>
            )}
          </div>


        </div>

        {/* ── 오른쪽 열 ── */}
        <div style={{ flex: "1 1 300px" }}>

          {/* 번역 설정 */}
          <div style={card}>
            {/* 자막 폰트 */}
            <TranslationFontPicker saveSetting={saveSetting} />

            <span style={label}>{t("원어 (내가 말하는 언어)")}</span>
            <div style={{ display: "flex", gap: 4, marginBottom: 4, flexWrap: "wrap" }}>
              {SOURCE_LANGS.map(({ id, flag, label: lbl }) => (
                <button key={id} onClick={() => updateConfig({ sourceLang: id })}
                  style={{ padding: "4px 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer",
                    border: `1px solid ${config.sourceLang === id ? "var(--primary)" : "var(--border)"}`,
                    background: config.sourceLang === id ? "var(--primary)" : "var(--surface)",
                    color: config.sourceLang === id ? "#000" : "var(--text-muted)" }}>
                  {flag} {t(lbl)}
                </button>
              ))}
            </div>
            <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 10 }}>
              {config.sourceLang === "ko"
                ? t("한국어로 말하면 아래에서 고른 언어로 번역됩니다.")
                : config.showOriginal
                  ? "원어 자막이 맨 위에 뜨고 한국어 번역이 아래에 뜹니다. 바꾸면 음성 인식이 다시 시작됩니다."
                  : `${t("한국어 번역만 표시됩니다. 원어")}(${t(srcMeta.label)}) ${t('자막도 보려면 아래 "(원본)"을 켜세요.')}`}
            </div>

            <span style={label}>{t("표시 언어")}</span>
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, color: "var(--text-muted)", whiteSpace: "nowrap", marginBottom: 4 }}>
              <input type="checkbox" checked={config.showFlags} onChange={(e) => updateConfig({ showFlags: e.target.checked })} style={{ accentColor: "var(--primary)", flexShrink: 0 }} />
              <span>{t("언어 표시(국기) 보이기 — 자막 앞 🇰🇷🇺🇸🇯🇵 아이콘")}</span>
            </label>
            <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, color: "var(--text-muted)", whiteSpace: "nowrap", marginBottom: 4 }}>
              <input type="checkbox" checked={config.typewriter} onChange={(e) => updateConfig({ typewriter: e.target.checked })} style={{ accentColor: "var(--primary)", flexShrink: 0 }} />
              <span>{t("타자기 효과 — 자막을 한 글자씩 표시(원문·번역 모두)")}</span>
            </label>
            <div style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-muted)", marginBottom: 4 }}>
              <span style={{ whiteSpace: "nowrap" }}>{t("자막 줄 쌓기")}</span>
              <div style={{ display: "flex", gap: 4 }}>
                {([[1, t("안 쌓기")], [2, t("2줄")], [3, t("3줄")]] as const).map(([n, label]) => (
                  <button key={n} onClick={() => updateConfig({ maxLines: n, stackLines: n > 1 })}
                    style={{ padding: "4px 12px", borderRadius: 6, fontSize: 12, fontWeight: 600, cursor: "pointer",
                      border: `1px solid ${config.maxLines === n ? "var(--primary)" : "var(--border)"}`,
                      background: config.maxLines === n ? "var(--primary)" : "var(--surface)",
                      color: config.maxLines === n ? "#000" : "var(--text-muted)" }}>
                    {label}
                  </button>
                ))}
              </div>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "4px 12px" }}>
              <label style={{ display: "flex", alignItems: "center", gap: 8, cursor: "pointer", fontSize: 13, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                <input type="checkbox" checked={config.showOriginal} onChange={(e) => updateConfig({ showOriginal: e.target.checked })} style={{ accentColor: "var(--primary)", flexShrink: 0 }} />
                <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                  <span>{srcMeta.flag}</span><span>{t(srcMeta.label)} {t("(원본)")}</span>
                </span>
              </label>
              {/* 원어가 한국어가 아니면 한국어는 항상 번역 대상 — 끄면 기능 자체가 무의미해서 토글 없이 고정 */}
              {config.sourceLang !== "ko" && (
                <label style={{ display: "flex", alignItems: "center", gap: 8, fontSize: 13, color: "var(--text-muted)", whiteSpace: "nowrap", opacity: 0.6 }}>
                  <input type="checkbox" checked disabled style={{ accentColor: "var(--primary)", flexShrink: 0 }} />
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span>🇰🇷</span><span>{t("한국어 (항상 켜짐)")}</span></span>
                </label>
              )}
              {LANGS.map(({ key, flag, label: lbl }) => {
                // 원어로 고른 언어는 번역 대상이 될 수 없다(자기 자신으로 번역)
                const isSource = srcMeta.langKey === key;
                return (
                  <label key={key} style={{ display: "flex", alignItems: "center", gap: 8, cursor: isSource ? "default" : "pointer", fontSize: 13, color: "var(--text-muted)", whiteSpace: "nowrap", opacity: isSource ? 0.4 : 1 }}>
                    <input type="checkbox" checked={isSource ? false : config[key]} disabled={isSource} onChange={(e) => updateConfig({ [key]: e.target.checked })} style={{ accentColor: "var(--primary)", flexShrink: 0 }} />
                    <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}><span>{flag}</span><span>{t(lbl)}{isSource ? t(" (원어)") : ""}</span></span>
                  </label>
                );
              })}
            </div>
          </div>

          {/* 자막 스타일 */}
          <div style={card}>
            <span style={label}>{t("자막 스타일")}</span>
            {[
              { lang: "Ko",   flag: "🇰🇷", label: "한국어" },
              { lang: "En",   flag: "🇺🇸", label: "영어" },
              { lang: "Ja",   flag: "🇯🇵", label: "일본어" },
              { lang: "ZhCN", flag: "🇨🇳", label: "중국어 (간체)" },
              { lang: "ZhTW", flag: "🇹🇼", label: "중국어 (번체)" },
              { lang: "Fr",   flag: "🇫🇷", label: "프랑스어" },
              { lang: "Ar",   flag: "🇸🇦", label: "아랍어" },
              { lang: "Th",   flag: "🇹🇭", label: "태국어" },
              { lang: "De",   flag: "🇩🇪", label: "독일어" },
              { lang: "Es",   flag: "🇪🇸", label: "스페인어" },
              { lang: "Pt",   flag: "🇧🇷", label: "포르투갈어" },
              { lang: "Ru",   flag: "🇷🇺", label: "러시아어" },
              { lang: "Vi",   flag: "🇻🇳", label: "베트남어" },
              { lang: "Id",   flag: "🇮🇩", label: "인도네시아어" },
            ].map(({ lang, flag, label: lbl }) => {
              const sizeKey  = `fontSize${lang}` as keyof typeof config;
              const colorKey = `color${lang}`    as keyof typeof config;
              return (
                <div key={lang} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8 }}>
                  <span style={{ fontSize: 12, color: "var(--text-muted)", width: 80, flexShrink: 0 }}>{flag} {t(lbl)}</span>
                  <input type="range" min={12} max={72} value={config[sizeKey] as number} onChange={(e) => updateConfig({ [sizeKey]: Number(e.target.value) })} style={{ flex: 1, accentColor: "var(--primary)", height: 3 }} />
                  <span style={{ fontSize: 11, color: "var(--text-dim)", width: 32 }}>{config[sizeKey]}px</span>
                  <input type="color" value={config[colorKey] as string} onChange={(e) => updateConfig({ [colorKey]: e.target.value })} style={{ width: 28, height: 28, borderRadius: 4, border: "1px solid var(--border)", cursor: "pointer", background: "transparent" }} />
                </div>
              );
            })}
            <div style={{ borderTop: "1px solid var(--border)", paddingTop: 10, display: "flex", flexDirection: "column", gap: 8 }}>
              {[
                { key: "strokeWidth" as const, label: t("외곽선"),  min: 0, max: 6,   suffix: "px" },
                { key: "shadowBlur"  as const, label: t("그림자"),  min: 0, max: 24,  suffix: "px" },
                { key: "bgOpacity"   as const, label: t("배경 투명도"), min: 0, max: 100, suffix: "%" },
                { key: "interimOpacity" as const, label: t("진행중 강도"), min: 0, max: 100, suffix: "%" },
              ].map(({ key, label: lbl, min, max, suffix }) => (
                <div key={key} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 11, color: "var(--text-muted)", width: 50 }}>{t(lbl)}</span>
                  <input type="range" min={min} max={max} value={config[key] as number} onChange={(e) => updateConfig({ [key]: Number(e.target.value) })} style={{ flex: 1, accentColor: "var(--primary)", height: 3 }} />
                  <span style={{ fontSize: 11, color: "var(--text-dim)", width: 32 }}>{config[key]}{suffix}</span>
                </div>
              ))}
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)", width: 50 }}>{t("표시 시간")}</span>
                <input type="range" min={3000} max={30000} step={1000} value={config.displayTimeoutMs} onChange={(e) => updateConfig({ displayTimeoutMs: Number(e.target.value) })} style={{ flex: 1, accentColor: "var(--primary)", height: 3 }} />
                <span style={{ fontSize: 11, color: "var(--text-dim)", width: 32 }}>{config.displayTimeoutMs / 1000}s</span>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 11, color: "var(--text-muted)", width: 50 }}>{t("정렬")}</span>
                <div style={{ display: "flex", gap: 4 }}>
                  {(["left", "center", "right"] as const).map((align) => {
                    const icons = { left: t("⬅ 좌측"), center: t("↔ 중앙"), right: t("우측 ➡") };
                    const active = config.textAlign === align;
                    return (
                      <button
                        key={align}
                        onClick={() => updateConfig({ textAlign: align })}
                        style={{
                          padding: "5px 10px", fontSize: 11, fontWeight: 700,
                          borderRadius: 6, cursor: "pointer",
                          background: active ? "rgba(0,242,234,0.15)" : "var(--surface-2)",
                          border: `1px solid ${active ? "rgba(0,242,234,0.5)" : "var(--border)"}`,
                          color: active ? "var(--primary)" : "var(--text-muted)",
                        }}
                      >
                        {icons[align]}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* 자막 기록 */}
      {history.length > 0 && (
        <div style={{ ...card, marginTop: 4 }}>
          <span style={label}>{t("자막 기록")}</span>
          <div style={{ display: "flex", flexDirection: "column", gap: 3, maxHeight: 200, overflowY: "auto" }}>
            {[...history].reverse().slice(0, 30).map((s) => (
              <div key={s.id} style={{ display: "flex", gap: 10, fontSize: 12, padding: "3px 0" }}>
                <span style={{ color: "var(--text-dim)", flexShrink: 0 }}>{new Date(s.timestamp).toLocaleTimeString("ko-KR")}</span>
                <span style={{ color: "var(--text)", fontWeight: 600 }}>{s.original}</span>
                {s.translations.en && <span style={{ color: "#A7F3D0", opacity: 0.8 }}>{s.translations.en}</span>}
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

// ── 번역 자막 폰트 피커 ───────────────────────────────────────────────────

type TikkeWinFont = { tikke?: { settings?: { getAll: () => Promise<Record<string,unknown>>; set: (k:string,v:unknown)=>Promise<void> } } };

function TranslationFontPicker({ saveSetting }: { saveSetting: (k:string,v:unknown) => void }): React.ReactElement {
  const [latin,  setLatin]  = useState("");
  const [korean, setKorean] = useState("");

  useEffect(() => {
    const tikke = (window as unknown as TikkeWinFont).tikke;
    tikke?.settings?.getAll().then(all => {
      setLatin(String(all.fontCaptionLatin  ?? ""));
      setKorean(String(all.fontCaptionKorean ?? ""));
    }).catch(() => {});
  }, []);

  const fontFamily = buildFontFamily(latin, korean);
  // 미리보기용 스타일시트 — Google Fonts + 전용 CDN(카페24 등) 모두
  const fontCssUrls = buildFontCssUrls(latin, korean);
  const fontCssKey  = fontCssUrls.join("|");

  useEffect(() => {
    for (const url of fontCssKey ? fontCssKey.split("|") : []) {
      if (document.querySelector(`link[href="${url}"]`)) continue;
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = url;
      document.head.appendChild(link);
    }
  }, [fontCssKey]);

  // 한국어+영어를 한 폰트로 — 영어/한글 양쪽에 같은 family를 넣는다.
  // 영어/한글을 따로 고르던 시절 값이 남아 있으면 한글 쪽을 대표값으로 삼는다.
  const combined = latin === korean ? latin : (korean || latin);
  const applyCombined = (v: string): void => {
    setLatin(v); setKorean(v);
    saveSetting("fontCaptionLatin", v);
    saveSetting("fontCaptionKorean", v);
    sendFontConfig(v, v);
  };

  const sel: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12,
    outline: "none", flex: 1, cursor: "pointer",
  };

  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 6, paddingBottom: 8, borderBottom: "1px solid var(--border)" }}>
      <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)" }}>{t("🔤 자막 폰트")}</span>
      <div style={{ display: "flex", flexDirection: "column", gap: 3 }}>
        <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{t("한국어+영어 폰트 — 한글과 영어에 같이 적용됩니다")}</span>
        <FontSelect value={combined} entries={SUBTITLE_FONTS} onChange={applyCombined} />
      </div>
      <div style={{ fontFamily, fontSize: 14, padding: "7px 10px", background: "rgba(0,0,0,0.25)", borderRadius: 6, color: "#fff", border: "1px solid rgba(255,255,255,0.06)" }}>
        {fontPreviewText(useLangStore.getState().lang)}
      </div>
    </div>
  );
}


// ── 자막 시작/정지 버튼 (Chrome 자동 실행) ─────────────────────────────
function TranslationStartButton({ cloudUrl, chromeOpened }: { cloudUrl: string; chromeOpened: boolean }): React.ReactElement {
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const liveConnected = useLiveStore((s) => s.status === "connected");

  useEffect(() => {
    const tikke = (window as unknown as { tikke?: { translationChrome?: { isRunning: () => Promise<boolean> } } }).tikke;
    void tikke?.translationChrome?.isRunning().then(setRunning);
  }, []);

  async function toggle() {
    setError(null);
    const tikke = (window as unknown as { tikke?: { translationChrome?: { start: (url: string) => Promise<{ ok?: boolean; error?: string }>; stop: () => Promise<void> } } }).tikke;
    if (running) {
      await tikke?.translationChrome?.stop();
      setRunning(false);
    } else {
      if (!cloudUrl) { setError("URL 로딩 중. 잠시 후 다시 시도."); return; }
      const res = await tikke?.translationChrome?.start(cloudUrl);
      if (res?.error) setError(res.error);
      else setRunning(true);
    }
  }

  const active = running || chromeOpened;
  // 라이브 미연결 시 시작 잠금 (정지는 항상 허용)
  const locked = !active && !liveConnected;
  return (
    <>
      <button
        onClick={() => { if (locked) return; void toggle(); }}
        disabled={locked}
        title={locked ? "틱톡 라이브에 연결되어야 시작할 수 있습니다" : undefined}
        style={{
          width: "100%", padding: "10px 0",
          background: locked ? "rgba(255,255,255,0.04)" : active ? "rgba(52,211,153,0.12)" : "rgba(251,146,60,0.12)",
          border: locked ? "1px solid var(--border)" : active ? "1px solid rgba(52,211,153,0.4)" : "1px solid rgba(251,146,60,0.5)",
          borderRadius: 7,
          color: locked ? "var(--text-dim)" : active ? "#34D399" : "#FB923C",
          fontWeight: 700, fontSize: 13, cursor: locked ? "default" : "pointer",
        }}
      >
        {locked ? t("🔒 자막 시작 — 틱톡 라이브 연결 필요") : active ? t("■ 자막 정지") : t("🎙️ 자막 시작")}
      </button>
      {error && (
        <p style={{ fontSize: 11, color: "#FB923C", marginTop: 4 }}>⚠ {error}</p>
      )}
    </>
  );
}
