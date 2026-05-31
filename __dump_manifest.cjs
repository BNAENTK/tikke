// 257개 public voice의 임베딩 public_url 매니페스트 덤프 (사전 베이크용)
const fs = require("fs");
const path = require("path");
const TOKEN = fs.readFileSync(path.join(__dirname, "__tok.txt"), "utf-8").trim();
const API = "https://play.voiceapi.net";

async function getPublicVoices() {
  const r = await fetch(`${API}/voice/get-public-voices?pageSize=499`);
  const d = await r.json();
  return d.items ?? [];
}
async function getEmb(ids) {
  const r = await fetch(`${API}/voice/get-supertonic-embeddings-by-ids`, {
    method: "POST",
    headers: { Authorization: `Bearer ${TOKEN}`, "Content-Type": "application/json" },
    body: JSON.stringify({ voiceIds: ids }),
  });
  if (!r.ok) throw new Error(`emb ${r.status}: ${await r.text().catch(() => "")}`);
  return (await r.json()).items ?? [];
}

(async () => {
  const voices = await getPublicVoices();
  console.log("public voices:", voices.length);
  const nameById = {};
  for (const v of voices) nameById[v.id] = v.name;

  const ids = voices.map((v) => v.id);
  const manifest = {};
  let sampleUrl = null;
  const BATCH = 20;
  for (let i = 0; i < ids.length; i += BATCH) {
    const chunk = ids.slice(i, i + BATCH);
    const items = await getEmb(chunk);
    for (const it of items) {
      const styles = (it.styles ?? []).map((s) => ({
        style: s.style,
        is_default: !!s.is_default,
        embeddings: (s.embeddings ?? []).map((e) => {
          if (!sampleUrl) sampleUrl = e.public_url;
          return { model: e.model, language: e.language, public_url: e.public_url };
        }),
      }));
      manifest[it.id] = { name: nameById[it.id] ?? it.id, styles };
    }
    process.stdout.write(`\r  ${Math.min(i + BATCH, ids.length)}/${ids.length}`);
  }
  console.log("");
  fs.writeFileSync(path.join(__dirname, "__manifest.json"), JSON.stringify(manifest));
  const stat = fs.statSync(path.join(__dirname, "__manifest.json"));
  const voiceCount = Object.keys(manifest).length;
  let styleCount = 0, embCount = 0;
  for (const v of Object.values(manifest)) { styleCount += v.styles.length; for (const s of v.styles) embCount += s.embeddings.length; }
  console.log("voices:", voiceCount, "styles:", styleCount, "embeddings:", embCount);
  console.log("manifest size:", (stat.size / 1024).toFixed(1), "KB");
  console.log("SAMPLE_URL:", sampleUrl);
})().catch((e) => { console.error("ERR", e.message); process.exit(1); });
