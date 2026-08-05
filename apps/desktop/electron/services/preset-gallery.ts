// 오버레이 디자인 갤러리 — 사용자가 만든 디자인을 공유하고 가져다 쓴다
//
// 워커를 거치지 않고 Supabase 와 직접 통신한다. 권한은 전부 RLS 와 SECURITY DEFINER
// 함수가 강제하므로(읽기는 공개, 쓰기는 본인 것만, 관리자 함수는 JWT 이메일 검사)
// 중간에 서버를 하나 더 두면 표면만 늘고 얻는 게 없다.
//
// 저장하는 것은 설정 원본이 아니라 **공유 코드 문자열**이다. 공유 코드는 허용 목록으로
// 만들어져 API 키·룸 키가 구조적으로 들어갈 수 없다(overlayShareCode.ts).
import { getSupabaseClient, isSupabaseConfigured } from "./supabase";

export interface GalleryPreset {
  id: string;
  kind: string;
  name: string;
  description: string | null;
  share_code: string;
  author_id: string;
  author_name: string | null;
  uses: number;
  reports: number;
  hidden: boolean;
  created_at: string;
}

export type GallerySort = "popular" | "recent";

const TABLE = "overlay_presets";
const PAGE_SIZE = 24;

function client() {
  if (!isSupabaseConfigured()) throw new Error("Supabase 미설정");
  return getSupabaseClient();
}

/** 갤러리 목록. 숨김 처리된 것은 RLS 가 걸러 준다. */
export async function listPresets(
  kind: string, sort: GallerySort = "popular", page = 0,
): Promise<{ presets?: GalleryPreset[]; error?: string }> {
  try {
    const from = page * PAGE_SIZE;
    let q = client().from(TABLE).select("*").eq("kind", kind);
    q = sort === "recent"
      ? q.order("created_at", { ascending: false })
      : q.order("uses", { ascending: false }).order("created_at", { ascending: false });
    const { data, error } = await q.range(from, from + PAGE_SIZE - 1);
    if (error) return { error: error.message };
    return { presets: (data ?? []) as GalleryPreset[] };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** 내가 올린 것 — 숨겨진 것도 보여야 하므로 author_id 로 직접 건다. */
export async function listMine(userId: string): Promise<{ presets?: GalleryPreset[]; error?: string }> {
  try {
    const { data, error } = await client().from(TABLE).select("*")
      .eq("author_id", userId).order("created_at", { ascending: false });
    if (error) return { error: error.message };
    return { presets: (data ?? []) as GalleryPreset[] };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function uploadPreset(input: {
  kind: string; name: string; description?: string; shareCode: string;
  authorId: string; authorName?: string;
}): Promise<{ ok?: boolean; id?: string; error?: string }> {
  const name = input.name.trim();
  if (!name) return { error: "이름을 입력하세요." };
  if (name.length > 40) return { error: "이름은 40자까지입니다." };
  if ((input.description ?? "").length > 200) return { error: "설명은 200자까지입니다." };
  if (!/^TIKKE-\d+-[A-Za-z0-9_-]+$/.test(input.shareCode)) return { error: "공유 코드 형식이 아닙니다." };
  try {
    const { data, error } = await client().from(TABLE).insert({
      kind: input.kind, name, description: input.description?.trim() || null,
      share_code: input.shareCode, author_id: input.authorId,
      author_name: input.authorName?.trim()?.slice(0, 40) || null,
    }).select("id").single();
    if (error) {
      // 한도 초과·중복 이름은 DB 트리거/제약이 막는다 — 문구를 그대로 전달한다
      if (error.message.includes("overlay_presets_author_name_uniq")) {
        return { error: "같은 이름의 디자인이 이미 있습니다." };
      }
      return { error: error.message };
    }
    return { ok: true, id: (data as { id: string }).id };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * 본인이 올린 디자인 삭제.
 *
 * RLS 가 `author_id = auth.uid()` 로 막아 주는데, **조건에 안 맞으면 0행이 지워지고 에러는 안 난다.**
 * 예전 코드는 그걸 그대로 `{ok:true}` 로 돌려줘서 화면엔 "삭제했습니다"가 뜨고 목록엔 그대로
 * 남았다(K 신고: 삭제가 안 된다). 실제로 지워졌는지 반환 행으로 확인한다.
 *
 * 0행일 때 원인은 둘 중 하나다 — 로그인 세션이 안 붙었거나(auth.uid() = null),
 * 남의 디자인이거나. 둘을 구분해서 알려 줘야 사용자가 다음 행동을 정한다.
 */
export async function deletePreset(id: string): Promise<{ ok?: boolean; error?: string }> {
  try {
    const sb = client();
    const { data: auth } = await sb.auth.getUser();
    const uid = auth?.user?.id;
    if (!uid) return { error: "로그인이 필요합니다. 로그아웃 후 다시 로그인해 주세요." };

    // author_id 를 조건에 명시한다 — RLS 와 이중이지만, 여기서 걸러지면 아래 0행 판정이
    // "남의 것"이라는 뜻이 되어 원인을 특정할 수 있다.
    const { data, error } = await sb.from(TABLE)
      .delete().eq("id", id).eq("author_id", uid).select("id");
    if (error) return { error: error.message };
    if (!data || data.length === 0) {
      return { error: "삭제하지 못했습니다 — 본인이 올린 디자인만 지울 수 있습니다." };
    }
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** 사용 수 +1. 인기순 정렬의 근거라 적용할 때만 부른다. */
export async function markUsed(id: string): Promise<void> {
  try { await client().rpc("preset_use", { p_id: id }); } catch { /* 집계 실패는 무시 */ }
}

export async function reportPreset(id: string): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { error } = await client().rpc("preset_report", { p_id: id });
    if (error) return { error: error.message };
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

// ── 관리자 ────────────────────────────────────────────────────────────────
// 권한 검사는 DB 함수가 JWT 이메일로 한다. 앱에서 등급을 숨기는 것은 UI 편의일 뿐이다.

export async function adminQueue(): Promise<{ presets?: GalleryPreset[]; error?: string }> {
  try {
    const { data, error } = await client().rpc("preset_admin_queue");
    if (error) return { error: error.message };
    return { presets: (data ?? []) as GalleryPreset[] };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

/** 확인 완료 — 공개 복귀 + 신고 초기화 + 이후 자동 숨김 면제 */
export async function adminClear(id: string): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { error } = await client().rpc("preset_admin_clear", { p_id: id });
    if (error) return { error: error.message };
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}

export async function adminHide(id: string): Promise<{ ok?: boolean; error?: string }> {
  try {
    const { error } = await client().rpc("preset_admin_hide", { p_id: id });
    if (error) return { error: error.message };
    return { ok: true };
  } catch (e) {
    return { error: e instanceof Error ? e.message : String(e) };
  }
}
