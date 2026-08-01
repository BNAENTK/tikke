// TikTok LIVE 리그 조각컷 — 실시간 조회
import React, { useState, useEffect, useCallback } from "react";

interface CutoffEntry {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  /** 실측이 없어 어제 곡선·리그 진행률로 계산한 값 — 화면에 ≈로 구분 표시 */
  estimated?: boolean;
}

interface LeagueCutoffData {
  today: CutoffEntry[];
  yesterday: CutoffEntry[];
  yesterdaySameTime: CutoffEntry[];
}

type CutoffResponse = Record<string, LeagueCutoffData>;

type TikkeWindow = {
  tikke?: {
    league?: {
      cutoffs: () => Promise<{ data?: unknown; error?: string }>;
      userTier: (username: string) => Promise<{ classType?: number; error?: string }>;
    };
    live?: { getStatus: () => Promise<{ status: string; username: string | null }> };
  };
};

interface ColDef {
  percentile: number;
  label: string;
  color: string;
}

interface TierGroup {
  name: string;
  color: string;
  bg: string;
  border: string;
  classTypes: number[];
  cols: ColDef[];
}

const COL_1PCT:  ColDef = { percentile: 1,  label: "상위 1% (+3)",   color: "#FFD700" };
const COL_10PCT_A: ColDef = { percentile: 10, label: "상위 10% (+2)",  color: "#A78BFA" };
const COL_20PCT_A: ColDef = { percentile: 20, label: "상위 20% (+1)",  color: "#60A5FA" };
const COL_60PCT: ColDef = { percentile: 60, label: "상위 60% (유지)", color: "#F97316" };
const COL_70PCT: ColDef = { percentile: 70, label: "상위 70% (유지)", color: "#F97316" };
const COL_80PCT: ColDef = { percentile: 80, label: "상위 80% (유지)", color: "#F97316" };
const COL_10PCT_C: ColDef = { percentile: 10, label: "상위 10% (+2)",  color: "#A78BFA" };
const COL_20PCT_C: ColDef = { percentile: 20, label: "상위 20% (+1)",  color: "#60A5FA" };
const COL_10PCT_D: ColDef = { percentile: 10, label: "상위 10% (+2)",  color: "#A78BFA" };
const COL_20PCT_D: ColDef = { percentile: 20, label: "상위 20% (+1)",  color: "#60A5FA" };

const TIER_GROUPS: TierGroup[] = [
  {
    name: "A리그", color: "#FFD700",
    bg: "rgba(255,215,0,0.06)", border: "rgba(255,215,0,0.2)",
    classTypes: [2000, 1900, 1800],
    cols: [COL_1PCT, COL_10PCT_A, COL_20PCT_A, COL_60PCT],
  },
  {
    name: "B리그", color: "#A78BFA",
    bg: "rgba(167,139,250,0.06)", border: "rgba(167,139,250,0.2)",
    classTypes: [1500, 1400, 1300, 1200, 1100],
    cols: [COL_1PCT, COL_10PCT_A, COL_20PCT_A, COL_70PCT],
  },
  {
    name: "C리그", color: "#60A5FA",
    bg: "rgba(96,165,250,0.06)", border: "rgba(96,165,250,0.2)",
    classTypes: [1000, 900, 800, 700, 600],
    cols: [COL_10PCT_C, COL_20PCT_C, COL_80PCT],
  },
  {
    name: "D리그", color: "#34D399",
    bg: "rgba(52,211,153,0.06)", border: "rgba(52,211,153,0.2)",
    classTypes: [500, 400, 300, 200, 100],
    cols: [COL_10PCT_D, COL_20PCT_D],
  },
];

function getEstimated(entries: CutoffEntry[], percentile: number): boolean {
  return !!entries.find((e) => e.percentile === percentile)?.estimated;
}

function getScore(entries: CutoffEntry[], percentile: number): number | null {
  return entries.find((e) => e.percentile === percentile)?.cutoff_score ?? null;
}

function formatScore(score: number | null): string {
  if (score === null) return "—";
  if (score >= 1_000_000) return `${(score / 1_000_000).toFixed(1)}M`;
  if (score >= 1_000) return `${(score / 1_000).toFixed(1)}K`;
  return String(score);
}

function diffColor(diff: number): string {
  return diff > 0 ? "#f87171" : "#34D399";
}

function ScoreCell({
  todayScore, sameTimeScore, finalScore, color, estimated,
}: {
  todayScore: number | null;
  sameTimeScore: number | null;
  finalScore: number | null;
  color: string;
  estimated?: boolean;
}): React.ReactElement {
  if (todayScore === null) {
    return <div style={{ color: "var(--text-muted)", fontSize: 12 }}>—</div>;
  }
  const stDiff = sameTimeScore !== null ? todayScore - sameTimeScore : null;
  const finDiff = finalScore !== null ? todayScore - finalScore : null;

  // "전날 동시간"이 6글자라 52px에서는 줄바꿈된다 — 폭을 늘리고 한 줄 고정
  const subLabel: React.CSSProperties = {
    fontSize: 10, color: "rgba(255,255,255,0.3)",
    minWidth: 62, whiteSpace: "nowrap", flexShrink: 0,
  };
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      {/* 실시간 + 전날 동시간 대비 차이(▲▼) */}
      <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
        <span style={{ fontWeight: 700, color, fontSize: 13 }}>{formatScore(todayScore)}</span>
        {estimated && (
          <span
            title="실측이 없어 어제 곡선과 리그 진행률로 계산한 값입니다. 실측값보다 오차가 큽니다."
            style={{
              fontSize: 9, fontWeight: 700, color: "rgba(255,255,255,0.45)",
              background: "rgba(255,255,255,0.08)", border: "1px solid rgba(255,255,255,0.12)",
              borderRadius: 4, padding: "0 4px", lineHeight: "14px", flexShrink: 0,
            }}
          >추정</span>
        )}
        {stDiff !== null && stDiff !== 0 && (
          <span style={{ fontSize: 10, fontWeight: 600, color: diffColor(stDiff) }}>
            {stDiff > 0 ? "▲" : "▼"}{formatScore(Math.abs(stDiff))}
          </span>
        )}
      </div>
      {/* 전날 동시간 절대값 */}
      {sameTimeScore !== null && (
        <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
          <span style={subLabel}>전날 동시간</span>
          <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{formatScore(sameTimeScore)}</span>
        </div>
      )}
      {/* 어제 최종 절대값 + 차이 */}
      {finalScore !== null && (
        <div style={{ display: "flex", alignItems: "center", gap: 3 }}>
          <span style={subLabel}>어제 최종</span>
          <span style={{ fontSize: 10, color: "var(--text-muted)" }}>{formatScore(finalScore)}</span>
          {finDiff !== null && finDiff !== 0 && (
            <span style={{ fontSize: 9, color: diffColor(finDiff) }}>
              ({finDiff > 0 ? "+" : "-"}{formatScore(Math.abs(finDiff))})
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function LeagueGroup({ group, data, myClassType }: { group: TierGroup; data: CutoffResponse; myClassType: number | null }): React.ReactElement {
  const gridCols = `70px ${group.cols.map(() => "1fr").join(" ")}`;

  return (
    <div>
      <div style={{
        fontSize: 12, fontWeight: 700, color: group.color,
        textTransform: "uppercase", letterSpacing: 0.6,
        marginBottom: 8, paddingLeft: 2,
      }}>
        {group.name}
      </div>
      <div style={{
        background: "var(--surface)",
        border: `1px solid ${group.border}`,
        borderRadius: 10, overflow: "hidden",
      }}>
        <div style={{
          display: "grid", gridTemplateColumns: gridCols,
          padding: "8px 14px", gap: 8,
          background: group.bg,
          borderBottom: `1px solid ${group.border}`,
          fontSize: 10, fontWeight: 700,
        }}>
          <div style={{ color: "var(--text-muted)" }}>리그</div>
          {group.cols.map((col) => (
            <div key={col.percentile} style={{ color: col.color }}>{col.label}</div>
          ))}
        </div>

        {group.classTypes.map((ct, idx) => {
          const entry = data[String(ct)];
          if (!entry) return null;
          const { today, yesterday, yesterdaySameTime } = entry;
          const tierId = today[0]?.league_tier_id ?? String(ct);
          const isMyLeague = myClassType === ct;

          return (
            <div
              key={ct}
              style={{
                display: "grid", gridTemplateColumns: gridCols,
                padding: "10px 14px", gap: 8, alignItems: "start",
                borderBottom: idx < group.classTypes.length - 1
                  ? "1px solid var(--border)" : "none",
                ...(isMyLeague ? {
                  outline: "2px solid #FF0050",
                  outlineOffset: "-2px",
                  background: "rgba(255,0,80,0.06)",
                } : {}),
              }}
            >
              <div>
                <span style={{
                  display: "inline-block",
                  padding: "3px 9px", borderRadius: 6,
                  background: group.bg, border: `1px solid ${group.border}`,
                  color: group.color, fontWeight: 800, fontSize: 13,
                }}>
                  {tierId}
                </span>
              </div>
              {group.cols.map((col) => (
                <ScoreCell
                  key={col.percentile}
                  todayScore={getScore(today, col.percentile)}
                  sameTimeScore={getScore(yesterdaySameTime, col.percentile)}
                  finalScore={getScore(yesterday, col.percentile)}
                  color={col.color}
                  estimated={getEstimated(today, col.percentile)}
                />
              ))}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function LeagueCutoffs(): React.ReactElement {
  const [data, setData] = useState<CutoffResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tempWarn, setTempWarn] = useState<string | null>(null);
  const [usingFallback, setUsingFallback] = useState(false);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);
  const [myClassType, setMyClassType] = useState<number | null>(null);
  const [connectedUsername, setConnectedUsername] = useState<string | null>(null);
  const retryTimerRef = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  const dataRef = React.useRef<CutoffResponse | null>(null);

  const fetchData = useCallback(async (isRetry = false): Promise<void> => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.league?.cutoffs) {
      setError("API 사용 불가"); setLoading(false); return;
    }
    try {
      const result = await tikke.league.cutoffs();
      if (result.error) {
        const is403 = result.error.includes("403") || result.error.includes("Access denied");
        if (is403 && dataRef.current) {
          setTempWarn("일시적 접근 제한 (자동 재시도 중...)");
          if (!isRetry) {
            retryTimerRef.current = setTimeout(() => void fetchData(true), 60_000);
          }
        } else {
          setError(result.error);
        }
        return;
      }
      const parsed = result.data as CutoffResponse;
      dataRef.current = parsed;
      setData(parsed);
      setLastUpdated(new Date());
      setError(null);
      setTempWarn(null);
      setUsingFallback(!!(result as { usingFallback?: boolean }).usingFallback);
    } catch (e) {
      if (dataRef.current) { setTempWarn("일시적 오류 — 다음 갱신 시 재시도"); }
      else { setError(String(e)); }
    } finally {
      setLoading(false);
    }
  }, []); // data 의존성 제거 → 5분 interval만 동작

  useEffect(() => {
    void fetchData();
    const t = setInterval(() => void fetchData(), 5 * 60 * 1000);
    return () => {
      clearInterval(t);
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    };
  }, []); // 마운트 1회만 실행, fetchData는 stable ref

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.live?.getStatus) return;

    async function detectLeague(): Promise<void> {
      const status = await tikke!.live!.getStatus();
      const username = status.username;
      if (!username) { setConnectedUsername(null); return; }
      setConnectedUsername(username);

      if (!tikke!.league?.userTier) return;
      const result = await tikke!.league!.userTier(username);
      if (result.classType != null) setMyClassType(result.classType);
    }

    void detectLeague();
    const t = setInterval(() => void detectLeague(), 30_000);
    return () => clearInterval(t);
  }, []);

  const fmtTime = (d: Date): string =>
    d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <div style={{ padding: 24, overflowY: "auto", flex: 1, display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", flexWrap: "wrap", gap: 8 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, marginBottom: 2 }}>리그 조각컷</h1>
          <p style={{ color: "var(--text-muted)", fontSize: 13 }}>
            TikTok LIVE 리그별 실시간 조각컷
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

      <div style={{
        display: "flex", gap: 16, flexWrap: "wrap",
        padding: "8px 12px",
        background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8,
      }}>
        {[
          { label: "상위 1% (+3)",  color: "#FFD700" },
          { label: "상위 10% (+2)", color: "#A78BFA" },
          { label: "상위 20% (+1)", color: "#60A5FA" },
          { label: "상위 60-80% (유지)", color: "#F97316" },
        ].map((l) => (
          <div key={l.label} style={{ display: "flex", alignItems: "center", gap: 5, fontSize: 11, color: "var(--text-muted)" }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: l.color, flexShrink: 0 }} />
            {l.label}
          </div>
        ))}
        <div style={{ fontSize: 11, color: "var(--text-muted)", display: "flex", alignItems: "center", gap: 4, marginLeft: "auto" }}>
          <span style={{ color: "#f87171" }}>▲</span>/<span style={{ color: "#34D399" }}>▼</span>
          = 전날 동시간 대비 &nbsp;·&nbsp; 아래: 전날 동시간 / 어제 최종 값
        </div>
      </div>

      {usingFallback && (
        <div style={{ padding: "6px 12px", background: "rgba(96,165,250,0.06)", border: "1px solid rgba(96,165,250,0.2)", borderRadius: 6, fontSize: 11, color: "#60A5FA" }}>
          ℹ 오늘 데이터 집계 전 — 어제 최종 조각컷 표시 중
        </div>
      )}
      {tempWarn && (
        <div style={{ padding: "6px 12px", background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)", borderRadius: 6, fontSize: 11, color: "#FBBF24" }}>
          ⚠ {tempWarn}
        </div>
      )}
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

      <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 12px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)", flexShrink: 0 }}>내 리그</span>
        {connectedUsername && (
          <span style={{ fontSize: 11, color: "var(--primary)", fontFamily: "monospace" }}>@{connectedUsername}</span>
        )}
        <select
          value={myClassType ?? ""}
          onChange={(e) => setMyClassType(e.target.value ? Number(e.target.value) : null)}
          style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "3px 8px", color: "var(--text)", fontSize: 12, outline: "none" }}
        >
          <option value="">선택 안 함</option>
          {TIER_GROUPS.map((g) => (
            <optgroup key={g.name} label={g.name}>
              {g.classTypes.map((ct) => {
                const tierId = data ? (data[String(ct)]?.today[0]?.league_tier_id ?? String(ct)) : String(ct);
                return <option key={ct} value={ct}>{tierId}</option>;
              })}
            </optgroup>
          ))}
        </select>
        {myClassType && (
          <button onClick={() => setMyClassType(null)} style={{ background: "none", border: "none", color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}>✕</button>
        )}
      </div>

      {data && TIER_GROUPS.map((group) => (
        <LeagueGroup key={group.name} group={group} data={data} myClassType={myClassType} />
      ))}

      <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", paddingBottom: 8 }}>
        5분마다 자동 갱신
      </div>
    </div>
  );
}
