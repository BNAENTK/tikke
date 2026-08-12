// 차단 계정 관리 — 개발 빌드에서만 뜨는 화면. 워커 /blocked 를 IPC 로 부른다.
import React, { useCallback, useState } from "react";
import { t, useLang } from "../i18n";

type BlockedIpc = {
  blocked: (req: { secret: string; action: "list" | "add" | "remove"; email?: string })
    => Promise<{ emails?: string[]; error?: string }>;
};
type TikkeWindow = { tikke?: { admin?: BlockedIpc } };

export default function AdminBlocked(): React.JSX.Element {
  useLang();
  // 관리자 키는 이 화면이 떠 있는 동안만 들고 있는다. 저장하면 클라우드 동기화를 타고 나간다.
  const [secret, setSecret] = useState("");
  const [emails, setEmails] = useState<string[] | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");

  const call = useCallback(async (action: "list" | "add" | "remove", email?: string): Promise<boolean> => {
    const api = (window as unknown as TikkeWindow).tikke?.admin;
    if (!api) { setErr(t("이 빌드에서는 쓸 수 없습니다.")); return false; }
    if (!secret.trim()) { setErr(t("관리자 키를 먼저 입력하세요.")); return false; }
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await api.blocked({ secret: secret.trim(), action, email });
      if (r.error) { setErr(r.error); return false; }
      setEmails(r.emails ?? []);
      return true;
    } finally { setBusy(false); }
  }, [secret]);

  async function add(): Promise<void> {
    const email = input.trim().toLowerCase();
    if (!email) return;
    if (emails?.includes(email)) { setErr(t("이미 차단된 계정입니다.")); return; }
    if (await call("add", email)) { setInput(""); setMsg(`${email} ${t("차단했습니다.")}`); }
  }

  async function remove(email: string): Promise<void> {
    if (await call("remove", email)) setMsg(`${email} ${t("차단을 풀었습니다.")}`);
  }

  const box: React.CSSProperties = {
    padding: "10px 12px", background: "var(--surface-2)",
    border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, lineHeight: 1.6,
  };

  return (
    <div style={{ padding: 24, maxWidth: 720, display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text)", margin: 0 }}>{t("차단 계정")}</h1>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>
          {t("차단하면 그 계정은 로그인이 필요한 모든 기능에서 거부됩니다. 즉시 적용되고 배포는 필요 없습니다.")}
        </p>
      </div>

      <div style={{ ...box, borderColor: "rgba(251,191,36,0.35)", background: "rgba(251,191,36,0.06)" }}>
        {t("관리자 키는 저장하지 않습니다. 화면을 벗어나면 다시 입력해야 합니다.")}
      </div>

      <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t("관리자 키")}</span>
        <div style={{ display: "flex", gap: 8 }}>
          <input type="password" value={secret} onChange={(e) => setSecret(e.target.value)}
            placeholder={t("어드민 로그인 비밀번호와 같은 값")}
            style={{ flex: 1, padding: "8px 10px", background: "var(--surface-2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 13 }} />
          <button onClick={() => void call("list")} disabled={busy || !secret.trim()}
            style={{ padding: "8px 14px", background: "var(--surface-2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 13, cursor: "pointer" }}>
            {t("목록 불러오기")}
          </button>
        </div>
      </label>

      <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t("차단할 이메일")}</span>
        <div style={{ display: "flex", gap: 8 }}>
          <input type="email" value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void add(); }}
            placeholder="someone@example.com" disabled={busy}
            style={{ flex: 1, padding: "8px 10px", background: "var(--surface-2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 13 }} />
          <button onClick={() => void add()} disabled={busy || !input.trim()}
            style={{ padding: "8px 14px", background: "#FF0050", color: "#fff", border: "none", borderRadius: 6, fontSize: 13, fontWeight: 600, cursor: "pointer" }}>
            {t("차단")}
          </button>
        </div>
      </label>

      {err && <div style={{ ...box, borderColor: "rgba(239,68,68,0.4)", color: "#FCA5A5" }}>{err}</div>}
      {msg && <div style={{ ...box, borderColor: "rgba(74,222,128,0.4)", color: "#86EFAC" }}>{msg}</div>}

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
          {t("차단된 계정")}{emails ? ` (${emails.length})` : ""}
        </span>
        {emails === null ? (
          <div style={box}>{t("관리자 키를 넣고 목록을 불러오세요.")}</div>
        ) : emails.length === 0 ? (
          <div style={box}>{t("차단된 계정이 없습니다.")}</div>
        ) : (
          emails.map((e) => (
            <div key={e} style={{ ...box, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontFamily: "monospace", fontSize: 13, color: "var(--text)" }}>{e}</span>
              <button onClick={() => void remove(e)} disabled={busy}
                style={{ padding: "5px 12px", background: "var(--surface)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 12, cursor: "pointer" }}>
                {t("해제")}
              </button>
            </div>
          ))
        )}
      </div>

      <div style={{ ...box, color: "var(--text-muted)" }}>
        {t("코드에 박아둔 차단 목록은 여기 안 보입니다 — 그건 배포로만 바뀝니다.")}
      </div>
    </div>
  );
}
