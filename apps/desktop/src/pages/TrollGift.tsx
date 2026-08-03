// 가짜 선물 연출(낚시) — 캐시된 TikTok 원본 애니메이션을 임의 발사. TIK SCAN "Troll Gift" UI 복제
import React, { useCallback, useEffect, useRef, useState } from "react";

const LINK_COUNT = 20;

type CachedGiftAsset = {
  giftId: number;
  name: string;
  diamond: number;
  picUrl?: string;
  zipUrl?: string;
  videoUrl?: string;
  capturedAt: number;
};

// 카드별 편집 상태 — 이름/문구/수량/아바타/재생 링크(1~20)
type CardEdit = {
  name: string;
  action: string;
  counter: string;
  avatar: string; // data URL, 비우면 기본 아바타
  link: number;   // 재생할 링크 번호 (1~20)
};

type TikkeGifts = {
  listCachedAssets: () => Promise<CachedGiftAsset[]>;
  onAssetUpdated?: (cb: (asset: CachedGiftAsset & { isNew: boolean }) => void) => () => void;
  extractMp4: (giftId: number, zipUrl: string) => Promise<{ base64?: string; error?: string }>;
};
type CloudOverlay = {
  broadcast: (m: unknown) => Promise<unknown>;
  getRoomKey?: () => Promise<string>;
};
type TikkeSettings = {
  getAll: () => Promise<Record<string, unknown>>;
  set: (key: string, value: unknown) => Promise<void>;
};
// 내 로컬 영상(직접 올린 mp4/webm) — 선물 애니메이션과 별개로 낚시에 쓸 수 있다
type VideoFxEntry = { id: string; name: string; file: string; category?: string };
type TikkeVideoFx = {
  list: () => Promise<VideoFxEntry[]>;
  add: () => Promise<{ canceled?: boolean; error?: string; entries?: VideoFxEntry[]; entry?: VideoFxEntry; skipped?: string[] }>;
  delete: (id: string) => Promise<void>;
};
type TikkeOverlay = { getStatus: () => Promise<{ httpPort: number }> };

const getTikke = () => (window as unknown as {
  tikke?: { gifts?: TikkeGifts; cloudOverlay?: CloudOverlay; settings?: TikkeSettings; videoFx?: TikkeVideoFx; overlay?: TikkeOverlay; clipboard?: { write: (t: string) => Promise<void> } };
}).tikke;

const OVERLAY_BASE = "https://api.tikke.kr/overlay/gift-fx";
// 카드 공통 기본 아바타 — TIK SCAN "Enigma"(후드+가면) 에셋. 이름을 안 바꾸면 이 익명 아바타로 뜬다
// ?v=2 는 정적 파일 캐시 무효화용 (아바타 이미지 교체 시 올릴 것)
const DEFAULT_AVATAR = "/troll-avatars/enigma-avatar.webp?v=2";
const inputStyle: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6, padding: "9px 12px", color: "var(--text)", fontSize: 13, outline: "none", width: "100%", boxSizing: "border-box" };
const labelStyle: React.CSSProperties = { fontSize: 11, color: "var(--text-muted)", marginBottom: 5 };

export function TrollGift(): React.ReactElement {
  const [assets, setAssets] = useState<CachedGiftAsset[]>([]);
  const [videos, setVideos] = useState<VideoFxEntry[]>([]);
  const [httpPort, setHttpPort] = useState(18181);
  const [firingVideo, setFiringVideo] = useState<string | null>(null);
  const [tab, setTab] = useState<"gifts" | "videos" | "links">("gifts");
  const [editing, setEditing] = useState<number | null>(null);
  const [firing, setFiring] = useState<number | null>(null);
  const [edits, setEdits] = useState<Record<number, CardEdit>>({});
  const [room, setRoom] = useState("");
  const [copiedLink, setCopiedLink] = useState<number | null>(null);
  const [linkNames, setLinkNames] = useState<string[]>(() => Array<string>(LINK_COUNT).fill(""));
  const [savedNames, setSavedNames] = useState(false);
  const [volume, setVolume] = useState(1);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const avatarTargetRef = useRef<number | null>(null);
  // 로컬 사운드 재생 (앱 안에서 선물 효과음) — GiftFx와 동일 파이프라인
  const volumeRef = useRef(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioQueueRef = useRef<Array<{ giftId: number; zipUrl: string }>>([]);
  const audioPlayingRef = useRef(false);

  const refresh = useCallback(async () => {
    const list = await getTikke()?.gifts?.listCachedAssets() ?? [];
    setAssets(list.filter((a) => a.videoUrl)); // 재생 가능한 것만
  }, []);

  // 내가 올린 영상 목록 — 선물 애니메이션과 같은 화면에서 낚시에 쓸 수 있게 한다
  const refreshVideos = useCallback(async () => {
    const list = await getTikke()?.videoFx?.list() ?? [];
    setVideos(list);
  }, []);

  useEffect(() => { void refresh(); void refreshVideos(); }, [refresh, refreshVideos]);
  useEffect(() => {
    // 영상은 로컬 오버레이 서버가 서빙한다 — 실제 포트를 받아 URL 을 만든다
    void getTikke()?.overlay?.getStatus().then((s) => { if (s?.httpPort) setHttpPort(s.httpPort); }).catch(() => {});
  }, []);
  useEffect(() => {
    void getTikke()?.cloudOverlay?.getRoomKey?.().then((k) => setRoom(k ?? ""));
  }, []);
  // 링크 이름 + 볼륨 로드
  useEffect(() => {
    void getTikke()?.settings?.getAll().then((s) => {
      try {
        const parsed = JSON.parse(String(s.trollGiftLinkNames || "[]")) as unknown;
        if (Array.isArray(parsed)) {
          setLinkNames(Array.from({ length: LINK_COUNT }, (_, i) => String(parsed[i] ?? "")));
        }
      } catch { /* 기본 빈 배열 유지 */ }
      const v = typeof s.giftFxVolume === "number" ? s.giftFxVolume : 1;
      setVolume(v);
      volumeRef.current = v;
    });
  }, []);
  // 라이브 자산 업데이트 반영
  useEffect(() => {
    const g = getTikke()?.gifts;
    if (!g?.onAssetUpdated) return;
    return g.onAssetUpdated((a) => {
      if (!a.videoUrl) return;
      setAssets((prev) => {
        const i = prev.findIndex((x) => x.giftId === a.giftId);
        if (i >= 0) { const n = [...prev]; n[i] = { ...n[i], ...a }; return n; }
        return [{ ...a }, ...prev];
      });
    });
  }, []);

  function linkUrl(n: number): string {
    return room ? `${OVERLAY_BASE}?room=${room}&link=${n}` : "";
  }
  function linkLabel(n: number): string {
    const nm = linkNames[n - 1]?.trim();
    return nm ? `링크 ${n} · ${nm}` : `링크 ${n}`;
  }

  function editOf(g: CachedGiftAsset): CardEdit {
    return edits[g.giftId] ?? { name: "", action: `enviou um ${g.name}`, counter: "x1", avatar: "", link: 1 };
  }
  function patchEdit(giftId: number, patch: Partial<CardEdit>): void {
    const base: CardEdit = { name: "", action: "", counter: "x1", avatar: "", link: 1 };
    setEdits((prev) => ({ ...prev, [giftId]: { ...base, ...prev[giftId], ...patch } }));
  }

  // 앱 안에서 선물 효과음 재생 (GiftFx와 동일 — extractMp4 → 오디오만 추출해 재생)
  async function playNextSound(): Promise<void> {
    if (audioPlayingRef.current || audioQueueRef.current.length === 0) return;
    const next = audioQueueRef.current.shift();
    const fn = getTikke()?.gifts?.extractMp4;
    if (!next || !fn) return;
    audioPlayingRef.current = true;
    try {
      const res = await fn(next.giftId, next.zipUrl);
      if (res.error || !res.base64) { audioPlayingRef.current = false; void playNextSound(); return; }
      if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
      const binary = atob(res.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blobUrl = URL.createObjectURL(new Blob([bytes], { type: "video/mp4" }));
      const audio = new Audio(blobUrl);
      audio.volume = volumeRef.current;
      audioRef.current = audio;
      const done = (): void => { URL.revokeObjectURL(blobUrl); audioPlayingRef.current = false; void playNextSound(); };
      audio.onended = done;
      audio.onerror = done;
      void audio.play();
    } catch { audioPlayingRef.current = false; void playNextSound(); }
  }
  function playSound(g: CachedGiftAsset): void {
    const url = g.videoUrl ?? g.zipUrl;
    if (!url) return;
    audioQueueRef.current.push({ giftId: g.giftId, zipUrl: url });
    void playNextSound();
  }

  function fire(g: CachedGiftAsset): void {
    const e = editOf(g);
    const nickname = e.name.trim().replace(/^@/, "") || "테스터";
    const m = /x?(\d+)/i.exec(e.counter.trim());
    const repeatCount = m ? Math.min(999, Math.max(1, parseInt(m[1], 10))) : 1;
    getTikke()?.cloudOverlay?.broadcast({
      type: "gift",
      user: { nickname, profilePictureUrl: e.avatar || DEFAULT_AVATAR },
      giftName: g.name,
      giftId: g.giftId,
      repeatCount,
      diamondCount: g.diamond,
      giftPictureUrl: g.picUrl ?? "",
      giftEffectZipUrl: g.zipUrl ?? "",
      giftEffectVideoUrl: g.videoUrl ?? "",
      targetLink: String(e.link), // 이 링크 오버레이에서만 재생
    });
    playSound(g); // 앱 안에서도 효과음 재생
    setFiring(g.giftId);
    setTimeout(() => setFiring((c) => (c === g.giftId ? null : c)), 1200);
  }

  // 내 영상 발사 — video 오버레이로 보낸다(선물 애니메이션과 별개 경로).
  // 영상은 로컬에만 있으므로 localhost 로 서빙하고, TTLS 가 같은 PC 라 그대로 로드된다.
  function fireVideo(v: VideoFxEntry): void {
    const url = `http://localhost:${httpPort}/media/gift-videos/${v.file}`;
    void getTikke()?.cloudOverlay?.broadcast({ type: "video", url, durationMs: 0 });
    setFiringVideo(v.id);
    setTimeout(() => setFiringVideo((c) => (c === v.id ? null : c)), 1200);
  }

  async function addVideos(): Promise<void> {
    const api = getTikke()?.videoFx;
    if (!api) return;
    const r = await api.add();
    if (r.error) { alert(r.error); return; }
    if (r.skipped?.length) alert(`200MB 를 넘어 제외됨:\n${r.skipped.join("\n")}`);
    await refreshVideos();
  }

  async function removeVideo(id: string): Promise<void> {
    if (!confirm("이 영상을 목록에서 지울까요? (원본 파일도 삭제됩니다)")) return;
    await getTikke()?.videoFx?.delete(id);
    await refreshVideos();
  }

  function pickAvatar(giftId: number): void {
    avatarTargetRef.current = giftId;
    fileInputRef.current?.click();
  }
  function onAvatarFile(e: React.ChangeEvent<HTMLInputElement>): void {
    const file = e.target.files?.[0];
    const target = avatarTargetRef.current;
    e.target.value = "";
    if (!file || target === null) return;
    const reader = new FileReader();
    reader.onload = () => patchEdit(target, { avatar: String(reader.result) });
    reader.readAsDataURL(file);
  }

  async function copyLink(n: number): Promise<void> {
    const url = linkUrl(n);
    if (!url) return;
    await getTikke()?.clipboard?.write(url);
    setCopiedLink(n);
    setTimeout(() => setCopiedLink((c) => (c === n ? null : c)), 1500);
  }
  async function saveLinkNames(): Promise<void> {
    await getTikke()?.settings?.set("trollGiftLinkNames", JSON.stringify(linkNames));
    setSavedNames(true);
    setTimeout(() => setSavedNames(false), 1500);
  }

  return (
    <div style={{ padding: 24, color: "var(--text)", height: "100%", overflowY: "auto" }}>
      <input ref={fileInputRef} type="file" accept="image/*" onChange={onAvatarFile} style={{ display: "none" }} />

      {/* 헤더 */}
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", marginBottom: 4 }}>
        <h2 style={{ fontSize: 22, fontWeight: 800, display: "flex", alignItems: "center", gap: 8 }}>🎬 선물 낚시</h2>
        <a href="https://api.tikke.kr/overlay/gift-fx" onClick={(ev) => ev.preventDefault()} title="gift-fx 오버레이가 재생을 담당합니다"
          style={{ fontSize: 12, padding: "6px 12px", borderRadius: 6, border: "1px solid var(--border)", color: "var(--text-muted)", textDecoration: "none", cursor: "default" }}>
          🎓 도움말
        </a>
      </div>
      <p style={{ fontSize: 13, color: "var(--text-muted)", marginBottom: 12 }}>
        실제로 오지 않은 선물을 라이브에 띄워 시청자를 낚습니다. PLAY로 발사하고, Edit로 이름·아바타·문구·재생 링크를 바꿉니다.
      </p>

      {/* 볼륨 */}
      <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 16 }}>
        <span style={{ fontSize: 13 }}>🔊 효과음</span>
        <input type="range" min={0} max={1} step={0.05} value={volume}
          onChange={(ev) => {
            const v = parseFloat(ev.target.value);
            setVolume(v); volumeRef.current = v;
            if (audioRef.current) audioRef.current.volume = v;
            void getTikke()?.settings?.set("giftFxVolume", v);
          }}
          style={{ width: 120, cursor: "pointer" }} />
        <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 32 }}>{Math.round(volume * 100)}%</span>
      </div>

      {/* 탭 */}
      <div style={{ display: "flex", gap: 8, marginBottom: 16 }}>
        <button onClick={() => setTab("gifts")}
          style={{ padding: "7px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer", border: `1px solid ${tab === "gifts" ? "var(--primary)" : "var(--border)"}`, background: tab === "gifts" ? "var(--primary)" : "var(--surface)", color: tab === "gifts" ? "#000" : "var(--text-muted)" }}>
          🎁 선물
        </button>
        <button onClick={() => setTab("videos")}
          style={{ padding: "7px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer", border: `1px solid ${tab === "videos" ? "var(--primary)" : "var(--border)"}`, background: tab === "videos" ? "var(--primary)" : "var(--surface)", color: tab === "videos" ? "#000" : "var(--text-muted)" }}>
          🎬 내 영상{videos.length ? ` (${videos.length})` : ""}
        </button>
        <button onClick={() => setTab("links")}
          style={{ padding: "7px 16px", borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: "pointer", border: `1px solid ${tab === "links" ? "var(--primary)" : "var(--border)"}`, background: tab === "links" ? "var(--primary)" : "var(--surface)", color: tab === "links" ? "#000" : "var(--text-muted)" }}>
          🔗 맞춤 링크
        </button>
      </div>

      {tab === "videos" ? (
        <div>
          <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 12 }}>
            <div style={{ fontSize: 12, color: "var(--text-muted)", flex: 1, lineHeight: 1.5 }}>
              내가 올린 영상(mp4·webm)을 낚시로 띄웁니다. 영상 오버레이가 재생하며, 선물 애니메이션과는 별개입니다.
            </div>
            <button onClick={() => void addVideos()}
              style={{ padding: "7px 16px", borderRadius: 8, border: "none", background: "var(--primary)", color: "#000", fontWeight: 700, fontSize: 13, cursor: "pointer", flexShrink: 0 }}>
              + 영상 추가
            </button>
          </div>
          {videos.length === 0 ? (
            <div style={{ padding: 28, fontSize: 13, color: "var(--text-muted)", background: "var(--surface)", borderRadius: 10, border: "1px solid var(--border)", textAlign: "center", lineHeight: 1.7 }}>
              등록된 영상이 없습니다. “+ 영상 추가”로 올리면 여기에 카드로 뜹니다.<br />
              <span style={{ fontSize: 12, opacity: 0.8 }}>여러 개를 한 번에 선택할 수 있습니다.</span>
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {videos.map((v) => (
                <div key={v.id} style={{ display: "flex", alignItems: "center", gap: 12, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 14 }}>
                  <div style={{ width: 44, height: 44, borderRadius: 10, background: "var(--surface-2)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, flexShrink: 0 }}>🎬</div>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{v.name}</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{v.category?.trim() || "내 영상"}</div>
                  </div>
                  <button onClick={() => void removeVideo(v.id)}
                    style={{ padding: "7px 12px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text-muted)", fontSize: 12, cursor: "pointer", flexShrink: 0 }}>삭제</button>
                  <button onClick={() => fireVideo(v)}
                    style={{ display: "flex", alignItems: "center", gap: 5, padding: "7px 18px", borderRadius: 7, border: "none", background: firingVideo === v.id ? "#16A34A" : "#22C55E", color: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer", flexShrink: 0 }}>
                    ▶ {firingVideo === v.id ? "발사됨" : "PLAY"}
                  </button>
                </div>
              ))}
            </div>
          )}
          <div style={{ marginTop: 14, padding: 12, background: "var(--surface-2)", borderRadius: 8, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>
            영상은 이 PC에만 저장되며 앱 배포본에는 포함되지 않습니다. 재생하려면 “영상” 오버레이가 방송 프로그램에 올라가 있어야 합니다.
          </div>
        </div>
      ) : tab === "links" ? (
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 16 }}>
          <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>링크 오버레이 (TikTok LIVE Studio 브라우저 소스 1080×1920)</div>
          <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 12, lineHeight: 1.6 }}>
            {LINK_COUNT}개의 독립 링크. 각 선물을 편집할 때 어느 링크로 재생할지 고릅니다. 이렇게 하면 서로 다른 장면에 여러 오버레이를 둘 수 있습니다.
          </div>
          {!room && <div style={{ fontSize: 12, color: "var(--secondary)", marginBottom: 10 }}>룸 키 설정이 필요합니다 (오버레이 URL 설정).</div>}
          <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 460, overflowY: "auto" }}>
            {Array.from({ length: LINK_COUNT }, (_, i) => i + 1).map((n) => (
              <div key={n} style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <span style={{ fontSize: 12, color: "var(--primary)", fontWeight: 700, width: 52, flexShrink: 0 }}>링크 {n}</span>
                <input value={linkNames[n - 1] ?? ""} onChange={(e) => setLinkNames((prev) => { const c = [...prev]; c[n - 1] = e.target.value; return c; })}
                  placeholder="링크 이름(선택)" style={{ ...inputStyle, width: 160, flexShrink: 0 }} />
                <input readOnly value={linkUrl(n)} onClick={(e) => (e.target as HTMLInputElement).select()}
                  style={{ ...inputStyle, fontFamily: "monospace", fontSize: 11, flex: 1 }} />
                <button onClick={() => void copyLink(n)} disabled={!room} title="URL 복사"
                  style={{ padding: "8px 10px", borderRadius: 6, flexShrink: 0, border: "1px solid var(--border)", cursor: room ? "pointer" : "default", background: copiedLink === n ? "#34D399" : "var(--surface-2)", color: copiedLink === n ? "#000" : "var(--text)", fontSize: 12 }}>
                  {copiedLink === n ? "✓" : "⧉"}
                </button>
              </div>
            ))}
          </div>
          <button onClick={() => void saveLinkNames()}
            style={{ marginTop: 14, padding: "9px 18px", borderRadius: 8, border: "none", background: savedNames ? "#34D399" : "var(--primary)", color: "#000", fontWeight: 700, fontSize: 13, cursor: "pointer" }}>
            {savedNames ? "저장됨!" : "💾 링크 이름 저장"}
          </button>
        </div>
      ) : assets.length === 0 ? (
        <div style={{ padding: 28, fontSize: 13, color: "var(--text-muted)", background: "var(--surface)", borderRadius: 10, border: "1px solid var(--border)", textAlign: "center" }}>
          재생 가능한 선물이 없습니다. 라이브에서 99💎 이상 선물을 받으면 자동으로 여기에 쌓입니다.
        </div>
      ) : (
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {assets.map((g) => {
            const e = editOf(g);
            const open = editing === g.giftId;
            return (
              <div key={g.giftId} style={{ background: "var(--surface)", border: `1px solid ${open ? "rgba(0,242,234,0.35)" : "var(--border)"}`, borderRadius: 10, padding: 14 }}>
                {/* 카드 상단 줄 */}
                <div style={{ display: "flex", alignItems: "center", gap: 12 }}>
                  {g.picUrl ? <img src={g.picUrl} alt="" style={{ width: 44, height: 44, borderRadius: 10, objectFit: "cover", flexShrink: 0 }} /> : <div style={{ width: 44, height: 44, borderRadius: 10, background: "var(--surface-2)", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 22, flexShrink: 0 }}>🎁</div>}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontSize: 14, fontWeight: 700, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{g.name}</div>
                    <div style={{ fontSize: 12, color: "var(--text-muted)" }}>{e.name.trim() ? `${e.name.trim().replace(/^@/, "")} · ` : ""}{e.action || `${g.name} 발사`} {e.counter}</div>
                  </div>
                  <button onClick={() => setEditing(open ? null : g.giftId)}
                    style={{ display: "flex", alignItems: "center", gap: 5, padding: "7px 14px", borderRadius: 7, border: "1px solid var(--border)", background: "var(--surface-2)", color: "var(--text)", fontSize: 12, cursor: "pointer", flexShrink: 0 }}>
                    ✏️ Edit
                  </button>
                  <button onClick={() => fire(g)}
                    style={{ display: "flex", alignItems: "center", gap: 5, padding: "7px 18px", borderRadius: 7, border: "none", background: firing === g.giftId ? "#16A34A" : "#22C55E", color: "#fff", fontSize: 13, fontWeight: 700, cursor: "pointer", flexShrink: 0 }}>
                    ▶ {firing === g.giftId ? "발사됨" : "PLAY"}
                  </button>
                </div>

                {/* Edit 인라인 확장 */}
                {open && (
                  <div style={{ marginTop: 14, paddingTop: 14, borderTop: "1px solid var(--border)", display: "flex", flexDirection: "column", gap: 12 }}>
                    <div><div style={labelStyle}>이름 (누가 보냈나)</div><input value={e.name} onChange={(ev) => patchEdit(g.giftId, { name: ev.target.value })} placeholder="@user" style={inputStyle} /></div>
                    <div style={{ display: "grid", gridTemplateColumns: "1fr 110px", gap: 10 }}>
                      <div><div style={labelStyle}>문구</div><input value={e.action} onChange={(ev) => patchEdit(g.giftId, { action: ev.target.value })} placeholder={`enviou um ${g.name}`} style={inputStyle} /></div>
                      <div><div style={labelStyle}>수량</div><input value={e.counter} onChange={(ev) => patchEdit(g.giftId, { counter: ev.target.value })} placeholder="x1" style={inputStyle} /></div>
                    </div>
                    <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
                      <img src={e.avatar || DEFAULT_AVATAR} alt="" style={{ width: 40, height: 40, borderRadius: "50%", objectFit: "cover" }} />
                      <button onClick={() => pickAvatar(g.giftId)} style={{ display: "flex", alignItems: "center", gap: 6, padding: "8px 14px", borderRadius: 7, border: "1px solid rgba(59,130,246,0.4)", background: "rgba(59,130,246,0.1)", color: "#60A5FA", fontSize: 12, cursor: "pointer" }}>⬆ 아바타 변경</button>
                      {e.avatar && <button onClick={() => patchEdit(g.giftId, { avatar: "" })} style={{ padding: "8px 10px", borderRadius: 7, border: "1px solid var(--border)", background: "transparent", color: "var(--text-muted)", fontSize: 12, cursor: "pointer" }}>초기화</button>}
                    </div>
                    <div>
                      <div style={labelStyle}>재생 링크</div>
                      <select value={e.link} onChange={(ev) => patchEdit(g.giftId, { link: parseInt(ev.target.value, 10) })} style={{ ...inputStyle, cursor: "pointer" }}>
                        {Array.from({ length: LINK_COUNT }, (_, i) => i + 1).map((n) => (
                          <option key={n} value={n}>{linkLabel(n)}</option>
                        ))}
                      </select>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      <div style={{ marginTop: 20, padding: 12, background: "var(--surface-2)", borderRadius: 8, fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>
        후원 랭킹·통계에는 기록되지 않습니다. 단 방송 중이라면 목표바 진행률이 올라가고, 선물 추첨 오버레이를 쓰는 중이면 이 이름이 추첨 대상에 들어갑니다.
      </div>
    </div>
  );
}
