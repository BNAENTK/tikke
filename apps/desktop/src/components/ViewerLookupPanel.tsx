// 시청자 크로스 호스트 후원 조회 패널 — 어느 호스트 방에서 얼마 썼는지 (admin 전용)
import React, { useCallback, useEffect, useState } from "react";

interface ViewerSearchRow {
  unique_id: string;
  user_id: string | null;
  nickname: string | null;
  profile_pic_url: string | null;
  host_count: number;
  total_coin: number;
  last_seen: string | null;
}

interface ViewerSummary {
  unique_id: string;
  user_id: string | null;
  nickname: string | null;
  profile_pic_url: string | null;
  host_count: number;
  total_coin: number;
  total_gift_count: number;
  total_visit_count: number;
  first_seen: string | null;
  last_seen: string | null;
  last_gift_at: string | null;
  follower_count: number | null;
  region: string | null;
}

interface ViewerHostRow {
  broadcaster_id: string;
  host_nickname: string;
  total_coin: number;
  gift_count: number;
  visit_count: number;
  first_seen: string | null;
  last_seen: string | null;
  last_gift_at: string | null;
}

interface ViewerProfile {
  summary: ViewerSummary | null;
  hosts: ViewerHostRow[];
  daily: Array<{ gift_date: string; coin_sum: number; gift_count: number }>;
  gifts: Array<{ gift_id: number; gift_name: string | null; cnt: number; coin_sum: number }>;
  nicknames: Array<{ nickname: string; first_seen: string; last_seen: string }>;
}

type LookupApi = {
  isAdmin: () => Promise<{ admin: boolean }>;
  search: (query: string, limit?: number) => Promise<{ rows?: ViewerSearchRow[]; error?: string }>;
  profile: (uniqueId: string, opts?: { broadcasterId?: string; days?: number }) => Promise<{ profile?: ViewerProfile; error?: string }>;
};

function fmtNum(n: number): string {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000) return (n / 1000).toFixed(1) + "K";
  return String(n);
}

function fmtDay(s: string): string {
  return s.slice(5).replace("-", "/");
}

export function useViewerLookupApi(): LookupApi | undefined {
  return (window as unknown as { tikke?: { viewerLookup?: LookupApi } }).tikke?.viewerLookup;
}

// admin 화이트리스트 계정인지 — 아니면 진입점 자체를 숨긴다.
// 판정은 main 프로세스의 Supabase 세션에 의존한다. 세션 복원이 페이지 마운트보다 늦으면
// 첫 조회가 false로 떨어지므로, true가 될 때까지 짧게 재시도하고 창 포커스에도 다시 본다.
export function useIsLookupAdmin(): boolean {
  const api = useViewerLookupApi();
  const [admin, setAdmin] = useState(false);
  useEffect(() => {
    // 배포 빌드에서는 진입점 자체를 만들지 않는다 — dev(pnpm dev)에서만 노출
    if (!api || !import.meta.env.DEV) return;
    let dead = false;
    let tries = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const check = async (): Promise<void> => {
      try {
        const res = await api.isAdmin();
        if (dead) return;
        if (res.admin === true) {
          setAdmin(true);
          return;
        }
      } catch { /* 권한 조회 실패는 비관리자로 취급 */ }
      if (!dead && tries < 5) {
        tries += 1;
        timer = setTimeout(() => { void check(); }, 2000);
      }
    };

    void check();
    const onFocus = (): void => { tries = 0; void check(); };
    window.addEventListener("focus", onFocus);
    return () => {
      dead = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [api]);
  return admin;
}

export function ViewerLookupPanel({ uniqueId, onClose }: { uniqueId?: string; onClose: () => void }): React.ReactElement {
  const api = useViewerLookupApi();
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState<ViewerSearchRow[]>([]);
  const [searching, setSearching] = useState(false);
  const [target, setTarget] = useState<string | null>(uniqueId ?? null);
  const [profile, setProfile] = useState<ViewerProfile | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const loadProfile = useCallback(async (uid: string) => {
    if (!api) return;
    setLoading(true);
    setErr(null);
    try {
      const res = await api.profile(uid, { days: 30 });
      if (res.error) setErr(res.error);
      else setProfile(res.profile ?? null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [api]);

  useEffect(() => {
    if (target) void loadProfile(target);
  }, [target, loadProfile]);

  async function runSearch(): Promise<void> {
    if (!api || !query.trim()) return;
    // 1글자는 서버에서 trigram 인덱스를 못 써 6초씩 걸린다(2글자는 0.3초). 아예 막는다.
    if (query.trim().length < 2) {
      setErr("2글자 이상 입력해줘");
      return;
    }
    setSearching(true);
    setErr(null);
    try {
      const res = await api.search(query, 30);
      if (res.error) setErr(res.error);
      else setRows(res.rows ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSearching(false);
    }
  }

  const maxHostCoin = Math.max(1, ...(profile?.hosts ?? []).map((h) => h.total_coin));
  const maxDaily = Math.max(1, ...(profile?.daily ?? []).map((d) => d.coin_sum));

  return (
    <div
      onClick={onClose}
      style={{
        position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)",
        display: "flex", alignItems: "center", justifyContent: "center", zIndex: 120, padding: 24,
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          maxWidth: 680, width: "100%", maxHeight: "86vh", overflow: "auto",
          background: "var(--surface)", border: "1px solid var(--border)",
          borderRadius: 14, padding: 22, color: "var(--text)",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", marginBottom: 14 }}>
          <div style={{ flex: 1, fontSize: 17, fontWeight: 800 }}>🔎 시청자 후원 내역</div>
          <button
            onClick={onClose}
            style={{ background: "none", border: "none", color: "var(--text-muted)", fontSize: 24, cursor: "pointer", padding: 4 }}
          >×</button>
        </div>

        {!uniqueId && (
          <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter") void runSearch(); }}
              placeholder="닉네임 또는 @아이디로 검색"
              style={{ flex: 1, padding: 9, fontSize: 13, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)" }}
            />
            <button
              onClick={() => void runSearch()}
              disabled={searching}
              style={{ padding: "9px 16px", fontSize: 13, borderRadius: 6, background: "#FF0050", border: "1px solid #FF0050", color: "#fff", fontWeight: 700, cursor: searching ? "default" : "pointer", opacity: searching ? 0.6 : 1 }}
            >{searching ? "검색 중…" : "검색"}</button>
          </div>
        )}

        {err && (
          <div style={{ padding: 10, background: "#FF005022", border: "1px solid #FF0050", borderRadius: 6, fontSize: 12, marginBottom: 12 }}>{err}</div>
        )}

        {!target && rows.length > 0 && (
          <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 8 }}>
            {rows.map((r) => (
              <button
                key={r.unique_id}
                onClick={() => setTarget(r.unique_id)}
                style={{
                  display: "flex", alignItems: "center", gap: 10, textAlign: "left",
                  padding: 10, background: "var(--surface-2)", border: "1px solid var(--border)",
                  borderRadius: 8, color: "var(--text)", cursor: "pointer",
                }}
              >
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                    {r.nickname || r.unique_id}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)" }}>@{r.unique_id}</div>
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: 13, fontWeight: 800, color: "#FFD200" }}>{fmtNum(r.total_coin)}</div>
                  <div style={{ fontSize: 10, color: "var(--text-muted)" }}>호스트 {r.host_count}곳</div>
                </div>
              </button>
            ))}
          </div>
        )}

        {loading && <div style={{ fontSize: 13, color: "var(--text-muted)" }}>불러오는 중…</div>}

        {!loading && target && profile && (
          <div>
            {!uniqueId && (
              <button
                onClick={() => { setTarget(null); setProfile(null); }}
                style={{ marginBottom: 12, padding: "5px 10px", fontSize: 11, borderRadius: 6, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer" }}
              >← 검색 결과로</button>
            )}

            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 18, fontWeight: 800 }}>{profile.summary?.nickname || target}</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>@{target}</div>
            </div>

            <div style={{ display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 8, marginBottom: 16 }}>
              <div style={{ padding: 10, background: "var(--surface-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 17, fontWeight: 800, color: "#FFD200" }}>{fmtNum(profile.summary?.total_coin ?? 0)}</div>
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>💎 전체 후원</div>
              </div>
              <div style={{ padding: 10, background: "var(--surface-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 17, fontWeight: 800 }}>{profile.summary?.host_count ?? 0}</div>
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>🏠 후원한 방</div>
              </div>
              <div style={{ padding: 10, background: "var(--surface-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 17, fontWeight: 800 }}>{fmtNum(profile.summary?.total_gift_count ?? 0)}</div>
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>🎁 선물 횟수</div>
              </div>
              <div style={{ padding: 10, background: "var(--surface-2)", borderRadius: 8, textAlign: "center" }}>
                <div style={{ fontSize: 17, fontWeight: 800 }}>{fmtNum(profile.summary?.total_visit_count ?? 0)}</div>
                <div style={{ fontSize: 10, color: "var(--text-muted)" }}>👣 방문</div>
              </div>
            </div>

            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6, letterSpacing: "0.1em", textTransform: "uppercase" }}>호스트별 후원</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 6, marginBottom: 18 }}>
              {profile.hosts.length === 0 && <div style={{ fontSize: 12, color: "var(--text-muted)" }}>기록 없음</div>}
              {profile.hosts.map((h) => (
                <div key={h.broadcaster_id} style={{ padding: "8px 10px", background: "var(--surface-2)", borderRadius: 8 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 5 }}>
                    <div style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
                      {h.host_nickname}
                      <span style={{ fontSize: 10, color: "var(--text-muted)", fontWeight: 400, marginLeft: 6 }}>@{h.broadcaster_id}</span>
                    </div>
                    <div style={{ fontSize: 13, fontWeight: 800, color: "#FFD200" }}>{fmtNum(h.total_coin)}</div>
                  </div>
                  <div style={{ height: 5, background: "var(--surface)", borderRadius: 3, overflow: "hidden" }}>
                    <div style={{ width: `${Math.round((h.total_coin / maxHostCoin) * 100)}%`, height: "100%", background: "linear-gradient(90deg,#FF0050,#FFD200)" }} />
                  </div>
                  <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 4 }}>
                    선물 {h.gift_count}회 · 방문 {h.visit_count}회
                  </div>
                </div>
              ))}
            </div>

            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6, letterSpacing: "0.1em", textTransform: "uppercase" }}>최근 30일 일별 후원</div>
            {profile.daily.length === 0 ? (
              <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 18 }}>
                아직 수집 전 — 일별/선물별 데이터는 이 기능 배포 이후 방송분부터 쌓인다.
              </div>
            ) : (
              <div style={{ display: "flex", alignItems: "flex-end", gap: 3, height: 90, marginBottom: 18 }}>
                {profile.daily.map((d) => (
                  <div key={d.gift_date} title={`${d.gift_date} · ${d.coin_sum}`} style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", gap: 3 }}>
                    <div style={{ width: "100%", height: `${Math.max(3, Math.round((d.coin_sum / maxDaily) * 70))}px`, background: "linear-gradient(180deg,#FFD200,#FF0050)", borderRadius: 3 }} />
                    <div style={{ fontSize: 8, color: "var(--text-muted)" }}>{fmtDay(d.gift_date)}</div>
                  </div>
                ))}
              </div>
            )}

            {profile.gifts.length > 0 && (
              <>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6, letterSpacing: "0.1em", textTransform: "uppercase" }}>선물 TOP</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginBottom: 18 }}>
                  {profile.gifts.map((g) => (
                    <div key={g.gift_id} style={{ padding: "6px 10px", background: "var(--surface-2)", borderRadius: 8, fontSize: 12 }}>
                      {g.gift_name || `#${g.gift_id}`} <strong>{g.cnt}개</strong>
                      <span style={{ color: "#FFD200", marginLeft: 6 }}>{fmtNum(g.coin_sum)}</span>
                    </div>
                  ))}
                </div>
              </>
            )}

            {profile.nicknames.length > 0 && (
              <>
                <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6, letterSpacing: "0.1em", textTransform: "uppercase" }}>닉네임 이력</div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {profile.nicknames.map((n) => (
                    <span key={n.nickname} style={{ padding: "4px 9px", background: "var(--surface-2)", borderRadius: 10, fontSize: 11 }}>{n.nickname}</span>
                  ))}
                </div>
              </>
            )}
          </div>
        )}

        {!loading && target && !profile && !err && (
          <div style={{ fontSize: 12, color: "var(--text-muted)" }}>이 시청자의 후원 기록이 없다.</div>
        )}
      </div>
    </div>
  );
}
