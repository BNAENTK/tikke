import { contextBridge, ipcRenderer } from "electron";
// preload는 렌더러 컨텍스트에서 실행되어 DOM window 접근 가능 (node tsconfig엔 DOM lib 미포함이라 선언)
declare const window: { dispatchEvent: (event: unknown) => boolean };
import type { TikkeEvent } from "@tikke/shared";
import type { AppSettings } from "../services/settings";
import type { Session, TikkeProfile } from "../services/supabase";
import type { TikLiveStatus } from "../services/tiklive";
import type { SoundFile, SoundRule, SoundPlayPayload } from "../services/sound-service";
import type { CrmCard } from "../services/crm-collector";
import type { OverlayMessage } from "../services/overlay-server";
import type { OverlayRule } from "../services/overlay-rules-service";
import type { Command, CommandLog } from "../services/command-service";
import type { UpdaterState } from "../services/updater";
import type { AutoLikeConfig, AutoLikeStatus } from "../services/auto-like";

export interface LiveStatusPayload {
  status: TikLiveStatus;
  error?: string;
}

export type { CrmCard } from "../services/crm-collector";

export interface LiveInfo {
  status: TikLiveStatus;
  username: string | null;
}

contextBridge.exposeInMainWorld("tikke", {
  settings: {
    get: (key: keyof AppSettings) =>
      ipcRenderer.invoke("tikke:settings:get", key),
    set: (key: keyof AppSettings, value: AppSettings[keyof AppSettings]) =>
      ipcRenderer.invoke("tikke:settings:set", key, value),
    getAll: () => ipcRenderer.invoke("tikke:settings:getAll"),
    export: (): Promise<{ ok: boolean; cancelled?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:settings:export"),
    import: (): Promise<{ ok: boolean; cancelled?: boolean; count?: number; error?: string }> =>
      ipcRenderer.invoke("tikke:settings:import"),
    persistNow: (): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:settings:persistNow"),
  },
  presets: {
    list: (): Promise<{ id: string; name: string }[]> =>
      ipcRenderer.invoke("tikke:presets:list"),
    save: (name: string): Promise<{ ok?: boolean; id?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:presets:save", name),
    apply: (id: string): Promise<{ ok?: boolean; settings?: Record<string, unknown>; error?: string }> =>
      ipcRenderer.invoke("tikke:presets:apply", id),
    delete: (id: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:presets:delete", id),
    rename: (id: string, name: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:presets:rename", id, name),
  },
  events: {
    mock: (event: TikkeEvent) =>
      ipcRenderer.invoke("tikke:event:mock", event),
    onEvent: (callback: (event: TikkeEvent) => void) => {
      const handler = (_: Electron.IpcRendererEvent, event: TikkeEvent) =>
        callback(event);
      ipcRenderer.on("tikke:event", handler);
      return () => ipcRenderer.removeListener("tikke:event", handler);
    },
  },
  db: {
    logEvent: (id: string, type: string, payload: string) =>
      ipcRenderer.invoke("tikke:db:logEvent", id, type, payload),
    getRecentEvents: (limit?: number) =>
      ipcRenderer.invoke("tikke:db:getRecentEvents", limit ?? 200),
  },
  auth: {
    signIn: (): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:auth:signIn"),
    signOut: (): Promise<void> =>
      ipcRenderer.invoke("tikke:auth:signOut"),
    getSession: (): Promise<Session | null> =>
      ipcRenderer.invoke("tikke:auth:getSession"),
    getProfile: (userId: string): Promise<TikkeProfile | null> =>
      ipcRenderer.invoke("tikke:auth:getProfile", userId),
    onSession: (callback: (session: Session | null) => void) => {
      const handler = (_: Electron.IpcRendererEvent, session: Session | null) =>
        callback(session);
      ipcRenderer.on("tikke:auth:session", handler);
      return () => ipcRenderer.removeListener("tikke:auth:session", handler);
    },
  },
  song: {
    getState: (): Promise<{ current: unknown; queue: unknown[]; playing: boolean }> =>
      ipcRenderer.invoke("tikke:song:getState"),
    skip: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:song:skip"),
    remove: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:song:remove", id),
    clear: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:song:clear"),
    clearBlocked: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:song:clearBlocked"),
    resend: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:song:resend"),
    report: (state: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:song:report", state),
    block: (videoId?: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:song:block", videoId),
    add: (query: string): Promise<{ ok: boolean; reason?: string; item?: unknown }> =>
      ipcRenderer.invoke("tikke:song:add", query),
    control: (action: "play" | "pause"): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:song:control", action),
    // 유튜브 프리미엄 로그인용 Chrome (전용 프로필 — 한 번 로그인하면 유지)
    login: (): Promise<{ ok?: boolean; error?: string }> => ipcRenderer.invoke("tikke:song:login"),
    openPlayer: (url: string): Promise<{ ok?: boolean; error?: string; alreadyRunning?: boolean }> =>
      ipcRenderer.invoke("tikke:song:openPlayer", url),
  },
  deck: {
    /** 렌더러가 가진 액션 목록을 main 에 올린다 (HTTP 노출용) */
    setCatalog: (list: Array<{ id: string; label: string; group: string; icon?: string }>): Promise<void> =>
      ipcRenderer.invoke("tikke:deck:setCatalog", list),
    getInfo: (): Promise<{ token: string; port: number; layout: string }> =>
      ipcRenderer.invoke("tikke:deck:getInfo"),
    rotateToken: (): Promise<string> => ipcRenderer.invoke("tikke:deck:rotateToken"),
    saveLayout: (layout: string): Promise<void> =>
      ipcRenderer.invoke("tikke:deck:saveLayout", layout),
    press: (id: string): Promise<{ ok: boolean; reason: string }> => ipcRenderer.invoke("tikke:deck:press", id),
    openPip: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:deck:openPip"),
    closePip: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:deck:closePip"),
    onRun: (callback: (id: string) => void) => {
      const handler = (_: Electron.IpcRendererEvent, id: string): void => callback(id);
      ipcRenderer.on("tikke:deck:run", handler);
      return () => ipcRenderer.removeListener("tikke:deck:run", handler);
    },
  },
  live: {
    connect: (username: string): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:live:connect", username),
    disconnect: (): Promise<void> =>
      ipcRenderer.invoke("tikke:live:disconnect"),
    getStatus: (): Promise<LiveInfo> =>
      ipcRenderer.invoke("tikke:live:getStatus"),
    onStatus: (callback: (payload: LiveStatusPayload) => void) => {
      const handler = (_: Electron.IpcRendererEvent, payload: LiveStatusPayload) =>
        callback(payload);
      ipcRenderer.on("tikke:live:status", handler);
      return () => ipcRenderer.removeListener("tikke:live:status", handler);
    },
    onGiftImages: (callback: (map: Record<number, string>) => void) => {
      const handler = (_: Electron.IpcRendererEvent, map: Record<number, string>) => callback(map);
      ipcRenderer.on("tikke:live:giftImages", handler);
      return () => ipcRenderer.removeListener("tikke:live:giftImages", handler);
    },
  },
  gifts: {
    listCachedAssets: (): Promise<Array<{ giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number }>> =>
      ipcRenderer.invoke("tikke:gifts:listCachedAssets"),
    downloadMp4: (giftId: number, zipUrl: string, name: string): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:gifts:downloadMp4", giftId, zipUrl, name),
    extractMp4: (giftId: number, zipUrl: string): Promise<{ base64?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:gifts:extractMp4", giftId, zipUrl),
    onAssetUpdated: (cb: (asset: { giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number; isNew: boolean }) => void) => {
      const h = (_: Electron.IpcRendererEvent, asset: { giftId: number; name: string; diamond: number; picUrl?: string; zipUrl?: string; videoUrl?: string; capturedAt: number; isNew: boolean }) => cb(asset);
      ipcRenderer.on("tikke:gifts:assetUpdated", h);
      return () => ipcRenderer.removeListener("tikke:gifts:assetUpdated", h);
    },
    onNewGiftDiscovered: (cb: (asset: { giftId: number; name: string; diamond: number; picUrl?: string }) => void) => {
      const h = (_: Electron.IpcRendererEvent, asset: { giftId: number; name: string; diamond: number; picUrl?: string }) => cb(asset);
      ipcRenderer.on("tikke:gifts:newGiftDiscovered", h);
      return () => ipcRenderer.removeListener("tikke:gifts:newGiftDiscovered", h);
    },
  },
  gallery: {
    list: (kind: string, sort: "popular" | "recent", page: number): Promise<{ presets?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:gallery:list", kind, sort, page),
    mine: (userId: string): Promise<{ presets?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:gallery:mine", userId),
    upload: (input: { kind: string; name: string; description?: string; shareCode: string; authorId: string; authorName?: string }): Promise<{ ok?: boolean; id?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:gallery:upload", input),
    remove: (id: string): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:gallery:delete", id),
    use: (id: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:gallery:use", id),
    report: (id: string): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:gallery:report", id),
    adminQueue: (): Promise<{ presets?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:gallery:adminQueue"),
    adminClear: (id: string): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:gallery:adminClear", id),
    adminHide: (id: string): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:gallery:adminHide", id),
  },
  rooms: {
    list: (): Promise<{ rooms: Array<{ uniqueId: string; nickname?: string; addedAt: number; source?: "manual" | "pk" }>; snapshots: Array<{ uniqueId: string; nickname?: string; isLive: boolean; viewerCount: number; title?: string; roomId?: string; avatarUrl?: string; fetchedAt: number }> }> =>
      ipcRenderer.invoke("tikke:rooms:list"),
    add: (uniqueId: string, nickname?: string): Promise<{ rooms?: Array<{ uniqueId: string; nickname?: string; addedAt: number; source?: "manual" | "pk" }>; error?: string }> =>
      ipcRenderer.invoke("tikke:rooms:add", uniqueId, nickname),
    remove: (uniqueId: string): Promise<{ rooms?: Array<{ uniqueId: string; nickname?: string; addedAt: number; source?: "manual" | "pk" }>; error?: string }> =>
      ipcRenderer.invoke("tikke:rooms:remove", uniqueId),
    refetch: (): Promise<{ rooms: Array<{ uniqueId: string; nickname?: string; addedAt: number; source?: "manual" | "pk" }>; snapshots: Array<{ uniqueId: string; nickname?: string; isLive: boolean; viewerCount: number; title?: string; roomId?: string; avatarUrl?: string; fetchedAt: number }> }> =>
      ipcRenderer.invoke("tikke:rooms:refetch"),
    check: (uniqueId: string): Promise<{ snapshot?: { uniqueId: string; nickname?: string; isLive: boolean; viewerCount: number; title?: string; roomId?: string; avatarUrl?: string; fetchedAt: number; fetchFailed?: boolean } | null; error?: string }> =>
      ipcRenderer.invoke("tikke:rooms:check", uniqueId),
    matchState: (): Promise<{ current: { battleId: string; startTimeMs?: number; durationSec?: number; hosts: Record<string, { userId: string; displayId: string; nickname: string; avatarUrl?: string }>; armies: Record<string, { hostScore: number; supporters: Array<{ userId: string; nickname: string; avatarUrl?: string; score: number; diamondScore: number }> }>; teams: Array<{ teamId: string; totalScore: number; hostIds: string[] }>; updatedAt: number } | null; history: Array<{ battleId: string; startTimeMs?: number; durationSec?: number; hosts: Record<string, { userId: string; displayId: string; nickname: string; avatarUrl?: string }>; armies: Record<string, { hostScore: number; supporters: Array<{ userId: string; nickname: string; avatarUrl?: string; score: number; diamondScore: number }> }>; teams: Array<{ teamId: string; totalScore: number; hostIds: string[] }>; updatedAt: number }>; diag?: string }> =>
      ipcRenderer.invoke("tikke:rooms:matchState"),
  },
  interest: {
    snapshot: (): Promise<{ current: { ts: number; score: number; chatPerMin: number; diamondPerMin: number; viewers: number } | null; history: Array<{ ts: number; score: number; chatPerMin: number; diamondPerMin: number; viewers: number }> }> =>
      ipcRenderer.invoke("tikke:interest:snapshot"),
    onSample: (cb: (s: { ts: number; score: number; chatPerMin: number; diamondPerMin: number; viewers: number }) => void) => {
      const h = (_: Electron.IpcRendererEvent, s: { ts: number; score: number; chatPerMin: number; diamondPerMin: number; viewers: number }) => cb(s);
      ipcRenderer.on("tikke:interest:sample", h);
      return () => ipcRenderer.removeListener("tikke:interest:sample", h);
    },
    onSuggestion: (cb: (s: { type: "drop" | "peak"; score: number; message: string }) => void) => {
      const h = (_: Electron.IpcRendererEvent, s: { type: "drop" | "peak"; score: number; message: string }) => cb(s);
      ipcRenderer.on("tikke:interest:suggestion", h);
      return () => ipcRenderer.removeListener("tikke:interest:suggestion", h);
    },
  },
  autoLike: {
    start: (override?: Partial<AutoLikeConfig>): Promise<AutoLikeStatus> =>
      ipcRenderer.invoke("tikke:autolike:start", override),
    stop: (): Promise<AutoLikeStatus> => ipcRenderer.invoke("tikke:autolike:stop"),
    status: (): Promise<AutoLikeStatus> => ipcRenderer.invoke("tikke:autolike:status"),
    onStatus: (cb: (s: AutoLikeStatus) => void) => {
      const h = (_: Electron.IpcRendererEvent, s: AutoLikeStatus) => cb(s);
      ipcRenderer.on("tikke:autolike:status", h);
      return () => ipcRenderer.removeListener("tikke:autolike:status", h);
    },
  },
  exports: {
    run: (opts: { dataset: "crm" | "events" | "gifts"; format: "csv" | "json" }):
      Promise<{ ok?: boolean; canceled?: boolean; filePath?: string; count?: number; error?: string }> =>
      ipcRenderer.invoke("tikke:export:run", opts),
  },
  speech: {
    transcribe: (audioBuffer: ArrayBuffer, lang: string): Promise<{ text?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:speech:transcribe", audioBuffer, lang),
  },
  cohost: {
    test: (): Promise<{ ok: boolean; output?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:cohost:test"),
    getLast: (): Promise<{ input: string; output: string; ts: number; error?: string } | null> =>
      ipcRenderer.invoke("tikke:cohost:getLast"),
    onSpeak: (callback: (req: { text: string; voiceProvider: string; voiceId: string }) => void) => {
      const handler = (_: Electron.IpcRendererEvent, req: { text: string; voiceProvider: string; voiceId: string }) => callback(req);
      ipcRenderer.on("tikke:cohost:speak", handler);
      return () => ipcRenderer.removeListener("tikke:cohost:speak", handler);
    },
  },
  semantle: {
    listGames: (): Promise<Array<{ id: string; name: string }>> => ipcRenderer.invoke("tikke:semantle:listGames"),
    getState: (): Promise<Record<string, unknown>> => ipcRenderer.invoke("tikke:semantle:getState"),
    start: (): Promise<{ ok: boolean; gameKey?: string; error?: string }> => ipcRenderer.invoke("tikke:semantle:start"),
    stop: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:semantle:stop"),
    reset: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:semantle:reset"),
    reveal: (): Promise<{ ok: boolean; answer?: string; error?: string }> => ipcRenderer.invoke("tikke:semantle:reveal"),
    setGame: (id: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:semantle:setGame", id),
    hostGuess: (word: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:semantle:hostGuess", word),
    setBgOpacity: (v: number): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:semantle:setBgOpacity", v),
  },
  fruitBox: {
    getState: (): Promise<Record<string, unknown>> => ipcRenderer.invoke("tikke:fruitbox:getState"),
    start: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:fruitbox:start"),
    stop: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:fruitbox:stop"),
    reshuffle: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:fruitbox:reshuffle"),
    hostPick: (text: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:fruitbox:hostPick", text),
    setBgOpacity: (v: number): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:fruitbox:setBgOpacity", v),
    setScale: (v: number): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:fruitbox:setScale", v),
    openPip: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:fruitbox:openPip"),
  },
  minigame: {
    openPip: (opts: { kind: string; code: string; name: string }): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:minigame:openPip", opts),
  },
  choseong: {
    listCategories: (): Promise<string[]> => ipcRenderer.invoke("tikke:choseong:listCategories"),
    getState: (): Promise<Record<string, unknown>> => ipcRenderer.invoke("tikke:choseong:getState"),
    start: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:choseong:start"),
    stop: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:choseong:stop"),
    skip: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:choseong:skip"),
    hint: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:choseong:hint"),
    hostGuess: (word: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:choseong:hostGuess", word),
    setCategory: (cat: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:choseong:setCategory", cat),
    setBgOpacity: (v: number): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:choseong:setBgOpacity", v),
  },
  drawquiz: {
    listCategories: (): Promise<string[]> => ipcRenderer.invoke("tikke:drawquiz:listCategories"),
    getState: (): Promise<Record<string, unknown>> => ipcRenderer.invoke("tikke:drawquiz:getState"),
    start: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:start"),
    stop: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:stop"),
    skip: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:skip"),
    hint: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:hint"),
    hostGuess: (word: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:hostGuess", word),
    setCategory: (cat: string): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:setCategory", cat),
    setBgOpacity: (v: number): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:setBgOpacity", v),
    stroke: (s: unknown): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:stroke", s),
    canvas: (p: unknown): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:canvas", p),
    clearCanvas: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:drawquiz:clearCanvas"),
  },
  crm: {
    list: (opts?: { orderBy?: "total_diamond" | "visit_count" | "last_seen" | "follower_count"; limit?: number; tier?: "new" | "regular" | "vip" | "legend"; search?: string }):
      Promise<{ cards?: CrmCard[]; error?: string }> =>
      ipcRenderer.invoke("tikke:crm:list", opts ?? {}),
    get: (uniqueId: string): Promise<{ card?: CrmCard | null; error?: string }> =>
      ipcRenderer.invoke("tikke:crm:get", uniqueId),
    update: (uniqueId: string, patch: { notes?: string; tags?: string[] }): Promise<{ card?: CrmCard | null; error?: string }> =>
      ipcRenderer.invoke("tikke:crm:update", uniqueId, patch),
    recomputeTiers: (): Promise<{ updated?: number; total?: number; error?: string }> =>
      ipcRenderer.invoke("tikke:crm:recomputeTiers"),
  },
  sound: {
    listFiles: (): Promise<SoundFile[]> =>
      ipcRenderer.invoke("tikke:sound:listFiles"),
    addFile: (file: SoundFile): Promise<{ error?: string }> =>
      ipcRenderer.invoke("tikke:sound:addFile", file),
    deleteFile: (id: string): Promise<void> =>
      ipcRenderer.invoke("tikke:sound:deleteFile", id),
    updateVolume: (id: string, volume: number): Promise<void> =>
      ipcRenderer.invoke("tikke:sound:updateVolume", id, volume),
    updateRate: (id: string, rate: number): Promise<void> =>
      ipcRenderer.invoke("tikke:sound:updateRate", id, rate),
    listRules: (): Promise<SoundRule[]> =>
      ipcRenderer.invoke("tikke:sound:listRules"),
    addRule: (rule: SoundRule): Promise<{ error?: string }> =>
      ipcRenderer.invoke("tikke:sound:addRule", rule),
    deleteRule: (id: string): Promise<void> =>
      ipcRenderer.invoke("tikke:sound:deleteRule", id),
    toggleRule: (id: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke("tikke:sound:toggleRule", id, enabled),
    playFile: (id: string): Promise<void> =>
      ipcRenderer.invoke("tikke:sound:playFile", id),
    playFileWithVolume: (id: string, volume: number): Promise<void> =>
      ipcRenderer.invoke("tikke:sound:playFileWithVolume", id, volume),
    readBuffer: (id: string): Promise<ArrayBuffer | null> =>
      ipcRenderer.invoke("tikke:sound:readBuffer", id),
    resolveUrl: (url: string): Promise<string | null> =>
      ipcRenderer.invoke("tikke:sound:resolveUrl", url),
    stopAll: (): Promise<void> =>
      ipcRenderer.invoke("tikke:sound:stopAll"),
    openDialog: (): Promise<{ canceled: boolean; paths: string[] }> =>
      ipcRenderer.invoke("tikke:sound:openDialog"),
    newId: (): Promise<string> =>
      ipcRenderer.invoke("tikke:sound:newId"),
    onPlay: (callback: (payload: SoundPlayPayload) => void) => {
      const handler = (_: Electron.IpcRendererEvent, payload: SoundPlayPayload) =>
        callback(payload);
      ipcRenderer.on("tikke:sound:play", handler);
      return () => ipcRenderer.removeListener("tikke:sound:play", handler);
    },
    onStopAll: (callback: () => void) => {
      const handler = () => callback();
      ipcRenderer.on("tikke:sound:stopAll", handler);
      return () => ipcRenderer.removeListener("tikke:sound:stopAll", handler);
    },
  },
  savePng: (base64: string, defaultName: string): Promise<{ canceled: boolean; filePath?: string }> =>
    ipcRenderer.invoke("tikke:savePng", base64, defaultName),
  image: {
    openDialog: (): Promise<string | null> => ipcRenderer.invoke("tikke:image:openDialog"),
  },
  sounds: {
    index: (lang: string, page: number): Promise<{ items?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:sounds:index", lang, page),
    search: (q: string, page: number): Promise<{ items?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:sounds:search", q, page),
  },
  tikfinity: {
    import: (): Promise<{ canceled?: boolean; error?: string; diag?: unknown; sounds?: Array<{ triggerId: string; giftId: number | null; soundUrl: string; soundName: string; volume: number; enabled: boolean }> }> =>
      ipcRenderer.invoke("tikke:tikfinity:import"),
  },
  topDonor: {
    getSettings: (type: "a" | "b" | "anim" | "card"): Promise<{ settings?: unknown; error?: string }> =>
      ipcRenderer.invoke("tikke:topDonor:getSettings", type),
    setSettings: (type: "a" | "b" | "anim" | "card", settings: unknown): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:topDonor:setSettings", type, settings),
    reset: (): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:topDonor:reset"),
    getTop: (): Promise<{ top: unknown }> =>
      ipcRenderer.invoke("tikke:topDonor:getTop"),
    getLeaderboard: (limit?: number): Promise<{ leaderboard: unknown[] }> =>
      ipcRenderer.invoke("tikke:topDonor:getLeaderboard", limit),
    rolloverInfo: (): Promise<{ savedDay: string; today: string; rolledOver: boolean; hasData: boolean }> =>
      ipcRenderer.invoke("tikke:topDonor:rolloverInfo"),
    keepDay: (): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:topDonor:keepDay"),
  },
  vip: {
    check: (email: string): Promise<{ vip: boolean }> =>
      ipcRenderer.invoke("tikke:vip:check", email),
    list: (): Promise<{ emails?: string[]; error?: string }> =>
      ipcRenderer.invoke("tikke:vip:list"),
    add: (email: string): Promise<{ ok?: boolean; emails?: string[]; error?: string }> =>
      ipcRenderer.invoke("tikke:vip:add", email),
    remove: (email: string): Promise<{ ok?: boolean; emails?: string[]; error?: string }> =>
      ipcRenderer.invoke("tikke:vip:remove", email),
  },
  connect: {
    ping: (token?: string): Promise<void> =>
      ipcRenderer.invoke("tikke:connect:ping", token),
  },
  announcement: {
    get: (): Promise<{ announcement: unknown; error?: string }> =>
      ipcRenderer.invoke("tikke:announcement:get"),
    post: (title: string, message: string): Promise<{ ok?: boolean; announcement?: unknown; error?: string }> =>
      ipcRenderer.invoke("tikke:announcement:post", title, message),
    delete: (): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:announcement:delete"),
  },
  tikfinityGifts: {
    fetch: (): Promise<{ gifts?: { id: number; name: string; diamondCount: number; imageUrl: string }[]; error?: string }> =>
      ipcRenderer.invoke("tikke:gifts:fetch"),
    startPolling: (intervalMs?: number): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:gifts:startPolling", intervalMs),
    stopPolling: (): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:gifts:stopPolling"),
    isPolling: (): Promise<boolean> =>
      ipcRenderer.invoke("tikke:gifts:isPolling"),
    cached: (): Promise<{ gifts: { id: number; name: string; diamondCount: number; imageUrl: string }[]; updatedAt: number | null }> =>
      ipcRenderer.invoke("tikke:gifts:cached"),
  },
  // 통합 채팅 보조 소스(yukke) — 트위치 채널을 함께 띄운다.
  twitch: {
    connect: (channel: string): Promise<{ ok?: boolean; channel?: string | null; error?: string }> =>
      ipcRenderer.invoke("tikke:twitch:connect", channel),
    disconnect: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:twitch:disconnect"),
    status: (): Promise<{ channel: string | null }> => ipcRenderer.invoke("tikke:twitch:status"),
  },
  // 통합 채팅 보조 소스(yukke) — 치지직 채널.
  chzzk: {
    connect: (channel: string): Promise<{ ok?: boolean; channel?: string | null; live?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:chzzk:connect", channel),
    disconnect: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:chzzk:disconnect"),
    status: (): Promise<{ channel: string | null }> => ipcRenderer.invoke("tikke:chzzk:status"),
  },
  // 통합 채팅 보조 소스(yukke) — SOOP 채널.
  soop: {
    connect: (channel: string): Promise<{ ok?: boolean; channel?: string | null; live?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:soop:connect", channel),
    disconnect: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:soop:disconnect"),
    status: (): Promise<{ channel: string | null }> => ipcRenderer.invoke("tikke:soop:status"),
  },
  // 투네이션 후원 알림창
  toonation: {
    connect: (url: string): Promise<{ ok?: boolean; url?: string | null; error?: string }> =>
      ipcRenderer.invoke("tikke:toonation:connect", url),
    disconnect: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:toonation:disconnect"),
    status: (): Promise<{ url: string | null; connected: boolean }> => ipcRenderer.invoke("tikke:toonation:status"),
  },
  // 통합 포인트
  points: {
    getConfig: (): Promise<Record<string, unknown>> => ipcRenderer.invoke("tikke:points:getConfig"),
    setConfig: (patch: Record<string, unknown>): Promise<Record<string, unknown>> =>
      ipcRenderer.invoke("tikke:points:setConfig", patch),
    getState: (): Promise<Record<string, unknown>> => ipcRenderer.invoke("tikke:points:getState"),
    getLanUrl: (): Promise<{ ips: string[]; port: number }> => ipcRenderer.invoke("tikke:points:getLanUrl"),
    reset: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:points:reset"),
    setDepositToken: (token: string): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:points:setDepositToken", token),
  },
  // 계정 공유(yukke) — 매니저에게 넘길 초대 링크.
  share: {
    list: (): Promise<{ shares?: { token: string; label: string; createdAt: number; expiresAt: number }[]; error?: string }> =>
      ipcRenderer.invoke("tikke:share:list"),
    create: (req: { label?: string; days?: number }): Promise<{ ok?: boolean; token?: string; expiresAt?: number; error?: string }> =>
      ipcRenderer.invoke("tikke:share:create", req),
    revoke: (token: string): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:share:revoke", token),
  },
  // 엔딩 크레딧(yukke) — 방송 요약을 오버레이로 띄운다.
  credits: {
    start: (limit?: number): Promise<{ ok: boolean; summary?: unknown }> => ipcRenderer.invoke("tikke:credits:start", limit),
    stop: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:credits:stop"),
    reset: (): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:credits:reset"),
    summary: (limit?: number): Promise<unknown> => ipcRenderer.invoke("tikke:credits:summary", limit),
    setExcluded: (names: string[]): Promise<{ ok: boolean }> => ipcRenderer.invoke("tikke:credits:setExcluded", names),
  },
  // 차단 계정 관리 — 개발 빌드 화면 전용. 관리자 키는 저장하지 않고 호출마다 넘긴다.
  admin: {
    // kind 를 안 넘기면 이메일로 본다(기존 호출 그대로 동작).
    blocked: (req: { secret: string; action: "list" | "add" | "remove"; kind?: "email" | "tiktokId" | "ip"; value?: string; email?: string }): Promise<{ emails?: string[]; tiktokIds?: string[]; ips?: string[]; error?: string }> =>
      ipcRenderer.invoke("tikke:admin:blocked", req),
    // 접속 기록 역추적 — 차단할 대상의 IP 를 앱 안에서 바로 확인한다.
    lookup: (req: { secret: string; kind: "email" | "tiktokId" | "ip"; value: string }): Promise<{ rows?: { email: string | null; tiktok_id: string | null; ip: string | null; country: string | null; platform: string | null; created_at: string }[]; error?: string }> =>
      ipcRenderer.invoke("tikke:admin:lookup", req),
    onUpdated: (callback: (gifts: { id: number; name: string; diamondCount: number; imageUrl: string }[]) => void) => {
      const handler = (_: Electron.IpcRendererEvent, gifts: { id: number; name: string; diamondCount: number; imageUrl: string }[]) => callback(gifts);
      ipcRenderer.on("tikke:gifts:updated", handler);
      return () => ipcRenderer.removeListener("tikke:gifts:updated", handler);
    },
  },
  overlay: {
    getStatus: (): Promise<{ running: boolean; httpPort: number; wsPort: number; clientCount: number }> =>
      ipcRenderer.invoke("tikke:overlay:getStatus"),
    getUrls: (): Promise<Record<string, string>> =>
      ipcRenderer.invoke("tikke:overlay:getUrls"),
    send: (msg: OverlayMessage): Promise<{ error?: string } | void> =>
      ipcRenderer.invoke("tikke:overlay:send", msg),
    reloadAll: (): Promise<void> =>
      ipcRenderer.invoke("tikke:overlay:reloadAll"),
    onClientChange: (cb: (payload: { overlayId: string; connected: boolean }) => void) => {
      const handler = (_: unknown, payload: { overlayId: string; connected: boolean }) => cb(payload);
      ipcRenderer.on("tikke:overlay:clientChange", handler);
      return () => ipcRenderer.off("tikke:overlay:clientChange", handler);
    },
  },
  giphy: {
    search: (q: string, type?: "gifs" | "stickers" | "clips", offset?: number): Promise<{ gifs?: { id: string; title: string; preview: string; full: string; video: boolean; width: number; height: number }[]; error?: string }> =>
      ipcRenderer.invoke("tikke:giphy:search", q, type ?? "gifs", offset ?? 0),
  },
  overlayRules: {
    list: (): Promise<OverlayRule[]> =>
      ipcRenderer.invoke("tikke:overlayRules:list"),
    add: (rule: OverlayRule): Promise<{ error?: string }> =>
      ipcRenderer.invoke("tikke:overlayRules:add", rule),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke("tikke:overlayRules:delete", id),
    toggle: (id: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke("tikke:overlayRules:toggle", id, enabled),
    newId: (): Promise<string> =>
      ipcRenderer.invoke("tikke:overlayRules:newId"),
    setGlobalEnabled: (enabled: boolean): Promise<void> =>
      ipcRenderer.invoke("tikke:overlayRules:setGlobalEnabled", enabled),
  },
  videoFx: {
    list: (): Promise<Array<{ id: string; name: string; file: string; category?: string }>> =>
      ipcRenderer.invoke("tikke:videoFx:list"),
    add: (): Promise<{
      canceled?: boolean; error?: string;
      entry?: { id: string; name: string; file: string; category?: string };
      entries?: Array<{ id: string; name: string; file: string; category?: string }>;
      skipped?: string[];
    }> => ipcRenderer.invoke("tikke:videoFx:add"),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke("tikke:videoFx:delete", id),
    setCategory: (id: string, category: string): Promise<void> =>
      ipcRenderer.invoke("tikke:videoFx:setCategory", id, category),
  },
  commands: {
    list: (): Promise<Command[]> =>
      ipcRenderer.invoke("tikke:commands:list"),
    logs: (): Promise<CommandLog[]> =>
      ipcRenderer.invoke("tikke:commands:logs"),
    add: (cmd: Command): Promise<{ error?: string }> =>
      ipcRenderer.invoke("tikke:commands:add", cmd),
    update: (cmd: Command): Promise<{ error?: string }> =>
      ipcRenderer.invoke("tikke:commands:update", cmd),
    delete: (id: string): Promise<void> =>
      ipcRenderer.invoke("tikke:commands:delete", id),
    toggle: (id: string, enabled: boolean): Promise<void> =>
      ipcRenderer.invoke("tikke:commands:toggle", id, enabled),
    newId: (): Promise<string> =>
      ipcRenderer.invoke("tikke:commands:newId"),
    onTriggered: (callback: (log: CommandLog) => void) => {
      const handler = (_: Electron.IpcRendererEvent, log: CommandLog) => callback(log);
      ipcRenderer.on("tikke:command:triggered", handler);
      return () => ipcRenderer.removeListener("tikke:command:triggered", handler);
    },
    setGlobalEnabled: (enabled: boolean): Promise<void> =>
      ipcRenderer.invoke("tikke:commands:setGlobalEnabled", enabled),
  },
  window: {
    minimize: () => ipcRenderer.invoke("tikke:window:minimize"),
    maximize: () => ipcRenderer.invoke("tikke:window:maximize"),
    close: () => ipcRenderer.invoke("tikke:window:close"),
  },
  chatPip: {
    open: (params?: { roomKey?: string; opacity?: number }) => ipcRenderer.invoke("tikke:chatPip:open", params),
    close: () => ipcRenderer.invoke("tikke:chatPip:close"),
    setOpacity: (opacity: number) => ipcRenderer.invoke("tikke:chatPip:setOpacity", opacity),
    isOpen: () => ipcRenderer.invoke("tikke:chatPip:isOpen") as Promise<boolean>,
  },
  translationChrome: {
    start: (url: string) => ipcRenderer.invoke("tikke:translation:startChrome", url) as Promise<{ ok?: boolean; error?: string; alreadyRunning?: boolean }>,
    stop: () => ipcRenderer.invoke("tikke:translation:stopChrome"),
    isRunning: () => ipcRenderer.invoke("tikke:translation:isChromeRunning") as Promise<boolean>,
  },
  tts: {
    onSpeak: (callback: (payload: { text: string }) => void) => {
      const handler = (_: Electron.IpcRendererEvent, payload: { text: string }) => callback(payload);
      ipcRenderer.on("tikke:tts:speak", handler);
      return () => ipcRenderer.removeListener("tikke:tts:speak", handler);
    },
    tiktokLogin: (): Promise<{ sessionId?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:tiktokLogin"),
    supertoneLogin: (): Promise<{ token?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:supertoneLogin"),
    supertoneLogout: (): Promise<{ ok?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:supertoneLogout"),
    supertoneVoices: (): Promise<{ items?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:supertoneVoices"),
    supertoneCustomVoices: (token: string): Promise<{ items?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:supertoneCustomVoices", token),
    typecastVoices: (): Promise<{ voices?: { voice_id: string; name: string; emotions: string[] }[]; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:typecastVoices"),
    supertoneDebug: (): Promise<Record<string, unknown>> =>
      ipcRenderer.invoke("tikke:tts:supertoneDebug"),
    tikketoneVoices: (): Promise<{ voices?: { id: string; name: string; createdAt: number; size: number }[]; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:tikketoneVoices"),
    qwenHealth: (): Promise<{ ok: boolean; model_loaded: boolean; model_type: string; device: string; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:qwenHealth"),
    qwenVoices: (): Promise<{ voices?: { voice_id: string; display_name: string; type: string }[]; supported_speakers?: string[]; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:qwenVoices"),
    qwenSynthesize: (req: { text: string; voiceId?: string; speed?: number; format?: "wav" | "mp3" }): Promise<{ audioBase64?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:qwenSynthesize", req),
    qwenSaveVoice: (opts: { voiceId: string; displayName: string; refText: string; wavBuffer: ArrayBuffer }): Promise<{ ok: boolean; voiceId: string; error?: string }> =>
      ipcRenderer.invoke("tikke:qwen:saveVoicePrompt", opts),
    qwenDeleteVoice: (voiceId: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:qwen:deleteVoice", voiceId),
    qwenGetConfig: (): Promise<{ model: string; device: string } | null> =>
      ipcRenderer.invoke("tikke:qwen:getConfig"),
    qwenSwitchModel: (modelPath: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:qwen:switchModel", modelPath),
    synthesizeStreamTikketone: (
      req: { text: string; voiceId?: string; speed?: number },
    ): Promise<string> =>
      ipcRenderer.invoke("tikke:tts:tikketoneStream", req).then((invId: string) => {
        const channel = `tikke:tts:streamChunk:${invId}`;
        const handler = (_: Electron.IpcRendererEvent, chunk: unknown) => {
          // contextIsolation 경계: detail을 JSON string으로 직렬화해야 renderer에서 읽을 수 있음
          window.dispatchEvent(new CustomEvent(`tikketone-chunk-${invId}`, {
            detail: JSON.stringify(chunk),
          }));
        };
        ipcRenderer.on(channel, handler);
        return invId;
      }),
    synthesize: (req: {
      provider: string;
      text: string;
      googleApiKey?: string;
      googleVoiceName?: string;
      googleLanguageCode?: string;
      elevenLabsApiKey?: string;
      elevenLabsVoiceId?: string;
      naverClientId?: string;
      naverClientSecret?: string;
      naverSpeaker?: string;
      tiktokSessionId?: string;
      tiktokVoiceId?: string;
      edgeVoiceName?: string;
      rate?: number;
      pitch?: number;
      supertoneToken?: string;
      supertoneVoiceId?: string;
      supertoneCloneVoiceId?: string;
      supertoneStyle?: string;
      supertoneModel?: string;
      supertoneLanguage?: string;
      tikketoneVoiceId?: string;
      tikketonicVoice?: string;
      tikketonicLang?: string;
      tikketonicSteps?: number;
      typecastVoiceId?: string;
    }): Promise<{ audioBase64?: string; audioBytes?: Uint8Array<ArrayBuffer>; audioMimeType?: string; audioUrl?: string; useWebSpeech?: boolean; wsVoiceName?: string; rateApplied?: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:tts:synthesize", req),
  },
  tikketonic: {
    status: (): Promise<"stopped" | "starting" | "running" | "error"> =>
      ipcRenderer.invoke("tikke:tikketonic:status"),
    checkInstalled: (): Promise<boolean> =>
      ipcRenderer.invoke("tikke:tikketonic:checkInstalled"),
    voices: (): Promise<{ id: string; name: string; styles: string[] }[]> =>
      ipcRenderer.invoke("tikke:tikketonic:voices"),
    install: (): Promise<{ ok: boolean; log: string }> =>
      ipcRenderer.invoke("tikke:tikketonic:install"),
    start: (): Promise<{ ok: boolean; status?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:tikketonic:start"),
    stop: (): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:tikketonic:stop"),
    openLog: (): Promise<{ ok: boolean; path?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:tikketonic:openLog"),
    onInstallLog: (cb: (line: string) => void): (() => void) => {
      const handler = (_: Electron.IpcRendererEvent, line: string) => cb(line);
      ipcRenderer.on("tikke:tikketonic:installLog", handler);
      return () => ipcRenderer.removeListener("tikke:tikketonic:installLog", handler);
    },
    onStarted: (cb: (result: { ok: boolean; error?: string }) => void): (() => void) => {
      const handler = (_: Electron.IpcRendererEvent, result: { ok: boolean; error?: string }) => cb(result);
      ipcRenderer.on("tikke:tikketonic:started", handler);
      return () => ipcRenderer.removeListener("tikke:tikketonic:started", handler);
    },
  },
  ytmp3: {
    checkInstalled: (): Promise<boolean> =>
      ipcRenderer.invoke("tikke:ytmp3:checkInstalled"),
    install: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:ytmp3:install"),
    extract: (url: string): Promise<{ ok: boolean; filePath?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:ytmp3:extract", url),
    cancel: (): Promise<{ ok: boolean }> =>
      ipcRenderer.invoke("tikke:ytmp3:cancel"),
    trim: (filePath: string, startSec: number, endSec: number, volumePct?: number): Promise<{ ok: boolean; filePath?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:ytmp3:trim", filePath, startSec, endSec, volumePct),
    showInFolder: (filePath: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:ytmp3:showInFolder", filePath),
    onLog: (cb: (line: string) => void): (() => void) => {
      const handler = (_: Electron.IpcRendererEvent, line: string) => cb(line);
      ipcRenderer.on("tikke:ytmp3:log", handler);
      return () => ipcRenderer.removeListener("tikke:ytmp3:log", handler);
    },
    onProgress: (cb: (pct: number) => void): (() => void) => {
      const handler = (_: Electron.IpcRendererEvent, pct: number) => cb(pct);
      ipcRenderer.on("tikke:ytmp3:progress", handler);
      return () => ipcRenderer.removeListener("tikke:ytmp3:progress", handler);
    },
  },
  cloudOverlay: {
    getUrls: (): Promise<Record<string, string>> =>
      ipcRenderer.invoke("tikke:cloudOverlay:getUrls"),
    getRoomKey: (): Promise<string> =>
      ipcRenderer.invoke("tikke:cloudOverlay:getRoomKey"),
    setRoomKey: (key: string): Promise<void> =>
      ipcRenderer.invoke("tikke:cloudOverlay:setRoomKey", key),
    broadcast: (msg: unknown): Promise<void> =>
      ipcRenderer.invoke("tikke:cloudOverlay:broadcast", msg),
    getHealth: (): Promise<{ status: "ok" | "degraded" | "down" | "idle"; lastSuccessAt: number; lastFailureAt: number; consecutiveFailures: number }> =>
      ipcRenderer.invoke("tikke:cloudOverlay:getHealth"),
    onHealth: (cb: (h: { status: "ok" | "degraded" | "down" | "idle"; lastSuccessAt: number; lastFailureAt: number; consecutiveFailures: number }) => void) => {
      const handler = (_: Electron.IpcRendererEvent, h: { status: "ok" | "degraded" | "down" | "idle"; lastSuccessAt: number; lastFailureAt: number; consecutiveFailures: number }) => cb(h);
      ipcRenderer.on("tikke:cloudOverlay:health", handler);
      return () => ipcRenderer.removeListener("tikke:cloudOverlay:health", handler);
    },
  },
  stt: {
    recognize: (buffer: ArrayBuffer): Promise<{ text: string; error?: string }> =>
      ipcRenderer.invoke("tikke:stt:recognize", buffer),
  },
  translate: (text: string, source: string, target: string): Promise<{ text: string; error?: string }> =>
    ipcRenderer.invoke("tikke:translate", text, source, target),
  league: {
    cutoffs: (): Promise<{ data?: unknown; error?: string }> =>
      ipcRenderer.invoke("tikke:league:cutoffs"),
    userTier: (username: string): Promise<{ classType?: number; error?: string }> =>
      ipcRenderer.invoke("tikke:league:userTier", username),
    broadcasterHistory: (username: string): Promise<{ daily?: unknown[]; sessions?: unknown[]; rankSnapshots?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:league:broadcasterHistory", username),
    todayRank: (): Promise<{ ranks?: unknown[]; error?: string }> =>
      ipcRenderer.invoke("tikke:league:todayRank"),
    fetchRank: (opts: { rankType?: number; roomId?: string; anchorId?: string; raw?: boolean }):
      Promise<{ ok?: boolean; rankType?: number; entries?: Array<{ broadcaster_unique_id: string; display_id: string; nickname: string; rank: number; score: number; snapshot_date: string; period_end: number }>; raw?: { via: string; status?: number; raw: unknown }; error?: string }> =>
      ipcRenderer.invoke("tikke:league:fetchRank", opts),
  },
  anchor: {
    getLeagueBadge: (opts: { uniqueId?: string; displayId?: string }):
      Promise<{
        ok?: boolean;
        uniqueId?: string;
        displayId?: string;
        nickname?: string;
        classType?: number | null;
        leagueTier?: string | null;
        currentScore?: number | null;
        currentRank?: number | null;
        percentile?: number | null;
        fetchedAt?: number;
        error?: string;
      }> =>
      ipcRenderer.invoke("tikke:anchor:getLeagueBadge", opts),
  },
  tiktokLogin: (): Promise<{ sessionId?: string; error?: string }> =>
    ipcRenderer.invoke("tikke:tiktok:login"),
  // 세션 만료 확인 — 연결 직전 게이트 판정에 쓴다(쿠키 유무로만 본다, 네트워크 안 탐).
  tiktokSessionStatus: (): Promise<{ valid: boolean; reason?: string }> =>
    ipcRenderer.invoke("tikke:tiktok:session-status"),
  openExternal: (url: string): Promise<void> =>
    ipcRenderer.invoke("tikke:shell:openExternal", url),
  telegram: {
    test: (text?: string): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:telegram:test", text ?? ""),
  },
  minecraft: {
    test: (): Promise<{ ok: boolean; response?: string; error?: string }> =>
      ipcRenderer.invoke("tikke:minecraft:test"),
  },
  eventApi: {
    getStatus: (): Promise<{ running: boolean; port: number; clientCount: number }> =>
      ipcRenderer.invoke("tikke:eventApi:getStatus"),
  },
  gta: {
    test: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:gta:test"),
    testWebhook: (rule: { url: string; label: string; giftId: number; giftName: string }): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:gta:testWebhook", rule),
  },
  cloud: {
    push: (): Promise<{ ok: boolean; error?: string }> =>
      ipcRenderer.invoke("tikke:cloud:push"),
    pull: (): Promise<{ ok: boolean; error?: string; count?: number }> =>
      ipcRenderer.invoke("tikke:cloud:pull"),
  },
  clipboard: {
    write: (text: string): Promise<void> =>
      ipcRenderer.invoke("tikke:clipboard:write", text),
  },
  app: {
    getVersion: (): Promise<string> =>
      ipcRenderer.invoke("tikke:app:getVersion"),
    getBrand: (): Promise<{ name: string; downloadUrl: string }> =>
      ipcRenderer.invoke("tikke:app:getBrand"),
    getAutoLaunch: (): Promise<boolean> =>
      ipcRenderer.invoke("tikke:app:getAutoLaunch"),
    setAutoLaunch: (enabled: boolean): Promise<void> =>
      ipcRenderer.invoke("tikke:app:setAutoLaunch", enabled),
    getSystemInfo: () => ({
      platform: process.platform,
      arch: process.arch,
      versions: {
        electron: process.versions.electron ?? "",
        node: process.versions.node ?? "",
        chrome: process.versions.chrome ?? "",
      },
    }),
  },
  updater: {
    checkForUpdates: (): Promise<void> =>
      ipcRenderer.invoke("tikke:updater:checkForUpdates"),
    downloadUpdate: (): Promise<void> =>
      ipcRenderer.invoke("tikke:updater:downloadUpdate"),
    installUpdate: (): Promise<void> =>
      ipcRenderer.invoke("tikke:updater:installUpdate"),
    onStatus: (callback: (state: UpdaterState) => void) => {
      const handler = (_: Electron.IpcRendererEvent, state: UpdaterState) =>
        callback(state);
      ipcRenderer.on("tikke:updater:status", handler);
      return () => ipcRenderer.removeListener("tikke:updater:status", handler);
    },
  },
});
