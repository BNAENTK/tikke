// 외부 방송 연동 페이지 — 유튜브·치지직·투네이션·펀네이션.
// "연동" 메뉴는 잠금(권한 계정 전용)이라 누구나 쓰는 이 기능은 별도 메뉴로 둔다.
import React, { useCallback, useEffect, useState } from "react";
import { ExternalPlatformsSection } from "../components/ExternalPlatforms";

type SettingsApi = {
  get: (key: string) => Promise<unknown>;
  set: (key: string, value: unknown) => Promise<void>;
};
type TikkeWindow = { tikke?: { settings?: SettingsApi } };
const settingsApi = (): SettingsApi | undefined => (window as unknown as TikkeWindow).tikke?.settings;

export function ExternalPlatforms(): React.ReactElement {
  const [krwPerCoin, setKrwPerCoin] = useState(7);

  useEffect(() => {
    void settingsApi()?.get("extKrwPerCoin").then((v) => {
      const n = Number(v);
      if (Number.isFinite(n) && n > 0) setKrwPerCoin(n);
    }).catch(() => { /* 기본값 유지 */ });
  }, []);

  const onKrwPerCoin = useCallback((v: number) => {
    setKrwPerCoin(v);
    void settingsApi()?.set("extKrwPerCoin", v);
  }, []);

  return (
    <div className="anim-fade-in" style={{ padding: "24px 28px", overflowY: "auto", flex: 1 }}>
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.5, marginBottom: 4 }}>외부 방송 연동</h1>
        <p style={{ color: "var(--text-muted)", fontSize: 12 }}>
          유튜브·치지직·투네이션·펀네이션 채팅과 후원을 TikTok 이벤트처럼 받아 TTS·오버레이·사운드에 씁니다.
        </p>
      </div>
      <ExternalPlatformsSection krwPerCoin={krwPerCoin} onKrwPerCoin={onKrwPerCoin} />
    </div>
  );
}
