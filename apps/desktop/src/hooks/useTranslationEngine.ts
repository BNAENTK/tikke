import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslationStore } from "../stores/translationStore";
import { translationCache } from "../services/translation-cache";
import { translationQueue } from "../services/translation-queue";
import { createProvider, type TranslationProviderName } from "../providers";
import { debounce } from "../utils/debounce";
import type { TranslationSubtitle } from "../stores/translationStore";

type TikkeWindow = {
  tikke?: {
    overlay?: {
      send: (msg: unknown) => Promise<unknown>;
    };
    cloudOverlay?: {
      broadcast: (msg: unknown) => Promise<void>;
    };
    settings?: {
      getAll: () => Promise<Record<string, unknown>>;
      set: (key: string, value: unknown) => Promise<void>;
    };
  };
};

const ALL_TARGETS = ["en", "ja", "zh-CN", "zh-TW", "fr", "ar", "th", "de", "es", "pt", "ru", "vi", "id"] as const;

export function useTranslationEngine(): {
  translate: (text: string) => void;
  translationError: string | null;
} {
  const config = useTranslationStore((s) => s.config);
  const setConfig = useTranslationStore((s) => s.setConfig);
  const setConfigLoaded = useTranslationStore((s) => s.setConfigLoaded);
  const setCurrentSubtitle = useTranslationStore((s) => s.setCurrentSubtitle);
  const addToHistory = useTranslationStore((s) => s.addToHistory);
  const [translationError, setTranslationError] = useState<string | null>(null);

  // Load settings from Tikke on first mount
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.settings) { setConfigLoaded(true); return; }
    tikke.settings.getAll().then((all) => {
      setConfig({
        provider: (all.translationProvider as TranslationProviderName) ?? "google",
        sourceLang: (all.translationSourceLang as "ko" | "en" | "ja" | "zh-CN") ?? "ko",
        showOriginal: Boolean(all.translationShowOriginal ?? true),
        showFlags: Boolean(all.translationShowFlags ?? true),
        stackLines: Boolean(all.translationStackLines ?? true),
        // 구 stackLines 만 있던 사용자: 끄면 1줄, 켜면 3줄로 승계
        maxLines: Number(all.translationMaxLines ?? (all.translationStackLines === false ? 1 : 3)),
        langEn: Boolean(all.translationLangEn ?? true),
        langJa: Boolean(all.translationLangJa ?? true),
        langZhCN: Boolean(all.translationLangZhCN ?? true),
        langZhTW: Boolean(all.translationLangZhTW ?? false),
        langFr: Boolean(all.translationLangFr ?? false),
        langAr: Boolean(all.translationLangAr ?? false),
        langTh: Boolean(all.translationLangTh ?? false),
        langDe: Boolean(all.translationLangDe ?? false),
        langEs: Boolean(all.translationLangEs ?? false),
        langPt: Boolean(all.translationLangPt ?? false),
        langRu: Boolean(all.translationLangRu ?? false),
        langVi: Boolean(all.translationLangVi ?? false),
        langId: Boolean(all.translationLangId ?? false),
        fontSizeKo: Number(all.translationFontSizeKo ?? 24),
        fontSizeEn: Number(all.translationFontSizeEn ?? 24),
        fontSizeJa: Number(all.translationFontSizeJa ?? 24),
        fontSizeZhCN: Number(all.translationFontSizeZhCN ?? 24),
        fontSizeZhTW: Number(all.translationFontSizeZhTW ?? 24),
        fontSizeFr: Number(all.translationFontSizeFr ?? 24),
        fontSizeAr: Number(all.translationFontSizeAr ?? 24),
        fontSizeTh: Number(all.translationFontSizeTh ?? 24),
        fontSizeDe: Number(all.translationFontSizeDe ?? 24),
        fontSizeEs: Number(all.translationFontSizeEs ?? 24),
        fontSizePt: Number(all.translationFontSizePt ?? 24),
        fontSizeRu: Number(all.translationFontSizeRu ?? 24),
        fontSizeVi: Number(all.translationFontSizeVi ?? 24),
        fontSizeId: Number(all.translationFontSizeId ?? 24),
        colorKo: String(all.translationColorKo ?? "#FFFFFF"),
        colorEn: String(all.translationColorEn ?? "#A7F3D0"),
        colorJa: String(all.translationColorJa ?? "#BAE6FD"),
        colorZhCN: String(all.translationColorZhCN ?? "#FDE68A"),
        colorZhTW: String(all.translationColorZhTW ?? "#FCD34D"),
        colorFr: String(all.translationColorFr ?? "#C4B5FD"),
        colorAr: String(all.translationColorAr ?? "#FCA5A5"),
        colorTh: String(all.translationColorTh ?? "#86EFAC"),
        colorDe: String(all.translationColorDe ?? "#FDE68A"),
        colorEs: String(all.translationColorEs ?? "#FCA5A5"),
        colorPt: String(all.translationColorPt ?? "#86EFAC"),
        colorRu: String(all.translationColorRu ?? "#C4B5FD"),
        colorVi: String(all.translationColorVi ?? "#BAE6FD"),
        colorId: String(all.translationColorId ?? "#A7F3D0"),
        strokeWidth: Number(all.translationStrokeWidth ?? 2),
        shadowBlur: Number(all.translationShadowBlur ?? 6),
        shadowColor: String(all.translationShadowColor ?? "#000000"),
        bgOpacity: Number(all.translationBgOpacity ?? 50),
        interimOpacity: Number(all.translationInterimOpacity ?? 55),
        displayTimeoutMs: Number(all.translationDisplayTimeoutMs ?? 10000),
        textAlign: (all.translationTextAlign as "left" | "center" | "right") ?? "center",
        libreUrl: String(all.translationLibreUrl ?? "https://libretranslate.com"),
        papagoProxyUrl: String(all.translationPapagoProxyUrl ?? ""),
      });
      setConfigLoaded(true);
    }).catch(() => setConfigLoaded(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Wire provider into queue whenever config changes
  const provider = useMemo(
    () => createProvider(config.provider, {
      libreUrl: config.libreUrl,
      papagoProxyUrl: config.papagoProxyUrl,
    }),
    [config.provider, config.libreUrl, config.papagoProxyUrl]
  );

  useEffect(() => {
    translationQueue.setProvider(provider);
  }, [provider]);

  const translateAsync = useCallback(async (text: string): Promise<void> => {
    const activeTargets = ALL_TARGETS.filter((t) => {
      if (t === "en")    return config.langEn;
      if (t === "ja")    return config.langJa;
      if (t === "zh-CN") return config.langZhCN;
      if (t === "zh-TW") return config.langZhTW;
      if (t === "fr")    return config.langFr;
      if (t === "ar")    return config.langAr;
      if (t === "th")    return config.langTh;
      if (t === "de")    return config.langDe;
      if (t === "es")    return config.langEs;
      if (t === "pt")    return config.langPt;
      if (t === "ru")    return config.langRu;
      if (t === "vi")    return config.langVi;
      if (t === "id")    return config.langId;
      return false;
    });

    // Cache lookup
    const cached: Partial<Record<"en" | "ja" | "zh-CN" | "zh-TW" | "fr" | "ar" | "th" | "de" | "es" | "pt" | "ru" | "vi" | "id", string>> = {};
    const uncached: string[] = [];
    for (const target of activeTargets) {
      const hit = translationCache.get(text, target);
      if (hit !== undefined) cached[target] = hit;
      else uncached.push(target);
    }

    let fresh: Record<string, string> = {};
    if (uncached.length > 0) {
      try {
        fresh = await translationQueue.enqueue(text, "ko", uncached);
        for (const [target, translation] of Object.entries(fresh)) {
          translationCache.set(text, target, translation);
        }
        setTranslationError(null);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        setTranslationError(`번역 실패: ${msg}`);
        console.error("[TranslationEngine] failed:", err);
      }
    }

    const translations = {
      ...cached,
      ...(fresh as Partial<Record<"en" | "ja" | "zh-CN" | "zh-TW" | "fr" | "ar" | "th", string>>),
    };

    const subtitle: TranslationSubtitle = {
      id: crypto.randomUUID(),
      original: text,
      translations,
      timestamp: Date.now(),
    };

    setCurrentSubtitle(subtitle);
    addToHistory(subtitle);

    // Send to overlay (local WS + cloud relay)
    const tikke = (window as unknown as TikkeWindow).tikke;
    const msg = {
      type: "translation",
      payload: {
        subtitle: { original: text, translations },
        style: {
          srcLang: config.sourceLang,
          showOriginal: config.showOriginal,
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
          displayTimeoutMs: config.displayTimeoutMs,
          textAlign: config.textAlign,
        },
      },
    };
    if (tikke?.overlay) void tikke.overlay.send(msg);
    // 클라우드 릴레이로도 전송 — Live Studio 오버레이 수신
    if (tikke?.cloudOverlay) void tikke.cloudOverlay.broadcast(msg);
  }, [config, setCurrentSubtitle, addToHistory]);

  // Stable debounced wrapper
  const translateAsyncRef = useRef(translateAsync);
  translateAsyncRef.current = translateAsync;
  const debouncedRef = useRef(
    debounce((text: string) => { void translateAsyncRef.current(text); }, 150)
  );

  return { translate: debouncedRef.current, translationError };
}
