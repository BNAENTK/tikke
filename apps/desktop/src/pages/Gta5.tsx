// GTA5 로컬 브릿지 연동 설정 페이지
import React, { useState, useEffect, useCallback } from "react";
import { GiftPicker, type GiftRef } from "../components/GiftPicker";
import type { AppSettings } from "../../electron/services/settings";

type TikkeWindow = {
  tikke?: {
    settings?: {
      getAll: () => Promise<AppSettings>;
      set: (key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => Promise<void>;
    };
    gta?: {
      test: () => Promise<{ ok: boolean; error?: string }>;
      testWebhook: (rule: { url: string; label: string; giftId: number; giftName: string }) => Promise<{ ok: boolean; error?: string }>;
    };
  };
};

// 선물별 웹훅 룰 — gtaGiftWebhooks 설정에 JSON 배열로 저장
interface GiftWebhookRule { giftId: number; giftName: string; label: string; url: string }
function parseWebhookRules(v: unknown): GiftWebhookRule[] {
  try { const a = JSON.parse(String(v || "[]")); return Array.isArray(a) ? a : []; } catch { return []; }
}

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
  // 룰별 웹훅 테스트 결과 (index → 결과)
  const [webhookTest, setWebhookTest] = useState<Record<number, { ok: boolean; error?: string } | "testing">>({});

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

          {/* 선물 → 게임 효과 웹훅 */}
          {(() => {
            const rules = parseWebhookRules(settings.gtaGiftWebhooks);
            const saveRules = (next: GiftWebhookRule[]) => void handleSet("gtaGiftWebhooks", JSON.stringify(next));
            const setRules = (next: GiftWebhookRule[]) =>
              setSettings((prev) => prev ? { ...prev, gtaGiftWebhooks: JSON.stringify(next) } : prev);

            const addRule = (g?: GiftRef) => {
              if (!g) return;
              saveRules([...rules, { giftId: g.giftId, giftName: g.giftName, label: "", url: "" }]);
            };
            const patchRule = (idx: number, patch: Partial<GiftWebhookRule>, commit: boolean) => {
              const next = rules.map((r, i) => i === idx ? { ...r, ...patch } : r);
              if (commit) saveRules(next); else setRules(next);
            };
            const removeRule = (idx: number) => {
              saveRules(rules.filter((_, i) => i !== idx));
              setWebhookTest((p) => { const n = { ...p }; delete n[idx]; return n; });
            };
            const testRule = async (idx: number) => {
              const r = rules[idx];
              setWebhookTest((p) => ({ ...p, [idx]: "testing" }));
              const tikke = (window as unknown as TikkeWindow).tikke;
              const res = await tikke?.gta?.testWebhook({ url: r.url, label: r.label, giftId: r.giftId, giftName: r.giftName });
              setWebhookTest((p) => ({ ...p, [idx]: res ?? { ok: false, error: "API 미연결" } }));
            };

            const smallInput: React.CSSProperties = { background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 5, padding: "5px 8px", color: "var(--text)", fontSize: 12, boxSizing: "border-box" };

            return (
              <div style={{
                background: "var(--surface-2)", border: "1px solid var(--border)",
                borderRadius: "var(--radius)", padding: "18px 20px", marginBottom: 16,
              }}>
                <div style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 4 }}>🎁 선물 → 게임 효과 (웹훅)</div>
                <div style={{ fontSize: 12, color: "var(--text-dim)", marginBottom: 12 }}>
                  특정 선물을 받으면 연결된 웹훅으로 전송해 게임 내 효과를 발동합니다. 위 이벤트 트리거 설정과 무관하게 동작하며, 같은 선물에 여러 웹훅 연결 가능.<br />
                  URL에 {"{nickname} {username} {giftName} {repeatCount} {diamonds}"} 플레이스홀더 치환 지원 (틱피니티 호환) — 예: <code style={{ fontSize: 11 }}>http://127.0.0.1:6721/spawn_attackers:{"{repeatCount}"}</code>
                </div>

                <GiftPicker label="추가" value={null} onChange={addRule} placeholder="선물 선택하여 웹훅 연결 추가..." />

                {rules.length > 0 && (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
                    {rules.map((r, idx) => {
                      const t = webhookTest[idx];
                      return (
                        <div key={`${r.giftId}-${idx}`} style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap", padding: "8px 10px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8 }}>
                          <span style={{ fontSize: 12, fontWeight: 700, color: "var(--text)", width: 110, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", flexShrink: 0 }}>🎁 {r.giftName}</span>
                          <input
                            value={r.label}
                            placeholder="효과 이름 (payload effect)"
                            onChange={(e) => patchRule(idx, { label: e.target.value }, false)}
                            onBlur={(e) => patchRule(idx, { label: e.target.value }, true)}
                            style={{ ...smallInput, width: 150, flexShrink: 0 }}
                          />
                          <input
                            value={r.url}
                            placeholder="http://localhost:8088/effect"
                            onChange={(e) => patchRule(idx, { url: e.target.value }, false)}
                            onBlur={(e) => patchRule(idx, { url: e.target.value }, true)}
                            style={{ ...smallInput, flex: 1, minWidth: 180 }}
                          />
                          <button type="button" onClick={() => void testRule(idx)} disabled={!r.url || t === "testing"}
                            style={{ padding: "5px 10px", fontSize: 11, fontWeight: 700, borderRadius: 5, cursor: r.url ? "pointer" : "not-allowed", background: "rgba(0,242,234,0.1)", border: "1px solid rgba(0,242,234,0.3)", color: "#00F2EA", flexShrink: 0 }}>
                            {t === "testing" ? "..." : "▷ 테스트"}
                          </button>
                          <button type="button" onClick={() => removeRule(idx)}
                            style={{ border: "none", background: "var(--border)", color: "var(--text)", borderRadius: "50%", width: 20, height: 20, cursor: "pointer", fontSize: 12, lineHeight: 1, flexShrink: 0 }}>×</button>
                          {t && t !== "testing" && (
                            <span style={{ fontSize: 11, color: t.ok ? "#34D399" : "var(--secondary)", flexBasis: "100%" }}>
                              {t.ok ? "✓ 전송 성공" : `✕ ${t.error ?? "실패"}`}
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })()}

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
                {
                  label: "선물 웹훅 (선물 → 게임 효과)",
                  code: `POST <룰에 설정한 웹훅 URL>\n\n{ "type": "gift", "effect": "효과이름", "nickname": "뷰어닉네임", "userId": "uniqueId",\n  "giftId": 5655, "giftName": "Rose", "repeatCount": 1, "diamonds": 1 }`,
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
            <div style={{ marginTop: 8 }}>💡 웹훅 대신 이벤트를 직접 받고 싶으면 <b>연동 탭의 Event API</b>(ws://localhost:21213, 틱피니티 호환)로 모든 라이브 이벤트를 WebSocket으로 수신할 수 있습니다.</div>
          </div>
        </>
      )}
    </div>
  );
}
