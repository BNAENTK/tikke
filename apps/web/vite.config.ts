import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "fs";
import { resolve } from "path";

const desktopPkg = JSON.parse(
  readFileSync(resolve(__dirname, "../desktop/package.json"), "utf-8")
) as { version: string };

export default defineConfig({
  plugins: [react()],
  define: {
    __APP_VERSION__: JSON.stringify(desktopPkg.version),
  },
  build: {
    outDir: "dist",
  },
});
