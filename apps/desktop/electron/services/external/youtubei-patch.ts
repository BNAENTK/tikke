// youtubei.js 런타임 패치 — 이모지 하나 때문에 채팅 전체가 죽던 것 방어.
//
// 증상(실측 2026-08-25, @ascendproject-0730):
//   연결 → 매 폴링마다 "Cannot read properties of undefined (reading 'url')"
//   → 2초 간격 10회 재시도 후 `end` → 30초 주기로 연결/해제 반복, 채팅 0건.
//
// 원인: LiveChatContinuation 생성자가 채팅방 이모지 팔레트를 이렇게 만든다.
//
//   this.emojis = data.emojis?.map((emoji) => ({ ..., image: Thumbnail.fromResponse(emoji.image) }))
//
// 그리고 Thumbnail.fromResponse 는 배열 **원소**의 null 을 막지 않는다.
//
//   thumbnail_data.map((x) => new Thumbnail(x))   // x 가 undefined 면 data.url 에서 throw
//
// 개별 채팅 항목은 parseItem 이 try/catch 로 감싸서 하나가 깨져도 나머지가 산다.
// 그런데 이 이모지 매핑은 **그 밖**이라, 팔레트에 빈 항목이 하나만 있어도
// continuation 응답 전체가 파싱 실패한다 = 그 방송의 채팅을 통째로 못 받는다.
//
// youtubei.js 18.0.0(최신) 의 문제이고 우리가 고칠 수 있는 자리가 아니라
// 여기서 정적 메서드를 감싼다. 정상 입력은 원본 그대로 흘려보내고,
// 배열에 섞인 빈 항목만 걸러 낸다.
//
// ⚠ youtubei.js 를 여기서 import 하지 않는다. 이 앱은 번들러가 youtubei.js 를
// require 로 바꾸지 못하게 `new Function("s","return import(s)")` 로 동적 로드한다
// (번들에 들어가면 채팅 폴링이 조용히 멈춘다 — youtube.ts client() 주석 참고).
// 그래서 **호출자가 동적으로 받은 모듈 객체를 넘겨준다.** 같은 인스턴스여야
// continuations.js 가 쓰는 클래스와 동일한 객체를 고칠 수 있다.

interface ThumbnailLike { fromResponse: (d: unknown) => unknown[] }
interface ParserLike { setParserErrorHandler?: (h: (ctx: unknown) => void) => void }
interface YoutubeiModule { Misc?: { Thumbnail?: ThumbnailLike }; Parser?: ParserLike }

let done = false;
let thumbOk = false;
let parserOk = false;
let status = "미적용";

export function patchYoutubei(mod: unknown): string {
  if (done) return status;
  done = true;
  const m = mod as YoutubeiModule;

  // ── 1) 파서 오류 핸들러 교체 (이번 장애의 진짜 원인) ─────────────────────
  //
  // youtubei.js 의 기본 ERROR_HANDLER 는 모르는 노드를 만나면 안내 문구를 만들며
  // `packageInfo.bugs.url` 을 읽는다. 그런데 **electron-builder 는 asar 로 묶을 때
  // 의존성 package.json 에서 bugs 를 떼어낸다** (실측: asar 추출 결과 bugs=null,
  // homepage 는 남음). 그래서 설치본에서만
  //
  //     Cannot read properties of undefined (reading 'url')
  //
  // 이 ERROR_HANDLER **안에서** 던져진다. 이 핸들러는 parseItem 의 try 안에서도,
  // 그 catch 안에서도 불리므로 예외가 밖으로 새어 continuation 파싱 전체가 죽는다.
  // → 채팅 0건 + 2초 간격 10회 재시도 후 end + 30초 주기 재연결 반복.
  //
  // 개발 실행이나 node 에서는 package.json 이 온전해 절대 재현되지 않는다.
  //
  // 이게 핵심 패치라 **먼저** 건다. 아래 Thumbnail 방어가 실패해도 이건 살아 있어야 한다.
  try {
    const Parser = m?.Parser;
    if (typeof Parser?.setParserErrorHandler === "function") {
      Parser.setParserErrorHandler((ctx: unknown) => {
        // 이 핸들러는 **절대 던지면 안 된다**. 던지면 원래 버그를 그대로 재현한다.
        try {
          const c = ctx as {
            classname?: string; error_type?: string;
            error?: { message?: string }; expected?: unknown;
          };
          const extra = c?.error?.message
            ? ` — ${String(c.error.message).slice(0, 120)}`
            : c?.expected ? ` — expected ${String(c.expected).slice(0, 80)}` : "";
          console.warn(`[youtubei] 파서 알림: ${c?.error_type ?? "?"} (${c?.classname ?? "?"})${extra}`);
        } catch { /* 진단 실패가 파싱을 막으면 본말전도다 */ }
      });
      parserOk = true;
    }
  } catch { /* 아래 상태 문자열로 드러난다 */ }

  // ── 2) Thumbnail 배열 방어 (별개 경로) ────────────────────────────────────
  //
  // LiveChatContinuation 생성자가 이모지 팔레트를 만들 때 Thumbnail.fromResponse 를
  // 부르는데, 이 함수는 data 자체의 null 만 막고 **배열 원소**는 안 막는다.
  // 그 매핑은 parseItem 의 try 밖이라 팔레트에 빈 항목이 하나만 있어도
  // continuation 응답 전체가 죽는다. 이번 장애의 원인은 아니었지만 같은 형태의
  // 사고가 가능하므로 남겨 둔다.
  try {
    const Thumbnail = m?.Misc?.Thumbnail;
    if (Thumbnail && typeof Thumbnail.fromResponse === "function") {
      const orig = Thumbnail.fromResponse.bind(Thumbnail);
      Thumbnail.fromResponse = (data: unknown): unknown[] => {
        if (!data || typeof data !== "object") return orig(data);
        const d = data as { thumbnails?: unknown[]; sources?: unknown[] };
        const key = Array.isArray(d.thumbnails) ? "thumbnails" : Array.isArray(d.sources) ? "sources" : null;
        if (!key) return orig(data);
        const list = d[key] as unknown[];
        // 빈 항목이 없으면 원본 그대로 — 정상 경로의 동작을 바꾸지 않는다.
        if (!list.some((x) => !x || typeof x !== "object")) return orig(data);
        const clean = list.filter((x) => x && typeof x === "object");
        console.warn(`[youtubei-patch] 썸네일 목록에서 빈 항목 ${list.length - clean.length}개 제거`);
        return orig({ ...d, [key]: clean });
      };
      thumbOk = true;
    }
  } catch { /* 아래 상태 문자열로 드러난다 */ }

  status = parserOk && thumbOk ? "적용됨"
    : parserOk ? "부분적용(파서만)"
    : thumbOk ? "부분적용(썸네일만)"
    : "실패";
  return status;
}
