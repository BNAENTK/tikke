// Google Cloud TTS 프록시 엔드포인트 — GOOGLE_TTS_API_KEY Worker Secret 사용
import type { Env } from "../lib/auth";

const AUDIO_HEADERS = {
  "Content-Type": "audio/mpeg",
  "Access-Control-Allow-Origin": "*",
  "Cache-Control": "no-store",
};

export async function handleGoogleTTS(request: Request, env: Env): Promise<Response> {
  const apiKey = (env as unknown as Record<string, string>)["GOOGLE_TTS_API_KEY"];
  if (!apiKey) {
    return new Response(JSON.stringify({ error: "GOOGLE_TTS_API_KEY not configured" }), {
      status: 503,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }

  const url = new URL(request.url);
  const text = url.searchParams.get("text") ?? "";
  const voice = url.searchParams.get("voice") ?? "ko-KR-Neural2-A";
  const lang = url.searchParams.get("lang") ?? "ko-KR";

  if (!text.trim()) {
    return new Response(JSON.stringify({ error: "text is required" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }

  if (text.length > 1000) {
    return new Response(JSON.stringify({ error: "text too long (max 1000 chars)" }), {
      status: 400,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }

  const body = {
    input: { text },
    voice: { languageCode: lang, name: voice },
    audioConfig: { audioEncoding: "MP3", speakingRate: 1.0, pitch: 0 },
  };

  try {
    const res = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${apiKey}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      },
    );

    if (!res.ok) {
      const err = await res.text();
      return new Response(JSON.stringify({ error: `Google TTS API 오류: ${err}` }), {
        status: res.status,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      });
    }

    const data = await res.json<{ audioContent?: string }>();
    if (!data.audioContent) {
      return new Response(JSON.stringify({ error: "Google TTS 응답에 오디오 없음" }), {
        status: 502,
        headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
      });
    }

    const binary = Uint8Array.from(atob(data.audioContent), (c) => c.charCodeAt(0));
    return new Response(binary, { headers: AUDIO_HEADERS });
  } catch (e) {
    return new Response(JSON.stringify({ error: String(e) }), {
      status: 500,
      headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
    });
  }
}
