// TikTok LIVE 리그 조각컷 — tikdo.kr API 실시간 조회
import React, { useState, useEffect, useCallback } from "react";

interface CutoffEntry {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
}

interface LeagueCutoffData {
  today: CutoffEntry[];
  yesterdaySameTime: CutoffEntry[];
}

type CutoffResponse = Record<string, LeagueCutoffData>;

type TikkeWindow = {
  tikke?: {
    league?: {
      cutoffs: () => Promise<{ data?: unknown; error?: string }>;
    };
  };
};

const LEAGUE_TYPES = [
  2000, 1900, 1800,
  1500, 1400, 1300, 1200, 1100,
  1000, 900, 800, 700, 600,
  500, 400, 300, 200, 100,
];

const TIER_GROUPS = [
  { name: "A리그", color: "#FFD700", bg: "rgba(255,215,0,0.06)", border: "rgba(255,215,0,0.2)", classTypes: [2000, 1900, 1800] },
  { name: "B리그", color: "#A78BFA", bg: "rgba(167,139,250,0.06)", border: "rgba(167,139,250,0.2)", classTypes: [1500, 1400, 1300, 1200, 1100] },
  { name: "C리그", color: "#60A5FA", bg: "rgba(96,165,250,0.06)", border: "rgba(96,165,250,0.2)", classTypes: [1000, 900, 800, 700, 600] },
  { name: "D리그", color: "#34D399", bg: "rgba(52,211,153,0.06)", border: "rgba(52,211,153,0.2)", classTypes: [500, 400, 300, 200, 100] },
];

function getScore(entries: CutoffEntry[], percentile: number): number | null {
  return entries.find((e) => e.percentile === percentile)?.cutoff_score ?? null;
}

function formatScore(score: number | null): string {
  if (score === null) return "—";
  if (score >= 100000000) return `${(score / 100000000).toFixed(1)}억`;
  if (score >= 10000) return `${(score / 10000).toFixed(1)}만`;
  return score.toLocaleString();
}

function DiffBadge({ today, compare }: { today: number | null; compare: number | null }): React.ReactElement | null {
  if (today === null || compare === null) return null;
  const diff = today - compare;
  if (diff === 0) return <span style={{ fontSize: 10, color: "var(--text-muted)" }}>±0</span>;
  const up = diff > 0;
  return (
    <span style={{ fontSize: 10, color: up ? "#f87171" : "#34D399", marginLeft: 4 }}>
      {up ? "▲" : "▼"}{formatScore(Math.abs(diff))}
    </span>
  );
}

export function LeagueCutoffs(): React.ReactElement {
  const [data, setData] = useState<CutoffResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchData = useCallback(async (): Promise<void> => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.league?.cutoffs) { setError("API 사용 불가"); setLoading(false); return; }
    try {
      const result = await tikke.league.cutoffs();
      if (result.error) { setError(result.error); return; }
      setData(result.data as CutoffResponse);
      setLastUpdated(new Date());
      setError(null);
    } catch (e) {
      setError(String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData();
    const t = setInterval(() => void fetchData(), 5 * 60 * 1000);
    return () => clearInterval(t);
  }, [fetchData]);

  const fmtTime = (d: Date): string =>
    d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <div style={{ padding: 24, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
      {/* Header */}
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 2 }}>리그 조각컷</h1>
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
            TikTok LIVE 리그별 실시간 승급·유지 기준 점수
          </p>
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          {lastUpdated && (
            <span style={{ fontSize: 11, color: "var(--text-muted)" }}>
              {fmtTime(lastUpdated)} 기준
            </span>
          )}
          <button
            onClick={() => { setLoading(true); void fetchData(); }}
            disabled={loading}
            style={{
              padding: "6px 14px", borderRadius: 6, fontSize: 12, fontWeight: 600,
              background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)",
              color: "var(--primary)", cursor: loading ? "not-allowed" : "pointer",
            }}
          >
            {loading ? "로딩 중..." : "새로고침"}
          </button>
        </div>
      </div>

      {/* Legend */}
      <div style={{ display: "flex", gap: 16, flexWrap: "wrap" }}>
        {[
          { label: "상위 1%", color: "#FFD700" },
          { label: "상위 10% 승급선", color: "#A78BFA" },
          { label: "상위 20% 유지선", color: "#60A5FA" },
        ].map((l) => (
          <div key={l.label} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "var(--text-muted)" }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: l.color }} />
            {l.label}
          </div>
        ))}
        <div style={{ fontSize: 11, color: "var(--text-muted)" }}>
          ▲▼ = 어제 동시간 대비
        </div>
      </div>

      {error && (
        <div style={{ padding: "10px 14px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 8, fontSize: 13, color: "#f87171" }}>
          오류: {error}
        </div>
      )}

      {loading && !data && (
        <div style={{ textAlign: "center", padding: 40, color: "var(--text-muted)", fontSize: 13 }}>
          데이터 로딩 중...
        </div>
      )}

      {data && TIER_GROUPS.map((group) => (
        <div key={group.name}>
          {/* Group header */}
          <div style={{
            fontSize: 12, fontWeight: 700, color: group.color,
            textTransform: "uppercase", letterSpacing: 0.5,
            marginBottom: 8, paddingLeft: 2,
          }}>
            {group.name}
          </div>

          {/* Table */}
          <div style={{
            background: "var(--surface)",
            border: `1px solid ${group.border}`,
            borderRadius: 10,
            overflow: "hidden",
          }}>
            {/* Table header */}
            <div style={{
              display: "grid",
              gridTemplateColumns: "80px 1fr 1fr 1fr",
              padding: "8px 16px",
              background: group.bg,
              borderBottom: `1px solid ${group.border}`,
              fontSize: 11, fontWeight: 700, color: "var(--text-muted)",
              gap: 8,
            }}>
              <div>리그</div>
              <div style={{ color: "#FFD700" }}>상위 1%</div>
              <div style={{ color: "#A78BFA" }}>상위 10% 승급</div>
              <div style={{ color: "#60A5FA" }}>상위 20% 유지</div>
            </div>

            {/* Rows */}
            {group.classTypes.map((ct, idx) => {
              const entry = data[String(ct)];
              if (!entry) return null;
              const today = entry.today;
              const cmp = entry.yesterdaySameTime;

              const s1 = getScore(today, 1);
              const s10 = getScore(today, 10);
              const s20 = getScore(today, 20);
              const c1 = getScore(cmp, 1);
              const c10 = getScore(cmp, 10);
              const c20 = getScore(cmp, 20);
              const tierId = today[0]?.league_tier_id ?? String(ct);

              return (
                <div
                  key={ct}
                  style={{
                    display: "grid",
                    gridTemplateColumns: "80px 1fr 1fr 1fr",
                    padding: "10px 16px",
                    borderBottom: idx < group.classTypes.length - 1 ? "1px solid var(--border)" : "none",
                    gap: 8,
                    alignItems: "center",
                    fontSize: 13,
                  }}
                >
                  {/* Tier badge */}
                  <div>
                    <span style={{
                      display: "inline-block",
                      padding: "3px 10px",
                      borderRadius: 6,
                      background: group.bg,
                      border: `1px solid ${group.border}`,
                      color: group.color,
                      fontWeight: 800,
                      fontSize: 13,
                    }}>
                      {tierId}
                    </span>
                  </div>

                  {/* Top 1% */}
                  <div style={{ color: "var(--text)", fontWeight: 600 }}>
                    {s1 !== null ? (
                      <>
                        <span>{formatScore(s1)}</span>
                        <DiffBadge today={s1} compare={c1} />
                      </>
                    ) : <span style={{ color: "var(--text-muted)" }}>—</span>}
                  </div>

                  {/* Top 10% */}
                  <div style={{ fontWeight: 700 }}>
                    {s10 !== null ? (
                      <>
                        <span style={{ color: "#A78BFA" }}>{formatScore(s10)}</span>
                        <DiffBadge today={s10} compare={c10} />
                      </>
                    ) : <span style={{ color: "var(--text-muted)" }}>—</span>}
                  </div>

                  {/* Top 20% */}
                  <div>
                    {s20 !== null ? (
                      <>
                        <span style={{ color: "#60A5FA" }}>{formatScore(s20)}</span>
                        <DiffBadge today={s20} compare={c20} />
                      </>
                    ) : <span style={{ color: "var(--text-muted)" }}>—</span>}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ))}

      <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", paddingBottom: 8 }}>
        5분마다 자동 갱신 · 출처: tikdo.kr
      </div>
    </div>
  );
}
