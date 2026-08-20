import React, { useState, useEffect, useRef, useCallback } from "react";
import { LANGS, useLang, useLangStore, t, type Lang } from "../i18n";

type TikkeWindow = {
  tikke?: {
    app?: { getVersion: () => Promise<string> };
    settings?: { set: (k: string, v: unknown) => Promise<void> };
    presets?: {
      list: () => Promise<{ id: string; name: string }[]>;
      save: (name: string) => Promise<{ ok?: boolean; id?: string; error?: string }>;
      apply: (id: string) => Promise<{ ok?: boolean; settings?: Record<string, unknown>; error?: string }>;
      delete: (id: string) => Promise<{ ok: boolean }>;
      rename: (id: string, name: string) => Promise<{ ok: boolean }>;
    };
  };
};

interface StatusBarProps {
  status: "idle" | "connecting" | "connected" | "disconnected" | "error";
  username?: string;
  onSignOut?: () => void;
  onPresetApplied?: () => void;
}

const STATUS_COLOR: Record<StatusBarProps["status"], string> = {
  idle: "#444",
  connecting: "#F5A623",
  connected: "#00F2EA",
  disconnected: "#555",
  error: "#FF0050",
};

const STATUS_KEY: Record<StatusBarProps["status"], string> = {
  idle: "대기 중",
  connecting: "연결 중",
  connected: "라이브 연결됨",
  disconnected: "연결 끊김",
  error: "오류",
};

export function StatusBar({ status, username, onSignOut, onPresetApplied }: StatusBarProps): React.ReactElement {
  const color = STATUS_COLOR[status];
  const isConnected = status === "connected";
  const [version, setVersion] = useState("");
  const [presets, setPresets] = useState<{ id: string; name: string }[]>([]);
  const [presetOpen, setPresetOpen] = useState(false);
  const [newName, setNewName] = useState("");
  // 연속 동작 시 이전 타이머가 새 메시지를 먼저 지우는 걸 막는다
  const presetMsgTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [presetMsg, setPresetMsg] = useState("");
  const presetRef = useRef<HTMLDivElement>(null);
  const lang = useLang();            // 구독해야 언어 변경 시 이 컴포넌트가 다시 그려진다
  const [langOpen, setLangOpen] = useState(false);
  const langRef = useRef<HTMLDivElement>(null);

  /** 언어 변경 — 화면에 즉시 반영하고 설정에 남긴다 */
  const pickLang = useCallback(async (l: Lang) => {
    useLangStore.getState().setLang(l);
    setLangOpen(false);
    await (window as unknown as TikkeWindow).tikke?.settings?.set("appLanguage", l);
  }, []);

  const tikke = (window as unknown as TikkeWindow).tikke;

  const loadPresets = useCallback(async () => {
    const list = await tikke?.presets?.list();
    if (list) setPresets(list);
  }, [tikke]);

  useEffect(() => { void loadPresets(); }, [loadPresets]);

  useEffect(() => {
    if (!presetOpen) return;
    const handler = (e: MouseEvent) => {
      if (presetRef.current && !presetRef.current.contains(e.target as Node)) setPresetOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [presetOpen]);

  useEffect(() => {
    if (!langOpen) return;
    const handler = (e: MouseEvent) => {
      if (langRef.current && !langRef.current.contains(e.target as Node)) setLangOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [langOpen]);

  async function handleApply(id: string): Promise<void> {
    const res = await tikke?.presets?.apply(id);
    if (res?.ok) { setPresetOpen(false); setPresetMsg(t("적용됨")); (presetMsgTimer.current && clearTimeout(presetMsgTimer.current), presetMsgTimer.current = setTimeout(() => setPresetMsg(""), 1500)); onPresetApplied?.(); }
    else setPresetMsg(res?.error ?? "오류");
  }

  async function handleSave(): Promise<void> {
    if (!newName.trim()) return;
    const res = await tikke?.presets?.save(newName.trim());
    if (res?.ok) { setNewName(""); await loadPresets(); setPresetMsg(t("저장됨")); (presetMsgTimer.current && clearTimeout(presetMsgTimer.current), presetMsgTimer.current = setTimeout(() => setPresetMsg(""), 1500)); }
    else setPresetMsg(res?.error ?? "오류");
  }

  async function handleDelete(id: string, e: React.MouseEvent): Promise<void> {
    e.stopPropagation();
    await tikke?.presets?.delete(id);
    await loadPresets();
  }

  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    void tikke?.app?.getVersion().then((v) => setVersion(v));
  }, []);

  return (
    <div
      className="drag-region"
      style={{
        height: 38,
        background: "var(--surface)",
        borderBottom: "1px solid var(--border)",
        display: "flex",
        alignItems: "center",
        paddingLeft: 0,
        paddingRight: 12,
        gap: 0,
        flexShrink: 0,
      }}
    >
      {/* Sidebar-width spacer so status bar aligns with content */}
      <div style={{ width: 200, display: "flex", alignItems: "center", paddingLeft: 16 }}>
        <span
          style={{
            fontSize: 13,
            fontWeight: 700,
            color: "var(--text-dim)",
            letterSpacing: 0.2,
            fontFamily: "var(--f-mono)",
          }}
        >
          {version ? `v${version}` : ""}
        </span>
      </div>

      {/* 언어 선택 — 앱 전체 표시 언어. 상단에 두라는 K 요청. */}
      <div ref={langRef} className="no-drag" style={{ position: "relative", marginLeft: 8 }}>
        <button
          onClick={() => setLangOpen((v) => !v)}
          title={t("앱 언어를 바꿉니다")}
          style={{
            display: "flex", alignItems: "center", gap: 5,
            padding: "3px 9px", borderRadius: 5, border: "1px solid var(--border)",
            background: langOpen ? "rgba(0,229,255,0.08)" : "rgba(255,255,255,0.03)",
            color: "var(--text-muted)", cursor: "pointer", fontSize: 11, fontWeight: 600,
          }}
        >
          🌐 {LANGS.find((l) => l.id === lang)?.short ?? "KO"}
          <span style={{ fontSize: 9, opacity: 0.6 }}>{langOpen ? "▲" : "▼"}</span>
        </button>
        {langOpen && (
          <div style={{
            position: "absolute", top: "calc(100% + 4px)", left: 0, zIndex: 9999,
            background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8,
            padding: 6, minWidth: 130, boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
            display: "flex", flexDirection: "column", gap: 3,
          }}>
            {LANGS.map((l) => (
              <button
                key={l.id}
                onClick={() => { void pickLang(l.id); }}
                style={{
                  textAlign: "left", padding: "6px 9px", borderRadius: 5, cursor: "pointer", fontSize: 12,
                  border: "none",
                  background: l.id === lang ? "rgba(0,229,255,0.12)" : "transparent",
                  color: l.id === lang ? "var(--primary)" : "var(--text)",
                  fontWeight: l.id === lang ? 700 : 500,
                }}
              >
                {l.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {/* 프리셋 드롭다운 */}
      <div ref={presetRef} className="no-drag" style={{ position: "relative", marginLeft: 8 }}>
        <button
          onClick={() => setPresetOpen((v) => !v)}
          style={{
            display: "flex", alignItems: "center", gap: 5,
            padding: "3px 9px", borderRadius: 5, border: "1px solid var(--border)",
            background: presetOpen ? "rgba(0,229,255,0.08)" : "rgba(255,255,255,0.03)",
            color: presetMsg ? "#34D399" : "var(--text-muted)", cursor: "pointer", fontSize: 11, fontWeight: 600,
          }}
        >
          {presetMsg || ("🎛 " + t("프리셋"))} <span style={{ fontSize: 9, opacity: 0.6 }}>{presetOpen ? "▲" : "▼"}</span>
        </button>
        {presetOpen && (
          <div style={{
            position: "absolute", top: "calc(100% + 4px)", left: 0, zIndex: 9999,
            background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 8,
            padding: 8, minWidth: 200, boxShadow: "0 8px 24px rgba(0,0,0,0.4)",
            display: "flex", flexDirection: "column", gap: 4,
          }}>
            {presets.length === 0 && (
              <div style={{ fontSize: 11, color: "var(--text-dim)", padding: "4px 6px" }}>{t("저장된 프리셋 없음")}</div>
            )}
            {presets.map((p) => (
              <div key={p.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <button
                  onClick={() => void handleApply(p.id)}
                  style={{
                    flex: 1, textAlign: "left", padding: "5px 8px", borderRadius: 5, border: "none",
                    background: "rgba(255,255,255,0.03)", color: "var(--text)", cursor: "pointer", fontSize: 12,
                  }}
                  onMouseEnter={(e) => { e.currentTarget.style.background = "rgba(0,229,255,0.08)"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.background = "rgba(255,255,255,0.03)"; }}
                >
                  {p.name}
                </button>
                <button
                  onClick={(e) => void handleDelete(p.id, e)}
                  style={{ padding: "2px 6px", border: "none", background: "transparent", color: "var(--text-dim)", cursor: "pointer", fontSize: 12, borderRadius: 4 }}
                  onMouseEnter={(e) => { e.currentTarget.style.color = "#FF2D87"; }}
                  onMouseLeave={(e) => { e.currentTarget.style.color = "var(--text-dim)"; }}
                  title={t("삭제")}
                >✕</button>
              </div>
            ))}
            <div style={{ borderTop: "1px solid var(--border)", marginTop: 4, paddingTop: 6, display: "flex", gap: 4 }}>
              <input
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter") void handleSave(); }}
                placeholder={t("새 프리셋 이름...")}
                style={{ flex: 1, fontSize: 11, padding: "4px 7px", background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 5, color: "var(--text)", outline: "none" }}
              />
              <button
                onClick={() => void handleSave()}
                disabled={!newName.trim()}
                style={{ padding: "4px 9px", fontSize: 11, fontWeight: 700, borderRadius: 5, border: "1px solid rgba(0,229,255,0.3)", background: "rgba(0,229,255,0.1)", color: "var(--primary)", cursor: newName.trim() ? "pointer" : "not-allowed" }}
              >{t("저장")}</button>
            </div>
          </div>
        )}
      </div>

      <div style={{ flex: 1 }} />

      {/* Status indicator */}
      <div
        className="no-drag"
        style={{ display: "flex", alignItems: "center", gap: 6, marginRight: 12 }}
      >
        <span
          className={isConnected ? "pulse-connected" : undefined}
          style={{
            width: 7,
            height: 7,
            borderRadius: "50%",
            background: color,
            display: "inline-block",
            flexShrink: 0,
            boxShadow: isConnected ? `0 0 8px ${color}` : "none",
            transition: "background 0.3s, box-shadow 0.3s",
          }}
        />
        <span style={{ color: "var(--text-muted)", fontSize: 12, whiteSpace: "nowrap" }}>
          {t(STATUS_KEY[status])}
        </span>
      </div>

      {/* User */}
      {username && (
        <div
          className="no-drag"
          style={{
            display: "flex",
            alignItems: "center",
            gap: 6,
            paddingLeft: 12,
            borderLeft: "1px solid var(--border)",
            height: 18,
          }}
        >
          <span
            style={{
              width: 20,
              height: 20,
              borderRadius: "50%",
              background: "linear-gradient(135deg, #00E5FF 0%, #7C3AED 50%, #FF2D87 100%)",
              display: "flex",
              alignItems: "center",
              justifyContent: "center",
              fontSize: 10,
              fontWeight: 800,
              color: "#fff",
              flexShrink: 0,
              boxShadow: "0 0 8px rgba(0,229,255,0.3)",
            }}
          >
            {(username[0] ?? "?").toUpperCase()}
          </span>
          <span style={{ fontSize: 12, color: "var(--text-muted)", maxWidth: 120, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
            {username}
          </span>
        </div>
      )}

      {onSignOut && (
        <button
          className="no-drag btn btn-ghost"
          onClick={onSignOut}
          style={{
            padding: "3px 10px",
            fontSize: 11,
            marginLeft: 8,
            borderRadius: 4,
          }}
        >
          로그아웃
        </button>
      )}

      <WindowControls />
    </div>
  );
}

function WindowControls(): React.ReactElement {
  const tikke = (window as unknown as { tikke?: { window?: { minimize: () => void; maximize: () => void; close: () => void } } }).tikke;
  const [hovered, setHovered] = React.useState<string | null>(null);

  const controls = [
    { action: "minimize" as const, color: "#FFBD2E", hover: "#FFD060" },
    { action: "maximize" as const, color: "#28C840", hover: "#3EDB57" },
    { action: "close" as const, color: "#FF5F57", hover: "#FF7B75" },
  ];

  return (
    <div
      className="no-drag"
      style={{ display: "flex", gap: 7, marginLeft: 14 }}
    >
      {controls.map(({ action, color, hover }) => (
        <button
          key={action}
          onClick={() => tikke?.window?.[action]()}
          onMouseEnter={() => setHovered(action)}
          onMouseLeave={() => setHovered(null)}
          aria-label={action}
          style={{
            width: 12,
            height: 12,
            borderRadius: "50%",
            border: "none",
            cursor: "pointer",
            background: hovered === action ? hover : color,
            transition: "background var(--transition), transform var(--transition)",
            transform: hovered === action ? "scale(1.15)" : "scale(1)",
            boxShadow: hovered === action ? `0 0 6px ${color}88` : "none",
          }}
        />
      ))}
    </div>
  );
}
