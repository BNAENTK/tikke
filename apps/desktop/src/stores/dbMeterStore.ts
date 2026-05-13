// dB 측정기 상태 관리 스토어
import { create } from "zustand";

export interface DbMeterStore {
  enabled: boolean;
  threshold: number;
  alarmEnabled: boolean;
  alarmPaused: boolean;
  alarmCooldownMs: number;
  alarmSoundId: string;
  alarmVolume: number;
  currentDb: number;
  peakDb: number;
  alarming: boolean;
  loaded: boolean;

  setEnabled: (v: boolean) => void;
  setThreshold: (v: number) => void;
  setAlarmEnabled: (v: boolean) => void;
  setAlarmPaused: (v: boolean) => void;
  setAlarmCooldownMs: (v: number) => void;
  setAlarmSoundId: (v: string) => void;
  setAlarmVolume: (v: number) => void;
  setCurrentDb: (db: number) => void;
  setPeakDb: (db: number) => void;
  setAlarming: (v: boolean) => void;
  setLoaded: (v: boolean) => void;
}

export const DB_METER_DEFAULTS = {
  enabled: false,
  threshold: -20,
  alarmEnabled: true,
  alarmCooldownMs: 3000,
  alarmSoundId: "default",
  alarmVolume: 1,
};

export const useDbMeterStore = create<DbMeterStore>((set) => ({
  ...DB_METER_DEFAULTS,
  alarmPaused: false,
  currentDb: -Infinity,
  peakDb: -Infinity,
  alarming: false,
  loaded: false,

  setEnabled:         (v) => set({ enabled: v }),
  setThreshold:       (v) => set({ threshold: v }),
  setAlarmEnabled:    (v) => set({ alarmEnabled: v }),
  setAlarmPaused:     (v) => set({ alarmPaused: v }),
  setAlarmCooldownMs: (v) => set({ alarmCooldownMs: v }),
  setAlarmSoundId:    (v) => set({ alarmSoundId: v }),
  setAlarmVolume:     (v) => set({ alarmVolume: v }),
  setCurrentDb:       (db) => set({ currentDb: db }),
  setPeakDb:          (db) => set({ peakDb: db }),
  setAlarming:        (v) => set({ alarming: v }),
  setLoaded:          (v) => set({ loaded: v }),
}));
