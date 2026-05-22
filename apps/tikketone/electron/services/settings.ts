// 설정 저장소
import { app } from "electron";
import { join } from "path";
import { existsSync, readFileSync, writeFileSync } from "fs";

interface Settings {
  engine: "tikketone" | "fish";
  selectedVoiceId: string | null;
  volume: number;
  speed: number;
}

const DEFAULTS: Settings = {
  engine: "tikketone",
  selectedVoiceId: null,
  volume: 1.0,
  speed: 1.0,
};

class SettingsStore {
  private readonly path: string;
  private data: Settings;

  constructor() {
    this.path = join(app.getPath("userData"), "tikketone-settings.json");
    this.data = this.load();
  }

  private load(): Settings {
    try {
      if (existsSync(this.path)) {
        return { ...DEFAULTS, ...JSON.parse(readFileSync(this.path, "utf8")) as Partial<Settings> };
      }
    } catch {}
    return { ...DEFAULTS };
  }

  get<K extends keyof Settings>(key: K): Settings[K] {
    return this.data[key];
  }

  set<K extends keyof Settings>(key: K, value: Settings[K]): void {
    this.data[key] = value;
    writeFileSync(this.path, JSON.stringify(this.data, null, 2));
  }
}

export const settingsStore = new SettingsStore();
