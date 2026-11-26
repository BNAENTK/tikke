// 외부 플랫폼 연동 카드 — 유튜브·치지직·투네이션·펀네이션(결제 위젯·라이브 채팅).
// 대시보드에는 방송 플랫폼(유튜브·치지직)만 짧게 띄운다(ExternalQuickConnect).
// main 쪽은 electron/services/external. 채팅·후원은 TikTok 이벤트와 같은 파이프라인(TTS·오버레이·사운드·룰)으로 들어간다.
import React, { useEffect, useState } from "react";

type ExtKey = "youtube" | "chzzk" | "toonation" | "funnation" | "funlive";
type Status = "idle" | "connecting" | "connected" | "disconnected" | "error";
interface ExtState {
  key: ExtKey; status: Status; error?: string; name: string | null;
  input: string; on: boolean; logs: string[];
}
type ExtApi = {
  states: () => Promise<unknown[]>;
  connect: (key: string, input: string) => Promise<{ ok: boolean; error?: string; state?: unknown }>;
  disconnect: (key: string) => Promise<{ ok: boolean; error?: string; state?: unknown }>;
  onState: (cb: (s: unknown) => void) => () => void;
};
type TikkeWindow = { tikke?: { ext?: ExtApi } };
const api = (): ExtApi | undefined => (window as unknown as TikkeWindow).tikke?.ext;

interface Meta {
  key: ExtKey; icon: string; title: string; desc: string; label: string;
  placeholder: string; secret?: boolean; hint: string;
}
const METAS: Meta[] = [
  {
    key: "youtube", icon: "▶️", title: "유튜브 라이브",
    desc: "라이브 채팅과 슈퍼챗·슈퍼스티커를 받습니다. 로그인·API 키가 필요 없습니다.",
    label: "채널 핸들 또는 방송 주소", placeholder: "@채널핸들 또는 https://youtube.com/watch?v=…",
    hint: "방송을 켜기 전에 연결해 두면 1분마다 확인해 방송이 시작되면 자동으로 붙습니다. 일부 공개 방송은 영상 주소를 넣으세요.",
  },
  {
    key: "chzzk", icon: "🟢", title: "치지직",
    desc: "치지직 채팅과 치즈 후원을 받습니다. 로그인·API 키가 필요 없습니다.",
    label: "채널 주소 또는 채널 ID", placeholder: "https://chzzk.naver.com/채널ID (32자리)",
    hint: "치지직 › 내 채널 주소를 붙여 넣으세요. 방송 전에 연결해 두면 15초마다 확인해 방송이 시작되면 자동으로 붙습니다.",
  },
  {
    key: "toonation", icon: "💰", title: "투네이션",
    desc: "투네이션 후원(금액·메시지)을 받습니다. 알림창을 앱 안에 숨겨 띄워 읽습니다(소리는 끔).",
    label: "알림창 주소", placeholder: "https://toon.at/widget/alertbox/…", secret: true,
    hint: "투네이션 › 통합 위젯 › 알림창 URL 을 복사하세요. 이 주소는 남이 알면 내 알림을 열 수 있어 화면에서 가리고, 클라우드 동기화에도 올리지 않습니다.",
  },
  {
    key: "funnation", icon: "💸", title: "펀네이션 (후원 위젯)",
    desc: "펀네이션 후원을 받습니다. 방송 화면의 펀네이션 알림 위젯과 함께 써도 서로 방해하지 않습니다.",
    label: "OBS 오버레이 주소", placeholder: "https://widget.funnation.co.kr/…/broadcast?sub=donation-alert", secret: true,
    hint: "펀네이션 › 방송 › 오버레이 주소를 통째로 붙여 넣으세요. 대시보드의 「테스트 전송」은 테스트라 들어오지 않습니다 — 소액 후원으로 확인하세요.",
  },
  {
    key: "funlive", icon: "💬", title: "펀네이션 라이브 (채팅)",
    desc: "펀네이션 방송국 라이브 채팅을 받습니다. 후원 위젯을 연결하지 않았으면 후원도 여기서 받습니다.",
    label: "방송국 핸들", placeholder: "핸들 또는 https://www.funnation.co.kr/store/핸들",
    hint: "방송 전에도 채팅방에 붙어 기다립니다. 성인 인증·비밀방은 채팅을 읽을 수 없습니다.",
  },
];

const STATUS_TEXT: Record<Status, string> = {
  idle: "꺼짐", connecting: "연결 중…", connected: "연결됨", disconnected: "끊김", error: "오류",
};
const STATUS_COLOR: Record<Status, string> = {
  idle: "var(--text-dim)", connecting: "#FBBF24", connected: "#34D399", disconnected: "var(--text-dim)", error: "var(--secondary)",
};

function PlatformCard({ meta, state }: { meta: Meta; state: ExtState | undefined }): React.ReactElement {
  const [input, setInput] = useState(state?.input ?? "");
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  // 저장된 값이 늦게 오면 채운다 — 사용자가 고치기 시작했으면 덮지 않는다.
  useEffect(() => { if (!touched && state?.input) setInput(state.input); }, [state?.input, touched]);

  const status: Status = state?.status ?? "idle";
  const live = status === "connected" || status === "connecting" || (state?.on ?? false);
  const shownError = err ?? (status === "error" || (state?.on && status !== "connected") ? state?.error : undefined);

  async function connect(): Promise<void> {
    setBusy(true); setErr(null);
    const r = await api()?.connect(meta.key, input).catch((e: unknown) => ({ ok: false, error: String(e) }));
    if (r && !r.ok) setErr(r.error ?? "연결하지 못했습니다.");
    setBusy(false);
  }
  async function disconnect(): Promise<void> {
    setBusy(true); setErr(null);
    await api()?.disconnect(meta.key).catch(() => { /* 상태 알림으로 갱신된다 */ });
    setBusy(false);
  }

  return (
    <div style={{
      background: "var(--surface-2)", border: "1px solid var(--border)",
      borderRadius: "var(--radius)", padding: "16px 18px",
    }}>
      <div style={{ display: "flex", alignItems: "flex-start", justifyContent: "space-between", gap: 12 }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: "var(--text)" }}>
            <span aria-hidden style={{ marginRight: 6 }}>{meta.icon}</span>{meta.title}
          </div>
          <div style={{ fontSize: 12, color: "var(--text-muted)", marginTop: 4 }}>{meta.desc}</div>
        </div>
        <span style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, fontWeight: 700, flexShrink: 0, color: STATUS_COLOR[status] }}>
          <span style={{ width: 8, height: 8, borderRadius: "50%", background: STATUS_COLOR[status] }} />
          {STATUS_TEXT[status]}
        </span>
      </div>

      <label style={{ display: "block", fontSize: 11, color: "var(--text-dim)", margin: "12px 0 4px", fontWeight: 600 }}>
        {meta.label}
      </label>
      <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
        <input
          className="input"
          type={meta.secret && !show ? "password" : "text"}
          value={input}
          placeholder={meta.placeholder}
          spellCheck={false}
          autoComplete="off"
          onChange={(e) => { setTouched(true); setInput(e.target.value); }}
          onKeyDown={(e) => { if (e.key === "Enter" && input.trim() && !busy) void connect(); }}
          style={{ flex: 1, minWidth: 0, fontSize: 12 }}
          aria-label={`${meta.title} ${meta.label}`}
        />
        {meta.secret && (
          <button
            type="button"
            onClick={() => setShow((v) => !v)}
            style={{ background: "none", border: "1px solid var(--border)", borderRadius: "var(--radius-sm)", color: "var(--text-muted)", cursor: "pointer", padding: "5px 8px", fontSize: 11, fontFamily: "var(--font)", flexShrink: 0 }}
          >{show ? "숨기기" : "보기"}</button>
        )}
        {live ? (
          <button className="btn" onClick={() => void disconnect()} disabled={busy} style={{ fontSize: 12, flexShrink: 0 }}>
            {busy ? "…" : "연결 해제"}
          </button>
        ) : (
          <button className="btn btn-primary" onClick={() => void connect()} disabled={busy || !input.trim()} style={{ fontSize: 12, flexShrink: 0 }}>
            {busy ? "연결 중…" : "연결"}
          </button>
        )}
      </div>
      {status === "connected" && state?.name && (
        <div style={{ fontSize: 11, color: "#34D399", marginTop: 6 }}>✓ {state.name}</div>
      )}
      {shownError && (
        <div style={{ fontSize: 11, color: "var(--secondary)", marginTop: 6, whiteSpace: "pre-wrap", wordBreak: "break-all" }}>{shownError}</div>
      )}
      <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 8, lineHeight: 1.5 }}>{meta.hint}</div>
      {state && state.logs.length > 0 && (
        <details style={{ marginTop: 8 }}>
          <summary style={{ fontSize: 11, color: "var(--text-muted)", cursor: "pointer" }}>연결 기록 ({state.logs.length})</summary>
          <pre style={{
            margin: "6px 0 0", maxHeight: 140, overflowY: "auto", fontSize: 10.5, lineHeight: 1.5,
            fontFamily: "monospace", background: "rgba(0,0,0,0.25)", border: "1px solid rgba(255,255,255,0.06)",
            borderRadius: 6, padding: "8px 10px", color: "var(--text-muted)", whiteSpace: "pre-wrap", wordBreak: "break-all",
          }}>{state.logs.slice().reverse().join("\n")}</pre>
        </details>
      )}
    </div>
  );
}

/** 연결 상태 목록 — 처음 한 번 읽고, 이후는 main 의 상태 알림으로 갱신한다. */
function useExtStates(): Partial<Record<ExtKey, ExtState>> {
  const [states, setStates] = useState<Partial<Record<ExtKey, ExtState>>>({});
  useEffect(() => {
    const ext = api();
    if (!ext) return;
    void ext.states().then((list) => {
      const map: Partial<Record<ExtKey, ExtState>> = {};
      for (const s of list as ExtState[]) map[s.key] = s;
      setStates(map);
    }).catch(() => { /* 연결 전 */ });
    return ext.onState((s) => {
      const st = s as ExtState;
      setStates((prev) => ({ ...prev, [st.key]: st }));
    });
  }, []);
  return states;
}

/** 대시보드용 — 유튜브·치지직만. 투네이션·펀네이션·코인 환산은 "유튜브·투네이션 연동" 메뉴(externalplatforms)에 있다. */
export function ExternalQuickConnect(): React.ReactElement {
  const states = useExtStates();
  const keys: ExtKey[] = ["youtube", "chzzk"];
  return (
    <div style={{ marginBottom: 20 }}>
      <div style={{ display: "flex", alignItems: "baseline", gap: 8, marginBottom: 8 }}>
        <h2 style={{ fontSize: 14, fontWeight: 700, margin: 0, color: "var(--text)" }}>📡 유튜브·치지직 함께 받기</h2>
        <span style={{ fontSize: 11, color: "var(--text-dim)" }}>
          채팅·후원이 TikTok 과 같은 TTS·오버레이·사운드로 들어갑니다. 투네이션·펀네이션과 코인 환산은 왼쪽 「유튜브·투네이션 연동」 메뉴에 있습니다.
        </span>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))", gap: 12 }}>
        {keys.map((k) => { const m = METAS.find((x) => x.key === k)!; return <PlatformCard key={k} meta={m} state={states[k]} />; })}
      </div>
    </div>
  );
}

export function ExternalPlatformsSection({ krwPerCoin, onKrwPerCoin }: {
  krwPerCoin: number;
  onKrwPerCoin: (v: number) => void;
}): React.ReactElement {
  const states = useExtStates();

  return (
    <div style={{
      background: "var(--surface-2)", border: "1px solid var(--border)",
      borderRadius: "var(--radius)", padding: "18px 20px", marginBottom: 20,
    }}>
      <div style={{ marginBottom: 14 }}>
        <h2 style={{ fontSize: 14, fontWeight: 700, margin: "0 0 4px", color: "var(--text)" }}>📡 다른 플랫폼 연동</h2>
        <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0 }}>
          유튜브·치지직·투네이션·펀네이션의 채팅과 후원을 TikTok 과 함께 받습니다. 채팅은 채팅으로, 후원은 선물로 들어가
          TTS·오버레이·사운드·룰이 그대로 동작합니다. 연결해 둔 채로 앱을 끄면 다음 실행 때 자동으로 다시 붙습니다.
        </p>
      </div>
      <div style={{ display: "grid", gridTemplateColumns: "repeat(auto-fit, minmax(340px, 1fr))", gap: 12 }}>
        {METAS.map((m) => <PlatformCard key={m.key} meta={m} state={states[m.key]} />)}
      </div>
      <div style={{
        display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12,
        marginTop: 14, paddingTop: 12, borderTop: "1px solid var(--border)",
      }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ fontSize: 13, color: "var(--text)" }}>후원 금액 → 코인 환산</div>
          <div style={{ fontSize: 11, color: "var(--text-dim)", marginTop: 2 }}>
            원화 후원을 코인 몇 개로 칠지 정합니다(선물 TTS 최소 코인·TOP GIFT·사운드 룰·신청곡 기준). 기본 7원 = 코인 1개. 0이면 코인 0.
          </div>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 6, flexShrink: 0 }}>
          <input
            className="input"
            type="number"
            min={0}
            max={10000}
            step={1}
            value={krwPerCoin}
            onChange={(e) => {
              const n = Math.max(0, Math.min(10000, Math.floor(Number(e.target.value) || 0)));
              onKrwPerCoin(n);
            }}
            style={{ width: 80, fontSize: 12, textAlign: "right" }}
            aria-label="코인 1개당 원화"
          />
          <span style={{ fontSize: 12, color: "var(--text-muted)" }}>원 = 코인 1개</span>
        </div>
      </div>
    </div>
  );
}
