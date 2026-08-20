// 마이크 dB 측정, 임계값 알람, 오버레이 전송 훅
import { useEffect, useRef } from "react";
import { isPipWindow } from "../lib/isPipWindow";
import { useDbMeterStore } from "../stores/dbMeterStore";

type TikkeWindow = {
  tikke?: {
    settings?: { getAll: () => Promise<Record<string, unknown>> };
    overlay?: { send: (msg: unknown) => Promise<unknown> };
    sound?: {
      listFiles: () => Promise<Array<{ id: string; filePath: string }>>;
      readBuffer: (id: string) => Promise<ArrayBuffer | null>;
    };
  };
};

const PEAK_HOLD_MS = 2000;
const SMOOTHING = 0.85;

function playDefaultAlarm(ctx: AudioContext, volume: number): void {
  const gain0 = Math.max(0.001, 0.6 * volume);
  const now = ctx.currentTime;
  [880, 1100, 880, 1100].forEach((freq, i) => {
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.frequency.value = freq;
    osc.type = "square";
    const t = now + i * 0.18;
    gain.gain.setValueAtTime(gain0, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.start(t);
    osc.stop(t + 0.17);
  });
}

function playCustomAlarm(ctx: AudioContext, soundId: string, volume: number): void {
  const tikke = (window as unknown as TikkeWindow).tikke;
  if (!tikke?.sound?.readBuffer) return;
  const vol = Math.max(0, Math.min(1, volume));
  tikke.sound.readBuffer(soundId).then((data) => {
    if (!data) return;
    // IPC may return Uint8Array (Node Buffer serialized); ensure clean ArrayBuffer
    const raw = data as unknown;
    let arrayBuf: ArrayBuffer;
    if (ArrayBuffer.isView(raw)) {
      const v = raw as Uint8Array;
      arrayBuf = v.buffer.slice(v.byteOffset, v.byteOffset + v.byteLength) as ArrayBuffer;
    } else {
      arrayBuf = raw as ArrayBuffer;
    }
    ctx.decodeAudioData(arrayBuf, (decoded) => {
      const src = ctx.createBufferSource();
      const gain = ctx.createGain();
      gain.gain.value = vol;
      src.buffer = decoded;
      src.connect(gain);
      gain.connect(ctx.destination);
      src.start();
    });
  }).catch(() => {});
}

export function useDbMeter(): void {
  // 렌더 트리거용 — enabled/loaded만 구독
  const enabled = useDbMeterStore((s) => s.enabled);
  const loaded  = useDbMeterStore((s) => s.loaded);

  const rafRef        = useRef<number>(0);
  const analyserRef   = useRef<AnalyserNode | null>(null);
  const streamRef     = useRef<MediaStream | null>(null);
  const audioCtxRef   = useRef<AudioContext | null>(null);
  const lastAlarmRef  = useRef<number>(0);
  const peakTimerRef  = useRef<ReturnType<typeof setTimeout>>();
  const alarmOffRef   = useRef<ReturnType<typeof setTimeout>>();
  const smoothDbRef   = useRef<number>(-Infinity);

  // 설정 로드 (마운트 1회)
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    const s = useDbMeterStore.getState();
    if (!tikke?.settings) { s.setLoaded(true); return; }
    tikke.settings.getAll().then((all) => {
      s.setEnabled(Boolean(all.dbMeterEnabled ?? false));
      s.setThreshold(Number(all.dbMeterThreshold ?? -20));
      s.setAlarmEnabled(Boolean(all.dbMeterAlarmEnabled ?? true));
      s.setAlarmCooldownMs(Number(all.dbMeterAlarmCooldownMs ?? 3000));
      s.setAlarmSoundId(String(all.dbMeterAlarmSoundId ?? "default"));
      s.setAlarmVolume(Number(all.dbMeterAlarmVolume ?? 1));
      s.setLoaded(true);
    }).catch(() => useDbMeterStore.getState().setLoaded(true));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // enabled/loaded 변경 시 마이크 시작/중지
  useEffect(() => {
    // PIP 창은 본창과 같은 앱을 로드하므로 여기서도 마이크를 잡는다 — 하나면 충분하다.
    // (다른 전역 엔진들과 같은 이유. isPipWindow 주석 참고)
    if (isPipWindow()) return;
    if (!loaded) return;

    if (!enabled) {
      // 중지
      cancelAnimationFrame(rafRef.current);
      streamRef.current?.getTracks().forEach((t) => t.stop());
      void audioCtxRef.current?.close();
      analyserRef.current = null;
      streamRef.current = null;
      audioCtxRef.current = null;
      smoothDbRef.current = -Infinity;
      const st = useDbMeterStore.getState();
      st.setCurrentDb(-Infinity);
      st.setPeakDb(-Infinity);
      st.setAlarming(false);
      // 오버레이도 비활성 상태로 초기화
      const tikke = (window as unknown as TikkeWindow).tikke;
      void tikke?.overlay?.send({
        type: "dbmeter",
        payload: { db: null, peak: null, threshold: st.threshold },
      });
      return;
    }

    let alive = true;

    navigator.mediaDevices.getUserMedia({ audio: true, video: false }).then((stream) => {
      if (!alive) { stream.getTracks().forEach((t) => t.stop()); return; }

      const ctx = new AudioContext();
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 2048;
      analyser.smoothingTimeConstant = 0;
      source.connect(analyser);
      streamRef.current = stream;
      audioCtxRef.current = ctx;
      analyserRef.current = analyser;

      const data = new Float32Array(analyser.fftSize);
      let lastOverlaySent = 0; // 오버레이 전송 스로틀 — 매 프레임(60fps) 대신 ~20fps

      const loop = () => {
        if (!alive || !analyserRef.current) return;
        analyserRef.current.getFloatTimeDomainData(data);

        let sum = 0;
        for (const v of data) sum += v * v;
        const rms = Math.sqrt(sum / data.length);
        const rawDb = rms > 0 ? 20 * Math.log10(rms) : -Infinity;

        if (!isFinite(smoothDbRef.current)) {
          smoothDbRef.current = rawDb;
        } else {
          smoothDbRef.current = SMOOTHING * smoothDbRef.current + (1 - SMOOTHING) * rawDb;
        }
        const db = smoothDbRef.current;

        // 상태 직접 업데이트 (React 렌더 유발 없음)
        useDbMeterStore.setState({ currentDb: db });

        // 피크 홀드
        const curPeak = useDbMeterStore.getState().peakDb;
        if (!isFinite(curPeak) || db > curPeak) {
          clearTimeout(peakTimerRef.current);
          useDbMeterStore.setState({ peakDb: db });
          peakTimerRef.current = setTimeout(() => {
            useDbMeterStore.setState({ peakDb: -Infinity });
          }, PEAK_HOLD_MS);
        }

        // 알람
        const st = useDbMeterStore.getState();
        const now = Date.now();
        if (st.alarmEnabled && !st.alarmPaused && isFinite(db) && db >= st.threshold &&
            now - lastAlarmRef.current > st.alarmCooldownMs) {
          lastAlarmRef.current = now;
          useDbMeterStore.setState({ alarming: true });
          // 직전 알람-off 타이머 정리 — 연속 알람 시 이전 타이머가 새 알람을 조기 종료하지 않게
          clearTimeout(alarmOffRef.current);
          alarmOffRef.current = setTimeout(() => useDbMeterStore.setState({ alarming: false }), 800);

          if (st.alarmSoundId === "default") {
            if (audioCtxRef.current) playDefaultAlarm(audioCtxRef.current, st.alarmVolume ?? 1);
          } else if (audioCtxRef.current) {
            playCustomAlarm(audioCtxRef.current, st.alarmSoundId, st.alarmVolume ?? 1);
          }
        }

        // 오버레이 전송 — ~20fps로 스로틀 (매 프레임 IPC+WS 전송은 과함)
        if (now - lastOverlaySent >= 50) {
          lastOverlaySent = now;
          const tikke = (window as unknown as TikkeWindow).tikke;
          void tikke?.overlay?.send({
            type: "dbmeter",
            payload: { db, peak: st.peakDb, threshold: st.threshold },
          });
        }

        rafRef.current = requestAnimationFrame(loop);
      };

      rafRef.current = requestAnimationFrame(loop);
    }).catch((err) => {
      console.error("[useDbMeter] mic error:", err);
    });

    return () => {
      alive = false;
      cancelAnimationFrame(rafRef.current);
      // 피크·알람 해제 타이머를 두면 비활성화 후에도 store 를 갱신한다
      if (peakTimerRef.current) { clearTimeout(peakTimerRef.current); peakTimerRef.current = undefined; }
      if (alarmOffRef.current) { clearTimeout(alarmOffRef.current); alarmOffRef.current = undefined; }
      streamRef.current?.getTracks().forEach((t) => t.stop());
      void audioCtxRef.current?.close();
      analyserRef.current = null;
      streamRef.current = null;
      audioCtxRef.current = null;
    };
  }, [enabled, loaded]);
}
