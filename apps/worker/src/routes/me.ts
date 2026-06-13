import { jsonResponse, errorResponse } from "../lib/cors";
import { requireAuth, stripBom, type Env } from "../lib/auth";
import { sendDiscordAlert } from "../lib/discord";

export async function handleMe(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const auth = await requireAuth(request, env);
  if (auth instanceof Response) return auth;

  // Fetch profile from Supabase
  try {
    const res = await fetch(`${stripBom(env.SUPABASE_URL ?? "")}/rest/v1/profiles?id=eq.${auth.id}&select=*`, {
      headers: {
        apikey: stripBom(env.SUPABASE_ANON_KEY ?? ""),
        Authorization: request.headers.get("Authorization") ?? "",
      },
    });
    if (!res.ok) return errorResponse("Failed to fetch profile", 502);
    const rows = await res.json<unknown[]>();
    const profile = (rows[0] as Record<string, unknown>) ?? { id: auth.id, email: auth.email };

    if (env.DISCORD_WEBHOOK && env.TIKKE_SETTINGS) {
      const alertKey = `user_connected:${auth.id}`;
      const cf = request.cf as Record<string, unknown> | undefined;
      const webhook = env.DISCORD_WEBHOOK;
      const name = String(profile.full_name ?? profile.username ?? profile.display_name ?? "");
      ctx.waitUntil((async () => {
        const alreadyAlerted = await env.TIKKE_SETTINGS.get(alertKey);
        if (!alreadyAlerted) {
          await env.TIKKE_SETTINGS.put(alertKey, "1", { expirationTtl: 3600 });
          await sendDiscordAlert(webhook, {
            type: "USER_CONNECTED",
            email: auth.email ?? String(profile.email ?? ""),
            name: name || undefined,
            userId: auth.id,
            role: auth.role,
            ip: request.headers.get("CF-Connecting-IP") ?? "?",
            country: String(cf?.country ?? "?"),
          });
        }
      })());
    }

    return jsonResponse({ user: auth, profile });
  } catch {
    return jsonResponse({ user: auth, profile: null });
  }
}
