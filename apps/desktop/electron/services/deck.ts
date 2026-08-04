// 스트림덱/매크로/폰이 tikke 기능을 원격으로 누르게 하는 액션 레지스트리 + 토큰.
//
// 구조: 렌더러가 액션 목록(카탈로그)을 등록 → overlay-server가 HTTP로 노출 →
// 외부에서 /deck/run/<id>?k=<토큰> 호출 → 여기서 runner(=렌더러로 IPC) 호출.
//
// 액션 본체를 렌더러에 두는 이유: 기능 대부분이 zustand 스토어에 있고,
// 페이지는 한 번에 하나만 마운트되므로 카탈로그는 App 레벨에서 한 번만 등록한다.
import { randomBytes } from "node:crypto";
import { getSetting, setSetting } from "./settings";

export interface DeckActionInfo {
  id: string;      // 예: "tts:toggle"
  label: string;   // 버튼에 보일 한국어 이름
  group: string;   // 묶음 (TTS / 연결 / 오버레이 ...)
  icon?: string;   // 이모지
}

/** id 허용 문자 — 정확 일치 조회 전에 형태부터 좁힌다 */
const ID_RE = /^[a-z0-9]+(:[a-z0-9-]+)+$/;

let catalog: DeckActionInfo[] = [];
let runner: ((id: string) => boolean) | null = null;

export function setDeckCatalog(list: DeckActionInfo[]): void {
  catalog = list.filter((a) => a && typeof a.id === "string" && ID_RE.test(a.id)).slice(0, 200);
}

export function getDeckCatalog(): DeckActionInfo[] {
  return catalog;
}

/** 렌더러로 실행을 넘기는 함수. 렌더러가 없으면 false 를 돌려줘야 한다. */
export function setDeckRunner(fn: ((id: string) => boolean) | null): void {
  runner = fn;
}

export type DeckRunResult = "ok" | "unknown" | "no-renderer";

export function runDeckAction(id: string): DeckRunResult {
  if (!ID_RE.test(id)) return "unknown";
  // 카탈로그가 비었다 = 렌더러가 아직 등록 전(부팅 직후). 오타난 URL 과 구분해야 하므로
  // 404 가 아니라 "아직 준비 안 됨"으로 돌려준다.
  if (catalog.length === 0) return "no-renderer";
  if (!catalog.some((a) => a.id === id)) return "unknown";
  if (!runner) return "no-renderer";
  return runner(id) ? "ok" : "no-renderer";
}

/**
 * 덱 토큰 — 브라우저 드라이브바이 차단용.
 * HTTP 서버가 0.0.0.0 에 열려 있어(폰/다른 PC 오버레이용) 포트에 닿는 쪽이면
 * 누구나 /deck/run 을 부를 수 있다. URL에 토큰을 박아 그걸 막는다.
 * 복사 버튼이 토큰을 같이 넣어주므로 사용자 부담은 0.
 */
export function getDeckToken(): string {
  let t = getSetting("deckToken");
  if (!t || t.length < 16) {
    t = randomBytes(12).toString("hex");
    setSetting("deckToken", t);
  }
  return t;
}

export function rotateDeckToken(): string {
  const t = randomBytes(12).toString("hex");
  setSetting("deckToken", t);
  return t;
}

/** 타이밍 무관 비교까지는 과함 — 길이 같고 값 같으면 통과 */
export function checkDeckToken(k: string | null): boolean {
  return !!k && k === getDeckToken();
}
