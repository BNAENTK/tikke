// 시청자 CRM — 누적 후원/방문 카드. 메모/태그 편집. red-carpet 오버레이 연동
import React, { useCallback, useEffect, useMemo, useState } from "react";
import { ViewerLookupPanel, useIsLookupAdmin } from "../components/ViewerLookupPanel";

type Tier = "new" | "regular" | "vip" | "legend";

interface CrmCard {
  unique_id: string;
  user_id?: string;
  nickname?: string;
  profile_pic_url?: string;
  total_diamond: number;
  visit_count: number;
  gift_count: number;
  first_seen: string;
  last_seen: string;
  last_gift_at?: string;
  notes?: string;
  tags: string[];
  tier: Tier;
  sec_uid?: string;
  follower_count?: number;
  following_count?: number;
  is_verified?: boolean;
  signature?: string;
  region?: string;
  last_profile_fetch?: string;
}

type TikkeWindow = {
  tikke?: {
    crm?: {
      list: (opts: { orderBy?: "total_diamond" | "visit_count" | "last_seen" | "follower_count"; limit?: number; tier?: Tier; search?: string }) =>
        Promise<{ cards?: CrmCard[]; error?: string }>;
      get: (uniqueId: string) => Promise<{ card?: CrmCard | null; error?: string }>;
      update: (uniqueId: string, patch: { notes?: string; tags?: string[] }) => Promise<{ card?: CrmCard | null; error?: string }>;
      recomputeTiers?: () => Promise<{ updated?: number; total?: number; error?: string }>;
    };
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
  };
};

// 등급 기준 설정 키 — 다이아/방문 둘 중 하나만 충족해도 승급, 0=조건 미사용
const TIER_CFG_FIELDS = [
  { tier: "regular" as const, diamondKey: "crmTierRegularDiamonds", visitKey: "crmTierRegularVisits" },
  { tier: "vip" as const,     diamondKey: "crmTierVipDiamonds",     visitKey: "crmTierVipVisits" },
  { tier: "legend" as const,  diamondKey: "crmTierLegendDiamonds",  visitKey: "crmTierLegendVisits" },
];

const TIER_META: Record<Tier, { label: string; color: string; icon: string }> = {
  new:     { label: "신규",    color: "#94A3B8", icon: "🆕" },
  regular: { label: "단골",    color: "#C0C0D2", icon: "⭐" },
  vip:     { label: "VIP",     color: "#FFD700", icon: "👑" },
  legend:  { label: "레전드",  color: "#FF0050", icon: "💎" },
};

const ORDER_OPTIONS: Array<{ value: "total_diamond" | "visit_count" | "last_seen" | "follower_count"; label: string }> = [
  { value: "total_diamond",  label: "💎 누적 다이아 순" },
  { value: "visit_count",    label: "👣 방문 횟수 순" },
  { value: "last_seen",      label: "🕒 최근 방문 순" },
  { value: "follower_count", label: "👥 팔로워 순" },
];

function fmtNum(n: number): string {
  if (n >= 1000000) return (n / 1000000).toFixed(1) + "M";
  if (n >= 1000)    return (n / 1000).toFixed(1) + "K";
  return String(n);
}

function fmtDate(s?: string): string {
  if (!s) return "—";
  try {
    const d = new Date(s);
    const now = Date.now();
    const diff = now - d.getTime();
    if (diff < 60_000) return "방금";
    if (diff < 3600_000) return `${Math.floor(diff / 60_000)}분 전`;
    if (diff < 86400_000) return `${Math.floor(diff / 3600_000)}시간 전`;
    if (diff < 30 * 86400_000) return `${Math.floor(diff / 86400_000)}일 전`;
    return d.toLocaleDateString("ko-KR", { year: "2-digit", month: "2-digit", day: "2-digit" });
  } catch {
    return s;
  }
}

export function ViewerCRM(): React.ReactElement {
  const [cards, setCards] = useState<CrmCard[]>([]);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [orderBy, setOrderBy] = useState<"total_diamond" | "visit_count" | "last_seen" | "follower_count">("total_diamond");
  const [tierFilter, setTierFilter] = useState<Tier | "all">("all");
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<CrmCard | null>(null);
  const [editNotes, setEditNotes] = useState("");
  const [editTagsText, setEditTagsText] = useState("");
  const [saving, setSaving] = useState(false);
  const [cfgOpen, setCfgOpen] = useState(false);
  const [cfgValues, setCfgValues] = useState<Record<string, string>>({});
  const [cfgSaving, setCfgSaving] = useState(false);
  const [cfgMsg, setCfgMsg] = useState<string | null>(null);
  // "" = 검색부터, "@id" = 그 시청자 프로필 바로, null = 닫힘
  const [lookupTarget, setLookupTarget] = useState<string | null>(null);
  const isLookupAdmin = useIsLookupAdmin();

  const api = (window as unknown as TikkeWindow).tikke?.crm;
  const settingsApi = (window as unknown as TikkeWindow).tikke?.settings;

  const load = useCallback(async () => {
    if (!api) { setErr("CRM API가 없습니다 — 앱 재시작 필요"); return; }
    setLoading(true);
    setErr(null);
    try {
      const res = await api.list({
        orderBy,
        limit: 200,
        tier: tierFilter === "all" ? undefined : tierFilter,
        search: search.trim() || undefined,
      });
      if (res.error) {
        setErr(res.error);
        setCards([]);
      } else {
        setCards(res.cards ?? []);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, [api, orderBy, tierFilter, search]);

  useEffect(() => { void load(); }, [load]);

  const tierCounts = useMemo(() => {
    const acc: Record<string, number> = { all: cards.length, new: 0, regular: 0, vip: 0, legend: 0 };
    for (const c of cards) acc[c.tier] = (acc[c.tier] ?? 0) + 1;
    return acc;
  }, [cards]);

  function openCard(c: CrmCard): void {
    setSelected(c);
    setEditNotes(c.notes ?? "");
    setEditTagsText((c.tags ?? []).join(", "));
  }

  async function openTierConfig(): Promise<void> {
    if (!settingsApi) { setErr("설정 API가 없습니다 — 앱 재시작 필요"); return; }
    const vals: Record<string, string> = {};
    for (const f of TIER_CFG_FIELDS) {
      const d = await settingsApi.get(f.diamondKey).catch(() => null);
      const v = await settingsApi.get(f.visitKey).catch(() => null);
      vals[f.diamondKey] = String(typeof d === "number" ? d : 0);
      vals[f.visitKey] = String(typeof v === "number" ? v : 0);
    }
    setCfgValues(vals);
    setCfgMsg(null);
    setCfgOpen(true);
  }

  async function saveTierConfig(): Promise<void> {
    if (!settingsApi) return;
    setCfgSaving(true);
    setCfgMsg(null);
    try {
      for (const f of TIER_CFG_FIELDS) {
        for (const key of [f.diamondKey, f.visitKey]) {
          const n = Math.max(0, Math.floor(Number(cfgValues[key]) || 0));
          await settingsApi.set(key, n);
        }
      }
      // 기존 카드 전체 재계산 — 새 기준 즉시 반영
      const res = await api?.recomputeTiers?.();
      if (res?.error) {
        setCfgMsg(`저장됨. 재계산 실패: ${res.error}`);
      } else {
        setCfgMsg(`저장 완료 — ${res?.total ?? 0}명 중 ${res?.updated ?? 0}명 등급 변경`);
        await load();
      }
    } catch (e) {
      setCfgMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setCfgSaving(false);
    }
  }

  async function saveCard(): Promise<void> {
    if (!selected || !api) return;
    setSaving(true);
    try {
      const tags = editTagsText.split(",").map((t) => t.trim()).filter(Boolean).slice(0, 10);
      const res = await api.update(selected.unique_id, { notes: editNotes, tags });
      if (res.error) {
        setErr(res.error);
      } else if (res.card) {
        // 로컬 리스트 반영
        setCards((prev) => prev.map((c) => c.unique_id === res.card!.unique_id ? res.card! : c));
        setSelected(res.card);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ flex: 1, overflowY: "auto" }}>
    <div style={{ padding: 24, color: "var(--text)", maxWidth: 1400, margin: "0 auto" }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 4 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800 }}>🎬 단골 카드 (CRM)</h2>
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{cards.length}명</span>
      </div>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 16 }}>
        시청자별 누적 후원/방문 횟수 자동 추적. 단골 입장 시 레드카펫 오버레이가 자동으로 표시됩니다.
      </p>

      {/* 컨트롤 바 */}
      <div style={{ display: "flex", gap: 8, marginBottom: 12, flexWrap: "wrap", alignItems: "center" }}>
        <select
          value={orderBy}
          onChange={(e) => setOrderBy(e.target.value as typeof orderBy)}
          style={{ padding: "6px 10px", fontSize: 13, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)" }}
        >
          {ORDER_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </select>

        <input
          type="text"
          placeholder="🔍 닉네임/ID 검색"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void load(); }}
          style={{ padding: "6px 12px", fontSize: 13, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", minWidth: 220 }}
        />

        <button
          onClick={() => void load()}
          style={{ padding: "6px 14px", fontSize: 12, borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}
        >
          ↻ 새로고침
        </button>

        <button
          onClick={() => void openTierConfig()}
          style={{ padding: "6px 14px", fontSize: 12, borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}
        >
          ⚙️ 등급 기준
        </button>

        {isLookupAdmin && (
          <button
            onClick={() => setLookupTarget("")}
            style={{ padding: "6px 14px", fontSize: 12, borderRadius: 6, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}
          >
            🔎 시청자 후원 조회
          </button>
        )}

        <div style={{ flex: 1 }} />

        {/* tier 필터 칩 */}
        <div style={{ display: "flex", gap: 4 }}>
          {(["all", "legend", "vip", "regular", "new"] as const).map((t) => {
            const isActive = tierFilter === t;
            const meta = t === "all" ? { label: "전체", color: "#A78BFA", icon: "📋" } : TIER_META[t as Tier];
            return (
              <button
                key={t}
                onClick={() => setTierFilter(t as Tier | "all")}
                style={{
                  padding: "4px 10px", fontSize: 11, borderRadius: 14, cursor: "pointer",
                  background: isActive ? `${meta.color}22` : "var(--surface)",
                  border: `1px solid ${isActive ? meta.color : "var(--border)"}`,
                  color: isActive ? meta.color : "var(--text-muted)",
                  fontWeight: 600,
                }}
              >
                {meta.icon} {meta.label} ({tierCounts[t] ?? 0})
              </button>
            );
          })}
        </div>
      </div>

      {err && (
        <div style={{ padding: "8px 14px", marginBottom: 12, background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)", borderRadius: 6, fontSize: 12, color: "#FF0050" }}>
          ⚠ {err}
        </div>
      )}

      {loading && cards.length === 0 ? (
        <div style={{ padding: 36, fontSize: 13, color: "var(--text-muted)", textAlign: "center" }}>로딩 중…</div>
      ) : cards.length === 0 ? (
        <div style={{ padding: 36, fontSize: 13, color: "var(--text-muted)", textAlign: "center", background: "var(--surface)", borderRadius: 8, border: "1px solid var(--border)" }}>
          아직 수집된 시청자가 없습니다. 라이브를 연결하면 입장/선물 이벤트가 자동으로 누적됩니다.
        </div>
      ) : (
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(280px, 1fr))", gap: 10 }}>
          {cards.map((c) => {
            const meta = TIER_META[c.tier] ?? TIER_META.new;
            return (
              <button
                key={c.unique_id}
                onClick={() => openCard(c)}
                style={{
                  textAlign: "left",
                  padding: 12,
                  background: "var(--surface)",
                  border: `1px solid ${meta.color}55`,
                  borderRadius: 10,
                  display: "flex",
                  gap: 12,
                  alignItems: "center",
                  cursor: "pointer",
                  color: "var(--text)",
                  transition: "transform 0.1s, box-shadow 0.2s",
                  boxShadow: c.tier === "legend" ? `0 0 20px ${meta.color}33` : "none",
                }}
                onMouseEnter={(e) => { (e.currentTarget as HTMLElement).style.transform = "translateY(-1px)"; }}
                onMouseLeave={(e) => { (e.currentTarget as HTMLElement).style.transform = "translateY(0)"; }}
              >
                <div style={{
                  position: "relative",
                  width: 48, height: 48, borderRadius: "50%", flexShrink: 0,
                  background: `linear-gradient(135deg, ${meta.color}, var(--surface-2))`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 18, fontWeight: 800, color: "#fff", overflow: "hidden",
                  border: `2px solid ${meta.color}`,
                }}>
                  {(c.nickname?.[0] ?? "?").toUpperCase()}
                  {c.profile_pic_url && (
                    <img src={c.profile_pic_url} alt=""
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 2 }}>
                    <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 10, background: `${meta.color}22`, color: meta.color, fontWeight: 700 }}>
                      {meta.icon} {meta.label}
                    </span>
                  </div>
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                      {c.nickname || c.unique_id}
                    </div>
                    {c.is_verified && (
                      <span title="TikTok 인증" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 14, height: 14, borderRadius: "50%", background: "linear-gradient(135deg,#00A6FF,#0078D4)", color: "#fff", fontSize: 9, fontWeight: 700, flexShrink: 0 }}>✓</span>
                    )}
                  </div>
                  <div style={{ display: "flex", gap: 8, fontSize: 11, color: "var(--text-muted)", marginTop: 3, flexWrap: "wrap" }}>
                    <span>💎 {fmtNum(c.total_diamond)}</span>
                    <span>👣 {c.visit_count}회</span>
                    {c.follower_count != null && c.follower_count > 0 && (
                      <span>👥 {fmtNum(c.follower_count)}</span>
                    )}
                    <span>🕒 {fmtDate(c.last_seen)}</span>
                  </div>
                  {c.tags && c.tags.length > 0 && (
                    <div style={{ display: "flex", gap: 4, marginTop: 5, flexWrap: "wrap" }}>
                      {c.tags.slice(0, 3).map((t) => (
                        <span key={t} style={{ fontSize: 9, padding: "1px 6px", borderRadius: 8, background: "rgba(255,0,80,0.15)", border: "1px solid rgba(255,0,80,0.3)", color: "#FFB0C0" }}>
                          {t}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </button>
            );
          })}
        </div>
      )}

      {/* 등급 기준 설정 모달 */}
      {cfgOpen && (
        <div
          onClick={() => setCfgOpen(false)}
          style={{
            position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)",
            display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100,
            padding: 24,
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            style={{
              maxWidth: 460, width: "100%",
              background: "var(--surface)", border: "1px solid var(--border)",
              borderRadius: 14, padding: 24, color: "var(--text)",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", marginBottom: 6 }}>
              <h3 style={{ fontSize: 17, fontWeight: 800, flex: 1 }}>⚙️ 등급 기준 설정</h3>
              <button
                onClick={() => setCfgOpen(false)}
                style={{ background: "none", border: "none", color: "var(--text-muted)", fontSize: 22, cursor: "pointer", padding: 4 }}
              >×</button>
            </div>
            <p style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 16 }}>
              누적 다이아 또는 방문 횟수 — 둘 중 하나만 충족해도 해당 등급이 됩니다. 0은 그 조건을 사용하지 않습니다.
              저장하면 기존 시청자 전체의 등급도 새 기준으로 다시 계산됩니다.
            </p>

            {TIER_CFG_FIELDS.map((f) => {
              const meta = TIER_META[f.tier];
              return (
                <div key={f.tier} style={{ padding: 12, background: "var(--surface-2)", borderRadius: 10, marginBottom: 10, border: `1px solid ${meta.color}44` }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: meta.color, marginBottom: 8 }}>
                    {meta.icon} {meta.label}
                  </div>
                  <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 10 }}>
                    <label style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      💎 누적 다이아 이상
                      <input
                        type="number" min={0} step={1}
                        value={cfgValues[f.diamondKey] ?? ""}
                        onChange={(e) => setCfgValues((p) => ({ ...p, [f.diamondKey]: e.target.value }))}
                        style={{ width: "100%", marginTop: 4, padding: 7, fontSize: 13, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)" }}
                      />
                    </label>
                    <label style={{ fontSize: 11, color: "var(--text-muted)" }}>
                      👣 방문 횟수 이상
                      <input
                        type="number" min={0} step={1}
                        value={cfgValues[f.visitKey] ?? ""}
                        onChange={(e) => setCfgValues((p) => ({ ...p, [f.visitKey]: e.target.value }))}
                        style={{ width: "100%", marginTop: 4, padding: 7, fontSize: 13, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)" }}
                      />
                    </label>
                  </div>
                </div>
              );
            })}

            {cfgMsg && (
              <div style={{ fontSize: 12, color: cfgMsg.startsWith("저장 완료") ? "#4ADE80" : "#FF0050", marginBottom: 10 }}>
                {cfgMsg}
              </div>
            )}

            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button
                onClick={() => setCfgOpen(false)}
                style={{ padding: "8px 16px", fontSize: 13, borderRadius: 6, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}
              >닫기</button>
              <button
                onClick={() => void saveTierConfig()}
                disabled={cfgSaving}
                style={{ padding: "8px 16px", fontSize: 13, borderRadius: 6, background: "#FF0050", border: "1px solid #FF0050", color: "#fff", cursor: cfgSaving ? "default" : "pointer", fontWeight: 700, opacity: cfgSaving ? 0.6 : 1 }}
              >{cfgSaving ? "저장 중…" : "💾 저장 + 재계산"}</button>
            </div>
          </div>
        </div>
      )}

      {/* 편집 모달 */}
      {selected && (() => {
        const meta = TIER_META[selected.tier] ?? TIER_META.new;
        return (
          <div
            onClick={() => setSelected(null)}
            style={{
              position: "fixed", inset: 0, background: "rgba(0,0,0,0.7)",
              display: "flex", alignItems: "center", justifyContent: "center", zIndex: 100,
              padding: 24,
            }}
          >
            <div
              onClick={(e) => e.stopPropagation()}
              style={{
                maxWidth: 540, width: "100%",
                background: "var(--surface)", border: `2px solid ${meta.color}`,
                borderRadius: 14, padding: 24, color: "var(--text)",
                boxShadow: `0 0 40px ${meta.color}55`,
              }}
            >
              <div style={{ display: "flex", gap: 14, alignItems: "center", marginBottom: 16 }}>
                <div style={{
                  position: "relative",
                  width: 72, height: 72, borderRadius: "50%",
                  background: `linear-gradient(135deg, ${meta.color}, var(--surface-2))`,
                  display: "flex", alignItems: "center", justifyContent: "center",
                  fontSize: 28, fontWeight: 800, color: "#fff", overflow: "hidden",
                  border: `3px solid ${meta.color}`,
                }}>
                  {(selected.nickname?.[0] ?? "?").toUpperCase()}
                  {selected.profile_pic_url && (
                    <img src={selected.profile_pic_url} alt=""
                      onError={(e) => { (e.currentTarget as HTMLImageElement).style.display = "none"; }}
                      style={{ position: "absolute", inset: 0, width: "100%", height: "100%", objectFit: "cover" }} />
                  )}
                </div>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
                    <div style={{ fontSize: 11, padding: "3px 9px", borderRadius: 12, background: `${meta.color}22`, color: meta.color, fontWeight: 700, display: "inline-block" }}>
                      {meta.icon} {meta.label}
                    </div>
                    {selected.is_verified && (
                      <span title="TikTok 인증" style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: 18, height: 18, borderRadius: "50%", background: "linear-gradient(135deg,#00A6FF,#0078D4)", color: "#fff", fontSize: 11, fontWeight: 700 }}>✓</span>
                    )}
                    {selected.region && (
                      <span style={{ fontSize: 10, padding: "2px 7px", borderRadius: 10, background: "var(--surface-2)", color: "var(--text-muted)" }}>📍 {selected.region}</span>
                    )}
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 800, whiteSpace: "nowrap", overflow: "hidden", textOverflow: "ellipsis" }}>
                    {selected.nickname || selected.unique_id}
                  </div>
                  <div style={{ fontSize: 11, color: "var(--text-muted)" }}>@{selected.unique_id}</div>
                </div>
                <button
                  onClick={() => setSelected(null)}
                  style={{ background: "none", border: "none", color: "var(--text-muted)", fontSize: 24, cursor: "pointer", padding: 4 }}
                >×</button>
              </div>

              {/* 통계 */}
              <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 8, marginBottom: 16 }}>
                <div style={{ padding: 10, background: "var(--surface-2)", borderRadius: 8, textAlign: "center" }}>
                  <div style={{ fontSize: 18, fontWeight: 800, color: "#FFD200" }}>{fmtNum(selected.total_diamond)}</div>
                  <div style={{ fontSize: 10, color: "var(--text-muted)" }}>💎 누적 다이아</div>
                </div>
                <div style={{ padding: 10, background: "var(--surface-2)", borderRadius: 8, textAlign: "center" }}>
                  <div style={{ fontSize: 18, fontWeight: 800 }}>{selected.visit_count}</div>
                  <div style={{ fontSize: 10, color: "var(--text-muted)" }}>👣 방문 횟수</div>
                </div>
                <div style={{ padding: 10, background: "var(--surface-2)", borderRadius: 8, textAlign: "center" }}>
                  <div style={{ fontSize: 18, fontWeight: 800 }}>{selected.gift_count}</div>
                  <div style={{ fontSize: 10, color: "var(--text-muted)" }}>🎁 선물 횟수</div>
                </div>
              </div>

              <div style={{ display: "flex", gap: 8, fontSize: 11, color: "var(--text-muted)", marginBottom: 12, flexWrap: "wrap" }}>
                <span>처음 본 날: <strong style={{ color: "var(--text)" }}>{fmtDate(selected.first_seen)}</strong></span>
                <span>·</span>
                <span>마지막 방문: <strong style={{ color: "var(--text)" }}>{fmtDate(selected.last_seen)}</strong></span>
              </div>

              {/* TikTok 프로필 정보 */}
              {(selected.follower_count != null || selected.following_count != null || selected.signature) && (
                <div style={{ padding: 12, background: "var(--surface-2)", borderRadius: 8, marginBottom: 16 }}>
                  <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 6, letterSpacing: "0.1em", textTransform: "uppercase" }}>TikTok 프로필</div>
                  <div style={{ display: "flex", gap: 16, fontSize: 12, marginBottom: 6, flexWrap: "wrap" }}>
                    {selected.follower_count != null && (
                      <span>👥 팔로워 <strong style={{ color: "#A78BFA" }}>{fmtNum(selected.follower_count)}</strong></span>
                    )}
                    {selected.following_count != null && (
                      <span>➕ 팔로잉 <strong>{fmtNum(selected.following_count)}</strong></span>
                    )}
                  </div>
                  {selected.signature && (
                    <div style={{ fontSize: 11, color: "var(--text)", marginTop: 6, whiteSpace: "pre-wrap", maxHeight: 60, overflow: "auto" }}>
                      {selected.signature}
                    </div>
                  )}
                  {selected.last_profile_fetch && (
                    <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 6 }}>
                      마지막 페치: {fmtDate(selected.last_profile_fetch)}
                    </div>
                  )}
                </div>
              )}

              {/* 태그 */}
              <label style={{ fontSize: 12, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>태그 (쉼표로 구분, 최대 10개)</label>
              <input
                type="text"
                value={editTagsText}
                onChange={(e) => setEditTagsText(e.target.value)}
                placeholder="예: 후원자, 단골, 친구"
                style={{ width: "100%", padding: 8, fontSize: 13, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", marginBottom: 12 }}
              />

              {/* 메모 */}
              <label style={{ fontSize: 12, color: "var(--text-muted)", display: "block", marginBottom: 4 }}>메모</label>
              <textarea
                value={editNotes}
                onChange={(e) => setEditNotes(e.target.value)}
                placeholder="이 시청자에 대한 메모 (관심사, 생일, 등 자유 작성)"
                rows={4}
                style={{ width: "100%", padding: 8, fontSize: 13, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", marginBottom: 16, resize: "vertical", fontFamily: "inherit" }}
              />

              <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
                {isLookupAdmin && (
                  <button
                    onClick={() => setLookupTarget(selected.unique_id)}
                    style={{ padding: "8px 16px", fontSize: 13, borderRadius: 6, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer", marginRight: "auto" }}
                  >🔎 다른 방 후원 내역</button>
                )}
                <button
                  onClick={() => setSelected(null)}
                  style={{ padding: "8px 16px", fontSize: 13, borderRadius: 6, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}
                >취소</button>
                <button
                  onClick={() => void saveCard()}
                  disabled={saving}
                  style={{ padding: "8px 16px", fontSize: 13, borderRadius: 6, background: "#FF0050", border: "1px solid #FF0050", color: "#fff", cursor: saving ? "default" : "pointer", fontWeight: 700, opacity: saving ? 0.6 : 1 }}
                >{saving ? "저장 중…" : "💾 저장"}</button>
              </div>
            </div>
          </div>
        );
      })()}

      {lookupTarget !== null && (
        <ViewerLookupPanel
          uniqueId={lookupTarget || undefined}
          onClose={() => setLookupTarget(null)}
        />
      )}
    </div>
    </div>
  );
}
