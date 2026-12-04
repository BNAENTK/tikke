// 차단 관리 — 개발 빌드에서만 뜨는 화면. 워커 /blocked 를 IPC 로 부른다.
// 이메일뿐 아니라 틱톡 아이디·IP 도 여기서 실시간으로 넣고 뺀다(배포 불필요).
import React, { useCallback, useState } from "react";
import { t, useLang } from "../i18n";

type Kind = "email" | "tiktokId" | "ip";
type Lists = { emails: string[]; tiktokIds: string[]; ips: string[] };
type LogRow = { email: string | null; tiktok_id: string | null; ip: string | null; country: string | null; platform: string | null; created_at: string };

type BlockedIpc = {
  blocked: (req: { secret: string; action: "list" | "add" | "remove"; kind?: Kind; value?: string })
    => Promise<{ emails?: string[]; tiktokIds?: string[]; ips?: string[]; error?: string }>;
  lookup?: (req: { secret: string; kind: Kind; value: string })
    => Promise<{ rows?: LogRow[]; error?: string }>;
};
type TikkeWindow = { tikke?: { admin?: BlockedIpc } };

const KINDS: { k: Kind; label: string; ph: string; hint: string }[] = [
  { k: "email",    label: "이메일",     ph: "someone@example.com", hint: "새 계정을 만들면 다시 들어온다 — 아래 둘과 같이 쓰는 게 좋다." },
  { k: "tiktokId", label: "틱톡 아이디", ph: "someone (@ 없이)",     hint: "가장 확실하다. 방송인은 팔로워 때문에 틱톡 계정을 못 버린다." },
  { k: "ip",       label: "IP",        ph: "1.2.3.4",             hint: "보조 수단. 가정용은 유동이라 며칠이면 풀리고, 모바일은 여러 명이 한 주소를 쓴다." },
];

export default function AdminBlocked(): React.JSX.Element {
  useLang();
  // 관리자 키는 이 화면이 떠 있는 동안만 들고 있는다. 저장하면 클라우드 동기화를 타고 나간다.
  const [secret, setSecret] = useState("");
  const [kind, setKind] = useState<Kind>("email");
  const [lists, setLists] = useState<Lists | null>(null);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [msg, setMsg] = useState("");
  // 접속 기록 역추적
  const [lookupInput, setLookupInput] = useState("");
  const [rows, setRows] = useState<LogRow[] | null>(null);

  const call = useCallback(async (action: "list" | "add" | "remove", k?: Kind, value?: string): Promise<boolean> => {
    const api = (window as unknown as TikkeWindow).tikke?.admin;
    if (!api) { setErr(t("이 빌드에서는 쓸 수 없습니다.")); return false; }
    if (!secret.trim()) { setErr(t("관리자 키를 먼저 입력하세요.")); return false; }
    setBusy(true); setErr(""); setMsg("");
    try {
      const r = await api.blocked({ secret: secret.trim(), action, kind: k, value });
      if (r.error) { setErr(r.error); return false; }
      setLists({ emails: r.emails ?? [], tiktokIds: r.tiktokIds ?? [], ips: r.ips ?? [] });
      return true;
    } finally { setBusy(false); }
  }, [secret]);

  const current = (): string[] => {
    if (!lists) return [];
    return kind === "email" ? lists.emails : kind === "tiktokId" ? lists.tiktokIds : lists.ips;
  };

  function normalize(v: string): string {
    const s = v.trim();
    if (kind === "email") return s.toLowerCase();
    if (kind === "tiktokId") return s.replace(/^@/, "").toLowerCase();
    return s;
  }

  async function add(): Promise<void> {
    const value = normalize(input);
    if (!value) return;
    if (current().includes(value)) { setErr(t("이미 차단돼 있습니다.")); return; }
    if (await call("add", kind, value)) { setInput(""); setMsg(`${value} ${t("차단했습니다.")}`); }
  }

  async function remove(value: string): Promise<void> {
    if (await call("remove", kind, value)) setMsg(`${value} ${t("차단을 풀었습니다.")}`);
  }

  // 접속 기록에서 찾기 — 이메일로 그 사람 IP 를, IP 로 그 주소를 쓴 계정을 본다.
  async function runLookup(lk: Kind): Promise<void> {
    const api = (window as unknown as TikkeWindow).tikke?.admin;
    if (!api?.lookup) { setErr(t("이 빌드에서는 쓸 수 없습니다.")); return; }
    if (!secret.trim()) { setErr(t("관리자 키를 먼저 입력하세요.")); return; }
    const value = lookupInput.trim();
    if (!value) return;
    setBusy(true); setErr(""); setMsg(""); setRows(null);
    try {
      const r = await api.lookup({ secret: secret.trim(), kind: lk, value });
      if (r.error) { setErr(r.error); return; }
      setRows(r.rows ?? []);
    } finally { setBusy(false); }
  }

  const box: React.CSSProperties = {
    padding: "10px 12px", background: "var(--surface-2)",
    border: "1px solid var(--border)", borderRadius: 8, fontSize: 12, lineHeight: 1.6,
  };
  const btn: React.CSSProperties = {
    padding: "8px 14px", background: "var(--surface-2)", color: "var(--text)",
    border: "1px solid var(--border)", borderRadius: 6, fontSize: 13, cursor: "pointer",
  };
  const meta = KINDS.find((x) => x.k === kind)!;

  return (
    // 앱 셸의 <main> 이 overflow:hidden 이라 페이지가 자기 스크롤 컨테이너를 직접 가져야 한다.
    // 없으면 창보다 긴 내용이 아래에서 잘리고 휠도 안 먹는다(SongRequest 와 같은 처방).
    <div style={{ overflowY: "auto", flex: 1, minWidth: 0, minHeight: 0 }}>
    <div style={{ padding: 24, maxWidth: 760, display: "flex", flexDirection: "column", gap: 16 }}>
      <div>
        <h1 style={{ fontSize: 20, fontWeight: 700, color: "var(--text)", margin: 0 }}>{t("차단 관리")}</h1>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 6 }}>
          {t("차단하면 로그인이 필요한 모든 기능에서 거부됩니다. 즉시 적용되고 배포는 필요 없습니다.")}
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
          <button onClick={() => void call("list")} disabled={busy || !secret.trim()} style={btn}>
            {t("목록 불러오기")}
          </button>
        </div>
      </label>

      {/* 차단 종류 — 이메일 / 틱톡 아이디 / IP */}
      <div style={{ display: "flex", gap: 6 }}>
        {KINDS.map((x) => {
          const on = kind === x.k;
          const count = lists ? (x.k === "email" ? lists.emails.length : x.k === "tiktokId" ? lists.tiktokIds.length : lists.ips.length) : null;
          return (
            <button key={x.k} onClick={() => { setKind(x.k); setInput(""); setErr(""); setMsg(""); }}
              style={{ ...btn, flex: 1, background: on ? "#FF0050" : "var(--surface-2)", color: on ? "#fff" : "var(--text)", border: on ? "none" : "1px solid var(--border)", fontWeight: on ? 700 : 400 }}>
              {t(x.label)}{count === null ? "" : ` (${count})`}
            </button>
          );
        })}
      </div>
      <div style={{ ...box, color: "var(--text-muted)" }}>{t(meta.hint)}</div>

      <label style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>{t("차단할 값")}</span>
        <div style={{ display: "flex", gap: 8 }}>
          <input value={input} onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void add(); }}
            placeholder={meta.ph} disabled={busy}
            style={{ flex: 1, padding: "8px 10px", background: "var(--surface-2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 13 }} />
          <button onClick={() => void add()} disabled={busy || !input.trim()}
            style={{ ...btn, background: "#FF0050", color: "#fff", border: "none", fontWeight: 600 }}>
            {t("차단")}
          </button>
        </div>
      </label>

      {err && <div style={{ ...box, borderColor: "rgba(239,68,68,0.4)", color: "#FCA5A5" }}>{err}</div>}
      {msg && <div style={{ ...box, borderColor: "rgba(74,222,128,0.4)", color: "#86EFAC" }}>{msg}</div>}

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <span style={{ fontSize: 12, color: "var(--text-muted)" }}>
          {t("차단 목록")} — {t(meta.label)}{lists ? ` (${current().length})` : ""}
        </span>
        {lists === null ? (
          <div style={box}>{t("관리자 키를 넣고 목록을 불러오세요.")}</div>
        ) : current().length === 0 ? (
          <div style={box}>{t("비어 있습니다.")}</div>
        ) : (
          current().map((v) => (
            <div key={v} style={{ ...box, display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
              <span style={{ fontFamily: "monospace", fontSize: 13, color: "var(--text)" }}>{v}</span>
              <button onClick={() => void remove(v)} disabled={busy} style={{ ...btn, padding: "5px 12px", fontSize: 12 }}>
                {t("해제")}
              </button>
            </div>
          ))
        )}
      </div>

      {/* 접속 기록 역추적 — 차단할 대상의 IP 를 여기서 바로 찾는다(예전엔 디스코드를 뒤져야 했다). */}
      <div style={{ height: 1, background: "var(--border)", margin: "4px 0" }} />
      <div>
        <span style={{ fontSize: 13, fontWeight: 700, color: "var(--text)" }}>{t("접속 기록 찾기")}</span>
        <p style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>
          {t("이메일로 그 사람이 쓴 IP를, IP로 그 주소를 쓴 계정을 봅니다. 최근 100건.")}
        </p>
      </div>
      <div style={{ display: "flex", gap: 8 }}>
        <input value={lookupInput} onChange={(e) => setLookupInput(e.target.value)}
          placeholder={t("이메일 / 틱톡 아이디 / IP")} disabled={busy}
          style={{ flex: 1, padding: "8px 10px", background: "var(--surface-2)", color: "var(--text)", border: "1px solid var(--border)", borderRadius: 6, fontSize: 13 }} />
        {KINDS.map((x) => (
          <button key={x.k} onClick={() => void runLookup(x.k)} disabled={busy || !lookupInput.trim()} style={{ ...btn, padding: "8px 10px", fontSize: 12 }}>
            {t(x.label)}
          </button>
        ))}
      </div>
      {rows !== null && (
        rows.length === 0 ? (
          <div style={box}>{t("기록이 없습니다. (기록은 이 기능이 배포된 뒤의 접속부터 쌓입니다)")}</div>
        ) : (
          <div style={{ ...box, padding: 0, overflow: "hidden" }}>
            {rows.map((r, i) => (
              <div key={i} style={{ display: "flex", gap: 10, padding: "8px 12px", borderTop: i ? "1px solid var(--border)" : "none", fontFamily: "monospace", fontSize: 12, alignItems: "center" }}>
                <span style={{ color: "var(--text-muted)", minWidth: 118 }}>{new Date(r.created_at).toLocaleString("ko-KR")}</span>
                <span style={{ flex: 1, color: "var(--text)" }}>{r.email ?? "-"}</span>
                <span style={{ minWidth: 90, color: "var(--text-muted)" }}>{r.tiktok_id ?? "-"}</span>
                <span style={{ minWidth: 130, color: "var(--text)" }}>{r.ip ?? "-"}{r.country ? ` (${r.country})` : ""}</span>
                <button onClick={() => { if (r.ip) { setKind("ip"); setInput(r.ip); } }} disabled={!r.ip} style={{ ...btn, padding: "3px 8px", fontSize: 11 }}>
                  {t("IP 넣기")}
                </button>
              </div>
            ))}
          </div>
        )
      )}

      <div style={{ ...box, color: "var(--text-muted)" }}>
        {t("코드에 박아둔 차단 목록은 여기 안 보입니다 — 그건 배포로만 바뀝니다.")}
      </div>
    </div>
    </div>
  );
}
