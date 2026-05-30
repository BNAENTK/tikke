import { jsonResponse, errorResponse } from "../lib/cors";
import { requireAuth, type Env } from "../lib/auth";
import { sendDiscordAlert } from "../lib/discord";

function settingsKey(userId: string): string {
  return `settings:${userId}`;
}

export async function handleSettings(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  const key = settingsKey(auth.id);

  if (request.method === "GET") {
    if (env.DISCORD_WEBHOOK && env.TIKKE_SETTINGS) {
      const alertKey = `user_connected:${auth.id}`;
      const cf = request.cf as Record<string, unknown> | undefined;
      const webhook = env.DISCORD_WEBHOOK;
      ctx.waitUntil((async () => {
        const alreadyAlerted = await env.TIKKE_SETTINGS.get(alertKey);
        if (!alreadyAlerted) {
          await env.TIKKE_SETTINGS.put(alertKey, "1", { expirationTtl: 3600 });
          await sendDiscordAlert(webhook, {
            type: "USER_CONNECTED",
            email: auth.email ?? "",
            userId: auth.id,
            role: auth.role,
            ip: request.headers.get("CF-Connecting-IP") ?? "?",
            country: String(cf?.country ?? "?"),
          });
        }
      })());
    }
    const raw = await env.TIKKE_SETTINGS.get(key, "json");
    return jsonResponse({ settings: raw ?? {} });
  }

  if (request.method === "PUT") {
    let body: Record<string, unknown>;
    try {
      body = await request.json<Record<string, unknown>>();
    } catch {
      return errorResponse("Invalid JSON body");
    }
    if (typeof body !== "object" || Array.isArray(body)) {
      return errorResponse("Settings must be a JSON object");
    }

    // Merge with existing settings
    const existing = (await env.TIKKE_SETTINGS.get(key, "json") ?? {}) as Record<string, unknown>;
    const merged = { ...existing, ...body, updatedAt: new Date().toISOString() };
    await env.TIKKE_SETTINGS.put(key, JSON.stringify(merged));
    return jsonResponse({ settings: merged });
  }

  return errorResponse("Method Not Allowed", 405);
}
