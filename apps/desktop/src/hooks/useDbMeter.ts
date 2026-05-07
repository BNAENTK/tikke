// 마이크 dB 측정, 임계값 알람, 오버레이 전송 훅
import { useEffect, useRef, useCallback } from "react";
import { useDbMeterStore } from "../stores/dbMeterStore";

type TikkeWindow = {
  tikke?: {
    settings?: {
      getAll: () => Promise<Record<string, unknown>>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    overlay?: { send: (msg: unknown) => Promise<unknown> };
    sounds?: { getFiles: () => Promise<Array<{ id: string; filePath: string }>> };
  };
};

const PEAK_HOLD_MS = 2000;
const SMOOTHING = 0.85;

function playDefaultAlarm(ctx: AudioContext): void {
  const now = ctx.currentTime;
  const freqs = [880, 1100, 880, 1100];
  freqs.forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = freq;
    osc.type = "square";
    const start = now + i * 0.18;
    gain.gain.setValueAtTime(0.6, start);
    gain.gain.exponentialRampToValueAtTime(0.001, start + 0.16);
    osc.start(start);
    osc.stop(start + 0.17);
  });
}

export function useDbMeter(): void {
  const store = useDbMeterStore();
  const rafRef = useRef<number>(0);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const dataRef = useRef<Float32Array<ArrayBuffer>>(new Float32Array(2048) as Float32Array<ArrayBuffer>);
  const lastAlarmRef = useRef<number>(0);
  const peakTimerRef = useRef<ReturnType<typeof setTimeout>>();
  const smoothDbRef = useRef<number>(-Infinity);

  // 설정 로드
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.settings) { store.setLoaded(true); return; }
    tikke.settings.getAll().then((all) => {
      store.setEnabled(Boolean(all.dbMeterEnabled ?? false));
      store.setThreshold(Number(all.dbMeterThreshold ?? -20));
      store.setAlarmEnabled(Boolean(all.dbMeterAlarmEnabled ?? true));
      store.setAlarmCooldownMs(Number(all.dbMeterAlarmCooldownMs ?? 3000));
      store.setAlarmSoundId(String(all.dbMeterAlarmSoundId ?? "default"));
      store.setLoaded(true);
    }).catch(() => store.setLoaded(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const stopMic = useCallback(() => {
    cancelAnimationFrame(rafRef.current);
    streamRef.current?.getTracks().forEach((t) => t.stop());
    audioCtxRef.current?.close();
    analyserRef.current = null;
    streamRef.current = null;
    audioCtxRef.current = null;
    store.setCurrentDb(-Infinity);
    store.setPeakDb(-Infinity);
    store.setAlarming(false);
  }, [store]);

  const startMic = useCallback(async () => {
    stopMic();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      source.connect(analyser);
      streamRef.current = stream;
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;
      dataRef.current = new Float32Array(analyser.fftSize);

      const loop = () => {
        if (!analyserRef.current) return;
        analyserRef.current.getFloatTimeDomainData(dataRef.current);
        let sum = 0;
        for (const v of dataRef.current) sum += v * v;
        const rms = Math.sqrt(sum / dataRef.current.length);
        const rawDb = rms > 0 ? 20 * Math.log10(rms) : -Infinity;

        // 스무딩
        if (!isFinite(smoothDbRef.current)) {
          smoothDbRef.current = rawDb;
        } else {
          smoothDbRef.current = SMOOTHING * smoothDbRef.current + (1 - SMOOTHING) * rawDb;
        }
        const db = smoothDbRef.current;
        store.setCurrentDb(db);

        // 피크 홀드
        useDbMeterStore.setState((s) => {
          if (!isFinite(s.peakDb) || db > s.peakDb) {
            clearTimeout(peakTimerRef.current);
            peakTimerRef.current = setTimeout(() => {
              useDbMeterStore.getState().setPeakDb(-Infinity);
            }, PEAK_HOLD_MS);
            return { peakDb: db };
          }
          return {};
        });

        // 임계값 초과 알람
        const state = useDbMeterStore.getState();
        const now = Date.now();
        if (state.alarmEnabled && isFinite(db) && db >= state.threshold &&
            now - lastAlarmRef.current > state.alarmCooldownMs) {
          lastAlarmRef.current = now;
          store.setAlarming(true);
          setTimeout(() => store.setAlarming(false), 800);

          if (state.alarmSoundId === "default") {
            if (audioCtxRef.current) playDefaultAlarm(audioCtxRef.current);
          } else {
            const tikke = (window as unknown as TikkeWindow).tikke;
            tikke?.sounds?.getFiles().then((files) => {
              const f = files.find((x) => x.id === state.alarmSoundId);
              if (f) { const a = new Audio(`tikke-sound://${f.filePath}`); void a.play(); }
            }).catch(() => {});
          }
        }

        // 오버레이 전송
        const tikke = (window as unknown as TikkeWindow).tikke;
        void tikke?.overlay?.send({
          type: "dbmeter",
          payload: { db, peak: state.peakDb, threshold: state.threshold },
        });

        rafRef.current = requestAnimationFrame(loop);
      };
      rafRef.current = requestAnimationFrame(loop);
    } catch (err) {
      console.error("[useDbMeter] mic error:", err);
    }
  }, [stopMic, store]);

  useEffect(() => {
    if (!store.loaded) return;
    if (store.enabled) {
      void startMic();
    } else {
      stopMic();
    }
    return stopMic;
  }, [store.enabled, store.loaded, startMic, stopMic]);
}
