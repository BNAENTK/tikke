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
  };
};

const MAX_CONCURRENT = 5;

export function useSoundPlayer(): void {
  const addActiveSound = useSoundStore((s) => s.addActiveSound);
  const removeActiveSound = useSoundStore((s) => s.removeActiveSound);
  const clearActiveSounds = useSoundStore((s) => s.clearActiveSounds);
  // 통합 stop 인터페이스 (HTMLAudioElement / AudioContext 모두 처리)
  const activeSounds = useRef<Map<string, { stop: () => void }>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.sound) return;

    function getCtx(): AudioContext {
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioContext();
      }
      return audioCtxRef.current;
    }

    const unsubPlay = tikke.sound.onPlay((payload) => {
      if (activeSounds.current.size >= MAX_CONCURRENT) return;

      const instanceId = `${payload.fileId}_${Date.now()}`;
      const volume = Math.max(0, Math.min(1, payload.volume));

      function cleanup() {
        activeSounds.current.delete(instanceId);
        removeActiveSound(instanceId);
      }

      // 즉시 등록 (MAX_CONCURRENT 체크 정확도 유지)
      activeSounds.current.set(instanceId, { stop: cleanup });
      addActiveSound({ id: instanceId, name: payload.name, startedAt: Date.now() });

      // 모든 사운드: readBuffer(main process) → AudioContext
      // 로컬: readFileSync, 원격: net.fetch — 브라우저 보안 제약 없음
      void (async () => {
        try {
          const buffer = await tikke!.sound!.readBuffer(payload.fileId);
          if (!buffer) { cleanup(); return; }
          const ctx = getCtx();
          const decoded = await ctx.decodeAudioData(buffer);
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
      })();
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
