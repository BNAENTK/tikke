// 앱 기능 원격 스위치 조회/변경 — 권한은 워커가 Supabase admin 화이트리스트로 판정한다
import { net } from "electron";
import { getSupabaseClient } from "./supabase";

const WORKER_BASE = "https://api.tikke.kr";

export interface FeatureFlags { tiktokGate: boolean }

export async function getFlags(): Promise<FeatureFlags> {
  try {
    const res = await net.fetch(`${WORKER_BASE}/flags`);
    if (!res.ok) return { tiktokGate: true };
    const j = (await res.json()) as Partial<FeatureFlags>;
    return { tiktokGate: j.tiktokGate !== false };
  } catch {
    // 조회 실패는 "원래 동작 유지" — 서버 장애가 기능을 임의로 바꾸면 안 된다
    return { tiktokGate: true };
  }
}

export async function setFlag(key: keyof FeatureFlags, on: boolean): Promise<{ ok: boolean; error?: string }> {
  try {
    const { data } = await getSupabaseClient().auth.getSession();
    const token = data.session?.access_token;
    if (!token) return { ok: false, error: "로그인이 필요합니다" };
    const res = await net.fetch(`${WORKER_BASE}/flags`, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ key, on }),
    });
    if (res.status === 403) return { ok: false, error: "권한 없음(관리자 전용)" };
    if (!res.ok) return { ok: false, error: `실패: HTTP ${res.status}` };
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}
