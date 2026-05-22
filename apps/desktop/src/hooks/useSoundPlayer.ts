import { useEffect, useRef } from "react";
import { useSoundStore } from "../stores/soundStore";

interface SoundPlayPayload {
  ruleId: string;
  fileId: string;
  url: string;
  volume: number;
  name: string;
}

type TikkeWindow = {
  tikke?: {
    sound?: {
      onPlay: (cb: (payload: SoundPlayPayload) => void) => () => void;
      onStopAll: (cb: () => void) => () => void;
      readBuffer: (id: string) => Promise<ArrayBuffer | null>;
    };
    settings?: {
      get: (key: string) => Promise<unknown>;
    };
  };
};

// 최대 동시 재생 수 — 오디오 과부하 방지 상한선
const MAX_CONCURRENT = 20;

export function useSoundPlayer(): void {
  const addActiveSound = useSoundStore((s) => s.addActiveSound);
  const removeActiveSound = useSoundStore((s) => s.removeActiveSound);
  const clearActiveSounds = useSoundStore((s) => s.clearActiveSounds);
  const activeSounds = useRef<Map<string, { stop: () => void }>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const bufferCache = useRef<Map<string, AudioBuffer>>(new Map());

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.sound) return;

    function getCtx(): AudioContext {
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioContext();
      }
      return audioCtxRef.current;
    }

    async function playOne(payload: SoundPlayPayload): Promise<void> {
      const instanceId = `${payload.fileId}_${Date.now()}_${Math.random()}`;
      const volume = Math.max(0, Math.min(1, payload.volume));

      function cleanup() {
        activeSounds.current.delete(instanceId);
        removeActiveSound(instanceId);
      }

      activeSounds.current.set(instanceId, { stop: cleanup });
      addActiveSound({ id: instanceId, name: payload.name, startedAt: Date.now() });

      try {
        const ctx = getCtx();
        let decoded = bufferCache.current.get(payload.fileId) ?? null;
        if (!decoded) {
          const buffer = await tikke!.sound!.readBuffer(payload.fileId);
          if (!buffer) { cleanup(); return; }
          decoded = await ctx.decodeAudioData(buffer);
          bufferCache.current.set(payload.fileId, decoded);
        }
        const source = ctx.createBufferSource();
        const gain = ctx.createGain();
        gain.gain.value = volume;
        source.buffer = decoded;
        source.connect(gain);
        gain.connect(ctx.destination);
        source.onended = cleanup;
        source.start();
        activeSounds.current.set(instanceId, {
          stop: () => { try { source.stop(); } catch {} cleanup(); },
        });
      } catch (err) {
        console.error("[sound-player] AudioContext error:", err);
        cleanup();
      }
    }

    // 사운드 규칙 미리 프리로드 (첫 재생 딜레이 제거)
    void (async () => {
      try {
        const rules = await tikke.settings?.get("soundRules");
        if (Array.isArray(rules)) {
          const ctx = getCtx();
          const ids = [...new Set((rules as { soundId?: string }[]).map((r) => r.soundId).filter(Boolean))] as string[];
          for (const id of ids) {
            if (bufferCache.current.has(id)) continue;
            try {
              const buf = await tikke!.sound!.readBuffer(id);
              if (buf) {
                const decoded = await ctx.decodeAudioData(buf);
                bufferCache.current.set(id, decoded);
              }
            } catch {}
          }
        }
      } catch {}
    })();

    // 모든 소리를 즉시 동시 재생 — 큐/순서 없음
    const unsubPlay = tikke.sound.onPlay((payload) => {
      if (activeSounds.current.size >= MAX_CONCURRENT) return;
      void playOne(payload);
    });

    const unsubStop = tikke.sound.onStopAll(() => {
      for (const s of activeSounds.current.values()) {
        try { s.stop(); } catch {}
      }
      activeSounds.current.clear();
      clearActiveSounds();
    });

    return () => {
      unsubPlay();
      unsubStop();
    };
  }, [addActiveSound, removeActiveSound, clearActiveSounds]);
}
