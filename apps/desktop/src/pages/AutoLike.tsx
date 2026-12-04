// 자동 좋아요 설정 — 더블클릭/L키를 주기적으로 자동 입력. 시작/정지와 실행 상태 표시
import React, { useCallback, useEffect, useState } from "react";

interface AutoLikeStatus {
  running: boolean;
  phase: "idle" | "countdown" | "running";
  countdownLeft: number;
  targetTitle: string;
  clickCount: number;
  keyCount: number;
  skipped: number;
  startedAt: number | null;
  autoStopAt: number | null;
  hotkey: string;
  hotkeyOk: boolean;
  error: string;
}

interface AutoLikeConfig {
  clickEnabled: boolean;
  clickPerTenSec: number;
  keyEnabled: boolean;
  keyPerTenSec: number;
  key: string;
  countdownSec: number;
  autoStopMin: number;
  hotkey: string;
}

type TikkeWindow = {
  tikke?: {
    settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
    autoLike?: {
      start: (override?: Partial<AutoLikeConfig>) => Promise<AutoLikeStatus>;
      stop: () => Promise<AutoLikeStatus>;
      status: () => Promise<AutoLikeStatus>;
      onStatus: (cb: (s: AutoLikeStatus) => void) => () => void;
    };
  };
};

const DEFAULT_CONFIG: AutoLikeConfig = {
  clickEnabled: true,
  clickPerTenSec: 40,
  keyEnabled: true,
  keyPerTenSec: 40,
  key: "L",
  countdownSec: 3,
  autoStopMin: 30,
  hotkey: "CommandOrControl+Shift+F9",
};

const SETTING_KEYS: Record<keyof AutoLikeConfig, string> = {
  clickEnabled: "autoLikeClickEnabled",
  clickPerTenSec: "autoLikeClickPerTenSec",
  keyEnabled: "autoLikeKeyEnabled",
  keyPerTenSec: "autoLikeKeyPerTenSec",
  key: "autoLikeKey",
  countdownSec: "autoLikeCountdownSec",
  autoStopMin: "autoLikeAutoStopMin",
  hotkey: "autoLikeHotkey",
};

function rateLabel(perTenSec: number): string {
  const ms = Math.round(10000 / Math.min(100, Math.max(1, perTenSec)));
  return `${ms}ms 간격`;
}

export function AutoLike(): React.ReactElement {
  const [cfg, setCfg] = useState<AutoLikeConfig>(DEFAULT_CONFIG);
  const [status, setStatus] = useState<AutoLikeStatus | null>(null);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    const entries = Object.entries(SETTING_KEYS) as Array<[keyof AutoLikeConfig, string]>;
    void Promise.all(entries.map(([, k]) => tikke?.settings?.get(k)))
      .then((values) => {
        // 구버전 저장 데이터에 키가 없을 수 있으므로 기본값 위에 머지한다.
        const next = { ...DEFAULT_CONFIG };
        entries.forEach(([field], i) => {
          const v = values[i];
          if (v !== undefined && v !== null) (next as Record<string, unknown>)[field] = v;
        });
        setCfg(next);
      })
      .catch(() => {})
      .finally(() => setLoaded(true));

    void tikke?.autoLike?.status().then(setStatus).catch(() => {});
    return tikke?.autoLike?.onStatus(setStatus);
  }, []);

  const patch = useCallback((p: Partial<AutoLikeConfig>) => {
    setCfg((prev) => {
      const next = { ...prev, ...p };
      const tikke = (window as unknown as TikkeWindow).tikke;
      (Object.keys(p) as Array<keyof AutoLikeConfig>).forEach((field) => {
        void tikke?.settings?.set(SETTING_KEYS[field], next[field]);
      });
      return next;
    });
  }, []);

  const running = status?.running ?? false;

  const onStart = useCallback(() => {
    void (window as unknown as TikkeWindow).tikke?.autoLike?.start(cfg).then(setStatus).catch(() => {});
  }, [cfg]);

  const onStop = useCallback(() => {
    void (window as unknown as TikkeWindow).tikke?.autoLike?.stop().then(setStatus).catch(() => {});
  }, []);

  if (!loaded) return <div style={{ padding: 24, color: "var(--text-dim)" }}>불러오는 중...</div>;

  return (
    // 앱 셸의 <main> 이 overflow:hidden 이라 페이지가 자기 스크롤 컨테이너를 직접 가져야 한다.
    // 없으면 창보다 긴 내용이 아래에서 잘리고 휠도 안 먹는다(SongRequest 와 같은 처방).
    <div style={{ overflowY: "auto", flex: 1, minWidth: 0, minHeight: 0 }}>
    <div style={{ padding: 24, display: "flex", flexDirection: "column", gap: 16, maxWidth: 720 }}>
      <div>
        <h2 style={{ margin: 0, fontSize: 20, fontWeight: 700 }}>자동 좋아요</h2>
        <p style={{ margin: "6px 0 0", fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6 }}>
          맨 앞에 있는 창에 더블클릭과 키 입력을 자동으로 넣습니다. 커서는 움직이지 않으니
          좋아요를 누를 지점에 커서를 올려두세요.
        </p>
      </div>

      <div className="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="section-label">입력 방식</div>

        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={cfg.clickEnabled}
            disabled={running}
            onChange={(e) => patch({ clickEnabled: e.target.checked })}
          />
          <span style={{ flex: 1 }}>자동 더블클릭</span>
          <input
            className="input"
            type="number"
            min={1}
            max={100}
            value={cfg.clickPerTenSec}
            disabled={running || !cfg.clickEnabled}
            onChange={(e) => patch({ clickPerTenSec: Number(e.target.value) })}
            style={{ width: 80 }}
          />
          <span style={{ color: "var(--text-dim)", fontSize: 12, width: 130 }}>
            회 / 10초 · {rateLabel(cfg.clickPerTenSec)}
          </span>
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          <input
            type="checkbox"
            checked={cfg.keyEnabled}
            disabled={running}
            onChange={(e) => patch({ keyEnabled: e.target.checked })}
          />
          <span style={{ flex: 1 }}>
            자동 키 입력
            <input
              className="input"
              value={cfg.key}
              maxLength={1}
              disabled={running || !cfg.keyEnabled}
              onChange={(e) => patch({ key: e.target.value.toUpperCase() })}
              style={{ width: 44, marginLeft: 8, textAlign: "center", display: "inline-block" }}
            />
          </span>
          <input
            className="input"
            type="number"
            min={1}
            max={100}
            value={cfg.keyPerTenSec}
            disabled={running || !cfg.keyEnabled}
            onChange={(e) => patch({ keyPerTenSec: Number(e.target.value) })}
            style={{ width: 80 }}
          />
          <span style={{ color: "var(--text-dim)", fontSize: 12, width: 130 }}>
            회 / 10초 · {rateLabel(cfg.keyPerTenSec)}
          </span>
        </label>
        <div style={{ fontSize: 12, color: "var(--text-dim)" }}>키는 영문 한 글자 또는 숫자만 가능합니다.</div>
      </div>

      <div className="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 14 }}>
        <div className="section-label">안전 설정</div>

        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          <span style={{ flex: 1 }}>시작 전 대기 시간 (이 사이에 대상 창을 클릭해 앞으로 두세요)</span>
          <input
            className="input"
            type="number"
            min={1}
            max={30}
            value={cfg.countdownSec}
            disabled={running}
            onChange={(e) => patch({ countdownSec: Number(e.target.value) })}
            style={{ width: 80 }}
          />
          <span style={{ color: "var(--text-dim)", fontSize: 12, width: 30 }}>초</span>
        </label>

        <label style={{ display: "flex", alignItems: "center", gap: 10, fontSize: 13 }}>
          <span style={{ flex: 1 }}>자동 종료 (0 = 무제한)</span>
          <input
            className="input"
            type="number"
            min={0}
            max={480}
            value={cfg.autoStopMin}
            disabled={running}
            onChange={(e) => patch({ autoStopMin: Number(e.target.value) })}
            style={{ width: 80 }}
          />
          <span style={{ color: "var(--text-dim)", fontSize: 12, width: 30 }}>분</span>
        </label>

        <div style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>
          비상 정지 단축키 <b style={{ color: "var(--primary)" }}>Ctrl + Shift + F9</b> — Tikke 창이
          뒤에 있어도 어디서나 즉시 멈춥니다.
        </div>
      </div>

      <div style={{ display: "flex", gap: 10 }}>
        {running ? (
          <button className="btn btn-danger" onClick={onStop} style={{ flex: 1, padding: "12px 18px" }}>
            정지
          </button>
        ) : (
          <button className="btn btn-primary" onClick={onStart} style={{ flex: 1, padding: "12px 18px" }}>
            시작
          </button>
        )}
      </div>

      {status && (status.running || status.error) && (
        <div className="card" style={{ padding: 16, display: "flex", flexDirection: "column", gap: 8 }}>
          {status.phase === "countdown" && (
            <div style={{ fontSize: 24, fontWeight: 700, color: "var(--primary)" }}>
              {status.countdownLeft}초 후 시작 — 지금 대상 창을 클릭하세요
            </div>
          )}
          {status.phase === "running" && (
            <>
              <div style={{ fontSize: 13 }}>
                대상 창 <b>{status.targetTitle || "(제목 없음)"}</b>
              </div>
              <div style={{ fontSize: 13, color: "var(--text-muted)" }}>
                더블클릭 {status.clickCount}회 · 키 입력 {status.keyCount}회
                {status.skipped > 0 && ` · 건너뜀 ${status.skipped}회`}
              </div>
              {status.skipped > 0 && (
                <div style={{ fontSize: 12, color: "var(--text-dim)" }}>
                  대상 창이 맨 앞이 아닐 때는 입력을 보내지 않습니다.
                </div>
              )}
            </>
          )}
          {status.error && (
            <div style={{ fontSize: 13, color: "var(--secondary)" }}>{status.error}</div>
          )}
        </div>
      )}
    </div>
    </div>
  );
}
