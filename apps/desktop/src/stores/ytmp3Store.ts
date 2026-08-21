// 유튜브 음원 추출 상태 스토어 — 탭 이동해도 진행상태/결과 유지 (추출 promise가 모듈 스코프에서 진행)
import { create } from "zustand";

export interface YtDoneItem { filePath: string; name: string }

type YtApi = {
  checkInstalled: () => Promise<boolean>;
  install: (force?: boolean) => Promise<{ ok: boolean; error?: string }>;
  extract: (url: string) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  cancel: () => Promise<{ ok: boolean }>;
  trim: (filePath: string, startSec: number, endSec: number, volumePct?: number) => Promise<{ ok: boolean; filePath?: string; error?: string }>;
  showInFolder: (filePath: string) => Promise<{ ok: boolean; error?: string }>;
  onLog: (cb: (line: string) => void) => () => void;
  onProgress: (cb: (pct: number) => void) => () => void;
};

function getApi(): YtApi | undefined {
  return (window as unknown as { tikke?: { ytmp3?: YtApi } }).tikke?.ytmp3;
}

interface YtMp3Store {
  installed: boolean | null;
  installing: boolean;
  url: string;
  extracting: boolean;
  progress: number;
  log: string;
  error: string;
  results: YtDoneItem[];
  editing: YtDoneItem | null;
  setUrl: (url: string) => void;
  setError: (msg: string) => void;
  setEditing: (item: YtDoneItem | null) => void;
  addResult: (item: YtDoneItem) => void;
  init: () => void;
  install: (force?: boolean) => Promise<void>;
  extract: () => Promise<void>;
  cancelExtract: () => void;
  trim: (item: YtDoneItem, startSec: number, endSec: number, volumePct: number) => Promise<{ ok: boolean; error?: string }>;
}

let _inited = false;

export const useYtMp3Store = create<YtMp3Store>((set, get) => ({
  installed: null,
  installing: false,
  url: "",
  extracting: false,
  progress: 0,
  log: "",
  error: "",
  results: [],
  editing: null,

  setUrl: (url) => set({ url }),
  setError: (error) => set({ error }),
  setEditing: (editing) => set({ editing }),
  addResult: (item) => set((s) => ({ results: [item, ...s.results].slice(0, 20) })),

  // IPC 이벤트 구독 + 설치 확인 — 최초 1회 (페이지 마운트 시 호출, 언마운트해도 유지)
  init: () => {
    if (_inited) return;
    _inited = true;
    const api = getApi();
    void api?.checkInstalled().then((v) => set({ installed: v })).catch(() => set({ installed: false }));
    api?.onLog((line) => set((s) => ({ log: (s.log + line).slice(-4000) })));
    api?.onProgress((pct) => set({ progress: pct }));
  },

  install: async (force?: boolean) => {
    const api = getApi();
    if (!api || get().installing) return;
    set({ installing: true, error: "", log: "" });
    const r = await api.install(force);
    set({ installing: false, installed: r.ok ? true : get().installed, error: r.ok ? "" : (r.error ?? "설치 실패") });
  },

  extract: async () => {
    const api = getApi();
    const { extracting, url } = get();
    if (!api || extracting || !url.trim()) return;
    set({ extracting: true, error: "", progress: 0, log: "" });
    const r = await api.extract(url.trim());
    if (r.ok && r.filePath) {
      const name = r.filePath.split(/[\\/]/).pop() ?? r.filePath;
      get().addResult({ filePath: r.filePath, name });
      set({ extracting: false, url: "" });
    } else if (r.ok) {
      set({ extracting: false, error: "완료됐지만 파일 경로를 찾지 못했습니다. 다운로드 폴더를 확인하세요." });
    } else {
      set({ extracting: false, error: r.error ?? "추출 실패" });
      // 구성요소 손상 삭제 등으로 설치 상태가 바뀌었을 수 있음 — 재확인해 설치 카드 복구
      void api.checkInstalled().then((v) => set({ installed: v })).catch(() => {});
    }
  },

  cancelExtract: () => {
    void getApi()?.cancel();
    set({ extracting: false });
  },

  trim: async (item, startSec, endSec, volumePct) => {
    const api = getApi();
    if (!api) return { ok: false, error: "API 없음" };
    const r = await api.trim(item.filePath, startSec, endSec, volumePct);
    if (r.ok && r.filePath) {
      const name = r.filePath.split(/[\\/]/).pop() ?? r.filePath;
      get().addResult({ filePath: r.filePath, name });
      return { ok: true };
    }
    return { ok: false, error: r.error ?? "잘라내기 실패" };
  },
}));

export function ytShowInFolder(filePath: string): void {
  void getApi()?.showInFolder(filePath);
}
