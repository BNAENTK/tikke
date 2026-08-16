// tikke 빌드에서 yukke 전용 서비스 자리에 끼우는 빈 껍데기.
//
// electron.vite.config.ts 가 APP_BRAND 가 Yukke 가 아닐 때 아래 모듈들을 이 파일로 바꿔친다.
//   youtube-live / twitch-live / chzzk-live / soop-live / toonation-live / points-service
// 그래서 tikke 설치 파일에는 유튜브·트위치·치지직·SOOP·투네이션·포인트 코드가 안 들어간다.
//
// 호출부를 고치지 않아도 되게 **쓰이는 이름을 전부** 같은 모양으로 내보낸다.
// 실제로 불릴 일은 없다(화면도 설정도 tikke 에는 없다). 불려도 아무 일 안 한다.
import type { TikkeEvent } from "@tikke/shared";

type Sink = (event: TikkeEvent) => void;
const noop = (): void => { /* tikke 빌드에서는 동작하지 않는다 */ };
const off = (): (() => void) => noop;

/** 연결형 서비스 공통 껍데기 */
const stubService = {
  onEvent: (_h: Sink): (() => void) => off(),
  onRaw: (_h: (raw: string) => void): (() => void) => off(),
  onStatus: (_h: unknown): (() => void) => off(),
  connect: async (_x?: unknown): Promise<boolean> => false,
  disconnect: noop,
  getChannel: (): string | null => null,
  getUrl: (): string | null => null,
  getUsername: (): string | null => null,
  getStatus: (): string => "idle",
  isConnected: (): boolean => false,
  start: noop,
  stop: noop,
};

export const youtubeLiveService = stubService;
export const twitchLiveService = stubService;
export const chzzkLiveService = stubService;
export const soopLiveService = stubService;
export const toonationLiveService = stubService;
export const sessionSummary = stubService;

export const isAlertBoxUrl = (_u: string): boolean => false;
export const extractVideoId = (_s: string): string | null => null;
export const normalizeHandle = (s: string): string => s;
export const parseAmount = (): number => 0;
export const messageText = (): string => "";
export const toTikkeEvent = (): TikkeEvent | null => null;
export const toonationToEvent = (): TikkeEvent | null => null;
export const chzzkToEvent = (): TikkeEvent | null => null;
export const chatToEvent = (): TikkeEvent | null => null;
export const balloonToEvent = (): TikkeEvent | null => null;
export const adBalloonToEvent = (): TikkeEvent | null => null;
export const lineToEvent = (): TikkeEvent | null => null;
export const parseTags = (): Record<string, string> => ({});
export const resolveChzzk = async (): Promise<null> => null;
export const resolveSoop = async (): Promise<null> => null;
export const pack = (): Buffer => Buffer.alloc(0);
export const unpack = (): { cmd: string; fields: string[] } => ({ cmd: "", fields: [] });
export const parseSuperChatAmount = (): { krw: number; raw: string; currency: string } =>
  ({ krw: 0, raw: "", currency: "KRW" });

// ── 통합 포인트 ──────────────────────────────────────────────────────────
export type TeamRule = "source" | "manual" | "tag";
export type GaugeMode = "total" | "1v1" | "2v2";
export interface Rate { per: number; points: number }
export interface PointsConfig {
  enabled: boolean; mode: GaugeMode; teamRule: TeamRule;
  rates: Record<string, Rate>;
  sourceTeam: Record<string, number>;
  manualTeam: Record<string, number>;
  teamNames: string[]; goal: number;
}
export interface TeamState { name: string; points: number; contributors: number }
export interface PointsState { mode: GaugeMode; teams: TeamState[]; total: number; goal: number }

export const DEFAULT_POINTS: PointsConfig = {
  enabled: false, mode: "total", teamRule: "source",
  rates: {}, sourceTeam: {}, manualTeam: {}, teamNames: ["A", "B", "C", "D"], goal: 0,
};

export const pointsService = {
  onChange: (_l: (s: PointsState) => void): (() => void) => off(),
  getConfig: (): PointsConfig => DEFAULT_POINTS,
  setConfig: noop,
  handleEvent: noop,
  reset: noop,
  getState: (): PointsState => ({ mode: "total", teams: [], total: 0, goal: 100 }),
};

export const pointsOf = (): number => 0;
export const teamOf = (): number => 0;
export const sourceOf = (): string => "tiktok";
export const rateOf = (): Rate => ({ per: 1, points: 1 });
