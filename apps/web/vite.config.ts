import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { viteObfuscateFile } from "vite-plugin-obfuscator";
import { readFileSync } from "fs";
import { resolve } from "path";

const desktopPkg = JSON.parse(
  readFileSync(resolve(__dirname, "../desktop/package.json"), "utf-8")
) as { version: string };

export default defineConfig(({ mode }) => ({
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
  define: {
    __APP_VERSION__: JSON.stringify(desktopPkg.version),
  },
  build: {
    outDir: "dist",
  },
}));
