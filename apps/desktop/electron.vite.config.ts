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
        externalizeDepsPlugin({ exclude: ["@tikke/shared", "youtubei.js"] }),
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
