// __manifest.json(28MB) → 압축. v3(sona-speech-3t)만, embId만. URL은 런타임 유도.
const fs = require("fs");
const path = require("path");
const m = require(path.join(__dirname, "__manifest.json"));

function embId(url) {
  const base = url.split("/").pop() || "";
  return base.replace(/\.embedding\.json$/, "");
}

const LANG_KEEP = new Set(["ko", "en", "ja"]); // 주요 언어만 베이크, 나머지는 런타임 폴백
const out = {};
let voices = 0, styles = 0, embs = 0;
for (const [vid, v] of Object.entries(m)) {
  const sList = [];
  for (const st of v.styles) {
    const langs = {};
    for (const e of st.embeddings) {
      if (e.model !== "sona-speech-3t") continue;
      if (!LANG_KEEP.has(e.language)) continue;
      langs[e.language] = embId(e.public_url);
      embs++;
    }
    if (Object.keys(langs).length === 0) continue;
    sList.push({ st: st.style, d: st.is_default ? 1 : 0, l: langs });
    styles++;
  }
  if (sList.length === 0) continue;
  out[vid] = { n: v.name, s: sList };
  voices++;
}

const dest = path.join(__dirname, "apps/desktop/electron/services/tikke-voices.json");
fs.writeFileSync(dest, JSON.stringify(out));
const kb = (fs.statSync(dest).size / 1024).toFixed(1);
console.log("voices", voices, "styles", styles, "v3 embeddings", embs, "size", kb, "KB");
console.log("dest", dest);
