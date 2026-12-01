// 리그 조각컷 웹 페이지 — 비밀번호 보호 + 실시간 조회
import React, { useState, useEffect, useCallback } from "react";

const WORKER = "https://api.tikke.kr";
// 비밀번호는 base64로 저장 (소스 평문 노출 방지)
const PW_B64 = "Ym5hZHBkbHdqc3Rs";
const SESSION_KEY = "tikke_cutoffs_auth";

interface CutoffEntry {
  class_type: number;
  percentile: number;
  cutoff_score: number;
  league_tier_id: string;
  /** 이 값을 만든 측정 시각. 하위 컷은 갱신이 드문드문해 언제 잰 값인지 같이 보여 준다 */
  measured_at?: string;
}
interface LeagueCutoffData {
  today: CutoffEntry[];
  yesterday: CutoffEntry[];
  yesterdaySameTime: CutoffEntry[];
  /** 지난주 같은 요일 최종 / 그 시각. 보존 15일 전/데이터 없으면 빈 배열이거나 생략될 수 있다. */
  lastWeek?: CutoffEntry[];
  lastWeekSameTime?: CutoffEntry[];
}
type CutoffResponse = Record<string, LeagueCutoffData>;

/** alt = 같은 칸을 채울 수 있는 옛 퍼센타일(A 유지컷 60% → 50% 전환 때문에 생겼다). */
interface ColDef { percentile: number; alt?: number; label: string; color: string }
interface TierGroup { name: string; color: string; bg: string; border: string; classTypes: number[]; cols: ColDef[] }

const C1:   ColDef = { percentile: 1,  label: "상위 1%",          color: "#FFD700" };
const C10:  ColDef = { percentile: 10, label: "상위 10% 승급",     color: "#A78BFA" };
const C20:  ColDef = { percentile: 20, label: "상위 20% 유지",     color: "#60A5FA" };
// A 유지컷: tikdo parity — 외부·현 틱톡 안내가 60% 를 쓴다. 60% 우선, 50% 는 폴백.
const CA_MAINT: ColDef = { percentile: 60, alt: 50, label: "60% 강등방어", color: "#F97316" };
const C70:  ColDef = { percentile: 70, label: "70% 강등방어",      color: "#F97316" };
const C80:  ColDef = { percentile: 80, label: "80% 강등방어",      color: "#F97316" };

const GROUPS: TierGroup[] = [
  { name: "A리그", color: "#FFD700", bg: "rgba(255,215,0,0.06)",    border: "rgba(255,215,0,0.2)",    classTypes: [2000,1900,1800],           cols: [C1,C10,C20,CA_MAINT] },
  { name: "B리그", color: "#A78BFA", bg: "rgba(167,139,250,0.06)",  border: "rgba(167,139,250,0.2)",  classTypes: [1500,1400,1300,1200,1100], cols: [C1,C10,C20,C70] },
  { name: "C리그", color: "#60A5FA", bg: "rgba(96,165,250,0.06)",   border: "rgba(96,165,250,0.2)",   classTypes: [1000,900,800,700,600],     cols: [C10,C20,C80] },
  { name: "D리그", color: "#34D399", bg: "rgba(52,211,153,0.06)",   border: "rgba(52,211,153,0.2)",   classTypes: [500,400,300,200,100],      cols: [C10,C20] },
];

/** 그 칸에 해당하는 행 — 주 퍼센타일이 없으면 alt(구형 퍼센타일)로 찾는다. */
function findEntry(entries: CutoffEntry[], col: ColDef): CutoffEntry | undefined {
  return entries.find((e) => e.percentile === col.percentile)
    ?? (col.alt != null ? entries.find((e) => e.percentile === col.alt) : undefined);
}
function getScore(entries: CutoffEntry[], col: ColDef): number | null {
  return findEntry(entries, col)?.cutoff_score ?? null;
}
function getAt(entries: CutoffEntry[], col: ColDef): string | null {
  return findEntry(entries, col)?.measured_at ?? null;
}
/**
 * 잰 지 얼마나 됐는지.
 *
 * 강등방어선(50·70·80%)은 순위표에 안 잡혀 앵커 계정이 틱톡에서 직접 받는 안내로만 얻는다.
 * 그래서 칸마다 10~20분씩 비고, 피크 시간대엔 그사이 분당 1% 넘게 오른다
 * (실측 2026-08-26 B리그 70%: 5분에 +8.1%). 숫자만 보면 지금 값으로 착각한다.
 */
function agoText(iso: string | null): string | null {
  if (!iso) return null;
  const min = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (!Number.isFinite(min) || min < 0) return null;
  if (min < 1) return "방금";
  if (min < 60) return `${min}분 전`;
  return `${Math.floor(min / 60)}시간 전`;
}
function fmt(score: number | null): string {
  if (score === null) return "—";
  if (score >= 100_000_000) return `${(score / 100_000_000).toFixed(1)}억`;
  if (score >= 10_000) return `${(score / 10_000).toFixed(1)}만`;
  return score.toLocaleString();
}

function ScoreCell({ today, st, yd, lwst, lw, color, at, stale }: {
  today: number|null; st: number|null; yd: number|null;
  lwst?: number|null; lw?: number|null; color: string;
  at?: string|null; stale?: boolean;
}): React.ReactElement {
  if (today === null) return <div style={{ color: "rgba(255,255,255,0.3)", fontSize: 13 }}>—</div>;
  const ago = stale ? agoText(at ?? null) : null;
  const stDiff = st !== null ? today - st : null;
  const ydDiff = yd !== null ? today - yd : null;
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 2 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 5 }}>
        <span style={{ fontWeight: 700, color, fontSize: 14 }}>{fmt(today)}</span>
        {stDiff !== null && stDiff !== 0 && (
          <span style={{ fontSize: 11, fontWeight: 600, color: stDiff > 0 ? "#f87171" : "#34D399" }}>
            {stDiff > 0 ? "▲" : "▼"}{fmt(Math.abs(stDiff))}
          </span>
        )}
      </div>
      {ago && (
        <div style={{ fontSize: 9.5, color: "rgba(255,255,255,0.4)" }}
             title="강등방어선은 앵커 계정이 받은 안내로만 잽니다. 그사이 컷이 오를 수 있습니다.">
          {ago} 기준
        </div>
      )}
      {yd !== null && (
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.25)" }}>어제</span>
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.45)" }}>{fmt(yd)}</span>
          {ydDiff !== null && ydDiff !== 0 && (
            <span style={{ fontSize: 9, color: ydDiff > 0 ? "#f87171" : "#34D399" }}>
              ({ydDiff > 0 ? "+" : ""}{fmt(ydDiff)})
            </span>
          )}
        </div>
      )}
      {lwst != null && (
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.2)" }}>저번주 지금</span>
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.4)" }}>{fmt(lwst)}</span>
        </div>
      )}
      {lw != null && (
        <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.2)" }}>저번주</span>
          <span style={{ fontSize: 10, color: "rgba(255,255,255,0.4)" }}>{fmt(lw)}</span>
        </div>
      )}
    </div>
  );
}

function CutoffsContent(): React.ReactElement {
  const [data, setData] = useState<CutoffResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [lastUpdated, setLastUpdated] = useState<Date | null>(null);

  const fetchData = useCallback(async () => {
    try {
      const res = await fetch(`${WORKER}/league/cutoffs`);
      if (!res.ok) {
        const body = await res.json().catch(() => ({})) as { error?: string };
        setError(`데이터 로드 실패 (${res.status})${body.error ? `: ${body.error}` : ""}`);
        return;
      }

      const json = await res.json() as CutoffResponse;
      setData(json);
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

  const fmtTime = (d: Date) =>
    d.toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", second: "2-digit" });

  return (
    <div style={{ maxWidth: 1100, margin: "0 auto", padding: "40px 24px", display: "flex", flexDirection: "column", gap: 20 }}>
      {/* 헤더 */}
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 28, fontWeight: 900, letterSpacing: "-1px", marginBottom: 4 }}>🏆 리그 조각컷</h1>
          <p style={{ color: "var(--text-muted)", fontSize: 14 }}>TikTok LIVE 리그별 실시간 승급·유지·강등 기준 점수</p>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          {lastUpdated && (
            <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{fmtTime(lastUpdated)} 기준</span>
          )}
          <button
            onClick={() => { setLoading(true); void fetchData(); }}
            disabled={loading}
            style={{
              padding: "7px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600,
              background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)",
              color: "#00F2EA", cursor: loading ? "not-allowed" : "pointer",
            }}
          >
            {loading ? "로딩..." : "새로고침"}
          </button>
        </div>
      </div>

      {/* 범례 */}
      <div style={{
        display: "flex", gap: 16, flexWrap: "wrap", padding: "10px 16px",
        background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, fontSize: 12,
      }}>
        {[
          { c: "#FFD700", l: "상위 1% (엘리트)" },
          { c: "#A78BFA", l: "상위 10% 승급선" },
          { c: "#60A5FA", l: "상위 20% 유지선" },
          { c: "#F97316", l: "60~80% 강등방어선" },
        ].map(({ c, l }) => (
          <div key={l} style={{ display: "flex", alignItems: "center", gap: 5, color: "var(--text-muted)" }}>
            <div style={{ width: 8, height: 8, borderRadius: 2, background: c, flexShrink: 0 }} />
            {l}
          </div>
        ))}
        <div style={{ marginLeft: "auto", color: "var(--text-muted)", display: "flex", gap: 4 }}>
          <span style={{ color: "#f87171" }}>▲</span>/<span style={{ color: "#34D399" }}>▼</span>
          = 어제 동시간 실시간 비교 · 아래 줄 = 어제 최종 / 저번주
        </div>
      </div>

      {error && (
        <div style={{ padding: "12px 16px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 8, color: "#f87171", fontSize: 13 }}>
          오류: {error}
        </div>
      )}

      {loading && !data && (
        <div style={{ textAlign: "center", padding: 60, color: "var(--text-muted)" }}>데이터 로딩 중...</div>
      )}

      {data && GROUPS.map((group) => {
        const grid = `70px ${group.cols.map(() => "1fr").join(" ")}`;
        return (
          <div key={group.name}>
            <div style={{ fontSize: 12, fontWeight: 700, color: group.color, letterSpacing: 0.6, marginBottom: 8, paddingLeft: 2 }}>
              {group.name}
            </div>
            <div style={{ background: "var(--surface)", border: `1px solid ${group.border}`, borderRadius: 12, overflow: "hidden" }}>
              {/* 헤더 행 */}
              <div style={{ display: "grid", gridTemplateColumns: grid, padding: "8px 16px", gap: 8, background: group.bg, borderBottom: `1px solid ${group.border}`, fontSize: 11, fontWeight: 700 }}>
                <div style={{ color: "rgba(255,255,255,0.4)" }}>리그</div>
                {group.cols.map((col) => (
                  <div key={col.percentile} style={{ color: col.color }}>{col.label}</div>
                ))}
              </div>
              {/* 데이터 행 */}
              {group.classTypes.map((ct, idx) => {
                const entry = data[String(ct)];
                if (!entry) return null;
                const { today, yesterday, yesterdaySameTime, lastWeek = [], lastWeekSameTime = [] } = entry;
                const tierId = today[0]?.league_tier_id ?? String(ct);
                return (
                  <div
                    key={ct}
                    style={{
                      display: "grid", gridTemplateColumns: grid,
                      padding: "12px 16px", gap: 8, alignItems: "start",
                      borderBottom: idx < group.classTypes.length - 1 ? "1px solid var(--border)" : "none",
                    }}
                  >
                    <div>
                      <span style={{
                        display: "inline-block", padding: "3px 10px", borderRadius: 6,
                        background: group.bg, border: `1px solid ${group.border}`,
                        color: group.color, fontWeight: 800, fontSize: 13,
                      }}>
                        {tierId}
                      </span>
                    </div>
                    {group.cols.map((col) => (
                      <ScoreCell
                        key={col.percentile}
                        today={getScore(today, col)}
                        st={getScore(yesterdaySameTime, col)}
                        yd={getScore(yesterday, col)}
                        lwst={getScore(lastWeekSameTime, col)}
                        lw={getScore(lastWeek, col)}
                        color={col.color}
                        at={getAt(today, col)}
                        stale={col.percentile >= 50}
                      />
                    ))}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}

      <div style={{ fontSize: 11, color: "var(--text-muted)", textAlign: "center", paddingBottom: 16 }}>
        5분마다 자동 갱신
      </div>
    </div>
  );
}

function PasswordGate({ onAuth }: { onAuth: () => void }): React.ReactElement {
  const [pw, setPw] = useState("");
  const [error, setError] = useState(false);

  function handleSubmit(e: React.FormEvent): void {
    e.preventDefault();
    if (pw === atob(PW_B64)) {
      sessionStorage.setItem(SESSION_KEY, "1");
      onAuth();
    } else {
      setError(true);
      setPw("");
    }
  }

  return (
    <div style={{
      minHeight: "100vh", display: "flex", alignItems: "center", justifyContent: "center",
      background: "var(--bg)",
    }}>
      <div style={{
        width: 340, padding: "36px 32px",
        background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 16,
        display: "flex", flexDirection: "column", gap: 20,
      }}>
        <div style={{ textAlign: "center" }}>
          <div style={{ fontSize: 36, marginBottom: 12 }}>🏆</div>
          <h1 style={{ fontSize: 20, fontWeight: 800, marginBottom: 6 }}>리그 조각컷</h1>
          <p style={{ fontSize: 13, color: "var(--text-muted)" }}>접근하려면 비밀번호를 입력하세요.</p>
        </div>
        <form onSubmit={handleSubmit} style={{ display: "flex", flexDirection: "column", gap: 12 }}>
          <input
            type="password"
            value={pw}
            onChange={(e) => { setPw(e.target.value); setError(false); }}
            placeholder="비밀번호"
            autoFocus
            style={{
              padding: "10px 14px", borderRadius: 8, fontSize: 14,
              background: "var(--surface-2)",
              border: `1px solid ${error ? "#f87171" : "rgba(255,255,255,0.1)"}`,
              color: "var(--text)", outline: "none",
              transition: "border-color 0.15s",
            }}
          />
          {error && (
            <div style={{ fontSize: 12, color: "#f87171", textAlign: "center" }}>
              비밀번호가 올바르지 않습니다.
            </div>
          )}
          <button
            type="submit"
            disabled={!pw.trim()}
            style={{
              padding: "10px", borderRadius: 8, fontSize: 14, fontWeight: 700,
              background: pw.trim() ? "#00F2EA" : "rgba(0,242,234,0.2)",
              color: pw.trim() ? "#000" : "rgba(0,242,234,0.4)",
              border: "none", cursor: pw.trim() ? "pointer" : "not-allowed",
              transition: "background 0.15s, color 0.15s",
            }}
          >
            입장
          </button>
        </form>
      </div>
    </div>
  );
}

export function LeagueCutoffs(): React.ReactElement {
  const [authed, setAuthed] = useState(() => sessionStorage.getItem(SESSION_KEY) === "1");

  if (!authed) {
    return <PasswordGate onAuth={() => setAuthed(true)} />;
  }
  return (
    <div style={{ minHeight: "100vh", background: "var(--bg)", color: "var(--text)" }}>
      <CutoffsContent />
    </div>
  );
}
