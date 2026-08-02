// 캡처된 TikTok 선물 effect picker + 풀스크린 오버레이 테스트
import React, { useCallback, useEffect, useRef, useState } from "react";

type CachedGiftAsset = {
  giftId: number;
  name: string;
  diamond: number;
  picUrl?: string;
  zipUrl?: string;
  videoUrl?: string;
  capturedAt: number;
};

const OVERLAY_BASE = "https://api.tikke.kr/overlay/gift-fx";

type TikkeGifts = {
  listCachedAssets: () => Promise<CachedGiftAsset[]>;
  downloadMp4: (giftId: number, zipUrl: string, name: string) => Promise<{ ok?: boolean; error?: string }>;
  extractMp4: (giftId: number, zipUrl: string) => Promise<{ base64?: string; error?: string }>;
  onAssetUpdated?: (cb: (asset: CachedGiftAsset & { isNew: boolean }) => void) => () => void;
};

type TikkeSettings = {
  getAll: () => Promise<{ giftFxVolume?: number }>;
  set: (key: string, value: unknown) => Promise<void>;
};

export function GiftFx(): React.ReactElement {
  const [assets, setAssets] = useState<CachedGiftAsset[]>([]);
  const [picked, setPicked] = useState<number | null>(null);
  const [room, setRoom] = useState<string>("");
  const [downloading, setDownloading] = useState<number | null>(null);
  const [dlError, setDlError] = useState<string | null>(null);
  const [playing, setPlaying] = useState<number | null>(null);
  const [volume, setVolume] = useState(1);
  const [flashId, setFlashId] = useState<number | null>(null);
  const [trollNick, setTrollNick] = useState("");
  const [trollCount, setTrollCount] = useState(1);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const audioQueueRef = useRef<Array<{ giftId: number; zipUrl: string }>>([]);
  const audioPlayingRef = useRef(false);
  const volumeRef = useRef(1);
  const tikkeRef = useRef((window as unknown as { tikke?: { gifts?: TikkeGifts; settings?: TikkeSettings } }).tikke);

  // 볼륨 설정 로드
  useEffect(() => {
    const tikke = (window as unknown as { tikke?: { settings?: TikkeSettings } }).tikke;
    void tikke?.settings?.getAll().then((s) => {
      if (s.giftFxVolume !== undefined) {
        setVolume(s.giftFxVolume);
        volumeRef.current = s.giftFxVolume;
      }
    });
  }, []);

  const refresh = useCallback(async () => {
    const list = await tikkeRef.current?.gifts?.listCachedAssets() ?? [];
    setAssets(list);
  }, []);

  async function download(g: CachedGiftAsset): Promise<void> {
    const url = g.videoUrl ?? g.zipUrl;
    if (!url) return;
    const tikke = (window as unknown as { tikke?: { gifts?: TikkeGifts } }).tikke;
    const fn = tikke?.gifts?.downloadMp4;
    if (!fn) { setDlError("downloadMp4 API 없음 — 앱 재시작 필요"); return; }
    setDownloading(g.giftId);
    setDlError(null);
    try {
      const res = await fn(g.giftId, url, g.name);
      if (res?.error) setDlError(res.error);
    } catch (e) {
      setDlError(e instanceof Error ? e.message : String(e));
    } finally {
      setDownloading(null);
    }
  }

  useEffect(() => { void refresh(); }, [refresh]);

  // R1 — 라이브 자산 업데이트 구독: 즉시 그리드에 반영 + 깜빡임
  useEffect(() => {
    const tikke = (window as unknown as { tikke?: { gifts?: TikkeGifts } }).tikke;
    if (!tikke?.gifts?.onAssetUpdated) return;
    const unsub = tikke.gifts.onAssetUpdated((asset) => {
      setAssets((prev) => {
        const idx = prev.findIndex((a) => a.giftId === asset.giftId);
        if (idx >= 0) {
          const next = [...prev];
          next[idx] = { ...next[idx], ...asset };
          return next;
        }
        return [{ ...asset }, ...prev];
      });
      setFlashId(asset.giftId);
      setTimeout(() => setFlashId((c) => (c === asset.giftId ? null : c)), 1500);
    });
    return unsub;
  }, []);
  useEffect(() => {
    const tikke = (window as unknown as { tikke?: { cloudOverlay?: { getRoomKey?: () => Promise<string> } } }).tikke;
    void tikke?.cloudOverlay?.getRoomKey?.().then((k) => setRoom(k ?? ""));
  }, []);

  function play(gift: CachedGiftAsset): void {
    const nickname = trollNick.trim() || "테스터";
    const repeatCount = Math.min(999, Math.max(1, Math.floor(trollCount) || 1));
    const send = {
      type: "gift",
      user: { nickname },
      giftName: gift.name,
      giftId: gift.giftId,
      repeatCount,
      diamondCount: gift.diamond,
      giftPictureUrl: gift.picUrl ?? "",
      giftEffectZipUrl: gift.zipUrl ?? "",
      giftEffectVideoUrl: gift.videoUrl ?? "",
    };
    const tikke = (window as unknown as { tikke?: { cloudOverlay?: { broadcast: (m: unknown) => Promise<unknown> } } }).tikke;
    void tikke?.cloudOverlay?.broadcast(send);
  }

  async function playNextInQueue(): Promise<void> {
    if (audioPlayingRef.current || audioQueueRef.current.length === 0) return;
    const next = audioQueueRef.current.shift();
    if (!next) return;
    const tikke = (window as unknown as { tikke?: { gifts?: TikkeGifts } }).tikke;
    const fn = tikke?.gifts?.extractMp4;
    if (!fn) return;
    audioPlayingRef.current = true;
    setPlaying(next.giftId);
    try {
      const res = await fn(next.giftId, next.zipUrl);
      if (res.error || !res.base64) {
        audioPlayingRef.current = false;
        setPlaying(null);
        void playNextInQueue();
        return;
      }
      if (audioRef.current) { audioRef.current.pause(); audioRef.current = null; }
      const binary = atob(res.base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
      const blob = new Blob([bytes], { type: "video/mp4" });
      const blobUrl = URL.createObjectURL(blob);
      const audio = new Audio(blobUrl);
      audio.volume = volumeRef.current;
      audioRef.current = audio;
      const onDone = (): void => {
        URL.revokeObjectURL(blobUrl);
        audioPlayingRef.current = false;
        setPlaying(null);
        void playNextInQueue();
      };
      audio.onended = onDone;
      audio.onerror = onDone;
      void audio.play();
    } catch {
      audioPlayingRef.current = false;
      setPlaying(null);
      void playNextInQueue();
    }
  }

  function playSound(g: CachedGiftAsset): void {
    const url = g.videoUrl ?? g.zipUrl;
    if (!url) return;
    audioQueueRef.current.push({ giftId: g.giftId, zipUrl: url });
    void playNextInQueue();
  }


  const sorted = [...assets].sort((a, b) => (a.videoUrl ? 0 : 1) - (b.videoUrl ? 0 : 1) || b.diamond - a.diamond);
  const overlayUrl = room ? `${OVERLAY_BASE}?room=${room}` : "";

  return (
    <div style={{ padding: 24, color: "var(--text)", height: "100%", overflowY: "auto" }}>
      <h2 style={{ fontSize: 20, fontWeight: 700, marginBottom: 8 }}>🎁 선물 이펙트 (애니 + 풀스크린)</h2>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 16 }}>
        라이브에서 받은 99+ 다이아 선물의 TikTok 원본 영상을 풀스크린으로 재생. AmazingFeature 3D AR 포맷은 자동 제외.
      </p>

      <div style={{ marginBottom: 16, padding: 12, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6 }}>
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>오버레이 URL (TikTok LIVE Studio 브라우저 소스용)</div>
        <div style={{ display: "flex", gap: 6 }}>
          <input
            readOnly
            value={overlayUrl}
            onClick={(e) => (e.target as HTMLInputElement).select()}
            style={{ flex: 1, padding: 6, fontSize: 12, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 4, color: "var(--text)", fontFamily: "monospace" }}
          />
          <button
            onClick={() => { if (overlayUrl) void navigator.clipboard.writeText(overlayUrl); }}
            disabled={!overlayUrl}
            style={{
              padding: "4px 12px", fontSize: 12, borderRadius: 4, flexShrink: 0,
              background: overlayUrl ? "rgba(0,242,234,0.1)" : "var(--surface-2)",
              border: `1px solid ${overlayUrl ? "rgba(0,242,234,0.3)" : "var(--border)"}`,
              color: overlayUrl ? "#00F2EA" : "var(--text-muted)",
              cursor: overlayUrl ? "pointer" : "default",
            }}
          >
            URL 복사
          </button>
        </div>
      </div>

      <div style={{ display: "flex", gap: 8, marginBottom: 12, alignItems: "center" }}>
        <strong style={{ fontSize: 13 }}>캡처된 선물: {assets.length}개</strong>
        <button onClick={() => void refresh()} style={{ padding: "4px 12px", fontSize: 12, borderRadius: 4, background: "var(--surface)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}>↻ 새로고침</button>
        <div style={{ display: "flex", alignItems: "center", gap: 6, marginLeft: 8 }}>
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>🔊</span>
          <input
            type="range" min={0} max={1} step={0.05}
            value={volume}
            onChange={(e) => {
              const v = parseFloat(e.target.value);
              setVolume(v);
              volumeRef.current = v;
              if (audioRef.current) audioRef.current.volume = v;
              const tikke = (window as unknown as { tikke?: { settings?: TikkeSettings } }).tikke;
              void tikke?.settings?.set("giftFxVolume", v);
            }}
            style={{ width: 80, cursor: "pointer" }}
          />
          <span style={{ fontSize: 11, color: "var(--text-muted)", minWidth: 28 }}>{Math.round(volume * 100)}%</span>
        </div>
      </div>

      <div style={{ marginBottom: 12, padding: 12, background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6 }}>
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 6 }}>
          가짜 선물 연출 — 아래 선물을 클릭하면 이 이름/수량으로 오버레이에 뜹니다
        </div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            value={trollNick}
            onChange={(e) => setTrollNick(e.target.value)}
            placeholder="보낸 사람 (비우면 테스터)"
            style={{ flex: 1, padding: 6, fontSize: 12, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 4, color: "var(--text)" }}
          />
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>×</span>
          <input
            type="number" min={1} max={999}
            value={trollCount}
            onChange={(e) => setTrollCount(parseInt(e.target.value, 10) || 1)}
            style={{ width: 64, padding: 6, fontSize: 12, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 4, color: "var(--text)" }}
          />
        </div>
        <div style={{ fontSize: 10, color: "var(--text-muted)", marginTop: 6, lineHeight: 1.5 }}>
          후원 랭킹·통계에는 기록되지 않습니다. 단 방송 중이라면 목표바 진행률이 올라가고, 선물 추첨 오버레이를 쓰는 중이면 이 이름이 추첨 대상에 들어갑니다.
        </div>
      </div>

      {assets.length === 0 ? (
        <div style={{ padding: 24, fontSize: 13, color: "var(--text-muted)", background: "var(--surface)", borderRadius: 6, border: "1px solid var(--border)" }}>
          라이브 연결 후 99다이아 이상 선물 받으면 자동 등록. PK 매치/챌린지 라이브에서 빠르게 모임.
        </div>
      ) : (
        <>
        {dlError && (
          <div style={{ marginBottom: 8, padding: "6px 12px", background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)", borderRadius: 6, fontSize: 12, color: "#FF0050" }}>
            ⚠ {dlError}
          </div>
        )}
        <style>{`@keyframes giftFlash{0%{box-shadow:0 0 0 0 rgba(0,242,234,0.8),0 0 20px rgba(0,242,234,0.5)}100%{box-shadow:0 0 0 8px rgba(0,242,234,0),0 0 0 rgba(0,242,234,0)}}`}</style>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fill, minmax(160px, 1fr))", gap: 8 }}>
          {sorted.map((g) => (
            <div
              key={g.giftId}
              style={{
                padding: 10,
                background: g.videoUrl ? "var(--surface)" : "var(--surface-2)",
                border: `1px solid ${picked === g.giftId ? "#FF0050" : flashId === g.giftId ? "#00F2EA" : "var(--border)"}`,
                borderRadius: 6,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: 6,
                textAlign: "center",
                opacity: g.videoUrl ? 1 : 0.5,
                animation: flashId === g.giftId ? "giftFlash 1.5s ease-out" : undefined,
              }}
            >
              <button
                onClick={() => { setPicked(g.giftId); play(g); void playSound(g); }}
                style={{ background: "none", border: "none", cursor: "pointer", display: "flex", flexDirection: "column", alignItems: "center", gap: 6, color: "var(--text)", padding: 0, width: "100%" }}
              >
                {g.picUrl ? <img src={g.picUrl} alt="" style={{ width: 56, height: 56, objectFit: "contain" }} /> : <div style={{ fontSize: 40 }}>🎁</div>}
                <div style={{ fontSize: 12, fontWeight: 600 }}>{g.name}</div>
                <div style={{ fontSize: 11, color: "#FFD200" }}>{g.diamond}💎</div>
                <div style={{ fontSize: 10, color: g.videoUrl ? "#34D399" : "var(--text-muted)" }}>{g.videoUrl ? "✅ 재생가능" : "⚠ zip-only"}</div>
              </button>
              {(g.videoUrl ?? g.zipUrl) && (
                <div style={{ display: "flex", gap: 4, width: "100%" }}>
                  <button
                    onClick={() => void playSound(g)}
                    disabled={playing === g.giftId}
                    style={{
                      flex: 1,
                      padding: "3px 0",
                      fontSize: 10,
                      borderRadius: 4,
                      background: playing === g.giftId ? "rgba(251,191,36,0.2)" : "rgba(251,191,36,0.1)",
                      border: "1px solid rgba(251,191,36,0.3)",
                      color: playing === g.giftId ? "#FBBF24" : "#FBBF24",
                      cursor: playing === g.giftId ? "default" : "pointer",
                    }}
                  >
                    {playing === g.giftId ? "🔊 재생중" : "🔊 소리"}
                  </button>
                  <button
                    onClick={() => void download(g)}
                    disabled={downloading === g.giftId}
                    style={{
                      flex: 1,
                      padding: "3px 0",
                      fontSize: 10,
                      borderRadius: 4,
                      background: downloading === g.giftId ? "var(--surface-2)" : "rgba(52,211,153,0.12)",
                      border: "1px solid rgba(52,211,153,0.3)",
                      color: downloading === g.giftId ? "var(--text-muted)" : "#34D399",
                      cursor: downloading === g.giftId ? "default" : "pointer",
                    }}
                  >
                    {downloading === g.giftId ? "⏳..." : "⬇ MP4"}
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
        </>
      )}

      <div style={{ marginTop: 24, padding: 12, background: "var(--surface-2)", borderRadius: 6, fontSize: 12, color: "var(--text-muted)" }}>
        클릭하면 오버레이로 broadcast → TikTok LIVE Studio 브라우저 소스에서 풀스크린 재생됨. 미리보기 필요 시 브라우저에서 위 URL 열고 F12 콘솔 확인.
      </div>
    </div>
  );
}
