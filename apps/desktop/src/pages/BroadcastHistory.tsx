// 방송 기록 페이지 — Tikke 자체 Supabase
import React, { useEffect, useState, useCallback, useMemo } from "react";

type TikkeWindow = {
  tikke?: {
    live?: { getStatus: () => Promise<{ username: string | null }> };
    league?: {
      broadcasterHistory: (username: string) => Promise<{ sessions?: unknown[]; rankSnapshots?: unknown[]; error?: string }>;
      todayRank: () => Promise<{ ranks?: unknown[]; error?: string }>;
    };
  };
};

interface RankSnapshot {
  broadcaster_unique_id: string;
  display_id: string;
  nickname: string;
  rank: number;
  score: number;
  snapshot_date: string;
  period_end: number;
}

interface BroadcastSession {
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
  rankSnapshot: RankSnapshot | null;
  sessions: BroadcastSession[];
}

const DIAMOND_KRW = 4.5;
const MIN_EARN_SECS = 15 * 60;

function fmt(n: number): string {
  if (n >= 100_000_000) return `${(n / 100_000_000).toFixed(1)}억`;
  if (n >= 10_000) return `${(n / 10_000).toFixed(1)}만`;
  return n.toLocaleString();
}

function fmtKrw(diamonds: number): string {
  const krw = Math.round(diamonds * DIAMOND_KRW);
  if (krw >= 100_000_000) return `${(krw / 100_000_000).toFixed(1)}억원`;
  if (krw >= 10_000) return `${(krw / 10_000).toFixed(1)}만원`;
  return `${krw.toLocaleString()}원`;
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
        <span key={i} style={{ color: i <= n ? "#FFD700" : "rgba(255,255,255,0.15)", fontSize: 12 }}>★</span>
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

function Calendar({
  year, month, broadcastDates, selectedDate, onMonthChange, onDayClick,
}: {
  year: number; month: number; broadcastDates: Set<string>; selectedDate: string | null;
  onMonthChange: (y: number, m: number) => void; onDayClick: (date: string) => void;
}): React.ReactElement {
  const firstDay = new Date(year, month - 1, 1).getDay();
  const daysInMonth = new Date(year, month, 0).getDate();
  const today = new Date().toISOString().slice(0, 10);
  const cells: (number | null)[] = [];
  for (let i = 0; i < firstDay; i++) cells.push(null);
  for (let d = 1; d <= daysInMonth; d++) cells.push(d);
  while (cells.length % 7 !== 0) cells.push(null);

  const isCurrentMonth = year === new Date().getFullYear() && month === new Date().getMonth() + 1;

  function prev() { if (month === 1) onMonthChange(year - 1, 12); else onMonthChange(year, month - 1); }
  function next() {
    if (isCurrentMonth) return;
    if (month === 12) onMonthChange(year + 1, 1); else onMonthChange(year, month + 1);
  }

  return (
    <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 14 }}>
      <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 10 }}>
        <span style={{ fontSize: 13, fontWeight: 700 }}>📅 {year}년 {month}월 방송 달력</span>
        <div style={{ display: "flex", gap: 4 }}>
          <button onClick={prev} style={{ padding: "3px 8px", fontSize: 12, borderRadius: 5, cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}>‹</button>
          <button onClick={next} disabled={isCurrentMonth} style={{ padding: "3px 8px", fontSize: 12, borderRadius: 5, cursor: isCurrentMonth ? "not-allowed" : "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: isCurrentMonth ? "var(--text-dim)" : "var(--text-muted)", opacity: isCurrentMonth ? 0.4 : 1 }}>›</button>
        </div>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2, marginBottom: 4 }}>
        {["일","월","화","수","목","금","토"].map((d) => (
          <div key={d} style={{ textAlign: "center", fontSize: 10, color: "var(--text-muted)", padding: "2px 0" }}>{d}</div>
        ))}
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(7, 1fr)", gap: 2 }}>
        {cells.map((day, i) => {
          if (!day) return <div key={i} />;
          const dateStr = `${year}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
          const hasBroadcast = broadcastDates.has(dateStr);
          const isToday = dateStr === today;
          const isSelected = dateStr === selectedDate;
          return (
            <div key={i}
              onClick={() => hasBroadcast && onDayClick(dateStr)}
              style={{
                textAlign: "center", padding: "5px 2px", borderRadius: 6, fontSize: 12,
                fontWeight: hasBroadcast ? 700 : 400,
                background: isSelected ? "var(--primary)" : hasBroadcast ? "rgba(0,242,234,0.15)" : "transparent",
                border: isSelected ? "1px solid var(--primary)" : isToday ? "1px solid var(--primary)" : "1px solid transparent",
                color: isSelected ? "#000" : hasBroadcast ? "var(--primary)" : isToday ? "var(--primary)" : "var(--text-muted)",
                cursor: hasBroadcast ? "pointer" : "default",
              }}>
              {day}
              {hasBroadcast && !isSelected && <div style={{ width: 4, height: 4, borderRadius: "50%", background: "var(--primary)", margin: "2px auto 0" }} />}
            </div>
          );
        })}
      </div>
    </div>
  );
}

export function BroadcastHistory(): React.ReactElement {
  const [tab, setTab] = useState<"search" | "today">("today");
  const [todayRanks, setTodayRanks] = useState<RankSnapshot[]>([]);
  const [todayLoading, setTodayLoading] = useState(false);
  const [uniqueId, setUniqueId] = useState("");
  const [input, setInput] = useState("");
  const [entries, setEntries] = useState<DayEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const now = new Date();
  const [calYear, setCalYear] = useState(now.getFullYear());
  const [calMonth, setCalMonth] = useState(now.getMonth() + 1);
  const [selectedDate, setSelectedDate] = useState<string | null>(null);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    tikke?.live?.getStatus().then((s) => {
      if (s.username) { setUniqueId(s.username); setInput(s.username); }
    }).catch(() => {});
    // 오늘 랭킹 로드
    setTodayLoading(true);
    tikke?.league?.todayRank().then((res) => {
      setTodayRanks((res?.ranks ?? []) as RankSnapshot[]);
      setTodayLoading(false);
    }).catch(() => setTodayLoading(false));
  }, []);

  const load = useCallback(async (uid: string) => {
    if (!uid.trim()) return;
    setLoading(true);
    setEntries([]);
    setErrorMsg(null);
    setSelectedDate(null);

    const tikke = (window as unknown as TikkeWindow).tikke;
    const res = await tikke?.league?.broadcasterHistory(uid.trim());

    if (!res || res.error) {
      setErrorMsg(res?.error ?? "조회 실패");
      setLoading(false);
      return;
    }

    const sessionRows = (res.sessions ?? []) as BroadcastSession[];
    const rankRows = (res.rankSnapshots ?? []) as RankSnapshot[];

    const dateMap = new Map<string, DayEntry>();
    for (const r of rankRows) {
      dateMap.set(r.snapshot_date, { date: r.snapshot_date, rankSnapshot: r, sessions: [] });
    }
    for (const s of sessionRows) {
      const date = s.started_at.slice(0, 10);
      if (!dateMap.has(date)) dateMap.set(date, { date, rankSnapshot: null, sessions: [] });
      dateMap.get(date)!.sessions.push(s);
    }

    const sorted = Array.from(dateMap.values()).sort((a, b) => b.date.localeCompare(a.date));
    setEntries(sorted);
    setLoading(false);
  }, []);

  useEffect(() => { if (uniqueId) void load(uniqueId); }, [uniqueId, load]);

  const latestRank = useMemo(() => entries.find((e) => e.rankSnapshot)?.rankSnapshot ?? null, [entries]);

  const allSessions = useMemo(() => entries.flatMap((e) => e.sessions), [entries]);
  const allDiamonds = useMemo(() => allSessions.reduce((s, r) => s + (r.total_diamonds ?? 0), 0), [allSessions]);
  const allDuration = useMemo(() => allSessions.reduce((s, r) => s + (r.duration_seconds ?? 0), 0), [allSessions]);
  const earnDiamonds = useMemo(() => allSessions.filter((s) => (s.duration_seconds ?? 0) >= MIN_EARN_SECS).reduce((s, r) => s + (r.total_diamonds ?? 0), 0), [allSessions]);

  const broadcastDates = useMemo(() => new Set(entries.filter((e) => e.sessions.length > 0 || e.rankSnapshot).map((e) => e.date)), [entries]);

  const monthStr = `${calYear}-${String(calMonth).padStart(2, "0")}`;
  const monthEntries = useMemo(() => entries.filter((e) => e.date.startsWith(monthStr)), [entries, monthStr]);
  const monthSessions = useMemo(() => monthEntries.flatMap((e) => e.sessions), [monthEntries]);
  const monthDays = monthEntries.filter((e) => e.sessions.length > 0).length;
  const monthDuration = monthSessions.reduce((s, r) => s + (r.duration_seconds ?? 0), 0);
  const monthDiamonds = monthSessions.reduce((s, r) => s + (r.total_diamonds ?? 0), 0);
  const monthEarnDiamonds = monthSessions.filter((s) => (s.duration_seconds ?? 0) >= MIN_EARN_SECS).reduce((s, r) => s + (r.total_diamonds ?? 0), 0);

  const hasData = entries.length > 0;
  const card: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "12px 16px" };

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
      <h1 style={{ fontSize: 20, fontWeight: 700 }}>방송 기록</h1>

      {/* 탭 */}
      <div style={{ display: "flex", gap: 8 }}>
        {(["today", "search"] as const).map((t) => (
          <button key={t} onClick={() => setTab(t)} style={{
            padding: "6px 16px", borderRadius: 7, fontSize: 13, fontWeight: 600, cursor: "pointer",
            background: tab === t ? "rgba(0,242,234,0.15)" : "var(--surface)",
            border: `1px solid ${tab === t ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
            color: tab === t ? "var(--primary)" : "var(--text-muted)",
          }}>
            {t === "today" ? "오늘 랭킹" : "스트리머 조회"}
          </button>
        ))}
      </div>

      {/* 오늘 랭킹 탭 */}
      {tab === "today" && (
        <div style={card}>
          <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>
            오늘 수집된 랭킹 — {new Date().toISOString().slice(0, 10)}
          </div>
          {todayLoading ? (
            <div style={{ color: "var(--text-muted)", fontSize: 12 }}>로딩 중...</div>
          ) : todayRanks.length === 0 ? (
            <div style={{ color: "var(--text-muted)", fontSize: 12 }}>수집된 데이터 없음. 방송에 연결하면 자동 수집됩니다.</div>
          ) : (
            <div>
              <table style={{ width: "100%", borderCollapse: "collapse", fontSize: 12 }}>
                <thead>
                  <tr style={{ color: "var(--text-muted)", borderBottom: "1px solid var(--border)" }}>
                    <th style={{ textAlign: "left", padding: "4px 8px", width: 40 }}>순위</th>
                    <th style={{ textAlign: "left", padding: "4px 8px" }}>닉네임</th>
                    <th style={{ textAlign: "left", padding: "4px 8px" }}>아이디</th>
                    <th style={{ textAlign: "right", padding: "4px 8px" }}>점수</th>
                  </tr>
                </thead>
                <tbody>
                  {todayRanks.map((r) => (
                    <tr key={r.broadcaster_unique_id} style={{ borderBottom: "1px solid rgba(255,255,255,0.04)", cursor: "pointer" }}
                      onClick={() => { setTab("search"); setInput(r.broadcaster_unique_id); setUniqueId(r.broadcaster_unique_id); }}>
                      <td style={{ padding: "5px 8px", color: r.rank <= 3 ? "#FFD700" : "var(--text-muted)", fontWeight: r.rank <= 3 ? 700 : 400 }}>{r.rank}</td>
                      <td style={{ padding: "5px 8px", fontWeight: 600 }}>{r.nickname || "—"}</td>
                      <td style={{ padding: "5px 8px", color: "var(--text-muted)" }}>@{r.display_id || r.broadcaster_unique_id}</td>
                      <td style={{ padding: "5px 8px", textAlign: "right", color: "var(--primary)" }}>{fmt(r.score)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* 스트리머 조회 탭 */}
      {tab === "search" && <>

      {/* 검색 */}
      <div style={{ display: "flex", gap: 8 }}>
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") setUniqueId(input.trim()); }}
          placeholder="TikTok @아이디"
          style={{ flex: 1, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 7, padding: "8px 12px", color: "var(--text)", fontSize: 13, outline: "none" }}
        />
        <button onClick={() => setUniqueId(input.trim())} style={{ padding: "8px 18px", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", borderRadius: 7, color: "var(--primary)", cursor: "pointer", fontSize: 13, fontWeight: 700 }}>조회</button>
      </div>

      {loading && <div style={{ color: "var(--text-muted)", fontSize: 13 }}>로딩 중...</div>}

      {/* 프로필 */}
      {hasData && (
        <div style={{ ...card, display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap" }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
              <span style={{ fontSize: 16, fontWeight: 700 }}>@{uniqueId}</span>
              {latestRank && <span style={{ fontSize: 12, color: "var(--primary)", fontWeight: 700 }}>🏆 #{latestRank.rank}</span>}
            </div>
            {latestRank && latestRank.score > 0 && (
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 3 }}>💎 {fmt(latestRank.score)} ({latestRank.snapshot_date})</div>
            )}
          </div>
          <div style={{ display: "flex", gap: 6, flexShrink: 0 }}>
            <a href={`https://www.tiktok.com/@${uniqueId}/live`} target="_blank" rel="noreferrer"
              style={{ padding: "5px 10px", fontSize: 11, fontWeight: 600, borderRadius: 5, background: "rgba(254,44,85,0.1)", border: "1px solid rgba(254,44,85,0.3)", color: "#FE2C55", textDecoration: "none" }}>🔴 라이브</a>
            <a href={`https://www.tiktok.com/@${uniqueId}`} target="_blank" rel="noreferrer"
              style={{ padding: "5px 10px", fontSize: 11, fontWeight: 600, borderRadius: 5, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", textDecoration: "none" }}>👤 프로필</a>
          </div>
        </div>
      )}

      {/* 전체 요약 */}
      {hasData && (
        <div style={{ ...card, display: "flex", flexWrap: "wrap" }}>
          {[
            { label: "방송일", value: `${entries.filter((e) => e.sessions.length > 0).length}일` },
            { label: "총 세션", value: `${allSessions.length}회` },
            { label: "총 방송시간", value: dur(allDuration) },
            { label: "누적 💎", value: fmt(allDiamonds), color: "#FFD700" },
            { label: "예상 수익", value: fmtKrw(earnDiamonds), color: "#34D399" },
          ].map(({ label, value, color }) => (
            <div key={label} style={{ flex: "1 1 80px", textAlign: "center", padding: "6px 8px" }}>
              <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 4 }}>{label}</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: color ?? "var(--text)" }}>{value}</div>
            </div>
          ))}
        </div>
      )}

      {/* 달력 + 월별 통계 */}
      {hasData && (
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <Calendar year={calYear} month={calMonth} broadcastDates={broadcastDates} selectedDate={selectedDate}
        onMonthChange={(y, m) => { setCalYear(y); setCalMonth(m); }}
        onDayClick={(date) => setSelectedDate((prev) => prev === date ? null : date)} />
          <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 14 }}>
            <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 12 }}>📊 {calYear}년 {calMonth}월 통계</div>
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {[
                { icon: "📅", label: "방송일", value: `${monthDays}일` },
                { icon: "🎬", label: "방송 횟수", value: `${monthSessions.length}회` },
                { icon: "⏱", label: "총 방송시간", value: dur(monthDuration) },
                { icon: "💎", label: "다이아", value: fmt(monthDiamonds), color: "#FFD700" },
                { icon: "💵", label: "예상 수익", value: fmtKrw(monthEarnDiamonds), color: "#34D399", sub: "15분+ 기준, 수수료 55% 적용" },
              ].map(({ icon, label, value, color, sub }) => (
                <div key={label} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                  <span style={{ fontSize: 14, width: 20 }}>{icon}</span>
                  <span style={{ fontSize: 12, color: "var(--text-muted)", flex: 1 }}>
                    {label}
                    {sub && <span style={{ fontSize: 10, color: "var(--text-dim)", display: "block" }}>{sub}</span>}
                  </span>
                  <span style={{ fontSize: 14, fontWeight: 700, color: color ?? "var(--text)" }}>{value}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* 선택된 날 상세 */}
      {selectedDate && (() => {
        const entry = entries.find((e) => e.date === selectedDate);
        if (!entry) return null;
        const rs = entry.rankSnapshot;
        const dayDiamonds = entry.sessions.reduce((s, r) => s + (r.total_diamonds ?? 0), 0);
        const dayDuration = entry.sessions.reduce((s, r) => s + (r.duration_seconds ?? 0), 0);
        const dayEarn = entry.sessions.filter((s) => (s.duration_seconds ?? 0) >= MIN_EARN_SECS).reduce((s, r) => s + (r.total_diamonds ?? 0), 0);
        return (
          <div style={{ background: "rgba(0,242,234,0.05)", border: "1px solid rgba(0,242,234,0.25)", borderRadius: 10, padding: "14px 16px" }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12, flexWrap: "wrap" }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>
                {new Date(selectedDate + "T00:00:00").toLocaleDateString("ko-KR", { year: "numeric", month: "long", day: "numeric", weekday: "short" })}
              </span>
              {rs && <span style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)" }}>🏆 #{rs.rank}</span>}
              {rs && rs.score > 0 && <span style={{ fontSize: 11, color: "#60A5FA" }}>💎 {fmt(rs.score)}</span>}
              <button onClick={() => setSelectedDate(null)} style={{ marginLeft: "auto", padding: "3px 8px", fontSize: 11, borderRadius: 4, cursor: "pointer", background: "transparent", border: "1px solid var(--border)", color: "var(--text-muted)" }}>✕ 닫기</button>
            </div>
            <div style={{ display: "flex", gap: 0, flexWrap: "wrap", marginBottom: entry.sessions.length > 0 ? 12 : 0 }}>
              {[
                { label: "방송 횟수", value: `${entry.sessions.length}회` },
                { label: "총 방송시간", value: dur(dayDuration) },
                { label: "💎 다이아", value: fmt(dayDiamonds), color: "#FFD700" },
                { label: "예상 수익", value: fmtKrw(dayEarn), color: "#34D399" },
              ].map(({ label, value, color }) => (
                <div key={label} style={{ flex: "1 1 80px", textAlign: "center", padding: "6px 8px" }}>
                  <div style={{ fontSize: 10, color: "var(--text-muted)", marginBottom: 3 }}>{label}</div>
                  <div style={{ fontSize: 16, fontWeight: 700, color: color ?? "var(--text)" }}>{value}</div>
                </div>
              ))}
            </div>
            {entry.sessions.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 5, paddingLeft: 12, borderLeft: "2px solid rgba(0,242,234,0.3)" }}>
                {entry.sessions.map((s) => {
                  const isShort = (s.duration_seconds ?? 0) < MIN_EARN_SECS && s.duration_seconds !== null;
                  return (
                    <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, flexWrap: "wrap" }}>
                      <span style={{ color: "var(--text-muted)", minWidth: 100 }}>
                        {new Date(s.started_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}
                        {s.ended_at ? ` ~ ${new Date(s.ended_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}` : " (진행중)"}
                      </span>
                      <span style={{ color: "var(--text-muted)" }}>{dur(s.duration_seconds)}</span>
                      {s.total_diamonds > 0 && <span style={{ color: "#FFD700" }}>💎 {fmt(s.total_diamonds)}</span>}
                      {s.total_diamonds > 0 && !isShort && <span style={{ color: "#34D399" }}>≈ {fmtKrw(s.total_diamonds)}</span>}
                      {isShort && <span style={{ fontSize: 10, color: "var(--text-dim)", padding: "1px 5px", borderRadius: 3, background: "rgba(255,255,255,0.05)" }}>15분 미만</span>}
                      {s.gift_count > 0 && <span style={{ color: "var(--text-muted)" }}>🎁 {s.gift_count}</span>}
                      {s.unique_gifters > 0 && <span style={{ color: "var(--text-muted)" }}>👤 {s.unique_gifters}명</span>}
                      {s.peak_viewers > 0 && <span style={{ color: "var(--text-muted)" }}>👥 최대 {s.peak_viewers}</span>}
                    </div>
                  );
                })}
              </div>
            )}
            {entry.sessions.length === 0 && <div style={{ fontSize: 12, color: "var(--text-muted)" }}>방송 세션 기록 없음 (리그 데이터만 존재)</div>}
          </div>
        );
      })()}

      {/* 방송 목록 */}
      {hasData && <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)", marginBottom: -8 }}>방송 기록 ({entries.length}일)</div>}

      {entries.map((entry) => {
        const rs = entry.rankSnapshot;
        const totalDiamonds = entry.sessions.reduce((s, r) => s + (r.total_diamonds ?? 0), 0);
        const totalDuration = entry.sessions.reduce((s, r) => s + (r.duration_seconds ?? 0), 0);
        const earnableDiamonds = entry.sessions.filter((s) => (s.duration_seconds ?? 0) >= MIN_EARN_SECS).reduce((s, r) => s + (r.total_diamonds ?? 0), 0);

        return (
          <div key={entry.date} style={{ ...card, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 10, flexWrap: "wrap" }}>
              <span style={{ fontSize: 14, fontWeight: 700 }}>
                {new Date(entry.date + "T00:00:00").toLocaleDateString("ko-KR", { month: "long", day: "numeric", weekday: "short" })}
              </span>
              {rs && (
                <>
                  <span style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)" }}>🏆 #{rs.rank}</span>
                  {rs.score > 0 && <span style={{ fontSize: 11, color: "#60A5FA" }}>💎 {fmt(rs.score)}</span>}
                </>
              )}
              <div style={{ marginLeft: "auto", display: "flex", gap: 12, fontSize: 11, color: "var(--text-muted)", flexShrink: 0 }}>
                {totalDuration > 0 && <span>⏱ {dur(totalDuration)}</span>}
                {totalDiamonds > 0 && <span style={{ color: "#FFD700" }}>💎 {fmt(totalDiamonds)}</span>}
                {earnableDiamonds > 0 && <span style={{ color: "#34D399" }}>≈ {fmtKrw(earnableDiamonds)}</span>}
              </div>
            </div>

            {entry.sessions.length > 0 && (
              <div style={{ display: "flex", flexDirection: "column", gap: 5, paddingLeft: 12, borderLeft: "2px solid var(--border)" }}>
                {entry.sessions.map((s) => {
                  const isShort = (s.duration_seconds ?? 0) < MIN_EARN_SECS && s.duration_seconds !== null;
                  return (
                    <div key={s.id} style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 12, flexWrap: "wrap" }}>
                      <span style={{ color: "var(--text-muted)", minWidth: 100 }}>
                        {new Date(s.started_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}
                        {s.ended_at ? ` ~ ${new Date(s.ended_at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit" })}` : " (진행중)"}
                      </span>
                      <span style={{ color: "var(--text-muted)" }}>{dur(s.duration_seconds)}</span>
                      {s.total_diamonds > 0 && <span style={{ color: "#FFD700" }}>💎 {fmt(s.total_diamonds)}</span>}
                      {s.total_diamonds > 0 && !isShort && <span style={{ color: "#34D399" }}>≈ {fmtKrw(s.total_diamonds)}</span>}
                      {isShort && <span style={{ fontSize: 10, color: "var(--text-dim)", padding: "1px 5px", borderRadius: 3, background: "rgba(255,255,255,0.05)" }}>15분 미만</span>}
                      {s.gift_count > 0 && <span style={{ color: "var(--text-muted)" }}>🎁 {s.gift_count}</span>}
                      {s.unique_gifters > 0 && <span style={{ color: "var(--text-muted)" }}>👤 {s.unique_gifters}명</span>}
                      {s.peak_viewers > 0 && <span style={{ color: "var(--text-muted)" }}>👥 최대 {s.peak_viewers}</span>}
                    </div>
                  );
                })}
              </div>
            )}

            {!rs && entry.sessions.length === 0 && <div style={{ fontSize: 11, color: "var(--text-dim)" }}>데이터 없음</div>}
          </div>
        );
      })}

      {!loading && entries.length === 0 && uniqueId && (
        <div style={{ ...card, color: "var(--text-muted)", fontSize: 13 }}>
          @{uniqueId} 데이터를 찾을 수 없습니다.
          {errorMsg && <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>{errorMsg}</div>}
          <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 4 }}>리그 참여 호스트만 조회 가능합니다 (D리그 제외 가능)</div>
        </div>
      )}

      {hasData && (
        <div style={{ ...card, fontSize: 11, color: "var(--text-dim)", display: "flex", flexDirection: "column", gap: 3, borderStyle: "dashed" }}>
          <div style={{ fontWeight: 700, color: "var(--text-muted)", marginBottom: 2 }}>데이터 안내사항</div>
          <div>• 예상 수익: 15분 이상 방송 기준, 수수료 55% 적용 (실제와 차이 가능)</div>
          <div>• D리그는 수집 대상에서 제외될 수 있습니다</div>
          <div>• 당일 데이터는 자정 이후 집계됩니다</div>
        </div>
      )}
      </>}
    </div>
  );
}
