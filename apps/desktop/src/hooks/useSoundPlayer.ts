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

export function useSoundPlayer(): void {
  const addActiveSound = useSoundStore((s) => s.addActiveSound);
  const removeActiveSound = useSoundStore((s) => s.removeActiveSound);
  const clearActiveSounds = useSoundStore((s) => s.clearActiveSounds);
  const activeSounds = useRef<Map<string, { stop: () => void }>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  // 큐 모드용
  const queue = useRef<SoundPlayPayload[]>([]);
  const isPlaying = useRef(false);
  // 설정 (런타임에 읽음)
  const cfgRef = useRef({ simultaneous: true, maxQueue: 5 });

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.sound) return;

    // 설정 로드
    void (async () => {
      try {
        const [sim, mq] = await Promise.all([
          tikke.settings?.get("soundSimultaneous"),
          tikke.settings?.get("soundMaxQueue"),
        ]);
        cfgRef.current.simultaneous = sim !== false;
        cfgRef.current.maxQueue = typeof mq === "number" ? Math.max(1, Math.min(1000, mq)) : 5;
      } catch {}
    })();

    function getCtx(): AudioContext {
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioContext();
      }
      return audioCtxRef.current;
    }

    async function playOne(payload: SoundPlayPayload): Promise<void> {
      const instanceId = `${payload.fileId}_${Date.now()}`;
      const volume = Math.max(0, Math.min(1, payload.volume));

      function cleanup() {
        activeSounds.current.delete(instanceId);
        removeActiveSound(instanceId);
        // 큐 모드: 다음 항목 재생
        if (!cfgRef.current.simultaneous) {
          isPlaying.current = false;
          const next = queue.current.shift();
          if (next) { isPlaying.current = true; void playOne(next); }
        }
      }

      activeSounds.current.set(instanceId, { stop: cleanup });
      addActiveSound({ id: instanceId, name: payload.name, startedAt: Date.now() });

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
    }

    const unsubPlay = tikke.sound.onPlay((payload) => {
      const { simultaneous, maxQueue } = cfgRef.current;

      if (simultaneous) {
        // 동시 재생 모드: maxQueue = 최대 동시 재생 수
        if (activeSounds.current.size >= maxQueue) return;
        void playOne(payload);
      } else {
        // 큐 모드: 순서대로 재생
        if (!isPlaying.current) {
          isPlaying.current = true;
          void playOne(payload);
        } else {
          if (queue.current.length >= maxQueue) return; // 큐 초과 시 드랍
          queue.current.push(payload);
        }
      }
    });

    const unsubStop = tikke.sound.onStopAll(() => {
      queue.current = [];
      isPlaying.current = false;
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
