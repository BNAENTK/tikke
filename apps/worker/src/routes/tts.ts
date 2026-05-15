// TikTok TTS 프록시 엔드포인트 — 서버 사이드 sessionid 사용
import type { Env } from "../lib/auth";

const TIKTOK_TTS_ENDPOINTS = [
  "https://api16-normal-v6.tiktokv.com",
  "https://api19-core-c-useast1a.tiktokv.com",
];

const TIKTOK_UA =
  "com.zhiliaoapp.musically/2022600030 (Linux; U; Android 7.1.2; es_ES; SM-G988N; Build/NRD90M;tt-ok/3.12.13.1)";

const SINGING_VOICES = [
  "en_female_f08_salut_damour",
  "en_male_m03_lobby",
  "en_female_f08_warmy_breeze",
  "en_male_m03_sunshine_soon",
];

function resolveVoice(voice: string): string {
  if (voice === "en_random_singing") {
    return SINGING_VOICES[Math.floor(Math.random() * SINGING_VOICES.length)];
  }
  return voice;
}

export async function handleTTS(request: Request, env: Env): Promise<Response> {
  const sessionId = (env as unknown as Record<string, string>)["TIKTOK_SESSION_ID"];
  if (!sessionId) {
    return new Response(JSON.stringify({ error: "TTS proxy not configured (TIKTOK_SESSION_ID missing)" }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }

  const url = new URL(request.url);
  const voice = resolveVoice(url.searchParams.get("voice") ?? "kr_002");
  const text = url.searchParams.get("text") ?? "";

  if (!text.trim()) {
    return new Response(JSON.stringify({ error: "text is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }

  if (text.length > 300) {
    return new Response(JSON.stringify({ error: "text too long (max 300 chars)" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }

  const encoded = encodeURIComponent(text);
  const path = `/media/api/text/speech/invoke/?text_speaker=${voice}&req_text=${encoded}&speaker_map_type=0&aid=1233`;
  const headers = {
    "User-Agent": TIKTOK_UA,
    "Cookie": `sessionid=${sessionId}`,
  };

  for (const base of TIKTOK_TTS_ENDPOINTS) {
    try {
      const res = await fetch(base + path, { method: "POST", headers });
      if (!res.ok) continue;

      interface TikTokTTSResponse { status_code?: number; message?: string; data?: { v_str?: string } }
      const json = await res.json<TikTokTTSResponse>();

      if (json.status_code !== 0 || !json.data?.v_str) {
        return new Response(
          JSON.stringify({ error: json.message ?? "TikTok TTS failed", code: json.status_code }),
          { status: 502, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" } },
        );
      }

      // base64 → MP3 바이너리 반환
      const binary = Uint8Array.from(atob(json.data.v_str), (c) => c.charCodeAt(0));
      return new Response(binary, {
        headers: {
          "Content-Type": "audio/mpeg",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "no-store",
        },
      });
    } catch {
      // 다음 엔드포인트 시도
    }
  }

  return new Response(JSON.stringify({ error: "All TikTok TTS endpoints failed" }), {
    status: 502,
    headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
}
