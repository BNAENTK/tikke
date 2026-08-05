// 앱 UI 다국어 — 한국어 원문을 키로 쓴다.
//
// t("연결됨") → ko "연결됨" / ja "接続済み" / en "Connected"
// 사전에 없으면 **키(=한국어)를 그대로 돌려준다.** 그래서 아직 안 옮긴 화면도 정상 동작하고,
// 빈칸이나 키 이름이 노출되는 일이 없다. 설계 근거는 tikke/context-notes-다국어.md.
import { create } from "zustand";
import { JA } from "./ja";
import { EN } from "./en";

export type Lang = "ko" | "ja" | "en";

export const LANGS: Array<{ id: Lang; label: string; short: string }> = [
  { id: "ko", label: "한국어", short: "KO" },
  { id: "ja", label: "日本語", short: "JA" },
  { id: "en", label: "English", short: "EN" },
];

const DICTS: Record<Lang, Record<string, string>> = { ko: {}, ja: JA, en: EN };

interface LangStore {
  lang: Lang;
  setLang: (l: Lang) => void;
}

/**
 * 언어 스토어. 컴포넌트가 이걸 구독해야 언어를 바꿨을 때 다시 그려진다 —
 * t() 는 순수 함수라 혼자서는 리렌더를 못 일으킨다.
 */
export const useLangStore = create<LangStore>((set) => ({
  lang: "ko",
  setLang: (lang) => set({ lang }),
}));

export function isLang(v: unknown): v is Lang {
  return v === "ko" || v === "ja" || v === "en";
}

/** 현재 언어를 구독한다. 번역 문자열을 쓰는 컴포넌트는 이걸 한 번 호출해 둘 것. */
export function useLang(): Lang {
  return useLangStore((s) => s.lang);
}

/** 스토어 밖(이벤트 핸들러 등)에서 쓰는 조회 — 구독하지 않는다. */
export function currentLang(): Lang {
  return useLangStore.getState().lang;
}

/**
 * 번역. `{name}` 자리표시자를 vars 로 채운다.
 *
 * 인자로 언어를 받지 않는 이유: 호출부 4천 곳에 언어를 넘기게 하면 실수가 섞인다.
 * 대신 컴포넌트가 useLang() 으로 구독해 리렌더를 보장한다.
 */
export function t(key: string, vars?: Record<string, string | number>): string {
  const dict = DICTS[currentLang()];
  let out = dict[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) out = out.split(`{${k}}`).join(String(v));
  }
  return out;
}
