// GTA5 로컬 브릿지 연동 설정 페이지
import React, { useState, useEffect, useCallback } from "react";
import type { AppSettings } from "../../electron/services/settings";

type TikkeWindow = {
  tikke?: {
    settings?: {
      getAll: () => Promise<AppSettings>;
      set: (key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => Promise<void>;
    };
    gta?: {
      test: () => Promise<{ ok: boolean; error?: string }>;
    };
  };
};

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "space-between",
      padding: "11px 0", borderBottom: "1px solid var(--border)", gap: 12,
    }}>
      <div style={{ minWidth: 0 }}>
        <div style={{ fontSize: 13, color: "var(--text)" }}>{label}</div>
        {hint && <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 2 }}>{hint}</div>}
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>{children}</div>
    </div>
  );
}

function Toggle({ value, onChange }: { value: boolean; onChange: (v: boolean) => void }): React.ReactElement {
  return (
    <button
      onClick={() => onChange(!value)}
      style={{
        width: 40, height: 22, borderRadius: 11,
        background: value ? "var(--primary)" : "var(--border)",
        border: "none", cursor: "pointer", position: "relative", transition: "background 0.2s", flexShrink: 0,
      }}
    >
      <div style={{
        position: "absolute", top: 3, left: value ? 21 : 3,
        width: 16, height: 16, borderRadius: "50%",
        background: value ? "#000" : "var(--text-muted)",
        transition: "left 0.2s",
      }} />
    </button>
  );
}

function TextInput({ value, onChange, placeholder, type = "text", width = 240 }: {
  value: string; onChange: (v: string) => void; placeholder?: string; type?: string; width?: number;
}): React.ReactElement {
  return (
    <input
      className="input"
      type={type}
      value={value}
      placeholder={placeholder}
      onChange={(e) => onChange(e.target.value)}
      style={{ width, fontSize: 12 }}
    />
  );
}

function NumberInput({ value, onChange, min, max }: {
  value: number; onChange: (v: number) => void; min?: number; max?: number;
}): React.ReactElement {
  return (
    <input
      className="input"
      type="number"
      value={value}
      min={min}
      max={max}
      onChange={(e) => onChange(Number(e.target.value))}
      style={{ width: 90, fontSize: 12, textAlign: "right" }}
    />
  );
}

function SectionTitle({ children }: { children: React.ReactNode }): React.ReactElement {
  return (
    <div style={{
      marginTop: 20, marginBottom: 4, fontSize: 11, fontWeight: 700,
      letterSpacing: "0.06em", textTransform: "uppercase", color: "var(--text-dim)",
    }}>
      {children}
    </div>
  );
}

type TestState = { ok: boolean; error?: string } | null;

export function Gta5(): React.ReactElement {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<TestState>(null);
  const [showSecret, setShowSecret] = useState(false);

  const load = useCallback(async () => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.settings) return;
    setSettings(await tikke.settings.getAll());
  }, []);

  useEffect(() => { void load(); }, [load]);

  const handleSet = useCallback(async <K extends keyof AppSettings>(key: K, value: AppSettings[K]): Promise<void> => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    await tikke?.settings?.set(key, value);
    setSettings((prev) => prev ? { ...prev, [key]: value } : prev);
  }, []);

  async function handleTest(): Promise<void> {
    setTesting(true); setTestResult(null);
    const tikke = (window as unknown as TikkeWindow).tikke;
    const res = await tikke?.gta?.test();
    setTestResult(res ?? { ok: false, error: "API 미연결" });
    setTesting(false);
  }

  if (!settings) {
    return (
      <div style={{ padding: 24, flex: 1, display: "flex", alignItems: "center", justifyContent: "center" }}>
        <span style={{ fontSize: 13, color: "var(--text-dim)" }}>불러오는 중...</span>
      </div>
    );
  }

  const enabled = settings.gtaEnabled;

  return (
    <div className="anim-fade-in" style={{ padding: "24px 28px", overflowY: "auto", flex: 1 }}>
      {/* 헤더 */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 6 }}>
          <div style={{
            width: 36, height: 36, borderRadius: 9, flexShrink: 0,
            background: "linear-gradient(135deg, #FF6B35 0%, #FF0050 100%)",
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 18, boxShadow: "0 0 18px rgba(255,0,80,0.3)",
          }}>🎮</div>
          <div>
            <h1 style={{ fontSize: 20, fontWeight: 800, letterSpacing: -0.5, margin: 0 }}>GTA5 브릿지</h1>
            <p style={{ color: "var(--text-muted)", fontSize: 12, margin: 0 }}>TikTok 이벤트를 GTA5 로컬 모드로 전송합니다.</p>
          </div>
          <div style={{ marginLeft: "auto" }}>
            <Toggle value={enabled} onChange={(v) => void handleSet("gtaEnabled", v)} />
          </div>
        </div>
      </div>

      {!enabled && (
        <div style={{
          padding: "20px 24px", background: "var(--surface-2)", border: "1px solid var(--border)",
          borderRadius: "var(--radius)", color: "var(--text-dim)", fontSize: 13, textAlign: "center",
        }}>
          위 토글을 켜서 GTA5 브릿지를 활성화하세요.
        </div>
      )}

      {enabled && (
        <>
          {/* 브릿지 설정 */}
          <div style={{
            background: "var(--surface-2)", border: "1px solid var(--border)",
            borderRadius: "var(--radius)", padding: "18px 20px", marginBottom: 16,
          }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 12 }}>브릿지 설정</div>

            <Row label="Bridge URL" hint="GTA5 모드가 실행 중인 로컬 HTTP 엔드포인트">
              <TextInput
                value={settings.gtaUrl}
                onChange={(v) => void handleSet("gtaUrl", v)}
                placeholder="http://localhost:8088/tikke"
                width={260}
              />
            </Row>
            <Row label="Secret" hint="X-Tikke-Secret 헤더 (선택 — 인증이 필요한 경우)">
              <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                <TextInput
                  value={settings.gtaSecret}
                  onChange={(v) => void handleSet("gtaSecret", v)}
                  placeholder="비워두면 사용 안 함"
                  type={showSecret ? "text" : "password"}
                  width={200}
                />
                <button
                  onClick={() => setShowSecret((p) => !p)}
                  style={{
                    background: "none", border: "1px solid var(--border)",
                    borderRadius: "var(--radius-sm)", color: "var(--text-muted)",
                    cursor: "pointer", padding: "4px 8px", fontSize: 11, fontFamily: "var(--font)",
                  }}
                >
                  {showSecret ? "숨기기" : "보기"}
                </button>
              </div>
            </Row>

            {/* 연결 테스트 */}
            <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 16 }}>
              <button
                className="btn btn-primary"
                onClick={() => void handleTest()}
                disabled={testing || !settings.gtaUrl}
                style={{ fontSize: 12 }}
              >
                {testing ? "테스트 중..." : "연결 테스트"}
              </button>
              {testResult && (
                <span style={{ fontSize: 12, color: testResult.ok ? "#34D399" : "var(--secondary)" }}>
                  {testResult.ok ? "✓ 연결 성공" : `✕ ${testResult.error ?? "실패"}`}
                </span>
              )}
            </div>
          </div>

          {/* 이벤트 트리거 */}
          <div style={{
            background: "var(--surface-2)", border: "1px solid var(--border)",
            borderRadius: "var(--radius)", padding: "18px 20px", marginBottom: 16,
          }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 4 }}>이벤트 트리거</div>
            <div style={{ fontSize: 12, color: "var(--text-dim)", marginBottom: 12 }}>어떤 이벤트를 GTA5로 전송할지 선택하세요.</div>

            <Row label="팔로우" hint="신규 팔로워 발생 시 전송">
              <Toggle value={settings.gtaOnFollow} onChange={(v) => void handleSet("gtaOnFollow", v)} />
            </Row>
            <Row label="구독" hint="구독 이벤트 발생 시 전송">
              <Toggle value={settings.gtaOnSubscribe} onChange={(v) => void handleSet("gtaOnSubscribe", v)} />
            </Row>
            <Row
              label="선물"
              hint={settings.gtaOnGift ? `최소 ◈${settings.gtaGiftMinDiamonds} 이상만 전송` : "선물 이벤트 발생 시 전송"}
            >
              <Toggle value={settings.gtaOnGift} onChange={(v) => void handleSet("gtaOnGift", v)} />
            </Row>
            {settings.gtaOnGift && (
              <Row label="최소 다이아 (선물)" hint="이 값 미만의 선물은 전송 제외">
                <NumberInput
                  value={settings.gtaGiftMinDiamonds}
                  onChange={(v) => void handleSet("gtaGiftMinDiamonds", v)}
                  min={0}
                  max={100000}
                />
              </Row>
            )}
          </div>

          {/* 페이로드 가이드 */}
          <div style={{
            background: "var(--surface-2)", border: "1px solid var(--border)",
            borderRadius: "var(--radius)", padding: "18px 20px", marginBottom: 16,
          }}>
            <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 12 }}>전송 페이로드 형식</div>

            <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              {[
                {
                  label: "팔로우 / 구독",
                  code: `POST ${settings.gtaUrl || "http://localhost:8088/tikke"}\n\n{ "type": "follow", "nickname": "뷰어닉네임", "userId": "uniqueId" }`,
                },
                {
                  label: "선물",
                  code: `POST ${settings.gtaUrl || "http://localhost:8088/tikke"}\n\n{ "type": "gift", "nickname": "뷰어닉네임", "userId": "uniqueId",\n  "giftId": 5655, "giftName": "Rose", "repeatCount": 1, "diamonds": 1 }`,
                },
                {
                  label: "연결 테스트 (ping)",
                  code: `POST ${settings.gtaUrl || "http://localhost:8088/tikke"}\n\n{ "type": "ping", "message": "Tikke GTA Bridge 연결 테스트" }`,
                },
              ].map((item) => (
                <div key={item.label}>
                  <div style={{ fontSize: 11, color: "var(--text-dim)", marginBottom: 4, fontWeight: 600 }}>{item.label}</div>
                  <pre style={{
                    margin: 0, fontSize: 11, fontFamily: "monospace", lineHeight: 1.6,
                    background: "rgba(0,0,0,0.25)", border: "1px solid rgba(255,255,255,0.06)",
                    borderRadius: 6, padding: "10px 12px", color: "var(--text-muted)",
                    whiteSpace: "pre-wrap", wordBreak: "break-all",
                  }}>{item.code}</pre>
                </div>
              ))}
            </div>

            {settings.gtaSecret && (
              <div style={{ marginTop: 12, fontSize: 11, color: "var(--text-dim)" }}>
                헤더에 <code style={{ fontSize: 11 }}>X-Tikke-Secret: ••••••••</code> 가 추가됩니다.
              </div>
            )}
          </div>

          {/* 모드 개발 가이드 */}
          <div style={{
            padding: "14px 16px", background: "rgba(255,107,53,0.05)",
            border: "1px solid rgba(255,107,53,0.18)", borderRadius: "var(--radius)",
            fontSize: 11, color: "var(--text-dim)", lineHeight: 1.7,
          }}>
            <div style={{ fontWeight: 700, color: "var(--text-muted)", marginBottom: 6 }}>GTA5 ScriptHookV / RAGE Plugin Hook 모드 예시</div>
            <div style={{ fontFamily: "monospace", fontSize: 10, background: "rgba(0,0,0,0.2)", borderRadius: 5, padding: "8px 10px", color: "#a0a0b0" }}>
              {`// C# (SHVDN / RPH)\nHttpListener listener = new HttpListener();\nlistener.Prefixes.Add("http://localhost:8088/");\nlistener.Start();\n// context.Request.InputStream → JSON 파싱 → 게임 내 이벤트 실행`}
            </div>
            <div style={{ marginTop: 8 }}>타임아웃: 5초. 실패 시 재시도 없음. 모드 서버가 응답하지 않으면 Tikke는 무시하고 계속 진행합니다.</div>
          </div>
        </>
      )}
    </div>
  );
}
