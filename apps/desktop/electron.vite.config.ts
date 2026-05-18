import { defineConfig, externalizeDepsPlugin } from "electron-vite";
import react from "@vitejs/plugin-react";
import { viteObfuscateFile } from "vite-plugin-obfuscator";
import { resolve } from "path";
import { loadEnv } from "vite";

const monorepoRoot = resolve(__dirname, "../..");

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode ?? "development", monorepoRoot, "");

  const mainEnvDefines = {
    "process.env.VITE_SUPABASE_URL": JSON.stringify(env.VITE_SUPABASE_URL ?? ""),
    "process.env.VITE_SUPABASE_ANON_KEY": JSON.stringify(env.VITE_SUPABASE_ANON_KEY ?? ""),
    "process.env.TIKKE_OVERLAY_PORT": JSON.stringify(env.TIKKE_OVERLAY_PORT ?? "18181"),
    "process.env.TIKKE_WS_PORT": JSON.stringify(env.TIKKE_WS_PORT ?? "18182"),
    "process.env.CLOUDFLARE_API_BASE_URL": JSON.stringify(env.CLOUDFLARE_API_BASE_URL ?? ""),
    "process.env.TIKKE_ADMIN_SECRET": JSON.stringify(env.TIKKE_ADMIN_SECRET ?? ""),
  };

  return {
    main: {
      plugins: [externalizeDepsPlugin()],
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
      plugins: [externalizeDepsPlugin()],
      build: {
        rollupOptions: {
          input: {
            index: resolve(__dirname, "electron/preload/index.ts"),
          },
        },
      },
    },
    renderer: {
      plugins: [
        react(),
        ...(mode === "production" ? [viteObfuscateFile({
          compact: true,
          controlFlowFlattening: false,
          deadCodeInjection: false,
          debugProtection: false,
          disableConsoleOutput: true,
          identifierNamesGenerator: "hexadecimal",
          renameGlobals: false,
          rotateStringArray: true,
          selfDefending: false,
          shuffleStringArray: true,
          splitStrings: false,
          stringArray: true,
          stringArrayEncoding: ["base64"],
          stringArrayThreshold: 0.75,
          unicodeEscapeSequence: false,
        })] : []),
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
