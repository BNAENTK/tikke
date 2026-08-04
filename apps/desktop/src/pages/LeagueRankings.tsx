// 리그 순위 페이지 — 리그별 순위 100명 + 조각 득실 구간 (tikdo 레이아웃). 순위 score vs 컷으로 조각 판정
import React, { useState, useEffect, useCallback, useRef } from "react";

const WORKER = "https://api.tikke.kr";

interface LiveSnap { isLive: boolean; viewerCount: number; title?: string; avatarUrl?: string; fetchFailed?: boolean }
interface TikkeWindow {
  tikke?: {
    rooms?: { check?: (uniqueId: string) => Promise<{ snapshot?: LiveSnap | null; error?: string }> };
    openExternal?: (url: string) => Promise<void>;
  };
}

interface RankRow {
  rank: number; score: number; nickname: string; display_id: string;
  /** 누적 보유 조각. 서버가 아는 행에만 있다 */
  owned?: number | null;
  /** 아직 수집하지 않는다. 컬럼이 생기면 채우기만 하면 되게 열어 둔 자리 */
  avatar?: string | null;
}
interface LeagueBlock { tier: string; date: string; rows: RankRow[]; suppressed?: boolean }
type RankResponse = Record<string, LeagueBlock>;
interface CutoffEntry { percentile: number; cutoff_score: number }
interface CutoffData { today: CutoffEntry[] }
type CutoffResponse = Record<string, CutoffData>;

const TIER_BY_CLASS: Record<number, string> = {
  2000: "A1", 1900: "A2", 1800: "A3",
  1500: "B1", 1400: "B2", 1300: "B3", 1200: "B4", 1100: "B5",
  1000: "C1", 900: "C2", 800: "C3", 700: "C4", 600: "C5",
  500: "D1", 400: "D2", 300: "D3", 200: "D4", 100: "D5",
};
const ALL_CT = Object.keys(TIER_BY_CLASS).map(Number).sort((a, b) => b - a);
function tierColor(ct: number): string {
  if (ct >= 1800) return "#FFD700";
  if (ct >= 1100) return "#A78BFA";
  if (ct >= 600) return "#60A5FA";
  return "#34D399";
}

interface FragBand { pct: number | null; frag: number; label: string }
function fragBands(ct: number): FragBand[] {
  if (ct >= 1800) return [{ pct: 99, frag: -1, label: "99%" }, { pct: 60, frag: 0, label: "60%" }, { pct: 20, frag: 1, label: "20%" }, { pct: 10, frag: 2, label: "10%" }, { pct: 1, frag: 3, label: "1%" }];
  if (ct >= 1100) return [{ pct: 99, frag: -1, label: "99%" }, { pct: 70, frag: 0, label: "70%" }, { pct: 20, frag: 1, label: "20%" }, { pct: 10, frag: 2, label: "10%" }, { pct: 1, frag: 3, label: "1%" }];
  if (ct >= 600) return [{ pct: 80, frag: 0, label: "80%" }, { pct: 20, frag: 1, label: "20%" }, { pct: 10, frag: 2, label: "10%" }];
  return [{ pct: 20, frag: 0, label: "20%" }, { pct: 10, frag: 1, label: "10%" }];
}
// 틱두와 같은 K/M 축약. 만/억 표기에서 바꿨다 — 같은 값을 나란히 놓고 대조할 수 있어야 한다.
function fmt(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return n.toLocaleString();
}
// 조각 구간별 색 — 밴드 배지·범례·행 라벨이 같은 색을 쓴다
const FRAG_COLORS: Record<number, string> = {
  [-1]: "#ef4444", 0: "#94a3b8", 1: "#22c55e", 2: "#f97316", 3: "#eab308",
};
function fragColor(f: number): string { return FRAG_COLORS[f] ?? "#94a3b8"; }
function fragLabel(f: number): string { return f > 0 ? `조각+${f}` : f < 0 ? `조각${f}` : "조각±0"; }
function fragBadge(f: number): string { return f > 0 ? `+${f}` : String(f); }
/** 드롭다운 라벨 — "A1 (A-Tier)" */
function tierGroupLabel(ct: number): string {
  return `${TIER_BY_CLASS[ct]} (${TIER_BY_CLASS[ct][0]}-Tier)`;
}
/** 닉네임 첫 글자. slice(0,1)은 이모지 서로게이트 페어를 쪼개 깨진다 */
function initial(s: string): string { return ([...s][0] ?? "?").toUpperCase(); }
function scoreToFrag(score: number, bands: FragBand[], cuts: CutoffEntry[]): number {
  const sorted = [...bands].filter((b) => b.pct !== null).sort((a, b) => b.frag - a.frag);
  for (const b of sorted) {
    const cut = cuts.find((c) => c.percentile === b.pct)?.cutoff_score;
    if (cut != null && score >= cut) return b.frag;
  }
  return Math.min(...bands.map((b) => b.frag));
}

// 라이브 조회 결과 캐시. 서명 API 익명 쿼터가 분당 5회라 같은 사람을 다시 열거나
// 여러 명을 빠르게 훑을 때 매번 조회하면 본방 연결까지 429를 맞는다.
const liveCache = new Map<string, { snap: LiveSnap | null; at: number }>();
const LIVE_TTL_MS = 60 * 1000;

// 행 클릭 시 뜨는 상세 — 아이디는 바로 보여주고, 라이브 여부만 열릴 때 1회 조회한다.
// 목록 전체를 조회하지 않는 이유도 같은 쿼터 문제.
function DetailModal({ row, tier, color, frag, onClose }: {
  row: RankRow; tier: string; color: string; frag: number | null; onClose: () => void;
}): React.ReactElement {
  const [snap, setSnap] = useState<LiveSnap | null>(null);
  const [checking, setChecking] = useState(true);
  const [avatarOk, setAvatarOk] = useState(true);
  const id = row.display_id;

  useEffect(() => {
    let alive = true;
    setAvatarOk(true);
    const hit = liveCache.get(id);
    if (hit && Date.now() - hit.at < LIVE_TTL_MS) { setSnap(hit.snap); setChecking(false); return; }
    setSnap(null); setChecking(true);
    const api = (window as unknown as TikkeWindow).tikke?.rooms?.check;
    if (!api) { setChecking(false); return; }
    void api(id).then((r) => {
      const s = r.snapshot ?? null;
      liveCache.set(id, { snap: s, at: Date.now() });
      if (alive) { setSnap(s); setChecking(false); }
    }).catch(() => { if (alive) setChecking(false); });
    return () => { alive = false; };
  }, [id]);

  const open = (url: string): void => { void (window as unknown as TikkeWindow).tikke?.openExternal?.(url); };
  const btn = (bg: string, bd: string, fg: string): React.CSSProperties => ({
    flex: 1, padding: "9px 0", borderRadius: 9, fontSize: 13, fontWeight: 700,
    cursor: "pointer", background: bg, border: `1px solid ${bd}`, color: fg,
  });

  return (
    <div onClick={onClose}
      style={{ position: "fixed", inset: 0, background: "rgba(0,0,0,0.6)", display: "flex", alignItems: "center", justifyContent: "center", zIndex: 1000 }}>
      <div onClick={(e) => e.stopPropagation()}
        style={{ width: 320, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16, padding: 20, textAlign: "center" }}>
        <div style={{ position: "relative", width: 84, height: 84, margin: "0 auto 10px" }}>
          {/* 이니셜을 먼저 깔고 이미지를 덮는다 — TikTok CDN 아바타는 403이 나기도 한다 */}
          <div style={{ width: 84, height: 84, borderRadius: "50%", border: `2px solid ${color}`, background: "var(--surface-2)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 30, fontWeight: 800, color }}>
            {/* 닉네임 첫 글자가 이모지면 slice(0,1)이 서로게이트 페어를 쪼개 깨진다 */}
            {initial(row.nickname || id)}
          </div>
          {snap?.avatarUrl && avatarOk && (
            <img src={snap.avatarUrl} alt="" onError={() => setAvatarOk(false)}
              style={{ position: "absolute", inset: 0, width: 84, height: 84, borderRadius: "50%", objectFit: "cover", border: `2px solid ${color}` }} />
          )}
          {snap?.isLive && (
            <div style={{ position: "absolute", bottom: -4, left: "50%", transform: "translateX(-50%)", padding: "2px 9px", borderRadius: 999, background: "#FF0050", color: "#fff", fontSize: 10, fontWeight: 900, letterSpacing: 0.5 }}>LIVE</div>
          )}
        </div>

        <div style={{ fontSize: 15, fontWeight: 800, marginBottom: 2, wordBreak: "break-all" }}>{row.nickname || id}</div>
        <div style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 10, userSelect: "text" }}>@{id}</div>

        <div style={{ display: "flex", gap: 8, marginBottom: 14 }}>
          {[
            { k: "리그", v: tier, c: color },
            { k: "순위", v: `${row.rank}위`, c: "var(--text)" },
            { k: "점수", v: fmt(row.score), c: color },
          ].map((s) => (
            <div key={s.k} style={{ flex: 1, padding: "7px 4px", borderRadius: 8, background: "var(--surface-2)" }}>
              <div style={{ fontSize: 10, color: "var(--text-muted)" }}>{s.k}</div>
              <div style={{ fontSize: 13, fontWeight: 800, color: s.c }}>{s.v}</div>
            </div>
          ))}
        </div>

        <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 12 }}>
          {checking ? "라이브 확인 중..."
            : snap?.isLive ? `시청자 ${snap.viewerCount.toLocaleString()}명${snap.title ? ` · ${snap.title}` : ""}`
              : snap && !snap.fetchFailed ? "현재 방송 중이 아닙니다."
                : "라이브 여부를 확인하지 못했습니다."}
          {frag != null && <span style={{ color: fragColor(frag), fontWeight: 700 }}>{` · ${fragLabel(frag)}`}</span>}
        </div>

        <div style={{ display: "flex", gap: 8 }}>
          <button onClick={() => open(`https://www.tiktok.com/@${id}/live`)}
            style={btn("rgba(255,0,80,0.12)", "rgba(255,0,80,0.35)", "#FF0050")}>라이브 바로가기</button>
          <button onClick={() => open(`https://www.tiktok.com/@${id}`)}
            style={btn("var(--surface-2)", "var(--border)", "var(--text)")}>프로필 바로가기</button>
        </div>
        <button onClick={onClose}
          style={{ marginTop: 8, width: "100%", padding: "7px 0", borderRadius: 9, fontSize: 12, background: "transparent", border: "none", color: "var(--text-muted)", cursor: "pointer" }}>닫기</button>
      </div>
    </div>
  );
}

export function LeagueRankings(): React.ReactElement {
  const [ranks, setRanks] = useState<RankResponse | null>(null);
  const [cutoffs, setCutoffs] = useState<CutoffResponse | null>(null);
  const [ct, setCt] = useState<number>(2000);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);
  const [sel, setSel] = useState<{ row: RankRow; frag: number | null } | null>(null);

  // 첫 로드 때 한 번만 비어 있지 않은 리그로 옮긴다. A1 은 관측이 어긋나면 보류되는 리그라
  // 기본 탭으로 두면 처음 열었을 때 빈 화면이 나와 고장으로 읽힌다.
  const autoPicked = useRef(false);

  const fetchData = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([fetch(`${WORKER}/league/rankings`), fetch(`${WORKER}/league/cutoffs`)]);
      if (!r.ok) { setError(`순위 로드 실패 (${r.status})`); return; }
      const data = await r.json() as RankResponse;
      setRanks(data);
      if (!autoPicked.current) {
        autoPicked.current = true;
        const first = ALL_CT.find((x) => (data[String(x)]?.rows.length ?? 0) > 0);
        if (first) setCt(first);
      }
      if (c.ok) setCutoffs(await c.json() as CutoffResponse);
      setUpdated(new Date()); setError(null);
    } catch (e) { setError(String(e)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void fetchData();
    // tikdo 는 전 리그를 서버 cron 으로 배치 갱신한다. tikke 도 rank-cron */5(5분) 배치라
    // 근본 주기는 같고, 배치 직후 바로 반영되도록 폴링을 2분으로 좁힌다(serve 캐시 2분과 정렬).
    const t = setInterval(() => void fetchData(), 2 * 60 * 1000);
    return () => clearInterval(t);
  }, [fetchData]);

  const block = ranks?.[String(ct)];
  const cuts = cutoffs?.[String(ct)]?.today ?? [];
  const bands = fragBands(ct);
  const color = tierColor(ct);

  return (
    <div style={{ padding: 24, color: "var(--text)", height: "100%", overflowY: "auto" }}>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 12, marginBottom: 14 }}>
        <div>
          <h2 style={{ fontSize: 24, fontWeight: 900, display: "flex", alignItems: "center", gap: 8 }}>
            실시간 랭킹 <span style={{ color, fontSize: 17 }}>{TIER_BY_CLASS[ct]}</span>
          </h2>
          <p style={{ color: "var(--text-muted)", fontSize: 13, marginTop: 4 }}>틱톡 라이브 리그 순위 · 실시간 업데이트</p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {updated && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{updated.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} 기준</span>}
          <select value={ct} onChange={(e) => setCt(Number(e.target.value))}
            style={{ padding: "8px 12px", borderRadius: 10, fontSize: 13, fontWeight: 700, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}>
            {ALL_CT.map((c) => <option key={c} value={c}>{tierGroupLabel(c)}</option>)}
          </select>
          <button onClick={() => { setLoading(true); void fetchData(); }} disabled={loading}
            style={{ padding: "8px 16px", borderRadius: 10, fontSize: 13, fontWeight: 800, background: loading ? "rgba(0,242,234,0.2)" : "#00F2EA", border: "none", color: loading ? "rgba(0,0,0,0.5)" : "#000", cursor: loading ? "not-allowed" : "pointer" }}>
            {loading ? "로딩..." : "↻ 새로고침"}
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 6, flexWrap: "wrap", marginBottom: 14 }}>
        {ALL_CT.map((c) => (
          <button key={c} onClick={() => setCt(c)}
            style={{ padding: "5px 12px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer", background: ct === c ? tierColor(c) : "var(--surface)", color: ct === c ? "#000" : "var(--text-muted)", border: `1px solid ${ct === c ? tierColor(c) : "var(--border)"}` }}>
            {TIER_BY_CLASS[c]}
          </button>
        ))}
      </div>

      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16, padding: 20, marginBottom: 14 }}>
        <div style={{ fontSize: 16, fontWeight: 800, marginBottom: 14 }}>리그 {TIER_BY_CLASS[ct]} 조각 득실 구간</div>
        <div style={{ display: "grid", gridTemplateColumns: `repeat(${bands.length}, minmax(0, 1fr))`, gap: 10 }}>
          {bands.map((b) => {
            const cut = b.pct != null ? cuts.find((c) => c.percentile === b.pct)?.cutoff_score : undefined;
            const fc = fragColor(b.frag);
            return (
              <div key={b.frag} style={{ textAlign: "center", padding: "14px 6px", borderRadius: 12, background: "var(--surface-2)", border: "1px solid var(--border)" }}>
                <div style={{ display: "inline-block", padding: "2px 12px", borderRadius: 999, fontSize: 13, fontWeight: 900, color: fc, background: `${fc}22`, border: `1px solid ${fc}55` }}>{fragBadge(b.frag)}</div>
                <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 8 }}>{b.label}</div>
                <div style={{ fontSize: 15, fontWeight: 800, marginTop: 2 }}>{cut != null ? fmt(cut) : "-"}</div>
                {cut != null && <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 1 }}>({cut.toLocaleString()})</div>}
              </div>
            );
          })}
        </div>
        <div style={{ display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap", marginTop: 14 }}>
          {bands.map((b) => (
            <span key={b.frag} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, color: "var(--text-muted)" }}>
              <i style={{ width: 8, height: 8, borderRadius: "50%", background: fragColor(b.frag), display: "inline-block" }} />
              {fragBadge(b.frag)} 조각
            </span>
          ))}
        </div>
      </div>

      {error && <div style={{ padding: "12px 16px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 8, color: "#f87171", fontSize: 13, marginBottom: 12 }}>오류: {error}</div>}
      {loading && !ranks && <div style={{ textAlign: "center", padding: 48, color: "var(--text-muted)" }}>데이터 로딩 중...</div>}

      {block && block.rows.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {block.rows.map((row) => {
            const frag = cuts.length ? scoreToFrag(row.score, bands, cuts) : null;
            const medal = row.rank === 1 ? "👑" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : null;
            return (
              <div key={row.display_id + row.rank} onClick={() => setSel({ row, frag })} title={`@${row.display_id}`}
                style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 18px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 14, cursor: "pointer" }}>
                <div style={{ width: 46, display: "flex", alignItems: "center", justifyContent: "center", gap: 3, flexShrink: 0 }}>
                  {medal && <span style={{ fontSize: 17 }}>{medal}</span>}
                  <span style={{ fontWeight: 800, fontSize: 15, color: row.rank <= 3 ? color : "var(--text-muted)" }}>{row.rank}</span>
                </div>
                {/* 아바타 — 목록에서는 수집한 값이 없어 이니셜만. 값이 오면 이미지가 덮는다 */}
                <div style={{ position: "relative", width: 46, height: 46, flexShrink: 0 }}>
                  <div style={{ width: 46, height: 46, borderRadius: "50%", border: `2px solid ${color}55`, background: "var(--surface-2)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 17, fontWeight: 800, color }}>
                    {initial(row.nickname || row.display_id)}
                  </div>
                  {row.avatar && (
                    <img src={row.avatar} alt="" style={{ position: "absolute", inset: 0, width: 46, height: 46, borderRadius: "50%", objectFit: "cover", border: `2px solid ${color}55` }} />
                  )}
                </div>
                {/* 보유 조각은 아는 행에만 있다(커버리지 낮음). 줄 자리를 항상 잡아 둬야
                    있는 행만 키가 커져 목록이 들쭉날쭉해지지 않는다 */}
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontSize: 15, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.nickname || row.display_id}</div>
                  <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 3, minHeight: 16 }}>
                    {row.owned != null && <>조각: <b style={{ color: "#00F2EA" }}>{row.owned}</b></>}
                  </div>
                </div>
                <div style={{ textAlign: "right", flexShrink: 0 }}>
                  <div style={{ fontSize: 19, fontWeight: 900, color }}>{fmt(row.score)}</div>
                  {frag != null && <div style={{ fontSize: 11, fontWeight: 700, color: fragColor(frag), marginTop: 2 }}>{fragLabel(frag)}</div>}
                </div>
              </div>
            );
          })}
        </div>
      ) : (!loading && (
        <div style={{ textAlign: "center", padding: 40, color: "var(--text-muted)", fontSize: 13, lineHeight: 1.7 }}>
          {block?.suppressed ? (
            <>관측값이 서로 어긋나 이 리그는 표시를 보류했습니다.<br />
              <span style={{ fontSize: 12, opacity: 0.8 }}>틀린 순위를 그럴듯하게 보여주면 조각 계산까지 어긋납니다.</span></>
          ) : "이 리그의 순위 데이터가 아직 없습니다."}
        </div>
      ))}

      <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", padding: "16px 0" }}>
        {block?.date ? `${block.date} 기준 · ` : ""}2분마다 자동 갱신 · 순위를 누르면 아이디와 라이브 여부를 볼 수 있습니다.<br />
        표시된 순위와 조각컷은 실시간 관측을 모아 산출한 값으로, 실제와 다를 수 있습니다. 참고용으로만 사용하세요.
      </div>

      {sel && <DetailModal row={sel.row} frag={sel.frag} tier={TIER_BY_CLASS[ct]} color={color} onClose={() => setSel(null)} />}
    </div>
  );
}
