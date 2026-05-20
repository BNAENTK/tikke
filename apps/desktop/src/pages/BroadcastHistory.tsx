// 방송 기록 페이지 — dev 모드 전용 (tikdo.kr Supabase + Tikke Supabase 결합)
import React, { useEffect, useState, useCallback } from "react";
import { createClient } from "@supabase/supabase-js";

// Tikke 자체 DB (방송 세션/선물)
const tikkeSb = createClient(
  "https://ihdubmvdpggiecnmhpsu.supabase.co",
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc"
);

// tikdo.kr DB (일별 랭킹/점수)
const srcSb = createClient(
  atob("aHR0cHM6Ly94c2FidGdza2V5a3Bpb2prZGRxbC5zdXBhYmFzZS5jbw=="),
  atob("ZXlKaGJHY2lPaUpJVXpJMU5pSXNJblI1Y0NJNklrcFhWQ0o5LmV5SnBjM01pT2lKemRYQmhZbUZ6WlNJc0luSmxaaUk2SW5oellXSjBaM05yWlhscmNHbHZhbXRrWkhGc0lpd2ljbTlzWlNJNkltRnViMjRpTENKcFlYUWlPakUzTlRneE9UTTVNellzSW1WNGNDSTZNakEzTXpjMk9Ua3pObjAuT0w2TXpSWTVjbjRzN3gtSENXT0RvcTQ2ZFd5WVp1eUxIR1JfRjhVZXhCRQ==")
);

type TikkeWindow = { tikke?: { live?: { getStatus: () => Promise<{ username: string | null }> } } };

interface DailyRecord {
  league_date: string;
  class_type: number;
  score: number;
  cur_user_percent: number;
  cur_class_stars: number;
  history_yn: string;
}

interface LiveSession {
  id: string;
  broadcaster_unique_id: string;
  started_at: string;
  ended_at: string | null;
  duration_seconds: number | null;
  total_diamonds: number;
  gift_count: number;
  like_count: number;
  peak_viewers: number;
  unique_gifters: number;
}

interface DayEntry {
  date: string;
  daily: DailyRecord | null;
  sessions: LiveSession[];
}

function fmt(n: number): string {
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}억`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}만`;
  return n.toLocaleString();
}

function dur(secs: number | null): string {
  if (!secs) return "—";
  const h = Math.floor(secs / 3600), m = Math.floor((secs % 3600) / 60);
  return h > 0 ? `${h}시간 ${m}분` : `${m}분`;
}

function Stars({ n }: { n: number }): React.ReactElement {
  return (
    <span>
      {[1, 2, 3].map((i) => (
        <span key={i} style={{ color: i <= n ? "#FFD700" : "rgba(255,255,255,0.2)", fontSize: 12 }}>★</span>
      ))}
    </span>
  );
}

const TIER: Record<number, string> = {
  2000: "A1", 1900: "A2", 1800: "A3",
  1500: "B1", 1400: "B2", 1300: "B3", 1200: "B4", 1100: "B5",
  1000: "C1", 900: "C2", 800: "C3", 700: "C4", 600: "C5",
  500: "D1", 400: "D2", 300: "D3", 200: "D4", 100: "D5",
};

const TIER_COLOR: Record<string, string> = {
  A: "#FFD700", B: "#A78BFA", C: "#60A5FA", D: "#34D399",
};

export function BroadcastHistory(): React.ReactElement {
  const [uniqueId, setUniqueId] = useState<string>("");
  const [input, setInput] = useState<string>("");
  const [entries, setEntries] = useState<DayEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [totalStats, setTotalStats] = useState<{ sessions: number; diamonds: number; days: number } | null>(null);

  // 연결된 아이디 자동 감지
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.live?.getStatus().then((s) => {
      if (s.username) { setUniqueId(s.username); setInput(s.username); }
    }).catch(() => {});
  }, []);

  const load = useCallback(async (uid: string) => {
    if (!uid.trim()) return;
    setLoading(true);
    setEntries([]);
    setTotalStats(null);

    // 두 데이터소스 병렬 조회
    const [dailyRes, sessionsRes] = await Promise.all([
      srcSb.from("tiktok_users")
        .select("league_date,class_type,score,cur_user_percent,cur_class_stars,history_yn")
        .eq("unique_id", uid.trim())
        .in("history_yn", ["Y", "N"])
        .order("league_date", { ascending: false })
        .limit(90),
      tikkeSb.from("live_sessions")
        .select("*")
        .eq("broadcaster_unique_id", uid.trim())
        .order("started_at", { ascending: false })
        .limit(200),
    ]);

    const dailyRows = (dailyRes.data ?? []) as DailyRecord[];
    const sessionRows = (sessionsRes.data ?? []) as LiveSession[];

    // 날짜별 합치기
    const dateMap = new Map<string, DayEntry>();

    for (const d of dailyRows) {
      dateMap.set(d.league_date, { date: d.league_date, daily: d, sessions: [] });
    }
    for (const s of sessionRows) {
      const date = s.started_at.slice(0, 10);
      if (!dateMap.has(date)) dateMap.set(date, { date, daily: null, sessions: [] });
      dateMap.get(date)!.sessions.push(s);
    }

    const sorted = Array.from(dateMap.values()).sort((a, b) => b.date.localeCompare(a.date));
    setEntries(sorted);

    const totalDiamonds = sessionRows.reduce((s, r) => s + (r.total_diamonds ?? 0), 0);
    setTotalStats({ sessions: sessionRows.length, diamonds: totalDiamonds, days: dailyRows.length });
    setLoading(false);
  }, []);

  useEffect(() => {
    if (uniqueId) void load(uniqueId);
  }, [uniqueId, load]);

  const card: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "12px 16px" };

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <h1 style={{ fontSize: 20, fontWeight: 700 }}>방송 기록</h1>
        <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 99, background: "rgba(251,191,36,0.15)", color: "#FBBF24", fontWeight: 700 }}>DEV</span>
      </div>

      {/* 아이디 입력 */}
      <div style={{ display: "flex", gap: 8 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") { setUniqueId(input); } }}
          placeholder="TikTok unique_id"
          style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 7, padding: "8px 12px", color: "var(--text)", fontSize: 13, outline: "none" }}
        />
        <button
          onClick={() => setUniqueId(input)}
          style={{ padding: "8px 18px", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 7, color: "var(--primary)", cursor: "pointer", fontSize: 13, fontWeight: 700 }}
        >조회</button>
      </div>

      {loading && <div style={{ color: "var(--text-muted)", fontSize: 13 }}>로딩 중...</div>}

      {/* 요약 */}
      {totalStats && (
        <div style={{ ...card, display: "flex", gap: 24 }}>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>기록된 방송일</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{totalStats.days}일</div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>Tikke 세션</div>
            <div style={{ fontSize: 22, fontWeight: 700 }}>{totalStats.sessions}회</div>
          </div>
          <div style={{ textAlign: "center" }}>
            <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>Tikke 누적 다이아</div>
            <div style={{ fontSize: 22, fontWeight: 700, color: "#FFD700" }}>💎 {fmt(totalStats.diamonds)}</div>
          </div>
        </div>
      )}

      {/* 날짜별 목록 */}
      {entries.map((entry) => {
        const d = entry.daily;
        const tierStr = d ? (TIER[d.class_type] ?? String(d.class_type)) : null;
        const tierColor = tierStr ? (TIER_COLOR[tierStr[0]] ?? "var(--text)") : "var(--text)";
        const totalSessionDiamonds = entry.sessions.reduce((s, r) => s + (r.total_diamonds ?? 0), 0);
        const totalSessionDur = entry.sessions.reduce((s, r) => s + (r.duration_seconds ?? 0), 0);

        return (
          <div key={entry.date} style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
            {/* 날짜 헤더 */}
            <div style={{ display: "flex", alignItems: "center", gap: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>
                {new Date(entry.date).toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" })}
              </span>
              {d && (
                <>
                  <span style={{ fontSize: 13, fontWeight: 700, color: tierColor, padding: "2px 8px", borderRadius: 5, background: `${tierColor}18`, border: `1px solid ${tierColor}40` }}>
                    {tierStr}
                  </span>
                  <Stars n={d.cur_class_stars} />
                  {d.score > 0 && (
                    <span style={{ fontSize: 12, color: "#60A5FA" }}>
                      {fmt(d.score)}점 · 상위 {d.cur_user_percent}%
                    </span>
                  )}
                  {d.history_yn === "N" && (
                    <span style={{ fontSize: 10, color: "#FBBF24", padding: "1px 6px", borderRadius: 99, background: "rgba(251,191,36,0.1)", border: "1px solid rgba(251,191,36,0.3)" }}>
                      오늘
                    </span>
                  )}
                </>
              )}
              <div style={{ marginLeft: "auto", display: "flex", gap: 16, fontSize: 12, color: "var(--text-muted)" }}>
                {totalSessionDur > 0 && <span>⏱ {dur(totalSessionDur)}</span>}
                {totalSessionDiamonds > 0 && <span style={{ color: "#FFD700" }}>💎 {fmt(totalSessionDiamonds)}</span>}
              </div>
            </div>

            {/* Tikke 세션 */}
            {entry.sessions.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 4, paddingLeft: 12, borderLeft: "2px solid var(--border)" }}>
                {entry.sessions.map((s) => (
                  <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 12, fontSize: 12 }}>
                    <span style={{ color: "var(--text-muted)" }}>
                      {new Date(s.started_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}
                      {s.ended_at ? ` ~ ${new Date(s.ended_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}` : " (진행중)"}
                    </span>
                    <span style={{ color: "var(--text-muted)" }}>{dur(s.duration_seconds)}</span>
                    {s.total_diamonds > 0 && <span style={{ color: "#FFD700" }}>💎 {fmt(s.total_diamonds)}</span>}
                    {s.gift_count > 0 && <span style={{ color: "var(--text-muted)" }}>🎁 {s.gift_count}</span>}
                    {s.peak_viewers > 0 && <span style={{ color: "var(--text-muted)" }}>👥 {s.peak_viewers}</span>}
                  </div>
                ))}
              </div>
            )}

            {!d && entry.sessions.length === 0 && (
              <div style={{ fontSize: 11, color: "var(--text-dim)" }}>데이터 없음</div>
            )}
          </div>
        );
      })}

      {!loading && entries.length === 0 && uniqueId && (
        <div style={{ ...card, color: "var(--text-muted)", fontSize: 13 }}>
          @{uniqueId} 데이터를 찾을 수 없습니다.
        </div>
      )}
    </div>
  );
}
