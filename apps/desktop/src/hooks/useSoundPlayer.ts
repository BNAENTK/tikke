import { useEffect, useRef } from "react";
import { isPipWindow } from "../lib/isPipWindow";
import { useSoundStore } from "../stores/soundStore";

// 대기열 절대 상한 — 재생 완료 콜백이 끊겨도 메모리가 무한히 늘지 않게 하는 안전망
const QUEUE_LIMIT = 500;

interface SoundPlayPayload {
  ruleId: string;
  fileId: string;
  url: string;
  volume: number;
  playbackRate?: number;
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
  // 모든 PIP 창에서 빠진다. 예전엔 chatpip 만 봐서 미니게임 PIP 에서 중복 실행됐다.
  const isPip = isPipWindow();
  const addActiveSound = useSoundStore((s) => s.addActiveSound);
  const removeActiveSound = useSoundStore((s) => s.removeActiveSound);
  const clearActiveSounds = useSoundStore((s) => s.clearActiveSounds);
  // stopAll 세대 — 비동기 재생 준비 중 정지를 감지한다
  const stopGeneration = useRef(0);
  const activeSounds = useRef<Map<string, { stop: () => void }>>(new Map());
  const audioCtxRef = useRef<AudioContext | null>(null);
  const bufferCache = useRef<Map<string, AudioBuffer>>(new Map());
  const queue = useRef<SoundPlayPayload[]>([]);
  const isPlaying = useRef(false);
  // simultaneous: true = 동시재생, false = 순서대로
  // maxQueue: 동시재생 시 최대 동시 수 / 순서재생 시 최대 대기열 수
  const cfgRef = useRef({ simultaneous: false, maxQueue: 1000 });

  useEffect(() => {
    if (isPip) return;
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.sound) return;

    void (async () => {
      try {
        const [sim, mq] = await Promise.all([
          tikke.settings?.get("soundSimultaneous"),
          tikke.settings?.get("soundMaxQueue"),
        ]);
        cfgRef.current.simultaneous = sim === true;
        cfgRef.current.maxQueue = typeof mq === "number" ? Math.max(1, Math.min(1000, mq)) : 1000;
      } catch {}
    })();

    // 설정 변경 시 즉시 반영
    const onConfigChanged = (e: Event): void => {
      const { simultaneous, maxQueue } = (e as CustomEvent<{ simultaneous: boolean; maxQueue: number }>).detail;
      cfgRef.current.simultaneous = simultaneous;
      cfgRef.current.maxQueue = maxQueue;
    };
    window.addEventListener("tikke:sound:configChanged", onConfigChanged);

    function getCtx(): AudioContext {
      if (!audioCtxRef.current || audioCtxRef.current.state === "closed") {
        audioCtxRef.current = new AudioContext();
      }
      // 정지(suspended) 상태면 재개 — 백그라운드/오토플레이 정책으로 멈춘 컨텍스트 복구
      if (audioCtxRef.current.state === "suspended") {
        void audioCtxRef.current.resume().catch(() => {});
      }
      return audioCtxRef.current;
    }

    async function playOne(payload: SoundPlayPayload): Promise<void> {
      const instanceId = `${payload.fileId}_${Date.now()}_${Math.random()}`;
      const volume = Math.max(0, Math.min(1, payload.volume));

      function cleanup() {
        activeSounds.current.delete(instanceId);
        removeActiveSound(instanceId);
        if (cfgRef.current.simultaneous) {
          // 동시재생 모드: 슬롯 빌 때 큐에서 꺼내 재생
          const next = queue.current.shift();
          if (next) void playOne(next);
        } else {
          // 순서재생 모드
          isPlaying.current = false;
          const next = queue.current.shift();
          if (next) { isPlaying.current = true; void playOne(next); }
        }
      }

      // 정지 시점을 기억한다. readBuffer/decodeAudioData 를 기다리는 동안 stopAll 이 오면
      // 아래에서 source.start() 를 건너뛴다 — 예전엔 "전체 정지" 후에도 소리가 났다.
      const genAtStart = stopGeneration.current;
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
        source.playbackRate.value = Math.max(0.5, Math.min(2, payload.playbackRate || 1));
        source.buffer = decoded;
        source.connect(gain);
        gain.connect(ctx.destination);
        if (genAtStart !== stopGeneration.current) { cleanup(); return; }   // 대기 중 정지됨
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

    const unsubPlay = tikke.sound.onPlay((payload) => {
      const { simultaneous, maxQueue } = cfgRef.current;
      // 대기열 상한 — 재생 완료 콜백이 오지 않는 상황이 겹치면 큐가 무한히 자란다.
      // 넘치면 가장 오래된 것부터 버린다(뒤늦게 몰아 재생되는 것보다 낫다).
      const enqueue = (p: typeof payload): void => {
        queue.current.push(p);
        if (queue.current.length > QUEUE_LIMIT) queue.current.splice(0, queue.current.length - QUEUE_LIMIT);
      };
      if (simultaneous) {
        if (activeSounds.current.size < maxQueue) {
          // 동시 슬롯 여유 있음 → 즉시 재생
          void playOne(payload);
        } else {
          // 동시 슬롯 초과 → 큐에 쌓아서 슬롯 빌 때 재생
          enqueue(payload);
        }
      } else {
        if (!isPlaying.current) {
          isPlaying.current = true;
          void playOne(payload);
        } else {
          enqueue(payload);
        }
      }
    });

    const unsubStop = tikke.sound.onStopAll(() => {
      stopGeneration.current += 1;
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
      window.removeEventListener("tikke:sound:configChanged", onConfigChanged);
      // 언마운트/HMR 시 재생·큐·AudioContext 를 정리하지 않으면 소리와 컨텍스트가 남는다.
      stopGeneration.current += 1;
      queue.current = [];
      isPlaying.current = false;
      for (const s2 of activeSounds.current.values()) { try { s2.stop(); } catch { /* 이미 끝남 */ } }
      activeSounds.current.clear();
      const ctx = audioCtxRef.current;
      audioCtxRef.current = null;
      if (ctx) void ctx.close().catch(() => {});
    };
  }, [addActiveSound, removeActiveSound, clearActiveSounds]);
}
