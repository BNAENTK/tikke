// 리그 순위 웹 페이지 — 리그별 순위 100명 + 조각 득실 구간 (tikdo 레이아웃). 순위 score vs 컷으로 조각 판정
import React, { useState, useEffect, useCallback } from "react";

const WORKER = "https://api.tikke.kr";
const PW_B64 = "Ym5hZHBkbHdqc3Rs";
const SESSION_KEY = "tikke_cutoffs_auth";

interface RankRow { rank: number; score: number; nickname: string; display_id: string }
interface LeagueBlock { tier: string; date: string; rows: RankRow[] }
type RankResponse = Record<string, LeagueBlock>;

interface CutoffEntry { percentile: number; cutoff_score: number }
interface CutoffData { today: CutoffEntry[] }
type CutoffResponse = Record<string, CutoffData>;

// 리그 그룹 + 탭 순서 (A1~D5)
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

// 리그 그룹별 조각 득실 구간 — 퍼센타일 → 획득 조각 (K 실측: A는 99/60/20/10/1)
interface FragBand { pct: number | null; frag: number; label: string }
function fragBands(ct: number): FragBand[] {
  if (ct >= 1800) return [ // A
    { pct: 99, frag: -1, label: "99%" }, { pct: 60, frag: 0, label: "60%" },
    { pct: 20, frag: 1, label: "20%" }, { pct: 10, frag: 2, label: "10%" }, { pct: 1, frag: 3, label: "1%" }];
  if (ct >= 1100) return [ // B (유지 70%)
    { pct: 99, frag: -1, label: "99%" }, { pct: 70, frag: 0, label: "70%" },
    { pct: 20, frag: 1, label: "20%" }, { pct: 10, frag: 2, label: "10%" }, { pct: 1, frag: 3, label: "1%" }];
  if (ct >= 600) return [ // C (10/20/80)
    { pct: 80, frag: 0, label: "80%" }, { pct: 20, frag: 1, label: "20%" }, { pct: 10, frag: 2, label: "10%" }];
  return [ // D (10/20)
    { pct: 20, frag: 0, label: "20%" }, { pct: 10, frag: 1, label: "10%" }];
}

function fmt(n: number): string {
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}억`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}만`;
  return n.toLocaleString();
}
function fragColor(f: number): string {
  if (f > 0) return "#34D399";
  if (f < 0) return "#f87171";
  return "rgba(255,255,255,0.5)";
}
function fragLabel(f: number): string { return f > 0 ? `조각+${f}` : f < 0 ? `조각${f}` : "조각±0"; }

// 방송인 score 를 컷과 비교해 획득 조각 판정 (순위표 백분위 = 컷)
function scoreToFrag(score: number, bands: FragBand[], cuts: CutoffEntry[]): number {
  // bands 는 강등→상위 순. 높은 프래그부터 컷 충족 검사
  const sorted = [...bands].filter((b) => b.pct !== null).sort((a, b) => b.frag - a.frag);
  for (const b of sorted) {
    const cut = cuts.find((c) => c.percentile === b.pct)?.cutoff_score;
    if (cut != null && score >= cut) return b.frag;
  }
  // 어느 컷도 못 넘으면 최하 밴드(강등)
  return Math.min(...bands.map((b) => b.frag));
}

function RankingsContent(): React.ReactElement {
  const [ranks, setRanks] = useState<RankResponse | null>(null);
  const [cutoffs, setCutoffs] = useState<CutoffResponse | null>(null);
  const [ct, setCt] = useState<number>(2000);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [updated, setUpdated] = useState<Date | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([
        fetch(`${WORKER}/league/rankings`),
        fetch(`${WORKER}/league/cutoffs`),
      ]);
      if (!r.ok) { setError(`순위 로드 실패 (${r.status})`); return; }
      setRanks(await r.json() as RankResponse);
      if (c.ok) setCutoffs(await c.json() as CutoffResponse);
      setUpdated(new Date());
      setError(null);
    } catch (e) { setError(String(e)); }
    finally { setLoading(false); }
  }, []);

  useEffect(() => {
    void fetchData();
    const t = setInterval(() => void fetchData(), 2 * 60 * 1000); // tikdo 배치 갱신 근접용 (serve 캐시 2분과 정렬)
    return () => clearInterval(t);
  }, [fetchData]);

  const block = ranks?.[String(ct)];
  const cuts = cutoffs?.[String(ct)]?.today ?? [];
  const bands = fragBands(ct);
  const color = tierColor(ct);

  return (
    <div style={{ maxWidth: 720, margin: "0 auto", padding: "32px 16px", display: "flex", flexDirection: "column", gap: 16 }}>
      {/* 헤더 */}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 10 }}>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 900, letterSpacing: "-0.5px" }}>🏆 실시간 랭킹 <span style={{ color }}>{TIER_BY_CLASS[ct]}</span></h1>
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>TikTok 라이브 리그 순위 · 실시간 업데이트</p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {updated && <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{updated.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })} 기준</span>}
          <button onClick={() => { setLoading(true); void fetchData(); }} disabled={loading}
            style={{ padding: "6px 14px", borderRadius: 8, fontSize: 13, fontWeight: 600, background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", color: "#00F2EA", cursor: loading ? "not-allowed" : "pointer" }}>
            {loading ? "로딩..." : "새로고침"}
          </button>
        </div>
      </div>

      {/* 리그 탭 */}
      <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
        {ALL_CT.map((c) => (
          <button key={c} onClick={() => setCt(c)}
            style={{ padding: "5px 12px", borderRadius: 999, fontSize: 12, fontWeight: 700, cursor: "pointer",
              background: ct === c ? tierColor(c) : "var(--surface)", color: ct === c ? "#000" : "var(--text-muted)",
              border: `1px solid ${ct === c ? tierColor(c) : "var(--border)"}` }}>
            {TIER_BY_CLASS[c]}
          </button>
        ))}
      </div>

      {/* 조각 득실 구간 */}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 12, padding: "12px 14px" }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 8 }}>리그 {TIER_BY_CLASS[ct]} 조각 득실 구간</div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
          {bands.map((b) => {
            const cut = b.pct != null ? cuts.find((c) => c.percentile === b.pct)?.cutoff_score : undefined;
            return (
              <div key={b.frag} style={{ flex: 1, minWidth: 92, textAlign: "center", padding: "8px 6px", borderRadius: 8, background: "var(--surface-2)", border: `1px solid ${fragColor(b.frag)}33` }}>
                <div style={{ fontSize: 13, fontWeight: 800, color: fragColor(b.frag) }}>{b.frag > 0 ? `+${b.frag}` : b.frag}</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{b.label}</div>
                <div style={{ fontSize: 13, fontWeight: 700, marginTop: 2 }}>{cut != null ? fmt(cut) : "—"}</div>
              </div>
            );
          })}
        </div>
      </div>

      {error && <div style={{ padding: "12px 16px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 8, color: "#f87171", fontSize: 13 }}>오류: {error}</div>}
      {loading && !ranks && <div style={{ textAlign: "center", padding: 48, color: "var(--text-muted)" }}>데이터 로딩 중...</div>}

      {/* 순위 리스트 */}
      {block && block.rows.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {block.rows.map((row) => {
            const frag = cuts.length ? scoreToFrag(row.score, bands, cuts) : null;
            const medal = row.rank === 1 ? "👑" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : null;
            return (
              <div key={row.display_id + row.rank} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10 }}>
                <div style={{ width: 32, textAlign: "center", fontWeight: 800, fontSize: 15, color: row.rank <= 3 ? color : "var(--text-muted)" }}>{medal ?? row.rank}</div>
                <div style={{ flex: 1, minWidth: 0, fontSize: 14, fontWeight: 600, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{row.nickname || row.display_id}</div>
                {frag != null && <div style={{ fontSize: 11, fontWeight: 700, color: fragColor(frag), flexShrink: 0 }}>{fragLabel(frag)}</div>}
                <div style={{ fontSize: 14, fontWeight: 800, color, minWidth: 56, textAlign: "right", flexShrink: 0 }}>{fmt(row.score)}</div>
              </div>
            );
          })}
        </div>
      ) : (!loading && <div style={{ textAlign: "center", padding: 40, color: "var(--text-muted)", fontSize: 13 }}>이 리그의 순위 데이터가 아직 없습니다.</div>)}

      <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", paddingBottom: 16 }}>
        {block?.date ? `${block.date} 기준 · ` : ""}5분마다 자동 갱신
      </div>
    </div>
  );
}

function PasswordGate({ onAuth }: { onAuth: () => void }): React.ReactElement {
  const [pw, setPw] = useState(""); const [error, setError] = useState(false);
  function submit(e: React.FormEvent): void {
    e.preventDefault();
    if (pw === atob(PW_B64)) { sessionStorage.setItem(SESSION_KEY, "1"); onAuth(); }
    else { setError(true); setPw(""); }
  }
  return (
    <div style={{ minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center", background: "var(--bg)" }}>
      <div style={{ width: 340, padding: "36px 32px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16, display: "flex", flexDirection: "column", gap: 20 }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 36, marginBottom: 12 }}>🏆</div>
          <h1 style={{ fontSize: 20, fontWeight: 800, marginBottom: 6 }}>리그 랭킹</h1>
          <p style={{ fontSize: 13, color: "var(--text-muted)" }}>접근하려면 비밀번호를 입력하세요.</p>
        </div>
        <form onSubmit={submit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <input type="password" value={pw} onChange={(e) => { setPw(e.target.value); setError(false); }} placeholder="비밀번호" autoFocus
            style={{ padding: "10px 14px", borderRadius: 8, fontSize: 14, background: "var(--surface-2)", border: `1px solid ${error ? "#f87171" : "rgba(255,255,255,0.1)"}`, color: "var(--text)", outline: "none" }} />
          {error && <div style={{ fontSize: 12, color: "#f87171", textAlign: "center" }}>비밀번호가 올바르지 않습니다.</div>}
          <button type="submit" disabled={!pw.trim()}
            style={{ padding: "10px", borderRadius: 8, fontSize: 14, fontWeight: 700, background: pw.trim() ? "#00F2EA" : "rgba(0,242,234,0.2)", color: pw.trim() ? "#000" : "rgba(0,242,234,0.4)", border: "none", cursor: pw.trim() ? "pointer" : "not-allowed" }}>입장</button>
        </form>
      </div>
    </div>
  );
}

export function LeagueRankings(): React.ReactElement {
  const [authed, setAuthed] = useState(() => sessionStorage.getItem(SESSION_KEY) === "1");
  if (!authed) return <PasswordGate onAuth={() => setAuthed(true)} />;
  return <div style={{ minHeight: "100vh", background: "var(--bg)", color: "var(--text)" }}><RankingsContent /></div>;
}
