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
  // 디코딩된 오디오 버퍼 캐시 — 즉시 재생용
  const bufferCache = useRef<Map<string, AudioBuffer>>(new Map());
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
        const ctx = getCtx();
        // 캐시에 있으면 즉시 사용, 없으면 로드 후 캐시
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

    // 규칙에 등록된 사운드 미리 프리로드 (첫 재생 딜레이 제거)
    void (async () => {
      try {
        const rules = await (window as unknown as TikkeWindow & { tikke?: { settings?: { get: (k: string) => Promise<unknown> } } }).tikke?.settings?.get("soundRules");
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
