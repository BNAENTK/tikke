import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
// @ts-expect-error — vite-plugin-obfuscator 타입 선언 파일 없음 (config 한정 허용)
import { viteObfuscateFile } from "vite-plugin-obfuscator";
import { resolve } from "path";
import { loadEnv } from "vite";

const monorepoRoot = resolve(__dirname, "../..");

// 메인/프리로드용 안전 난독화 옵션 (controlFlow/selfDefending OFF — IPC 안정성)
const NODE_OBFUSCATE_OPTS = {
  compact: true,
  controlFlowFlattening: false,
  deadCodeInjection: false,
  debugProtection: false,
  disableConsoleOutput: false, // main의 console.log는 디버그용 유지
  identifierNamesGenerator: "hexadecimal" as const,
  renameGlobals: false,
  rotateStringArray: true,
  selfDefending: false,
  shuffleStringArray: true,
  splitStrings: true,            // 문자열을 조각내 base64 배열화 — URL/호스트명 정적 grep 차단
  splitStringsChunkLength: 5,
  stringArray: true,
  stringArrayEncoding: ["base64"] as const,
  stringArrayThreshold: 1,       // 전체 문자열 인코딩(외부 호스트/경로 평문 노출 방지)
  unicodeEscapeSequence: false,
};

// 렌더러용 강화 난독화 (UI는 controlFlow 켜도 무방)
const RENDERER_OBFUSCATE_OPTS = {
  ...NODE_OBFUSCATE_OPTS,
  disableConsoleOutput: true,
  deadCodeInjection: true,
  deadCodeInjectionThreshold: 0.2,
};

// ── 제품별 코드 분리 ────────────────────────────────────────────────────────
// "별개 앱" 이면 tikke 설치 파일에 yukke 코드가 들어가 있으면 안 된다.
// 화면 게이팅만으로는 코드가 그대로 들어간다 — 빌드에서 통째로 뺀다.
// (게이팅도 그대로 둔다. 두 겹으로 막는다.)
const IS_YUKKE = /yukke/i.test(process.env.APP_BRAND ?? "");

/**
 * tikke 빌드일 때 yukke 모듈을 빈 껍데기로 바꿔치기한다. Yukke 빌드면 그대로 둔다.
 *
 * resolve.alias 는 **import 로 적은 문자열**을 보므로 절대경로 키가 안 먹는다
 * (`../services/chzzk-live` 처럼 상대경로로 적혀 있다). 그래서 플러그인으로 잡는다.
 */
const YUKKE_MAIN = [
  "youtube-live", "youtube-amount", "twitch-live", "chzzk-live",
  "soop-live", "toonation-live", "points-service", "session-summary",
];
const YUKKE_RENDERER = ["YukkeStudio", "YukkeGuide", "PointsSettings"];

function yukkeStripPlugin(kind: "main" | "renderer") {
  const names = kind === "main" ? YUKKE_MAIN : YUKKE_RENDERER;
  const stub = kind === "main"
    ? resolve(__dirname, "electron/services/__yukke-excluded.ts")
    : resolve(__dirname, "src/pages/__yukke-excluded.tsx");
  const re = new RegExp(`(^|/)(${names.join("|")})(\.tsx?)?$`);
  return {
    name: `yukke-strip-${kind}`,
    enforce: "pre" as const,
    resolveId(source: string) {
      if (IS_YUKKE) return null;
      // 껍데기 자신은 건드리지 않는다(무한 재귀).
      if (source.includes("__yukke-excluded")) return null;
      return re.test(source) ? stub : null;
    },
  };
}

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode ?? "development", monorepoRoot, "");

  const mainEnvDefines = {
    "process.env.VITE_SUPABASE_URL": JSON.stringify(env.VITE_SUPABASE_URL ?? ""),
    "process.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(env.VITE_SUPABASE_ANON_KEY ?? ""),
    "process.env.TIKKE_OVERLAY_PORT": JSON.stringify(env.TIKKE_OVERLAY_PORT ?? "18181"),
    "process.env.TIKKE_WS_PORT": JSON.stringify(env.TIKKE_WS_PORT ?? "18182"),
    "process.env.CLOUDFLARE_API_BASE_URL": JSON.stringify(env.CLOUDFLARE_API_BASE_URL ?? ""),
    "process.env.TIKKE_ADMIN_SECRET": JSON.stringify(env.TIKKE_ADMIN_SECRET ?? ""),
    "process.env.GOOGLE_TTS_API_KEY": JSON.stringify(env.GOOGLE_TTS_API_KEY ?? ""),
    // 어느 제품으로 빌드하는지. yukke 릴리즈 워크플로가 APP_BRAND=Yukke 로 넣는다.
    // 이게 없으면 Yukke 앱이 Tikke 설치 파일을 받는다.
    "process.env.APP_BRAND": JSON.stringify(process.env.APP_BRAND ?? env.APP_BRAND ?? "Tikke"),
  };

  return {
    main: {
      // @tikke/shared를 external(require) 대신 소스(.ts)로 번들 — 런타임에 node_modules/@tikke/shared/dist를
      // 찾지 못해 패키지 앱이 크래시하던 문제 해결(TOP_DONOR_A_DEFAULTS 값 import). 렌더러와 동일 패턴.
      resolve: {
        alias: {
          "@tikke/shared": resolve(monorepoRoot, "packages/shared/src/index.ts"),
        },
      },
      plugins: [
        yukkeStripPlugin("main"),
        // youtubei.js 는 yukke 빌드에서만 번들에 넣는다 — tikke 는 쓰지도 않는데 무겁다.
        // tiktok-live-connector 2.4.4 는 ESM("type": "module") 이다. external 로 두면 CJS 인
        // main 번들이 require() 로 부르다 ERR_REQUIRE_ESM 으로 앱이 로드 단계에서 죽는다.
        // 번들에 넣어 CJS 로 변환한다(2.1.1-beta1 때는 CJS 라 external 로 문제가 없었다).
        externalizeDepsPlugin({
          exclude: IS_YUKKE
            ? ["@tikke/shared", "youtubei.js", "tiktok-live-connector"]
            : ["@tikke/shared", "tiktok-live-connector"],
        }),
        ...(mode === "production" ? [viteObfuscateFile(NODE_OBFUSCATE_OPTS)] : []),
      ],
      define: mainEnvDefines,
      build: {
        rollupOptions: {
          input: {
            index: resolve(__dirname, "electron/main/index.ts"),
          },
        },
      },
    },
    preload: {
      plugins: [
        externalizeDepsPlugin(),
        ...(mode === "production" ? [viteObfuscateFile(NODE_OBFUSCATE_OPTS)] : []),
      ],
      build: {
        rollupOptions: {
          input: {
            index: resolve(__dirname, "electron/preload/index.ts"),
          },
        },
      },
    },
    renderer: {
      // @tikke/shared를 빌드된 dist(CommonJS) 대신 소스(.ts)로 해석 — vite ESM이 CJS의 named 값 export를
      // 정적 분석 못 해 검은 화면(TOP_DONOR_A_DEFAULTS export 못 찾음)이 나던 문제 해결. 단일 출처 유지.
      resolve: {
        alias: {
          "@tikke/shared": resolve(monorepoRoot, "packages/shared/src/index.ts"),
        },
      },
      plugins: [
        yukkeStripPlugin("renderer"),
        react(),
        ...(mode === "production" ? [viteObfuscateFile(RENDERER_OBFUSCATE_OPTS)] : []),
      ],
      root: ".",
      envDir: monorepoRoot,
      build: {
        rollupOptions: {
          input: {
            index: resolve(__dirname, "index.html"),
          },
        },
      },
    },
  };
});
