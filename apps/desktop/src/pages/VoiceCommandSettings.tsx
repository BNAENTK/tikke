// 음성 명령 설정 — Web Speech API SpeechRecognition. 트리거 워드 → 액션 실행
import React, { useEffect, useRef, useState } from "react";

interface SpeechRecognitionInstance {
  continuous: boolean;
  interimResults: boolean;
  lang: string;
  start: () => void;
  stop: () => void;
  onresult: ((e: { results: ArrayLike<{ 0: { transcript: string }; isFinal: boolean }>; resultIndex: number }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
}

type TikkeWindow = {
  tikke?: {
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    cloudOverlay?: { broadcast: (msg: unknown) => Promise<void> };
    cohost?: { test: () => Promise<{ ok: boolean; output?: string; error?: string }> };
  };
};

interface Command {
  id: string;
  trigger: string;
  action: string;
  payload?: string;
}

const DEFAULT_COMMANDS: Command[] = [
  { id: "c1", trigger: "룰렛", action: "broadcast", payload: '{"type":"roulette","action":"spin"}' },
  { id: "c2", trigger: "감사", action: "broadcast", payload: '{"type":"chat","payload":{"user":{"nickname":"AI"},"message":"감사합니다!"}}' },
  { id: "c3", trigger: "코호스트", action: "cohost-test" },
  { id: "c4", trigger: "리셋", action: "broadcast", payload: '{"type":"reset"}' },
];

export function VoiceCommandSettings(): React.ReactElement {
  const [enabled, setEnabled] = useState(false);
  const [wakeWord, setWakeWord] = useState("티케");
  const [commands, setCommands] = useState<Command[]>(DEFAULT_COMMANDS);
  const [listening, setListening] = useState(false);
  const [lastHeard, setLastHeard] = useState<string>("");
  const [lastTriggered, setLastTriggered] = useState<{ cmd: string; at: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const recogRef = useRef<SpeechRecognitionInstance | null>(null);
  const lastTriggerAt = useRef<Record<string, number>>({});

  const settings = (window as unknown as TikkeWindow).tikke?.settings;

  // 설정 로드
  useEffect(() => {
    if (!settings) return;
    void (async () => {
      const v = await Promise.all([
        settings.get("voiceCommandEnabled"),
        settings.get("voiceCommandWakeWord"),
        settings.get("voiceCommandList"),
      ]);
      setEnabled(!!v[0]);
      if (v[1]) setWakeWord(String(v[1]));
      if (v[2]) {
        try { setCommands(JSON.parse(String(v[2])) as Command[]); } catch {}
      }
    })();
  }, [settings]);

  function saveCommands(cmds: Command[]): void {
    setCommands(cmds);
    void settings?.set("voiceCommandList", JSON.stringify(cmds));
  }

  async function executeCommand(cmd: Command): Promise<void> {
    const now = Date.now();
    const lastAt = lastTriggerAt.current[cmd.id] ?? 0;
    if (now - lastAt < 3000) return; // 3초 쿨다운
    lastTriggerAt.current[cmd.id] = now;

    setLastTriggered({ cmd: cmd.trigger, at: now });
    setTimeout(() => setLastTriggered((c) => (c?.at === now ? null : c)), 3000);

    const tikke = (window as unknown as TikkeWindow).tikke;
    try {
      if (cmd.action === "broadcast" && cmd.payload) {
        const msg = JSON.parse(cmd.payload);
        await tikke?.cloudOverlay?.broadcast(msg);
      } else if (cmd.action === "cohost-test") {
        await tikke?.cohost?.test();
      }
    } catch (e) {
      console.warn("[voice-cmd] exec error:", e);
    }
  }

  function handleTranscript(text: string): void {
    const lower = text.toLowerCase().trim();
    if (!lower) return;
    setLastHeard(text);

    const wake = wakeWord.trim().toLowerCase();
    // wake word 포함 시만 활성
    if (wake && !lower.includes(wake)) return;

    // 명령 매칭
    const afterWake = wake ? lower.split(wake).slice(1).join(wake) : lower;
    for (const cmd of commands) {
      const trig = cmd.trigger.trim().toLowerCase();
      if (trig && afterWake.includes(trig)) {
        void executeCommand(cmd);
        return; // 한 번에 하나만
      }
    }
  }

  // 인식 시작/중지
  useEffect(() => {
    if (!enabled) {
      try { recogRef.current?.stop(); } catch {}
      recogRef.current = null;
      setListening(false);
      return;
    }

    const SR = (window as unknown as { SpeechRecognition?: new () => SpeechRecognitionInstance; webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).SpeechRecognition
            ?? (window as unknown as { webkitSpeechRecognition?: new () => SpeechRecognitionInstance }).webkitSpeechRecognition;
    if (!SR) {
      setErr("Web Speech API 미지원 — Chrome/Edge 기반 Electron 필요");
      setEnabled(false);
      void settings?.set("voiceCommandEnabled", false);
      return;
    }

    const r = new SR();
    r.continuous = true;
    r.interimResults = false;
    r.lang = "ko-KR";
    r.onresult = (e) => {
      for (let i = e.resultIndex; i < e.results.length; i++) {
        const res = e.results[i];
        if (res.isFinal) {
          handleTranscript(res[0].transcript);
        }
      }
    };
    r.onerror = (e) => {
      console.warn("[voice-cmd] error:", e.error);
      if (e.error === "not-allowed" || e.error === "audio-capture") {
        setErr("마이크 권한 거부됨 / 마이크 없음");
        setEnabled(false);
      }
    };
    r.onend = () => {
      // continuous 모드라도 자동 종료될 때 재시작
      if (enabled) {
        try { r.start(); } catch {}
      } else {
        setListening(false);
      }
    };
    try {
      r.start();
      recogRef.current = r;
      setListening(true);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }

    return () => {
      try { r.stop(); } catch {}
      recogRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, wakeWord, JSON.stringify(commands)]);

  const inputStyle: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6,
    padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none",
  };

  return (
    <div style={{ padding: 24, color: "var(--text)", maxWidth: 880, margin: "0 auto", height: "100%", overflowY: "auto" }}>
      <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>🎙️ 음성 명령</h2>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 20 }}>
        본인 목소리로 트리거 워드 + 명령어 말하면 자동 실행. 카메라 앞/손 더러움/게임 중에 키보드 못 만질 때 유용. Web Speech API (무료, 클라우드 STT).
      </p>

      {/* 마스터 + 상태 */}
      <div style={{
        display: "flex", alignItems: "center", gap: 12, padding: 16, marginBottom: 18,
        background: enabled ? "rgba(0,242,234,0.06)" : "var(--surface)",
        border: `1px solid ${enabled ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
        borderRadius: 10,
      }}>
        <label style={{ display: "flex", alignItems: "center", gap: 10, cursor: "pointer" }}>
          <input type="checkbox" checked={enabled}
            onChange={(e) => { setEnabled(e.target.checked); void settings?.set("voiceCommandEnabled", e.target.checked); }}
            style={{ width: 18, height: 18, cursor: "pointer" }} />
          <span style={{ fontSize: 15, fontWeight: 700 }}>
            {enabled ? (listening ? "🎤 듣는 중" : "활성 (대기)") : "비활성"}
          </span>
        </label>
        {listening && (
          <span style={{ width: 8, height: 8, borderRadius: 4, background: "#34D399", boxShadow: "0 0 8px #34D399", animation: "pulse 1.5s infinite" }} />
        )}
        <div style={{ flex: 1 }} />
        {lastTriggered && (
          <span style={{ fontSize: 12, color: "#FF0050", fontWeight: 700 }}>
            ⚡ 실행: {lastTriggered.cmd}
          </span>
        )}
      </div>

      {err && (
        <div style={{ padding: "8px 14px", marginBottom: 12, background: "rgba(255,0,80,0.1)", border: "1px solid rgba(255,0,80,0.3)", borderRadius: 6, fontSize: 12, color: "#FF0050" }}>
          ⚠ {err}
        </div>
      )}

      {/* 트리거 워드 */}
      <section style={{ marginBottom: 18 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: "block", marginBottom: 6 }}>
          웨이크 워드 <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 400 }}>(이 단어 포함된 음성만 처리)</span>
        </label>
        <input type="text" value={wakeWord}
          onChange={(e) => { setWakeWord(e.target.value); void settings?.set("voiceCommandWakeWord", e.target.value); }}
          placeholder="예: 티케, AI" style={{ ...inputStyle, width: 200 }} />
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
          예: "<strong>티케 룰렛</strong>" → 룰렛 실행. 본인 라이브 음성과 명령 구분 위해 필수.
        </div>
      </section>

      {/* 마지막 인식 */}
      {lastHeard && (
        <div style={{ padding: 10, marginBottom: 12, background: "var(--surface-2)", borderRadius: 8, fontSize: 12, color: "var(--text-muted)" }}>
          최근 인식: <span style={{ color: "var(--text)", fontWeight: 600 }}>"{lastHeard}"</span>
        </div>
      )}

      {/* 명령 목록 */}
      <section>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <label style={{ fontSize: 13, fontWeight: 700 }}>명령 매핑</label>
          <button onClick={() => {
            const newCmd: Command = { id: `c${Date.now()}`, trigger: "", action: "broadcast", payload: '{"type":"reset"}' };
            saveCommands([...commands, newCmd]);
          }} style={{ padding: "4px 10px", fontSize: 11, borderRadius: 5, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}>
            + 추가
          </button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {commands.map((cmd) => (
            <div key={cmd.id} style={{ display: "grid", gridTemplateColumns: "1fr 1fr 2fr auto", gap: 6, alignItems: "center", padding: 8, background: "var(--surface)", borderRadius: 6, border: "1px solid var(--border)" }}>
              <input type="text" value={cmd.trigger} placeholder="트리거"
                onChange={(e) => saveCommands(commands.map((c) => c.id === cmd.id ? { ...c, trigger: e.target.value } : c))}
                style={inputStyle} />
              <select value={cmd.action}
                onChange={(e) => saveCommands(commands.map((c) => c.id === cmd.id ? { ...c, action: e.target.value } : c))}
                style={inputStyle}>
                <option value="broadcast">cloudOverlay broadcast</option>
                <option value="cohost-test">코호스트 응답</option>
              </select>
              <input type="text" value={cmd.payload ?? ""} placeholder="JSON payload (broadcast 전용)"
                onChange={(e) => saveCommands(commands.map((c) => c.id === cmd.id ? { ...c, payload: e.target.value } : c))}
                style={{ ...inputStyle, fontFamily: "monospace" }} disabled={cmd.action !== "broadcast"} />
              <button onClick={() => saveCommands(commands.filter((c) => c.id !== cmd.id))}
                style={{ padding: "4px 8px", fontSize: 11, borderRadius: 4, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer" }}>
                ✕
              </button>
            </div>
          ))}
        </div>
      </section>

      <div style={{ marginTop: 20, padding: 12, background: "var(--surface-2)", borderRadius: 8, fontSize: 11, color: "var(--text-muted)" }}>
        ℹ️ 사용 팁: 트리거당 3초 쿨다운. 같은 명령 도배 방지. 마이크 권한 첫 활성 시 OS 권한 팝업 → 허용 필요. 인터넷 필요 (Chrome 클라우드 STT).
      </div>
    </div>
  );
}
