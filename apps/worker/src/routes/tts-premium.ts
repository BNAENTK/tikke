// 무료 프리미엄 TTS 프록시 — Naver CLOVA / Typecast. requireAuth + 일일 쿼터 후 외부 API 중계
import type { Env } from "../lib/auth";
import { requireAuth } from "../lib/auth";
import { checkQuota, commitQuota } from "../lib/tts-quota";

const CORS = { "Access-Control-Allow-Origin": "*" };
const JSON_CORS = { "Content-Type": "application/json", ...CORS };

const MAX_TEXT = 300;

function err(message: string, status: number, extra?: Record<string, unknown>): Response {
  return new Response(JSON.stringify({ error: message, ...extra }), { status, headers: JSON_CORS });
}

function audio(buf: ArrayBuffer): Response {
  return new Response(buf, {
    headers: { "Content-Type": "audio/mpeg", "Cache-Control": "no-store", ...CORS },
  });
}

// 공통: 인증 + 텍스트 검증 + 쿼터 확인. 통과 시 { user, text } 반환, 실패 시 Response.
async function preflight(
  request: Request,
  env: Env,
): Promise<{ userId: string; text: string; voice: string } | Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  const url = new URL(request.url);
  const text = (url.searchParams.get("text") ?? "").trim();
  const voice = (url.searchParams.get("voice") ?? "").trim();

  if (!text) return err("text is required", 400);
  if (text.length > MAX_TEXT) return err(`text too long (max ${MAX_TEXT} chars)`, 400);

  const quota = await checkQuota(env, auth.id, text.length);
  if (!quota.ok) {
    const message =
      quota.reason === "global_monthly"
        ? "이번 달 무료 체험 한도가 마감되었습니다."
        : "오늘 무료 체험 한도를 모두 사용했습니다.";
    return err(message, 429, {
      reason: quota.reason,
      userRemaining: quota.userRemaining,
      globalRemaining: quota.globalRemaining,
    });
  }

  return { userId: auth.id, text, voice };
}

// Naver CLOVA Voice (Premium) — speaker는 voice 파라미터(기본 nminseo)
export async function handleClovaTTS(request: Request, env: Env): Promise<Response> {
  if (!env.CLOVA_CLIENT_ID || !env.CLOVA_CLIENT_SECRET) {
    return err("CLOVA not configured", 503);
  }

  const pre = await preflight(request, env);
  if (pre instanceof Response) return pre;

  const speaker = pre.voice || "nminseo";
  const body = new URLSearchParams({
    speaker,
    text: pre.text,
    volume: "0",
    speed: "0",
    pitch: "0",
    format: "mp3",
  });

  const res = await fetch("https://naveropenapi.apigw.ntruss.com/tts-premium/v1/tts", {
    method: "POST",
    headers: {
      "X-NCP-APIGW-API-KEY-ID": env.CLOVA_CLIENT_ID,
      "X-NCP-APIGW-API-KEY": env.CLOVA_CLIENT_SECRET,
      "Content-Type": "application/x-www-form-urlencoded",
    },
    body: body.toString(),
  });

  if (!res.ok) {
    const detail = await res.text();
    return err("CLOVA TTS failed", 502, { status: res.status, detail: detail.slice(0, 200) });
  }

  await commitQuota(env, pre.userId, pre.text.length);
  return audio(await res.arrayBuffer());
}

// Typecast — voice_id는 voice 파라미터(필수)
export async function handleTypecastTTS(request: Request, env: Env): Promise<Response> {
  if (!env.TYPECAST_API_KEY) {
    return err("Typecast not configured", 503);
  }

  const pre = await preflight(request, env);
  if (pre instanceof Response) return pre;

  if (!pre.voice) return err("voice (voice_id) is required", 400);

  const payload = {
    model: "ssfm-v30",
    text: pre.text,
    voice_id: pre.voice,
    output: { volume: 100, audio_pitch: 0, audio_tempo: 1, audio_format: "mp3" },
  };

  const res = await fetch("https://api.typecast.ai/v1/text-to-speech", {
    method: "POST",
    headers: { "X-API-KEY": env.TYPECAST_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });

  if (!res.ok) {
    const detail = await res.text();
    return err("Typecast TTS failed", 502, { status: res.status, detail: detail.slice(0, 200) });
  }

  await commitQuota(env, pre.userId, pre.text.length);
  return audio(await res.arrayBuffer());
}

// Typecast 한국어 voice 목록 — desktop이 보이스 선택지 채울 때 호출. 응답 캐시(1h).
interface TypecastVoice {
  voice_id: string;
  voice_name?: string;
  name?: string;
  model?: string;
  emotions?: string[];
  language?: string;
  languages?: string[];
}

function isKorean(v: TypecastVoice): boolean {
  const langs = [v.language, ...(v.languages ?? [])].filter(Boolean).map((s) => String(s).toLowerCase());
  return langs.some((l) => l === "ko" || l === "kr" || l.startsWith("korea"));
}

export async function handleTypecastVoices(request: Request, env: Env): Promise<Response> {
  if (!env.TYPECAST_API_KEY) return err("Typecast not configured", 503);

  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  const cacheKey = "tts_typecast_voices_ko";
  const cached = await env.TIKKE_SETTINGS.get(cacheKey);
  if (cached) {
    return new Response(cached, { headers: JSON_CORS });
  }

  const res = await fetch("https://api.typecast.ai/v2/voices", {
    headers: { "X-API-KEY": env.TYPECAST_API_KEY },
  });
  if (!res.ok) {
    const detail = await res.text();
    return err("Typecast voices fetch failed", 502, { status: res.status, detail: detail.slice(0, 200) });
  }

  const raw = await res.json<TypecastVoice[] | { voices?: TypecastVoice[] }>();
  const list = Array.isArray(raw) ? raw : (raw.voices ?? []);
  const korean = list.filter(isKorean).map((v) => ({
    voice_id: v.voice_id,
    name: v.voice_name ?? v.name ?? v.voice_id,
    emotions: v.emotions ?? [],
  }));

  const payload = JSON.stringify({ voices: korean });
  await env.TIKKE_SETTINGS.put(cacheKey, payload, { expirationTtl: 60 * 60 });
  return new Response(payload, { headers: JSON_CORS });
}
