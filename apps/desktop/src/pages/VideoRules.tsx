// 영상 재생 — 선물/시청자 조건으로 사용자 업로드 영상을 오버레이에 재생하는 규칙 관리 페이지
import React, { useState, useEffect, useCallback } from "react";
import { GiftSelect, useAllGifts } from "../components/GiftSelect";

interface VideoFxEntry { id: string; name: string; file: string; category?: string }

const UNCATEGORIZED = "기타";

interface VideoRule {
  id: string;
  triggerType: string;
  overlayType: string;
  condition: { giftName?: string; giftId?: number; minDiamonds?: number; senderId?: string };
  config: {
    videoFile?: string; videoDurationMs?: number; streakMode?: "final" | "every";
    maxTriggersPerStream?: number;
  };
  maxTriggersPerStream: number;
  enabled: boolean;
  createdAt: number;
}

type TikkeWindow = {
  tikke?: {
    clipboard?: { write: (text: string) => Promise<void> };
    overlay?: {
      getStatus: () => Promise<{ running: boolean; httpPort: number; wsPort: number; clientCount: number }>;
      send: (msg: { type: string; url?: string; durationMs?: number }) => Promise<void>;
    };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    overlayRules?: {
      list: () => Promise<VideoRule[]>;
      add: (rule: VideoRule) => Promise<{ error?: string }>;
      delete: (id: string) => Promise<void>;
      toggle: (id: string, enabled: boolean) => Promise<void>;
      newId: () => Promise<string>;
    };
    videoFx?: {
      list: () => Promise<VideoFxEntry[]>;
      add: () => Promise<{ canceled?: boolean; error?: string; entry?: VideoFxEntry; entries?: VideoFxEntry[]; skipped?: string[] }>;
      delete: (id: string) => Promise<void>;
      setCategory: (id: string, category: string) => Promise<void>;
    };
  };
};

const getTikke = () => (window as unknown as TikkeWindow).tikke;

const inputStyle: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 5, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none", width: "100%" };
const labelStyle: React.CSSProperties = { fontSize: 11, color: "var(--text-muted)", marginBottom: 4 };

export function VideoRules(): React.ReactElement {
  const [videos, setVideos] = useState<VideoFxEntry[]>([]);
  const [activeCat, setActiveCat] = useState<string>("all");
  const [rules, setRules] = useState<VideoRule[]>([]);
  const [cloudUrl, setCloudUrl] = useState("");
  const [copied, setCopied] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [testingId, setTestingId] = useState("");

  // 폼 상태
  const allGifts = useAllGifts();
  const [giftId, setGiftId] = useState<number | null>(null);
  const [senderId, setSenderId] = useState("");
  const [videoId, setVideoId] = useState("");
  const [videoDurationMs, setVideoDurationMs] = useState("");
  const [streakMode, setStreakMode] = useState<"final" | "every">("every");
  const [maxTriggers, setMaxTriggers] = useState("0");

  const load = useCallback(() => {
    const t = getTikke();
    t?.videoFx?.list().then(setVideos).catch(() => {});
    t?.overlayRules?.list().then((all) => setRules(all.filter((r) => r.overlayType === "video"))).catch(() => {});
    t?.cloudOverlay?.getUrls().then((u) => setCloudUrl(u["영상"] ?? "")).catch(() => {});
  }, []);

  useEffect(() => { load(); }, [load]);

  async function handleUpload(): Promise<void> {
    const api = getTikke()?.videoFx;
    if (!api) return;
    const r = await api.add();
    if (r.error) { alert(r.error); return; }
    const added = r.entries ?? (r.entry ? [r.entry] : []);
    if (added.length === 0) return;
    // 등록 직후 현재 보고 있는 카테고리로 자동 분류 — 탭을 열어둔 채 몰아넣는 흐름을 위해
    if (activeCat !== "all" && activeCat !== UNCATEGORIZED) {
      await Promise.all(added.map((v) => api.setCategory(v.id, activeCat)));
      added.forEach((v) => { v.category = activeCat; });
    }
    setVideos((prev) => [...prev, ...added]);
    if (!videoId) setVideoId(added[0].id);
    if (r.skipped?.length) alert(`200MB를 넘어 제외된 영상 ${r.skipped.length}개:\n${r.skipped.join("\n")}`);
  }

  async function handleSetCategory(id: string): Promise<void> {
    const cur = videos.find((v) => v.id === id)?.category ?? "";
    const next = prompt("카테고리 이름 (비우면 기타)", cur);
    if (next === null) return;
    const cat = next.trim().slice(0, 30);
    await getTikke()?.videoFx?.setCategory(id, cat);
    setVideos((prev) => prev.map((v) => (v.id === id ? { ...v, category: cat } : v)));
  }

  async function handleDeleteVideo(id: string): Promise<void> {
    const used = rules.some((r) => r.config.videoFile === videos.find((v) => v.id === id)?.file);
    if (used && !confirm("이 영상을 쓰는 규칙이 있습니다. 그래도 삭제할까요?")) return;
    await getTikke()?.videoFx?.delete(id);
    setVideos((prev) => prev.filter((v) => v.id !== id));
    if (videoId === id) setVideoId("");
  }

  async function handleTest(file: string): Promise<void> {
    const t = getTikke();
    if (!t?.overlay) return;
    setTestingId(file);
    const status = await t.overlay.getStatus();
    await t.overlay.send({ type: "video", url: `http://localhost:${status.httpPort || 18181}/media/gift-videos/${file}`, durationMs: 0 });
    setTimeout(() => setTestingId(""), 1500);
  }

  async function handleAddRule(): Promise<void> {
    const api = getTikke()?.overlayRules;
    if (!api) return;
    const v = videos.find((x) => x.id === videoId);
    if (!v) { alert("재생할 영상을 선택하세요."); return; }
    setSaving(true);
    const id = await api.newId();
    const maxTriggersNum = parseInt(maxTriggers) || 0;
    const rule: VideoRule = {
      id,
      triggerType: "gift",
      overlayType: "video",
      condition: {
        // 선물 번호로 건다. 이름은 목록 표시용이라 조건에 안 넣는다 —
        // 이벤트가 주는 이름(영문/한글)이 카탈로그와 달라 매칭이 어긋난 적이 있다.
        ...(giftId != null ? { giftId } : {}),
        ...(senderId.trim() ? { senderId: senderId.trim().replace(/^@/, "") } : {}),
      },
      config: {
        videoFile: v.file,
        videoDurationMs: videoDurationMs ? parseInt(videoDurationMs) : undefined,
        streakMode,
        maxTriggersPerStream: maxTriggersNum,
      },
      maxTriggersPerStream: maxTriggersNum,
      enabled: true,
      createdAt: Date.now(),
    };
    const res = await api.add(rule);
    if (res.error) { alert(res.error); setSaving(false); return; }
    setRules((prev) => [...prev, rule]);
    setShowForm(false); setSaving(false);
    setGiftId(null); setSenderId(""); setVideoDurationMs(""); setStreakMode("every"); setMaxTriggers("0");
  }

  async function handleCopyUrl(): Promise<void> {
    if (!cloudUrl) return;
    await getTikke()?.clipboard?.write(cloudUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    // 앱 셸의 <main> 이 overflow:hidden 이라 페이지가 자기 스크롤 컨테이너를 직접 가져야 한다.
    // 없으면 창보다 긴 내용이 아래에서 잘리고 휠도 안 먹는다(SongRequest 와 같은 처방).
    <div style={{ overflowY: "auto", flex: 1, minWidth: 0, minHeight: 0 }}>
    <div style={{ padding: 20, display: "flex", flexDirection: "column", gap: 16, maxWidth: 860 }}>
      <div>
        <h2 style={{ fontSize: 18, fontWeight: 800, color: "var(--text)", marginBottom: 4 }}>🎬 영상 재생</h2>
        <div style={{ fontSize: 12, color: "var(--text-muted)" }}>
          시청자가 설정한 선물을 보내면 등록한 영상이 오버레이에 재생됩니다. 시청자 아이디를 지정하면 그 시청자가 보낼 때만 재생됩니다.
        </div>
      </div>

      {/* 오버레이 URL */}
      <div style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>1️⃣ 영상 오버레이를 방송 프로그램에 배치</div>
        <div style={{ display: "flex", gap: 6 }}>
          <input readOnly value={cloudUrl || "룸 키 설정 필요 (오버레이 URL 설정에서)"} style={{ ...inputStyle, fontFamily: "monospace", fontSize: 11, flex: 1 }} />
          <button onClick={() => void handleCopyUrl()} disabled={!cloudUrl}
            style={{ padding: "5px 14px", background: copied ? "#34D399" : "var(--primary)", color: "#000", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 12, fontWeight: 700, flexShrink: 0 }}>
            {copied ? "복사됨!" : "URL 복사"}
          </button>
        </div>
        <div style={{ fontSize: 11, color: "var(--text-muted)" }}>브라우저 소스 권장 크기 1920 × 1080. Tikke와 방송 프로그램이 같은 PC여야 영상이 로드됩니다.</div>
      </div>

      {/* 영상 라이브러리 */}
      <div style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", flex: 1 }}>2️⃣ 영상 등록 (mp4/webm, 200MB 이하)</div>
          <button onClick={() => void handleUpload()} style={{ padding: "5px 14px", background: "var(--primary)", color: "#000", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>+ 영상 업로드</button>
        </div>
        {videos.length === 0 && <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", padding: "10px 0" }}>등록된 영상이 없습니다. 여러 개를 한 번에 선택할 수 있습니다.</div>}

        {videos.length > 0 && (() => {
          const cats = Array.from(new Set(videos.map((v) => v.category?.trim() || UNCATEGORIZED))).sort();
          const shown = activeCat === "all" ? videos : videos.filter((v) => (v.category?.trim() || UNCATEGORIZED) === activeCat);
          return (
            <>
              <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
                {["all", ...cats].map((c) => (
                  <button key={c} onClick={() => setActiveCat(c)}
                    style={{
                      padding: "3px 12px", borderRadius: 999, fontSize: 11, cursor: "pointer",
                      background: activeCat === c ? "var(--primary)" : "var(--surface)",
                      color: activeCat === c ? "#000" : "var(--text-muted)",
                      border: `1px solid ${activeCat === c ? "var(--primary)" : "var(--border)"}`,
                      fontWeight: activeCat === c ? 700 : 400,
                    }}>
                    {c === "all" ? `전체 ${videos.length}` : `${c} ${videos.filter((v) => (v.category?.trim() || UNCATEGORIZED) === c).length}`}
                  </button>
                ))}
              </div>

              <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(150px, 1fr))", gap: 8 }}>
                {shown.map((v) => (
                  <div key={v.id} style={{ padding: 10, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, display: "flex", flexDirection: "column", gap: 6 }}>
                    <div style={{ fontSize: 24, textAlign: "center" }}>🎞</div>
                    <div title={v.name} style={{ fontSize: 11, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", textAlign: "center" }}>{v.name}</div>
                    <button onClick={() => void handleSetCategory(v.id)}
                      style={{ fontSize: 10, padding: "2px 6px", borderRadius: 999, background: "transparent", border: "1px dashed var(--border)", color: "var(--text-muted)", cursor: "pointer" }}>
                      {v.category?.trim() || "＋ 분류"}
                    </button>
                    <div style={{ display: "flex", gap: 4 }}>
                      <button onClick={() => void handleTest(v.file)} style={{ flex: 1, padding: "3px 0", background: "rgba(0,242,234,0.08)", border: "1px solid rgba(0,242,234,0.25)", borderRadius: 4, color: "var(--primary)", cursor: "pointer", fontSize: 10 }}>
                        {testingId === v.file ? "재생 중" : "▶ 테스트"}
                      </button>
                      <button onClick={() => void handleDeleteVideo(v.id)} style={{ padding: "3px 8px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 4, color: "var(--secondary)", cursor: "pointer", fontSize: 10 }}>✕</button>
                    </div>
                  </div>
                ))}
              </div>
            </>
          );
        })()}
      </div>

      {/* 규칙 */}
      <div style={{ background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 8 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", flex: 1 }}>3️⃣ 재생 규칙 — 어떤 선물에 어떤 영상?</div>
          {!showForm && <button onClick={() => setShowForm(true)} style={{ padding: "5px 14px", background: "transparent", border: "1px dashed rgba(0,242,234,0.35)", borderRadius: 6, color: "var(--primary)", cursor: "pointer", fontSize: 12, fontWeight: 600 }}>+ 규칙 추가</button>}
        </div>

        {showForm && (
          <div style={{ background: "var(--surface)", border: "1px solid rgba(0,242,234,0.2)", borderRadius: 8, padding: 14, display: "flex", flexDirection: "column", gap: 10 }}>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 8 }}>
              <div><div style={labelStyle}>선물 선택 (비워두면 모든 선물)</div><GiftSelect gifts={allGifts} value={giftId} onChange={setGiftId} /></div>
              <div><div style={labelStyle}>보낸 시청자 아이디 (비워두면 전체)</div><input type="text" value={senderId} onChange={(e) => setSenderId(e.target.value)} style={inputStyle} placeholder="@tiktok_id" /></div>
            </div>
            <div>
              <div style={labelStyle}>재생할 영상</div>
              <select value={videoId} onChange={(e) => setVideoId(e.target.value)} style={inputStyle}>
                <option value="">영상 선택...</option>
                {videos.map((v) => <option key={v.id} value={v.id}>{v.name}</option>)}
              </select>
            </div>
            <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 8 }}>
              <div><div style={labelStyle}>재생 시간(ms) — 비우면 끝까지</div><input type="number" min={0} value={videoDurationMs} onChange={(e) => setVideoDurationMs(e.target.value)} style={inputStyle} placeholder="영상 길이만큼" /></div>
              <div><div style={labelStyle}>연타 선물 처리</div><select value={streakMode} onChange={(e) => setStreakMode(e.target.value as "final" | "every")} style={inputStyle}><option value="every">연타 중에도 매번 재생</option><option value="final">연타 끝나면 1회 재생</option></select></div>
              <div><div style={labelStyle}>방송당 최대 (0=무제한)</div><input type="number" min={0} value={maxTriggers} onChange={(e) => setMaxTriggers(e.target.value)} style={inputStyle} /></div>
            </div>
            <div style={{ display: "flex", gap: 8, justifyContent: "flex-end" }}>
              <button onClick={() => setShowForm(false)} style={{ padding: "5px 14px", background: "transparent", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text-muted)", cursor: "pointer", fontSize: 12 }}>취소</button>
              <button onClick={() => void handleAddRule()} disabled={saving} style={{ padding: "5px 14px", background: "var(--primary)", color: "#000", border: "none", borderRadius: 5, cursor: "pointer", fontSize: 12, fontWeight: 700 }}>{saving ? "..." : "추가"}</button>
            </div>
          </div>
        )}

        {rules.length === 0 && !showForm && (
          <div style={{ fontSize: 12, color: "var(--text-muted)", textAlign: "center", padding: "10px 0" }}>규칙이 없습니다. 영상을 등록한 뒤 규칙을 추가하세요.</div>
        )}
        {rules.map((rule) => (
          <div key={rule.id} style={{ display: "flex", alignItems: "center", gap: 10, padding: "9px 12px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8, opacity: rule.enabled ? 1 : 0.5 }}>
            <span style={{ fontSize: 11, padding: "2px 7px", borderRadius: 99, background: "rgba(244,114,182,0.12)", color: "#F472B6", fontWeight: 700 }}>🎬</span>
            <span style={{ flex: 1, fontSize: 12, color: "var(--text)", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {videos.find((v) => v.file === rule.config.videoFile)?.name ?? rule.config.videoFile ?? "영상 미설정"}
            </span>
            {/* 예전 규칙은 이름으로 저장돼 있다 — 둘 다 읽어 준다 */}
            <span style={{ fontSize: 10, color: "#FB923C" }}>
              🎁 {allGifts.find((g) => g.id === rule.condition.giftId)?.name ?? rule.condition.giftName ?? "모든 선물"}
            </span>
            {rule.condition.senderId && <span style={{ fontSize: 10, color: "#F472B6" }}>@{rule.condition.senderId}</span>}
            {rule.config.streakMode === "final" && <span style={{ fontSize: 10, color: "var(--text-muted)" }}>연타 끝 1회</span>}
            {(rule.maxTriggersPerStream ?? 0) > 0 && <span style={{ fontSize: 10, color: "var(--text-muted)" }}>max {rule.maxTriggersPerStream}</span>}
            <button onClick={() => { void getTikke()?.overlayRules?.toggle(rule.id, !rule.enabled); setRules((prev) => prev.map((r) => r.id === rule.id ? { ...r, enabled: !rule.enabled } : r)); }}
              style={{ padding: "3px 8px", background: rule.enabled ? "rgba(52,211,153,0.1)" : "transparent", border: `1px solid ${rule.enabled ? "rgba(52,211,153,0.3)" : "var(--border)"}`, borderRadius: 4, color: rule.enabled ? "#34D399" : "var(--text-muted)", cursor: "pointer", fontSize: 10, fontWeight: 700 }}>
              {rule.enabled ? "ON" : "OFF"}
            </button>
            <button onClick={() => { void getTikke()?.overlayRules?.delete(rule.id); setRules((prev) => prev.filter((r) => r.id !== rule.id)); }}
              style={{ padding: "3px 8px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 4, color: "var(--secondary)", cursor: "pointer", fontSize: 11 }}>✕</button>
          </div>
        ))}
      </div>
    </div>
    </div>
  );
}
