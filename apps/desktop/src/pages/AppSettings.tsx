import React, { useState, useEffect } from "react";
import { t, useLang, useLangStore } from "../i18n";
import type { AppSettings } from "../../electron/services/settings";
import { LATIN_FONTS, KOREAN_FONTS, buildFontFamily, buildGoogleFontsUrl, FONT_PREVIEW_TEXT, fontPreviewText } from "../config/fonts";
import { FontSelect } from "../components/FontSelect";

type TikkeWindow = {
  tikke?: {
    settings?: {
      getAll: () => Promise<AppSettings>;
      set: (key: keyof AppSettings, value: AppSettings[keyof AppSettings]) => Promise<void>;
      export: () => Promise<{ ok: boolean; cancelled?: boolean; error?: string }>;
      import: () => Promise<{ ok: boolean; cancelled?: boolean; count?: number; error?: string }>;
      persistNow: () => Promise<{ ok: boolean }>;
    };
    cloud?: {
      push: () => Promise<{ ok: boolean; error?: string }>;
      pull: () => Promise<{ ok: boolean; error?: string; count?: number }>;
    };
    auth?: {
      getSession: () => Promise<{ access_token: string; user: { email?: string } } | null>;
    };
    announcement?: {
      get: () => Promise<{ announcement: unknown; error?: string }>;
      post: (title: string, message: string) => Promise<{ ok?: boolean; announcement?: unknown; error?: string }>;
      delete: () => Promise<{ ok?: boolean; error?: string }>;
    };
    app?: {
      getAutoLaunch: () => Promise<boolean>;
      setAutoLaunch: (enabled: boolean) => Promise<void>;
    };
  };
};

function Row({ label, children }: { label: string; children: React.ReactNode }): React.ReactElement {
  return (
    <div style={{
      display: "flex", alignItems: "center", justifyContent: "space-between",
      padding: "12px 0",
      borderBottom: "1px solid var(--border)",
    }}>
      <span style={{ fontSize: 13, color: "var(--text)" }}>{label}</span>
      <div style={{ display: "flex", alignItems: "center", gap: 8 }}>{children}</div>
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
        border: "none", cursor: "pointer", position: "relative",
        transition: "background 0.2s", flexShrink: 0,
      }}
    >
      <div style={{
        position: "absolute",
        top: 3, left: value ? 21 : 3,
        width: 16, height: 16, borderRadius: "50%",
        background: value ? "#000" : "var(--text-muted)",
        transition: "left 0.2s",
      }} />
    </button>
  );
}

function NumberInput({ value, onChange, min, max, step = 1 }: {
  value: number; onChange: (v: number) => void;
  min?: number; max?: number; step?: number;
}): React.ReactElement {
  return (
    <input
      type="number"
      value={value}
      min={min} max={max} step={step}
      onChange={(e) => onChange(Number(e.target.value))}
      style={{
        width: 80, background: "var(--surface-2)",
        border: "1px solid var(--border)", borderRadius: 6,
        padding: "5px 8px", color: "var(--text)",
        fontSize: 13, outline: "none", textAlign: "right",
      }}
    />
  );
}


function DataExportSection(): React.ReactElement {
  const [busy, setBusy] = useState<string | null>(null);
  const [status, setStatus] = useState<{ ok?: boolean; canceled?: boolean; filePath?: string; count?: number; error?: string } | null>(null);
  const tikke = (window as unknown as { tikke?: { exports?: { run: (o: { dataset: "crm" | "events" | "gifts"; format: "csv" | "json" }) => Promise<{ ok?: boolean; canceled?: boolean; filePath?: string; count?: number; error?: string }> } } }).tikke;

  async function run(dataset: "crm" | "events" | "gifts", format: "csv" | "json"): Promise<void> {
    if (!tikke?.exports) { setStatus({ error: "exports API 없음 — 앱 재시작 필요" }); return; }
    const key = `${dataset}-${format}`;
    setBusy(key);
    setStatus(null);
    try {
      const r = await tikke.exports.run({ dataset, format });
      setStatus(r);
    } finally {
      setBusy(null);
    }
  }

  const btn: React.CSSProperties = {
    padding: "7px 14px", fontSize: 12, fontWeight: 700, borderRadius: 6,
    background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer",
  };

  const datasets = [
    { v: "crm" as const, label: "👥 시청자 CRM", desc: "단골 누적 카드 (닉네임/다이아/방문/태그/메모/프로필)" },
    { v: "gifts" as const, label: "🎁 캡처된 선물", desc: "라이브에서 수집된 99다이아+ 선물 자산 (이름/다이아/URL)" },
    { v: "events" as const, label: "📋 이벤트 로그", desc: "로컬 SQLite 이벤트 로그 (최근 50000개)" },
  ];

  return (
    <section style={{ marginBottom: 28 }}>
      <h2 style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
        {t("데이터 익스포트")}
      </h2>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8 }}>
        {t("Excel 분석/세금 신고/광고주 보고서용. CSV는 UTF-8 BOM 포함 (Excel 한글 자동 인식).")}
      </p>
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "16px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
        {datasets.map((d) => (
          <div key={d.v} style={{ display: "flex", alignItems: "center", gap: 12 }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, fontWeight: 700 }}>{d.label}</div>
              <div style={{ fontSize: 11, color: "var(--text-muted)" }}>{d.desc}</div>
            </div>
            <button onClick={() => void run(d.v, "csv")} disabled={busy === `${d.v}-csv`} style={btn}>
              {busy === `${d.v}-csv` ? "..." : "CSV"}
            </button>
            <button onClick={() => void run(d.v, "json")} disabled={busy === `${d.v}-json`} style={btn}>
              {busy === `${d.v}-json` ? "..." : "JSON"}
            </button>
          </div>
        ))}
        {status && (
          <div style={{ fontSize: 12, fontWeight: 600, color: status.ok ? "#4ade80" : status.canceled ? "var(--text-muted)" : "var(--secondary)", marginTop: 4 }}>
            {status.ok ? `✓ ${status.count}개 저장: ${status.filePath}` : status.canceled ? "취소됨" : `✗ ${status.error}`}
          </div>
        )}
      </div>
    </section>
  );
}

export function AppSettings(): React.ReactElement {
  useLang();   // 언어를 구독해야 바꿨을 때 다시 그려진다
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [saved, setSaved] = useState(false);
  const [cloudStatus, setCloudStatus] = useState<{ ok?: boolean; error?: string; count?: number; action?: string } | null>(null);
  const [localStatus, setLocalStatus] = useState<{ ok?: boolean; error?: string; count?: number; action?: string } | null>(null);
  const [autoLaunch, setAutoLaunch] = useState(false);

  const tikke = (window as unknown as TikkeWindow).tikke;

  useEffect(() => {
    tikke?.settings?.getAll().then(setSettings).catch(() => {});
    tikke?.app?.getAutoLaunch?.().then(setAutoLaunch).catch(() => {});
  }, [tikke]);

  async function update<K extends keyof AppSettings>(key: K, value: AppSettings[K]): Promise<void> {
    setSettings((prev) => prev ? { ...prev, [key]: value } : prev);
    await tikke?.settings?.set(key, value);
    setSaved(true);
    setTimeout(() => setSaved(false), 1500);
  }

  async function handleLocalExport(): Promise<void> {
    setLocalStatus({ action: "export" });
    const result = await tikke?.settings?.export();
    if (result?.cancelled) { setLocalStatus(null); return; }
    setLocalStatus({ ...result, action: "export" });
    setTimeout(() => setLocalStatus(null), 3000);
  }

  async function handleLocalImport(): Promise<void> {
    setLocalStatus({ action: "import" });
    const result = await tikke?.settings?.import();
    if (result?.cancelled) { setLocalStatus(null); return; }
    setLocalStatus({ ...result, action: "import" });
    if (result?.ok) {
      tikke?.settings?.getAll().then(setSettings).catch(() => {});
    }
    setTimeout(() => setLocalStatus(null), 3000);
  }

  async function handleCloudPush(): Promise<void> {
    setCloudStatus({ action: "push" });
    const result = await tikke?.cloud?.push();
    setCloudStatus({ ...result, action: "push" });
    setTimeout(() => setCloudStatus(null), 4000);
  }

  async function handleCloudPull(): Promise<void> {
    setCloudStatus({ action: "pull" });
    const result = await tikke?.cloud?.pull();
    setCloudStatus({ ...result, action: "pull" });
    if (result?.ok) {
      // Reload settings from DB
      tikke?.settings?.getAll().then(setSettings).catch(() => {});
    }
    setTimeout(() => setCloudStatus(null), 4000);
  }

  if (!settings) {
    return (
      <div style={{ padding: 24, flex: 1, color: "var(--text-muted)", fontSize: 13 }}>
        {t("설정을 불러오는 중...")}
      </div>
    );
  }

  return (
    <div style={{ padding: 24, flex: 1, overflowY: "auto" }}>
      <div style={{ display: "flex", alignItems: "center", gap: 12, marginBottom: 24 }}>
        <h1 style={{ fontSize: 20, fontWeight: 700, flex: 1 }}>{t("앱 설정")}</h1>
        {saved && (
          <span style={{ fontSize: 12, color: "#34D399", fontWeight: 600 }}>{t("✓ 저장됨")}</span>
        )}
        <button
          onClick={() => void (async () => {
            if (!tikke?.settings || !settings) return;
            const entries = Object.entries(settings) as [keyof AppSettings, AppSettings[keyof AppSettings]][];
            await Promise.all(entries.map(([k, v]) => tikke.settings!.set(k, v)));
            await tikke.settings!.persistNow();
            setSaved(true);
            setTimeout(() => setSaved(false), 2000);
          })()}
          style={{
            padding: "6px 14px",
            background: saved ? "rgba(52,211,153,0.12)" : "rgba(0,242,234,0.1)",
            border: `1px solid ${saved ? "rgba(52,211,153,0.4)" : "rgba(0,242,234,0.3)"}`,
            borderRadius: 6,
            color: saved ? "#34D399" : "var(--primary)",
            cursor: "pointer",
            fontSize: 12, fontWeight: 700,
          }}
        >
          {t("설정 저장")}
        </button>
      </div>

      {/* 일반 */}
      <section style={{ marginBottom: 28 }}>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
          {t("일반")}
        </h2>
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "4px 20px" }}>
          <Row label={t("PC 시작 시 자동 실행")}>
            <Toggle value={autoLaunch} onChange={(v) => {
              setAutoLaunch(v);
              void tikke?.app?.setAutoLaunch?.(v);
              setSaved(true);
              setTimeout(() => setSaved(false), 1500);
            }} />
          </Row>
        </div>
      </section>

      {/* Local Settings Export/Import */}
      <section style={{ marginBottom: 28 }}>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
          {t("앱 설정 저장 / 불러오기")}
        </h2>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8 }}>
          {t("현재 모든 설정을 JSON 파일로 저장하거나 이전에 저장한 파일에서 불러옵니다.")}
        </p>
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "16px 20px" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button onClick={() => void handleLocalExport()} style={btnStyle}
              disabled={localStatus?.action === "export"}>
              {localStatus?.action === "export" && localStatus.ok === undefined ? "저장 중..." : t("↑ 파일로 내보내기")}
            </button>
            <button onClick={() => void handleLocalImport()} style={btnStyle}
              disabled={localStatus?.action === "import"}>
              {localStatus?.action === "import" && localStatus.ok === undefined ? "불러오는 중..." : t("↓ 파일에서 불러오기")}
            </button>
            {localStatus && localStatus.ok !== undefined && (
              <span style={{ fontSize: 12, fontWeight: 600, color: localStatus.ok ? "#4ade80" : "var(--secondary)" }}>
                {localStatus.ok
                  ? localStatus.action === "import"
                    ? `✓ ${localStatus.count ?? 0}개 설정 불러옴`
                    : "✓ 저장 완료"
                  : `✗ ${localStatus.error}`}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* A5: 데이터 익스포트 — 숨김 처리 */}
      {/* <DataExportSection /> */}

      {/* Cloud Sync */}
      <section style={{ marginBottom: 28 }}>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
          {t("클라우드 동기화")}
        </h2>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8 }}>
          {t("로그인 계정 기준으로 설정을 저장하거나 불러옵니다. 포트, 토큰 등 기기별 설정은 동기화에서 제외됩니다.")}
        </p>
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "16px 20px" }}>
          <div style={{ display: "flex", gap: 8, flexWrap: "wrap", alignItems: "center" }}>
            <button onClick={() => void handleCloudPush()} style={btnStyle}
              disabled={cloudStatus?.action === "push"}>
              {cloudStatus?.action === "push" && !cloudStatus.ok && cloudStatus.ok === undefined ? "업로드 중..." : t("↑ 클라우드에 저장")}
            </button>
            <button onClick={() => void handleCloudPull()} style={btnStyle}
              disabled={cloudStatus?.action === "pull"}>
              {cloudStatus?.action === "pull" && !cloudStatus.ok && cloudStatus.ok === undefined ? "다운로드 중..." : t("↓ 클라우드에서 불러오기")}
            </button>
            {cloudStatus && cloudStatus.ok !== undefined && (
              <span style={{ fontSize: 12, fontWeight: 600, color: cloudStatus.ok ? "#4ade80" : "var(--secondary)" }}>
                {cloudStatus.ok
                  ? cloudStatus.action === "pull"
                    ? `✓ ${cloudStatus.count ?? 0}개 설정 불러옴`
                    : "✓ 저장 완료"
                  : `✗ ${cloudStatus.error}`}
              </span>
            )}
          </div>
        </div>
      </section>

      {/* General */}
      <section style={{ marginBottom: 28 }}>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>{t("일반")}</h2>
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "0 16px" }}>
          <Row label={t("사운드 활성화")}>
            <Toggle value={settings.soundEnabled} onChange={(v) => void update("soundEnabled", v)} />
          </Row>
        </div>
      </section>

      {/* Ports */}
      <section style={{ marginBottom: 28 }}>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
          {t("오버레이 서버 포트")}
        </h2>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 8 }}>
          {t("변경 후 앱을 재시작해야 적용됩니다.")}
        </p>
        <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: "0 16px" }}>
          <Row label={t("HTTP 포트 (오버레이)")}>
            <NumberInput value={settings.overlayPort} min={1024} max={65535}
              onChange={(v) => void update("overlayPort", v)} />
          </Row>
          <Row label={t("WebSocket 포트")}>
            <NumberInput value={settings.wsPort} min={1024} max={65535}
              onChange={(v) => void update("wsPort", v)} />
          </Row>
        </div>
      </section>

      {/* 관리자 공지 패널 — logoros11@gmail.com 전용 */}
      <AdminAnnouncementPanel tikke={tikke} />

      {/* VIP 사용자 관리 — 관리자 전용 */}
      <AdminVipPanel tikke={tikke} />

      {/* 오버레이 폰트 */}
      <section style={{ marginBottom: 28 }}>
        <h2 style={{ fontSize: 13, fontWeight: 700, color: "var(--text-muted)", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
          {t("🔤 오버레이 기본 폰트")}
        </h2>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 12 }}>
          {t("각 오버레이 유형별 기본 폰트를 설정합니다. 개별 오버레이 ⚙에서 덮어쓸 수 있습니다.")}
        </p>
        {([
          [t("애니메이션 텍스트 (자막 롤)"), "fontAnimLatin",    "fontAnimKorean"],
          [t("이벤트 텍스트 (벌칙머신 등)"), "fontEventLatin",   "fontEventKorean"],
          [t("메뉴판"),                        "fontMenuLatin",    "fontMenuKorean"],
          [t("번역 자막"),                     "fontCaptionLatin", "fontCaptionKorean"],
        ] as [string, keyof AppSettings, keyof AppSettings][]).map(([lbl, lKey, kKey]) => (
          <GlobalFontRow
            key={lKey}
            label={lbl}
            latinVal={String(settings[lKey] ?? "")}
            koreanVal={String(settings[kKey] ?? "")}
            onChangeLatin={(v) => void update(lKey, v)}
            onChangeKorean={(v) => void update(kKey, v)}
          />
        ))}
      </section>

    </div>
  );
}

function GlobalFontRow({ label, latinVal, koreanVal, onChangeLatin, onChangeKorean }: {
  label: string;
  latinVal: string;
  koreanVal: string;
  onChangeLatin: (v: string) => void;
  onChangeKorean: (v: string) => void;
}): React.ReactElement {
  const fontFamily = buildFontFamily(latinVal, koreanVal);
  const fontsUrl   = buildGoogleFontsUrl(latinVal, koreanVal);

  useEffect(() => {
    if (!fontsUrl) return;
    const id = "gf-global-" + latinVal + koreanVal;
    if (document.getElementById(id)) { (document.getElementById(id) as HTMLLinkElement).href = fontsUrl; return; }
    const link = document.createElement("link");
    link.id = id; link.rel = "stylesheet"; link.href = fontsUrl;
    document.head.appendChild(link);
  }, [fontsUrl, latinVal, koreanVal]);

  const sel: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)",
    borderRadius: 5, padding: "5px 8px", color: "var(--text)",
    fontSize: 12, outline: "none", flex: 1, cursor: "pointer",
  };

  return (
    <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 14, marginBottom: 10 }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: "var(--text-muted)", marginBottom: 8 }}>{label}</div>
      <div style={{ display: "flex", gap: 8, marginBottom: 8 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{t("영어 폰트")}</span>
          <FontSelect value={latinVal} entries={LATIN_FONTS} onChange={onChangeLatin} />
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", gap: 3 }}>
          <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{t("한글 fallback")}</span>
          <FontSelect value={koreanVal} entries={KOREAN_FONTS} onChange={onChangeKorean} />
        </div>
      </div>
      <div style={{ fontFamily, fontSize: 14, padding: "7px 10px", background: "rgba(0,0,0,0.2)", borderRadius: 6, color: "#fff", border: "1px solid rgba(255,255,255,0.06)" }}>
        {fontPreviewText(useLangStore.getState().lang)}
      </div>
    </div>
  );
}

const btnStyle: React.CSSProperties = {
  padding: "7px 16px",
  background: "var(--surface-2)",
  border: "1px solid var(--border)",
  borderRadius: 7,
  color: "var(--text)",
  cursor: "pointer",
  fontSize: 12,
  fontWeight: 600,
};

const ADMIN_EMAIL = "logoros11@gmail.com";
const WORKER = "https://api.tikke.kr";

function AdminAnnouncementPanel({ tikke }: { tikke: TikkeWindow["tikke"] }): React.ReactElement | null {
  const [email, setEmail] = React.useState<string | null>(null);
  const [title, setTitle] = React.useState("");
  const [message, setMessage] = React.useState("");
  const [status, setStatus] = React.useState<"idle" | "saving" | "deleting" | "ok" | "error">("idle");
  const [errMsg, setErrMsg] = React.useState("");
  const [current, setCurrent] = React.useState<{ id: string; title: string; message: string; createdAt: number } | null>(null);

  React.useEffect(() => {
    tikke?.auth?.getSession().then((s) => {
      if (s?.user?.email) setEmail(s.user.email);
    }).catch(() => {});
    tikke?.announcement?.get().then(d => { if (d.announcement) setCurrent(d.announcement as typeof current); }).catch(() => {});
  }, [tikke]);

  if (email !== ADMIN_EMAIL) return null;

  async function handlePost(): Promise<void> {
    if (!title.trim() || !message.trim()) return;
    setStatus("saving");
    try {
      const result = await tikke?.announcement?.post(title.trim(), message.trim());
      if (result?.error) {
        setStatus("error"); setErrMsg(result.error);
        setTimeout(() => { setStatus("idle"); setErrMsg(""); }, 4000);
      } else {
        setCurrent(result?.announcement as typeof current ?? null);
        setTitle(""); setMessage(""); setStatus("ok");
        setTimeout(() => setStatus("idle"), 2000);
      }
    } catch (e) { setStatus("error"); setErrMsg(String(e)); setTimeout(() => { setStatus("idle"); setErrMsg(""); }, 3000); }
  }

  async function handleDelete(): Promise<void> {
    setStatus("deleting");
    try {
      await tikke?.announcement?.delete();
      setCurrent(null); setStatus("ok");
      setTimeout(() => setStatus("idle"), 2000);
    } catch { setStatus("error"); setTimeout(() => setStatus("idle"), 3000); }
  }

  return (
    <section style={{ marginBottom: 28 }}>
      <h2 style={{ fontSize: 13, fontWeight: 700, color: "#FBBF24", marginBottom: 8, textTransform: "uppercase", letterSpacing: 0.5 }}>
        {t("📢 공지사항 관리 (관리자)")}
      </h2>
      {current && (
        <div style={{ background: "rgba(251,191,36,0.06)", border: "1px solid rgba(251,191,36,0.2)", borderRadius: 8, padding: "10px 14px", marginBottom: 10, fontSize: 12 }}>
          <div style={{ fontWeight: 700, color: "#FBBF24", marginBottom: 4 }}>현재 공지: {current.title}</div>
          <div style={{ color: "var(--text-muted)", whiteSpace: "pre-wrap" }}>{current.message}</div>
          <button onClick={() => void handleDelete()} disabled={status === "deleting"}
            style={{ marginTop: 8, padding: "4px 10px", fontSize: 11, fontWeight: 700, background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.2)", borderRadius: 5, color: "var(--secondary)", cursor: "pointer" }}>
            {status === "deleting" ? "삭제 중..." : "공지 삭제"}
          </button>
        </div>
      )}
      <div style={{ background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 10, padding: 16, display: "flex", flexDirection: "column", gap: 10 }}>
        <div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("제목")}</div>
          <input value={title} onChange={e => setTitle(e.target.value)} placeholder={t("공지 제목")}
            style={{ width: "100%", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none" }} />
        </div>
        <div>
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginBottom: 4 }}>{t("내용")}</div>
          <textarea value={message} onChange={e => setMessage(e.target.value)} placeholder={t("공지 내용")} rows={4}
            style={{ width: "100%", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none", resize: "vertical" }} />
        </div>
        <div style={{ display: "flex", gap: 8, alignItems: "center" }}>
          <button onClick={() => void handlePost()} disabled={!title.trim() || !message.trim() || status === "saving"}
            style={{ padding: "7px 18px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: "pointer", background: "rgba(251,191,36,0.15)", border: "1px solid rgba(251,191,36,0.4)", color: "#FBBF24" }}>
            {status === "saving" ? "등록 중..." : "공지 등록"}
          </button>
          {status === "ok" && <span style={{ fontSize: 12, color: "#34D399", fontWeight: 600 }}>✓ 완료</span>}
          {status === "error" && <span style={{ fontSize: 12, color: "var(--secondary)", fontWeight: 600 }}>✗ {errMsg || "오류"}</span>}
        </div>
      </div>
    </section>
  );
}

// ── VIP 사용자 관리 패널 — 관리자 전용 ──────────────────────────────
function AdminVipPanel({ tikke }: { tikke: TikkeWindow["tikke"] }): React.ReactElement | null {
  const [email, setEmail] = React.useState<string | null>(null);
  const [emails, setEmails] = React.useState<string[]>([]);
  const [input, setInput] = React.useState("");
  const [status, setStatus] = React.useState<"idle" | "loading" | "ok" | "error">("idle");
  const [errMsg, setErrMsg] = React.useState("");

  React.useEffect(() => {
    tikke?.auth?.getSession().then((s) => {
      if (s?.user?.email) setEmail(s.user.email);
    }).catch(() => {});
  }, [tikke]);

  const isAdmin = email === ADMIN_EMAIL;

  React.useEffect(() => {
    if (!isAdmin) return;
    const ipc = (window as unknown as { tikke?: { vip?: { list: () => Promise<{ emails?: string[]; error?: string }> } } }).tikke?.vip;
    if (!ipc) return;
    void ipc.list().then((r) => {
      if (r.emails) setEmails(r.emails);
    }).catch(() => {});
  }, [isAdmin]);

  if (!isAdmin) return null;

  async function handleAdd(): Promise<void> {
    const e = input.trim();
    if (!e) return;
    setStatus("loading");
    const ipc = (window as unknown as { tikke?: { vip?: { add: (e: string) => Promise<{ emails?: string[]; error?: string }> } } }).tikke?.vip;
    const r = await ipc?.add(e);
    if (r?.error) { setStatus("error"); setErrMsg(r.error); setTimeout(() => { setStatus("idle"); setErrMsg(""); }, 3000); return; }
    if (r?.emails) setEmails(r.emails);
    setInput(""); setStatus("ok"); setTimeout(() => setStatus("idle"), 1500);
  }

  async function handleRemove(e: string): Promise<void> {
    setStatus("loading");
    const ipc = (window as unknown as { tikke?: { vip?: { remove: (e: string) => Promise<{ emails?: string[]; error?: string }> } } }).tikke?.vip;
    const r = await ipc?.remove(e);
    if (r?.error) { setStatus("error"); setErrMsg(r.error); setTimeout(() => { setStatus("idle"); setErrMsg(""); }, 3000); return; }
    if (r?.emails) setEmails(r.emails);
    setStatus("ok"); setTimeout(() => setStatus("idle"), 1500);
  }

  return (
    <section style={{ marginBottom: 28, padding: 18, background: "rgba(167,139,250,0.04)", border: "1px solid rgba(167,139,250,0.25)", borderRadius: 10 }}>
      <h2 style={{ fontSize: 13, fontWeight: 700, color: "#A78BFA", marginBottom: 4, textTransform: "uppercase", letterSpacing: 0.5 }}>
        {t("🔒 VIP 사용자 관리 (관리자 전용)")}
      </h2>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 12 }}>
        {t("VIP 이메일은 🔒 표시된 메뉴/기능 접근 가능. 일반 사용자는 접근 차단.")}
      </p>

      <div style={{ display: "flex", gap: 8, marginBottom: 12 }}>
        <input
          type="email"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") void handleAdd(); }}
          placeholder="example@gmail.com"
          style={{ flex: 1, padding: "8px 12px", fontSize: 13, background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6, color: "var(--text)", outline: "none" }}
        />
        <button
          onClick={() => void handleAdd()}
          disabled={!input.trim() || status === "loading"}
          style={{ padding: "8px 16px", fontSize: 12, fontWeight: 700, borderRadius: 6, cursor: input.trim() ? "pointer" : "not-allowed", background: "rgba(167,139,250,0.18)", border: "1px solid rgba(167,139,250,0.4)", color: "#A78BFA" }}
        >
          {t("+ 추가")}
        </button>
      </div>

      {status === "error" && <div style={{ fontSize: 12, color: "var(--secondary)", marginBottom: 8 }}>✗ {errMsg}</div>}
      {status === "ok" && <div style={{ fontSize: 12, color: "#34D399", marginBottom: 8 }}>✓ 완료</div>}

      <div style={{ display: "flex", flexDirection: "column", gap: 6, maxHeight: 240, overflowY: "auto" }}>
        {emails.length === 0 ? (
          <div style={{ fontSize: 12, color: "var(--text-dim)", padding: "12px 0", textAlign: "center" }}>{t("등록된 VIP 없음")}</div>
        ) : (
          emails.map((e) => (
            <div key={e} style={{ display: "flex", alignItems: "center", gap: 8, padding: "6px 10px", background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 6 }}>
              <span style={{ fontSize: 13, color: "var(--text)", flex: 1, fontFamily: "monospace" }}>{e}</span>
              <button
                onClick={() => void handleRemove(e)}
                style={{ padding: "4px 10px", fontSize: 11, fontWeight: 600, borderRadius: 5, cursor: "pointer", background: "rgba(248,113,113,0.1)", border: "1px solid rgba(248,113,113,0.3)", color: "#f87171" }}
              >
                {t("제거")}
              </button>
            </div>
          ))
        )}
      </div>
    </section>
  );
}
