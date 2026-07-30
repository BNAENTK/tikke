// 도용 감시 — 감시 대상 사이트의 공개 번들을 받아 tikke 표식이 섞였는지 검사하고 걸리면 알린다.
// 표식의 의미·위치는 코드에 쓰지 않는다(문서화하는 순간 표식이 아니게 된다). 명세는 별도 보관.
import type { Env } from "./auth";

const KV_STATE = "theftwatch:state";
const KV_GUARD = "theftwatch:lastrun";
const RUN_INTERVAL_MS = 12 * 60 * 60 * 1000; // 하루 2회면 충분하다. 상대 서버에 부담 주지 않는다.
const MAX_BYTES = 3_000_000;                 // 한 대상당 스캔 상한
const MAX_ASSETS = 12;

/** 검사할 문자열. 우연히 겹칠 수 없는 것만 넣는다. */
const NEEDLES = [
  "cell-aspct", "seed-gama", "reel-buffr",   // 오탈자 표식
  "tkwm",                                     // 서빙 워터마크
  "mg-xn-badge", "mg-card-scale", "td-title-stroke-width", "gtaGiftWebhooks",
];

/** 기본 감시 대상. THEFT_WATCH_TARGETS 시크릿(줄바꿈 구분 URL)으로 덮어쓸 수 있다. */
const DEFAULT_TARGETS = [
  "https://tiktok-overlay-nextjs.vercel.app/overlay/top-giftor-type-c/26042400012",
];

interface Finding { target: string; asset: string; needle: string; excerpt: string }

function targetsOf(env: Env): string[] {
  const raw = (env.THEFT_WATCH_TARGETS ?? "").trim();
  if (!raw) return DEFAULT_TARGETS;
  return raw.split(/[\n,]+/).map((s) => s.trim()).filter((s) => /^https?:\/\//.test(s)).slice(0, 10);
}

/** HTML에서 같은 출처의 스크립트 URL을 뽑는다. 외부 광고/분석 스크립트는 훑지 않는다. */
function scriptUrls(html: string, base: string): string[] {
  const out: string[] = [];
  const re = /<script[^>]+src=["']([^"']+)["']/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(html)) && out.length < MAX_ASSETS) {
    try {
      const u = new URL(m[1], base);
      if (u.origin === new URL(base).origin) out.push(u.toString());
    } catch { /* 잘못된 src 무시 */ }
  }
  return out;
}

function scan(text: string, target: string, asset: string): Finding[] {
  const found: Finding[] = [];
  for (const n of NEEDLES) {
    const i = text.indexOf(n);
    if (i >= 0) {
      found.push({ target, asset, needle: n, excerpt: text.slice(Math.max(0, i - 60), i + 60) });
    }
  }
  return found;
}

export async function runTheftWatch(env: Env, force = false): Promise<{ ran: boolean; findings: Finding[]; scanned: number }> {
  if (!force) {
    // 5분 cron에 얹혀 도니 자체 간격 가드를 둔다
    const last = await env.TIKKE_SETTINGS.get(KV_GUARD);
    const lastMs = last ? Number(last) : 0;
    if (Number.isFinite(lastMs) && Date.now() - lastMs < RUN_INTERVAL_MS) {
      return { ran: false, findings: [], scanned: 0 };
    }
  }
  await env.TIKKE_SETTINGS.put(KV_GUARD, String(Date.now()));

  const findings: Finding[] = [];
  let scanned = 0;

  for (const target of targetsOf(env)) {
    let html = "";
    try {
      const res = await fetch(target, {
        headers: { "User-Agent": "Mozilla/5.0 (compatible; tikke-integrity-check)" },
        cf: { cacheTtl: 0 },
      });
      if (!res.ok) continue;
      html = (await res.text()).slice(0, MAX_BYTES);
    } catch { continue; }
    scanned += html.length;
    findings.push(...scan(html, target, "(document)"));

    for (const asset of scriptUrls(html, target)) {
      if (scanned > MAX_BYTES * 3) break;
      try {
        const r = await fetch(asset, { headers: { "User-Agent": "Mozilla/5.0 (compatible; tikke-integrity-check)" } });
        if (!r.ok) continue;
        const t = (await r.text()).slice(0, MAX_BYTES);
        scanned += t.length;
        findings.push(...scan(t, target, asset));
      } catch { /* 개별 자산 실패는 무시 */ }
    }
  }

  // 같은 발견을 매번 알리지 않는다 — 새로 생긴 것만 보낸다
  let seen: string[] = [];
  try {
    const raw = await env.TIKKE_SETTINGS.get(KV_STATE);
    if (raw) seen = JSON.parse(raw) as string[];
  } catch { seen = []; } // 손상된 값이 감시를 죽이지 않게
  const seenSet = new Set(seen);
  const fresh = findings.filter((f) => !seenSet.has(`${f.target}|${f.needle}`));

  if (fresh.length && env.DISCORD_WEBHOOK_SECURITY) {
    await notify(env.DISCORD_WEBHOOK_SECURITY, fresh);
  }
  if (fresh.length) {
    const next = [...seenSet, ...fresh.map((f) => `${f.target}|${f.needle}`)];
    await env.TIKKE_SETTINGS.put(KV_STATE, JSON.stringify(next.slice(-200)));
  }
  return { ran: true, findings, scanned };
}

async function notify(webhook: string, findings: Finding[]): Promise<void> {
  const body = {
    embeds: [{
      title: "🚨 도용 표식 발견",
      description: "감시 대상에서 tikke 고유 표식이 확인됨. 증거 보존 후 대응 검토.",
      color: 0xff0050,
      fields: findings.slice(0, 8).map((f) => ({
        name: f.needle,
        value: `\`${f.asset.slice(-70)}\`\n\`\`\`${f.excerpt.replace(/`/g, "'").slice(0, 180)}\`\`\``,
        inline: false,
      })),
      timestamp: new Date().toISOString(),
    }],
  };
  try {
    await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
  } catch { /* 알림 실패가 cron을 죽이지 않게 */ }
}
