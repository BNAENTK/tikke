// 통합 포인트 설정 — 후원 소스 연결(투네이션·계좌 입금) + 환산 비율 + 팀 배정.
import React, { useCallback, useEffect, useState } from "react";
import { t, useLang } from "../i18n";
import QRCode from "qrcode";

type TeamRule = "source" | "manual" | "tag";
type GaugeMode = "total" | "1v1" | "2v2";

interface PointsConfig {
  enabled: boolean; mode: GaugeMode; teamRule: TeamRule;
  rates: Record<string, { per: number; points: number }>;
  sourceTeam: Record<string, number>;
  manualTeam: Record<string, number>;
  teamNames: string[];
  goal: number;
}
interface TeamState { name: string; points: number; contributors: number }
interface PointsState { mode: GaugeMode; teams: TeamState[]; total: number; goal: number }

type TikkeWindow = {
  tikke?: {
    points?: {
      getConfig: () => Promise<PointsConfig>;
      setConfig: (p: Partial<PointsConfig>) => Promise<PointsConfig>;
      getState: () => Promise<PointsState>;
      reset: () => Promise<{ ok: boolean }>;
      setDepositToken: (t: string) => Promise<{ ok: boolean }>;
      getLanUrl: () => Promise<{ ips: string[]; port: number }>;
    };
    toonation?: {
      connect: (url: string) => Promise<{ ok?: boolean; url?: string | null; error?: string }>;
      disconnect: () => Promise<{ ok: boolean }>;
      status: () => Promise<{ url: string | null; connected: boolean }>;
    };
    settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
  };
};

const box: React.CSSProperties = {
  background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 10, padding: 16,
};
const inp: React.CSSProperties = {
  padding: "8px 10px", background: "var(--surface)", color: "var(--text)",
  border: "1px solid var(--border)", borderRadius: 6, fontSize: 13, width: "100%",
};
const btn = (bg: string): React.CSSProperties => ({
  padding: "9px 16px", background: bg, color: "#fff", border: "none", borderRadius: 6,
  fontSize: 13, fontWeight: 700, cursor: "pointer",
});
const label: React.CSSProperties = { fontSize: 12, color: "var(--text-muted)", display: "block", marginBottom: 5 };
const h2: React.CSSProperties = { fontSize: 14, fontWeight: 700, color: "var(--text)", marginBottom: 12 };

const MODE_LABEL: Record<GaugeMode, string> = { total: "토탈 (한 줄)", "1v1": "1 vs 1", "2v2": "2 vs 2" };
const RULE_LABEL: Record<TeamRule, string> = {
  source: "소스별 고정 — 슈퍼챗은 A, 투네이션은 B 처럼",
  manual: "후원자 수동 배정 — 이름으로 지정",
  tag: "후원 메시지 태그 — 후원자가 !A 로 고름",
};
const SOURCES: { key: string; name: string; unit: string }[] = [
  { key: "youtube", name: "유튜브 슈퍼챗", unit: "원" },
  { key: "tiktok", name: "틱톡 선물", unit: "다이아" },
  { key: "toonation", name: "투네이션", unit: "원" },
  { key: "deposit", name: "계좌 입금", unit: "원" },
  { key: "paypal", name: "페이팔", unit: "달러" },
];

export function PointsSettings(): React.JSX.Element {
  useLang();
  const [cfg, setCfg] = useState<PointsConfig | null>(null);
  const [state, setState] = useState<PointsState | null>(null);
  const [alertUrl, setAlertUrl] = useState("");
  const [toonConnected, setToonConnected] = useState(false);
  const [token, setToken] = useState("");
  const [lan, setLan] = useState<{ ips: string[]; port: number }>({ ips: [], port: 18181 });
  const [msg, setMsg] = useState("");
  // 폰에 옮겨 적을 값을 QR 로 준다. IP·토큰은 손으로 치면 오타가 나기 쉽다.
  const [qrKind, setQrKind] = useState<"url" | "body" | "paypal" | null>(null);
  const [qrImg, setQrImg] = useState("");
  const api = (window as unknown as TikkeWindow).tikke?.points;
  const toon = (window as unknown as TikkeWindow).tikke?.toonation;
  const settings = (window as unknown as TikkeWindow).tikke?.settings;

  useEffect(() => {
    void api?.getConfig().then(setCfg);
    void toon?.status().then((s) => { setAlertUrl(s.url ?? ""); setToonConnected(s.connected); });
    void settings?.get("depositToken").then((v) => setToken(String(v ?? "")));
    // 폰이 칠 주소를 앱이 알려준다 — 사용자가 ipconfig 를 뒤지게 하면 안 된다.
    void api?.getLanUrl().then(setLan).catch(() => { /* 못 찾으면 안내에서 알린다 */ });
  }, [api, toon, settings]);

  // 게이지가 실제로 오르는지 화면에서 보이게 — 방송 중에 여기만 봐도 확인된다.
  const refresh = useCallback(() => { void api?.getState().then(setState); }, [api]);
  useEffect(() => { refresh(); const id = setInterval(refresh, 2000); return () => clearInterval(id); }, [refresh]);

  const patch = (p: Partial<PointsConfig>): void => {
    void api?.setConfig(p).then(setCfg);
  };

  // 폰 카메라로 찍어 붙여넣게 — IP·토큰을 손으로 치면 오타로 한참 헤맨다.
  const showQr = async (kind: "url" | "body" | "paypal", text: string): Promise<void> => {
    if (qrKind === kind) { setQrKind(null); return; }   // 같은 걸 다시 누르면 닫는다
    try {
      // 어두운 배경 위라 바탕 흰색/모듈 검정을 고정한다. 반전되면 카메라가 못 읽는다.
      const img = await QRCode.toDataURL(text, {
        width: 240, margin: 2, errorCorrectionLevel: "M",
        color: { dark: "#000000", light: "#ffffff" },
      });
      setQrImg(img); setQrKind(kind);
    } catch { setQrKind(null); }
  };

  if (!cfg) return <div style={{ padding: 24, color: "var(--text-muted)" }}>{t("불러오는 중...")}</div>;

  const teamCount = cfg.mode === "1v1" ? 2 : cfg.mode === "2v2" ? 4 : 1;
  const depositUrl = `http://${lan.ips[0] ?? "<PC 아이피>"}:${lan.port}/ingest/deposit`;
  // MacroDroid 의 HTTP 동작에 그대로 넣는 본문. {notification_text} 는 MacroDroid 가 채운다.
  const depositBody = `{"token":"${token || "위에서 정한 토큰"}","amount":"{notification_text}","sender":"입금","source":"deposit"}`;
  // 페이팔도 같은 통로로 온다. source 만 다르면 환산 비율이 갈린다.
  const paypalBody = `{"token":"${token || "위에서 정한 토큰"}","amount":"{notification_text}","sender":"페이팔","source":"paypal"}`;

  return (
    <div style={{ padding: 24, maxWidth: 900, display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text)", margin: 0 }}>{t("통합 포인트")}</h1>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>
          {t("유튜브 슈퍼챗·투네이션 후원·계좌 입금을 한 점수로 합쳐 게이지에 띄웁니다. 음원은 기존 선물 사운드 규칙이 그대로 동작합니다.")}
        </p>
      </div>

      {/* 현재 점수 */}
      <div style={box}>
        <div style={h2}>{t("지금 점수")}</div>
        {state && state.teams.length ? (
          <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(110px,1fr))", gap: 12 }}>
            {state.teams.map((tm, i) => (
              <div key={i}>
                <div style={{ fontSize: 22, fontWeight: 800, color: "var(--text)" }}>{tm.points.toLocaleString()}</div>
                <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{tm.name} · {tm.contributors}{t("명")}</div>
              </div>
            ))}
            <div>
              <div style={{ fontSize: 22, fontWeight: 800, color: "var(--text)" }}>{state.total.toLocaleString()}</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{t("합계")}</div>
            </div>
          </div>
        ) : <div style={{ fontSize: 13, color: "var(--text-muted)" }}>{t("아직 점수가 없습니다.")}</div>}
        <div style={{ display: "flex", gap: 8, marginTop: 12 }}>
          <button style={btn("#475569")} onClick={async () => { await api?.reset(); refresh(); setMsg(t("점수를 초기화했습니다.")); }}>
            {t("점수 초기화")}
          </button>
        </div>
      </div>

      {/* 켜기 + 모드 */}
      <div style={box}>
        <div style={h2}>{t("게이지")}</div>
        <label style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 12, cursor: "pointer" }}>
          <input type="checkbox" checked={cfg.enabled} onChange={(e) => patch({ enabled: e.target.checked })} />
          <span style={{ fontSize: 13, color: "var(--text)" }}>{t("포인트 집계 켜기")}</span>
        </label>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 12 }}>
          <label><span style={label}>{t("모드")}</span>
            <select style={inp} value={cfg.mode} onChange={(e) => patch({ mode: e.target.value as GaugeMode })}>
              {(Object.keys(MODE_LABEL) as GaugeMode[]).map((m) => <option key={m} value={m}>{t(MODE_LABEL[m])}</option>)}
            </select>
          </label>
          <label><span style={label}>{t("목표 점수 (0 = 1등에 맞춰 자동)")}</span>
            <input style={inp} type="number" min={0} value={cfg.goal}
              onChange={(e) => patch({ goal: Math.max(0, Number(e.target.value) || 0) })} />
          </label>
        </div>
        {teamCount > 1 && (
          <div style={{ display: "grid", gridTemplateColumns: `repeat(${teamCount},1fr)`, gap: 8, marginTop: 12 }}>
            {Array.from({ length: teamCount }, (_, i) => (
              <label key={i}><span style={label}>{t("팀")} {i + 1}</span>
                <input style={inp} value={cfg.teamNames[i] ?? ""} placeholder={String.fromCharCode(65 + i)}
                  onChange={(e) => {
                    const names = [...cfg.teamNames];
                    names[i] = e.target.value;
                    patch({ teamNames: names });
                  }} />
              </label>
            ))}
          </div>
        )}
      </div>

      {/* 환산 */}
      <div style={box}>
        <div style={h2}>{t("환산 비율")}</div>
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 12, lineHeight: 1.7 }}>
          {t("소스마다 단위가 다릅니다. \"얼마당 몇 점\" 으로 적으세요.")}<br />
          {t("예: 투네이션 100원 = 90점, 페이팔 1달러 = 1000점")}
        </div>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={{ textAlign: "left", fontSize: 11.5, color: "var(--text-dim)", padding: "4px 8px", fontWeight: 700 }}>{t("소스")}</th>
              <th style={{ textAlign: "left", fontSize: 11.5, color: "var(--text-dim)", padding: "4px 8px", fontWeight: 700 }}>{t("기준")}</th>
              <th style={{ textAlign: "left", fontSize: 11.5, color: "var(--text-dim)", padding: "4px 8px", fontWeight: 700 }}>{t("점수")}</th>
              <th style={{ textAlign: "left", fontSize: 11.5, color: "var(--text-dim)", padding: "4px 8px", fontWeight: 700 }}>{t("예시")}</th>
            </tr>
          </thead>
          <tbody>
            {SOURCES.map((src) => {
              const r = cfg.rates?.[src.key] ?? { per: 1, points: 1 };
              const setRate = (next: { per?: number; points?: number }): void =>
                patch({ rates: { ...cfg.rates, [src.key]: { ...r, ...next } } });
              // 사람이 감을 잡을 수 있는 크기로 예시를 보여준다
              const sample = src.unit === "다이아" ? 100 : src.unit === "달러" ? 10 : 10000;
              const got = r.per > 0 ? Math.round((sample * r.points) / r.per) : 0;
              return (
                <tr key={src.key}>
                  <td style={{ padding: "6px 8px", fontSize: 13, color: "var(--text)", fontWeight: 600, whiteSpace: "nowrap" }}>
                    {t(src.name)}
                  </td>
                  <td style={{ padding: "6px 8px", whiteSpace: "nowrap" }}>
                    <input style={{ ...inp, width: 90, display: "inline-block" }} type="number" min={0} step="any"
                      value={r.per}
                      onChange={(e) => setRate({ per: Math.max(0, Number(e.target.value) || 0) })} />
                    <span style={{ fontSize: 12, color: "var(--text-muted)", marginLeft: 6 }}>{t(src.unit)}</span>
                  </td>
                  <td style={{ padding: "6px 8px", whiteSpace: "nowrap" }}>
                    <input style={{ ...inp, width: 100, display: "inline-block" }} type="number" min={0} step="any"
                      value={r.points}
                      onChange={(e) => setRate({ points: Math.max(0, Number(e.target.value) || 0) })} />
                    <span style={{ fontSize: 12, color: "var(--text-muted)", marginLeft: 6 }}>{t("점")}</span>
                  </td>
                  <td style={{ padding: "6px 8px", fontSize: 12, color: "var(--text-muted)", whiteSpace: "nowrap" }}>
                    {sample.toLocaleString()}{t(src.unit)} → <b style={{ color: "var(--text)" }}>{got.toLocaleString()}</b>{t("점")}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 10, lineHeight: 1.7 }}>
          {t("페이팔은 계좌 입금과 같은 통로로 들어옵니다 — 폰에서 보낼 때 source 를 paypal 로 적으면 이 비율이 적용됩니다.")}
        </div>
      </div>

      {/* 팀 배정 */}
      {teamCount > 1 && (
        <div style={box}>
          <div style={h2}>{t("팀 배정 방식")}</div>
          {(Object.keys(RULE_LABEL) as TeamRule[]).map((r) => (
            <label key={r} style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, cursor: "pointer" }}>
              <input type="radio" checked={cfg.teamRule === r} onChange={() => patch({ teamRule: r })} />
              <span style={{ fontSize: 13, color: "var(--text)" }}>{t(RULE_LABEL[r])}</span>
            </label>
          ))}

          {cfg.teamRule === "source" && (
            <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit,minmax(160px,1fr))", gap: 10, marginTop: 12 }}>
              {SOURCES.map((s) => (
                <label key={s.key}><span style={label}>{t(s.name)}</span>
                  <select style={inp} value={cfg.sourceTeam[s.key] ?? 0}
                    onChange={(e) => patch({ sourceTeam: { ...cfg.sourceTeam, [s.key]: Number(e.target.value) } })}>
                    {Array.from({ length: teamCount }, (_, i) => (
                      <option key={i} value={i}>{cfg.teamNames[i] || String.fromCharCode(65 + i)}</option>
                    ))}
                  </select>
                </label>
              ))}
            </div>
          )}

          {cfg.teamRule === "manual" && (
            <div style={{ marginTop: 12 }}>
              <span style={label}>{t("한 줄에 한 명: 아이디=팀번호 (팀번호는 1부터)")}</span>
              <textarea style={{ ...inp, minHeight: 90, fontFamily: "monospace" }}
                defaultValue={Object.entries(cfg.manualTeam).map(([k, v]) => `${k}=${v + 1}`).join("\n")}
                placeholder={"user123=1\nuser456=2"}
                onBlur={(e) => {
                  const next: Record<string, number> = {};
                  for (const line of e.target.value.split("\n")) {
                    const m = /^\s*(.+?)\s*=\s*(\d+)\s*$/.exec(line);
                    if (!m) continue;
                    const idx = Number(m[2]) - 1;
                    if (idx >= 0 && idx < teamCount) next[m[1].toLowerCase()] = idx;
                  }
                  patch({ manualTeam: next });
                }} />
            </div>
          )}

          {cfg.teamRule === "tag" && (
            <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 10, lineHeight: 1.7 }}>
              {t("후원 메시지 맨 앞에 팀 이름을 !와 함께 적으면 그 팀으로 갑니다. 예: ")}
              <code style={{ color: "var(--primary)" }}>!{cfg.teamNames[1] || "B"} 화이팅</code><br />
              {t("태그가 없으면 첫 번째 팀으로 들어갑니다.")}
            </div>
          )}
        </div>
      )}

      {/* 투네이션 */}
      <div style={box}>
        <div style={h2}>{t("투네이션 후원")}</div>
        <div style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 10, lineHeight: 1.7 }}>
          {t("투네이션 관리자 페이지의 알림창(Alertbox) 주소를 붙여 넣으세요. 그 주소로 후원을 받아옵니다.")}
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr auto auto", gap: 10, alignItems: "end" }}>
          <label><span style={label}>{t("알림창 주소")}</span>
            <input style={inp} value={alertUrl} placeholder="https://toon.at/widget/alertbox/..."
              onChange={(e) => setAlertUrl(e.target.value)} />
          </label>
          <button style={btn("#00C2A8")} onClick={async () => {
            const r = await toon?.connect(alertUrl);
            if (r?.error) { setMsg(r.error); return; }
            setToonConnected(true); setMsg(t("연결했습니다."));
          }}>{t("연결")}</button>
          <button style={btn("#475569")} onClick={async () => {
            await toon?.disconnect(); setToonConnected(false); setMsg(t("끊었습니다."));
          }}>{t("끊기")}</button>
        </div>
        <div style={{ fontSize: 13, color: "var(--text)", marginTop: 10 }}>
          {toonConnected ? t("연결됨") : t("연결 안 됨")}
        </div>
      </div>

      {/* 계좌 입금 */}
      <div style={box}>
        <div style={h2}>{t("계좌 입금 (폰 알림)")}</div>

        {/* 앱이 따로 필요한 유일한 기능이다. 먼저 크게 알린다 — 안 그러면 왜 안 되는지 한참 헤맨다. */}
        <div style={{
          background: "rgba(251,191,36,.10)", border: "1px solid rgba(251,191,36,.35)",
          borderRadius: 8, padding: "11px 13px", marginBottom: 12, lineHeight: 1.75, fontSize: 12.5,
        }}>
          <b style={{ color: "#FBBF24" }}>{t("⚠ 이 기능만 폰에 앱을 하나 깔아야 합니다.")}</b><br />
          <span style={{ color: "var(--text-muted)" }}>
            {t("PC 는 은행·페이팔 알림을 볼 수 없습니다. 폰이 알림을 읽어 PC 로 보내야 하는데, 그걸 하는 건 ")}
            <b style={{ color: "var(--text)" }}>MacroDroid</b>
            {t(" (또는 Tasker) 입니다. 플레이스토어 무료 앱이고, 매크로 하나만 만들면 끝입니다.")}<br />
            <b style={{ color: "var(--text)" }}>{t("아이폰은 지원하지 않습니다")}</b>
            {t(" — iOS 는 다른 앱이 알림 내용을 읽는 걸 막아놨습니다. 안드로이드만 됩니다.")}
          </span>
        </div>

        <div style={{ fontSize: 12.5, color: "var(--text-muted)", lineHeight: 1.9, marginBottom: 12 }}>
          <b style={{ color: "var(--text)" }}>{t("순서")}</b><br />
          {t("1. 아래 수신 토큰을 아무 문자열로 정합니다.")}<br />
          {t("2. 폰에 MacroDroid 를 설치합니다.")}<br />
          {t("3. 매크로를 만듭니다 — 트리거: 알림 표시(은행 앱 선택) / 동작: HTTP 요청.")}<br />
          {t("4. 아래 주소와 본문을 그대로 넣습니다.")}
        </div>

        <label><span style={label}>{t("수신 토큰 (비우면 받지 않습니다)")}</span>
          <input style={inp} value={token} placeholder="예: my-secret-1234"
            onChange={(e) => setToken(e.target.value)}
            onBlur={() => { void api?.setDepositToken(token); setMsg(t("토큰을 저장했습니다.")); }} />
        </label>

        <div style={{ marginTop: 14, fontSize: 12, color: "var(--text-muted)" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 6 }}>
            <span>{t("폰에서 보낼 요청")}</span>
            <button style={{ ...btn("#334155"), padding: "4px 10px", fontSize: 11 }}
              onClick={() => { void navigator.clipboard?.writeText(depositUrl); setMsg(t("주소를 복사했습니다.")); }}>
              {t("주소 복사")}
            </button>
            <button style={{ ...btn(qrKind === "url" ? "#0EA5E9" : "#334155"), padding: "4px 10px", fontSize: 11 }}
              onClick={() => { void showQr("url", depositUrl); }}>
              {t("주소 QR")}
            </button>
            <button style={{ ...btn(qrKind === "body" ? "#0EA5E9" : "#334155"), padding: "4px 10px", fontSize: 11 }}
              onClick={() => { void showQr("body", depositBody); }}>
              {t("본문 QR (은행)")}
            </button>
            <button style={{ ...btn(qrKind === "paypal" ? "#0EA5E9" : "#334155"), padding: "4px 10px", fontSize: 11 }}
              onClick={() => { void showQr("paypal", paypalBody); }}>
              {t("본문 QR (페이팔)")}
            </button>
          </div>

          {qrKind && (
            <div style={{
              display: "flex", alignItems: "center", gap: 14, flexWrap: "wrap",
              background: "var(--surface)", border: "1px solid var(--border)",
              borderRadius: 8, padding: 12, marginBottom: 10,
            }}>
              <img src={qrImg} alt={t("설정값 QR")} width={160} height={160}
                style={{ borderRadius: 8, background: "#fff", flexShrink: 0 }} />
              <div style={{ flex: 1, minWidth: 200, fontSize: 12, lineHeight: 1.8, color: "var(--text-muted)" }}>
                <b style={{ color: "var(--text)" }}>
                  {qrKind === "url" ? t("MacroDroid 의 URL 칸에 넣을 값")
                    : qrKind === "paypal" ? t("페이팔 알림용 본문(Body) 값")
                    : t("은행 알림용 본문(Body) 값")}
                </b><br />
                {t("폰 카메라나 QR 스캐너로 찍으면 글자가 뜹니다. 복사해서 붙여 넣으세요.")}<br />
                {qrKind !== "url" && (
                  <>{t("{notification_text} 는 MacroDroid 가 알림 내용으로 바꿔 줍니다 — 그대로 두세요.")}<br /></>
                )}
                <span style={{ fontFamily: "monospace", fontSize: 10.5, wordBreak: "break-all", color: "var(--text-dim)" }}>
                  {qrKind === "url" ? depositUrl : qrKind === "paypal" ? paypalBody : depositBody}
                </span>
              </div>
            </div>
          )}
          <pre style={{
            background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6,
            padding: 12, fontSize: 11.5, overflowX: "auto", color: "var(--text)", lineHeight: 1.6,
          }}>{`POST ${depositUrl}
Content-Type: application/json

{"token":"${token || "위에서 정한 토큰"}","amount":"{notification_text}","sender":"{보낸사람}"}`}</pre>
          <div style={{ marginTop: 8, lineHeight: 1.8 }}>
            {lan.ips.length > 1 && (
              <>{t("이 PC 의 주소가 여러 개입니다. 위 주소로 안 되면 다른 것도 써보세요: ")}
                {lan.ips.slice(1).join(", ")}<br /></>
            )}
            {lan.ips.length === 0 && (
              <><b style={{ color: "#FBBF24" }}>{t("이 PC 의 와이파이 주소를 찾지 못했습니다.")}</b>
                {t(" 네트워크에 연결됐는지 확인하세요.")}<br /></>
            )}
            {t("금액은 5,000원 처럼 콤마가 있어도 됩니다. 알림 문구 전체를 넣어도 숫자만 뽑아 씁니다.")}<br />
            <b style={{ color: "var(--text)" }}>{t("PC 와 폰이 같은 와이파이여야 합니다.")}</b><br />
            🔒 {t("금액과 이름만 보내세요. 알림 원문은 저장도 전송도 하지 않습니다.")}
          </div>
        </div>
      </div>

      {msg && <div style={{ ...box, fontSize: 12, color: "var(--text-muted)" }}>{msg}</div>}
    </div>
  );
}
