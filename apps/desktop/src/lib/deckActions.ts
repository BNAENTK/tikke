// 스트림덱/매크로/폰에서 누를 수 있는 tikke 액션 목록.
//
// 중요: 페이지는 한 번에 하나만 마운트된다(App.tsx renderPage 스위치). 덱을 누르는 시점엔
// tikke가 뒤에 있고 어떤 페이지가 열려 있을지 모른다. 그래서 액션 본체는 반드시
// `useXStore.getState()` 또는 `window.tikke.*` 로만 동작해야 한다 — 페이지 콜백 금지.
import { useTTSStore } from "../stores/ttsStore";

export interface DeckAction {
  id: string;
  /** 한국어 원문. 화면에 그릴 때 t() 로 번역한다 — 여기서 번역하면 모듈 로드 시점에
   *  한 번만 평가돼 언어를 바꿔도 안 바뀐다(실제로 그렇게 만들었다가 되돌림). */
  label: string;
  group: string;
  icon: string;
  run: () => void | Promise<void>;
}

interface DeckTikke {
  live?: { connect: (u: string) => Promise<{ ok?: boolean; error?: string }>; disconnect: () => Promise<void> };
  overlay?: { reloadAll: () => Promise<void> };
  song?: { skip: () => Promise<{ ok: boolean }>; clear: () => Promise<{ ok: boolean }> };
  deck?: { openPip: () => Promise<{ ok: boolean }> };
  settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
}

function api(): DeckTikke | undefined {
  return (window as unknown as { tikke?: DeckTikke }).tikke;
}

/** TTS on/off 는 스토어와 설정을 같이 바꿔야 재시작 후에도 유지된다 (Sidebar 토글과 동일) */
function setTts(enabled: boolean): void {
  useTTSStore.getState().setConfig({ enabled });
  void api()?.settings?.set("ttsEnabled", enabled);
}

export const DECK_ACTIONS: DeckAction[] = [
  {
    id: "live:connect", label: "라이브 연결", group: "연결", icon: "🔌",
    run: async () => {
      const u = String((await api()?.settings?.get("lastConnectedUsername")) ?? "").trim();
      if (!u) { console.warn("[deck] 연결할 아이디가 없습니다 — 앱에서 한 번 연결한 뒤 쓰세요"); return; }
      await api()?.live?.connect(u);
    },
  },
  {
    id: "live:disconnect", label: "연결 끊기", group: "연결", icon: "⛔",
    run: () => { void api()?.live?.disconnect(); },
  },
  {
    id: "tts:toggle", label: "TTS 켜기/끄기", group: "TTS", icon: "🔊",
    run: () => setTts(!useTTSStore.getState().config.enabled),
  },
  { id: "tts:on", label: "TTS 켜기", group: "TTS", icon: "🟢", run: () => setTts(true) },
  { id: "tts:off", label: "TTS 끄기", group: "TTS", icon: "🔴", run: () => setTts(false) },
  {
    id: "tts:clear", label: "TTS 큐 비우기", group: "TTS", icon: "🧹",
    run: () => {
      const s = useTTSStore.getState();
      s.clearQueue();
      s.clearMvpQueue();
    },
  },
  {
    id: "overlay:reload", label: "오버레이 새로고침", group: "오버레이", icon: "🔄",
    run: () => { void api()?.overlay?.reloadAll(); },
  },
  {
    id: "song:skip", label: "신청곡 다음 곡", group: "신청곡", icon: "⏭",
    run: () => { void api()?.song?.skip(); },
  },
  {
    id: "song:clear", label: "신청곡 대기열 비우기", group: "신청곡", icon: "🗑",
    run: () => { void api()?.song?.clear(); },
  },
  {
    id: "deck:pip", label: "덱 창 열기", group: "덱", icon: "🎛️",
    run: () => { void api()?.deck?.openPip(); },
  },
];

const BY_ID = new Map(DECK_ACTIONS.map((a) => [a.id, a]));

export function runDeckActionLocal(id: string): void {
  const a = BY_ID.get(id);
  if (!a) return;
  try {
    const r = a.run();
    if (r instanceof Promise) void r.catch((e) => console.warn("[deck] 실행 실패", id, e));
  } catch (e) {
    console.warn("[deck] 실행 실패", id, e);
  }
}

/** main 으로 올릴 카탈로그 — run 은 직렬화할 수 없으니 뺀다 */
export function deckCatalog(): Array<{ id: string; label: string; group: string; icon: string }> {
  return DECK_ACTIONS.map(({ id, label, group, icon }) => ({ id, label, group, icon }));
}
