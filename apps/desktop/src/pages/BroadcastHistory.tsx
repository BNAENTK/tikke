// 방송 기록 페이지 — dev 모드 전용
import React, { useEffect, useState } from "react";
import { createClient } from "@supabase/supabase-js";

const sb = createClient(
  "https://ihdubmvdpggiecnmhpsu.supabase.co",
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImloZHVibXZkcGdnaWVjbm1ocHN1Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3NzcyOTcyNjUsImV4cCI6MjA5Mjg3MzI2NX0._ub-ddK3VMOgDGIfFZxhi4KFwikFWzImvWXNI3J_wcc"
);

interface Session {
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

interface Gift {
  id: string;
  sender_unique_id: string;
  sender_nickname: string;
  gift_name: string;
  repeat_count: number;
  total_diamonds: number;
  received_at: string;
}

function formatDuration(secs: number | null): string {
  if (!secs) return "—";
  const h = Math.floor(secs / 3600);
  const m = Math.floor((secs % 3600) / 60);
  const s = secs % 60;
  if (h > 0) return `${h}시간 ${m}분`;
  if (m > 0) return `${m}분 ${s}초`;
  return `${s}초`;
}

function formatDiamonds(n: number): string {
  if (n >= 10000) return `${(n / 10000).toFixed(1)}만`;
  return n.toLocaleString();
}

export function BroadcastHistory(): React.ReactElement {
  const [sessions, setSessions] = useState<Session[]>([]);
  const [selected, setSelected] = useState<Session | null>(null);
  const [gifts, setGifts] = useState<Gift[]>([]);
  const [loading, setLoading] = useState(true);
  const [giftsLoading, setGiftsLoading] = useState(false);

  useEffect(() => {
    void (async () => {
      const { data } = await sb
        .from("live_sessions")
        .select("*")
        .order("started_at", { ascending: false })
        .limit(50);
      setSessions((data as Session[]) ?? []);
      setLoading(false);
    })();
  }, []);

  const selectSession = async (s: Session) => {
    setSelected(s);
    setGiftsLoading(true);
    const { data } = await sb
      .from("session_gifts")
      .select("*")
      .eq("session_id", s.id)
      .order("total_diamonds", { ascending: false })
      .limit(100);
    setGifts((data as Gift[]) ?? []);
    setGiftsLoading(false);
  };

  const card: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)",
    borderRadius: 10, padding: "12px 16px",
  };

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto", display: "flex", flexDirection: "column", gap: 16 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
        <h1 style={{ fontSize: 20, fontWeight: 700 }}>방송 기록</h1>
        <span style={{ fontSize: 11, padding: "2px 8px", borderRadius: 99, background: "rgba(251,191,36,0.15)", color: "#FBBF24", fontWeight: 700 }}>DEV</span>
      </div>

      {loading && <div style={{ color: "var(--text-muted)", fontSize: 13 }}>로딩 중...</div>}
      {!loading && sessions.length === 0 && (
        <div style={{ ...card, color: "var(--text-muted)", fontSize: 13 }}>
          아직 방송 기록이 없습니다. TikTok 연결 후 방송하면 자동 수집됩니다.
        </div>
      )}

      <div style={{ display: "flex", gap: 16, flex: 1 }}>
        {/* 세션 목록 */}
        <div style={{ width: 280, flexShrink: 0, display: "flex", flexDirection: "column", gap: 6 }}>
          {sessions.map((s) => (
            <button
              key={s.id}
              onClick={() => void selectSession(s)}
              style={{
                ...card,
                textAlign: "left", cursor: "pointer", width: "100%",
                border: selected?.id === s.id ? "1px solid rgba(0,242,234,0.4)" : "1px solid var(--border)",
                background: selected?.id === s.id ? "rgba(0,242,234,0.05)" : "var(--surface)",
              }}
            >
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--primary)", marginBottom: 4 }}>
                @{s.broadcaster_unique_id}
              </div>
              <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>
                {new Date(s.started_at).toLocaleString("ko-KR", { month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" })}
                {s.ended_at ? ` · ${formatDuration(s.duration_seconds)}` : " · 진행중"}
              </div>
              <div style={{ display: "flex", gap: 10, fontSize: 11 }}>
                <span style={{ color: "#FFD700" }}>💎 {formatDiamonds(s.total_diamonds)}</span>
                <span style={{ color: "var(--text-muted)" }}>🎁 {s.gift_count}</span>
                <span style={{ color: "var(--text-muted)" }}>👥 {s.peak_viewers}</span>
              </div>
            </button>
          ))}
        </div>

        {/* 세션 상세 */}
        {selected && (
          <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 12 }}>
            {/* 요약 */}
            <div style={{ ...card, display: "grid", gridTemplateColumns: "repeat(4, 1fr)", gap: 12 }}>
              {[
                { label: "방송 시간", value: formatDuration(selected.duration_seconds) },
                { label: "총 다이아", value: formatDiamonds(selected.total_diamonds), color: "#FFD700" },
                { label: "선물 수", value: selected.gift_count.toLocaleString() },
                { label: "하트", value: selected.like_count.toLocaleString() },
                { label: "최대 시청자", value: selected.peak_viewers.toLocaleString() },
                { label: "선물 보낸 수", value: selected.unique_gifters.toLocaleString() },
              ].map((item) => (
                <div key={item.label} style={{ textAlign: "center" }}>
                  <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{item.label}</div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: item.color ?? "var(--text)" }}>{item.value}</div>
                </div>
              ))}
            </div>

            {/* 선물 목록 */}
            <div style={card}>
              <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 10, textTransform: "uppercase", letterSpacing: 0.5 }}>
                선물 상위 100
              </div>
              {giftsLoading && <div style={{ fontSize: 13, color: "var(--text-muted)" }}>로딩 중...</div>}
              {!giftsLoading && gifts.length === 0 && <div style={{ fontSize: 13, color: "var(--text-muted)" }}>선물 없음</div>}
              {gifts.map((g, i) => (
                <div key={g.id} style={{
                  display: "flex", alignItems: "center", gap: 10,
                  padding: "7px 0", borderBottom: i < gifts.length - 1 ? "1px solid var(--border)" : "none",
                }}>
                  <span style={{ fontSize: 11, color: "var(--text-dim)", width: 24, textAlign: "right" }}>{i + 1}</span>
                  <div style={{ flex: 1 }}>
                    <span style={{ fontSize: 13, color: "var(--primary)", fontFamily: "monospace" }}>@{g.sender_unique_id}</span>
                    <span style={{ fontSize: 11, color: "var(--text-muted)", marginLeft: 6 }}>{g.sender_nickname}</span>
                  </div>
                  <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{g.gift_name} ×{g.repeat_count}</span>
                  <span style={{ fontSize: 13, fontWeight: 700, color: "#FFD700" }}>💎 {formatDiamonds(g.total_diamonds)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
