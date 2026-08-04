// 리그 순위 웹 페이지 — 리그별 순위 100명 + 조각 득실 구간 (tikdo 레이아웃). 순위 score vs 컷으로 조각 판정
import React, { useState, useEffect, useCallback, useRef } from "react";

const WORKER = "https://api.tikke.kr";
const PW_B64 = "Ym5hZHBkbHdqc3Rs";
const SESSION_KEY = "tikke_cutoffs_auth";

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
/** 드롭다운 라벨 — "A1 (A-Tier)" */
function tierGroupLabel(ct: number): string {
  return `${TIER_BY_CLASS[ct]} (${TIER_BY_CLASS[ct][0]}-Tier)`;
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
/** 닉네임 첫 글자. slice(0,1)은 이모지 서로게이트 페어를 쪼개 깨진다 */
function initial(s: string): string { return ([...s][0] ?? "?").toUpperCase(); }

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

  // 첫 로드 때 한 번만 비어 있지 않은 리그로 옮긴다. A1 은 관측이 어긋나면 보류되는 리그라
  // 기본 탭으로 두면 처음 열었을 때 빈 화면이 나와 고장으로 읽힌다.
  const autoPicked = useRef(false);

  const fetchData = useCallback(async () => {
    try {
      const [r, c] = await Promise.all([
        fetch(`${WORKER}/league/rankings`),
        fetch(`${WORKER}/league/cutoffs`),
      ]);
      if (!r.ok) { setError(`순위 로드 실패 (${r.status})`); return; }
      const data = await r.json() as RankResponse;
      setRanks(data);
      if (!autoPicked.current) {
        autoPicked.current = true;
        const first = ALL_CT.find((x) => (data[String(x)]?.rows.length ?? 0) > 0);
        if (first) setCt(first);
      }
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
    <div style={{ maxWidth: 940, margin: "0 auto", padding: "28px 16px 48px", display: "flex", flexDirection: "column", gap: 14 }}>
      {/* 헤더 — 좌측 제목/부제, 우측 리그 선택 + 새로고침 */}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 900, letterSpacing: "-0.5px", display: "flex", alignItems: "center", gap: 8 }}>
            실시간 랭킹 <span style={{ color, fontSize: 18 }}>{TIER_BY_CLASS[ct]}</span>
          </h1>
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

      {/* 리그 칩 — 드롭다운과 같은 값을 한 번에 훑어 고르는 용도 */}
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
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16, padding: 20 }}>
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
        {/* 색상 범례 */}
        <div style={{ display: "flex", gap: 14, justifyContent: "center", flexWrap: "wrap", marginTop: 14 }}>
          {bands.map((b) => (
            <span key={b.frag} style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 11, color: "var(--text-muted)" }}>
              <i style={{ width: 8, height: 8, borderRadius: "50%", background: fragColor(b.frag), display: "inline-block" }} />
              {fragBadge(b.frag)} 조각
            </span>
          ))}
        </div>
      </div>

      {error && <div style={{ padding: "12px 16px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 8, color: "#f87171", fontSize: 13 }}>오류: {error}</div>}
      {loading && !ranks && <div style={{ textAlign: "center", padding: 48, color: "var(--text-muted)" }}>데이터 로딩 중...</div>}

      {/* 순위 리스트 */}
      {block && block.rows.length > 0 ? (
        <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
          {block.rows.map((row) => {
            const frag = cuts.length ? scoreToFrag(row.score, bands, cuts) : null;
            const medal = row.rank === 1 ? "👑" : row.rank === 2 ? "🥈" : row.rank === 3 ? "🥉" : null;
            return (
              <div key={row.display_id + row.rank}
                style={{ display: "flex", alignItems: "center", gap: 14, padding: "14px 18px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 14 }}>
                <div style={{ width: 46, display: "flex", alignItems: "center", justifyContent: "center", gap: 3, flexShrink: 0 }}>
                  {medal && <span style={{ fontSize: 17 }}>{medal}</span>}
                  <span style={{ fontWeight: 800, fontSize: 15, color: row.rank <= 3 ? color : "var(--text-muted)" }}>{row.rank}</span>
                </div>
                {/* 아바타 — 아직 수집하지 않아 이니셜을 깔고, 값이 오면 이미지가 덮는다 */}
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

      <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", paddingBottom: 16 }}>
        {block?.date ? `${block.date} 기준 · ` : ""}2분마다 자동 갱신<br />
        표시된 순위와 조각컷은 실시간 관측을 모아 산출한 값으로, 실제와 다를 수 있습니다. 참고용으로만 사용하세요.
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
