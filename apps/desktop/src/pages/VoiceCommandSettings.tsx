// 음성 명령 설정 — Web Speech API SpeechRecognition. 트리거 워드 → 액션 실행
import React, { useEffect, useRef, useState } from "react";
import { t, useLang } from "../i18n";


type TikkeWindow = {
  tikke?: {
    settings?: {
      get: (key: string) => Promise<unknown>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    cloudOverlay?: { broadcast: (msg: unknown) => Promise<void> };
    cohost?: { test: () => Promise<{ ok: boolean; output?: string; error?: string }> };
    speech?: { transcribe: (buf: ArrayBuffer, lang: string) => Promise<{ text?: string; error?: string }> };
  };
};

interface Command {
  id: string;
  trigger: string;
  action: string;
  payload?: string;           // legacy raw JSON — 더 이상 UI에서 직접 편집 안 함
  broadcastType?: string;     // 드롭다운 선택 type
  broadcastAction?: string;   // 드롭다운 선택 action (type에 따라)
  broadcastParam?: string;    // 추가 파라미터 값
}

interface BroadcastTypeDef {
  label: string;
  actions: string[];
  actionLabels?: Record<string, string>;   // 값은 번역 키(한국어 원문) — 그리는 자리에서 t() 로 감싼다
  paramKey?: string;
  paramLabel?: string;
  paramPlaceholder?: string;
}

const BROADCAST_TYPES: Record<string, BroadcastTypeDef> = {
  roulette:     { label: "룰렛",          actions: ["spin"],                        actionLabels: { spin: "돌리기" } },
  reset:        { label: "전체 리셋",      actions: [] },
  raffle_spin:  { label: "래플 돌리기",    actions: [] },
  raffle_clear: { label: "래플 초기화",    actions: [] },
  raffle_add:   { label: "래플 항목 추가", actions: [], paramKey: "name",   paramLabel: "항목명",  paramPlaceholder: "예: 홍길동" },
  fireworks:    { label: "불꽃놀이",       actions: [] },
  emoji_rain:   { label: "이모지 비",      actions: [], paramKey: "emoji",  paramLabel: "이모지",  paramPlaceholder: "🎉" },
  marquee:      { label: "자막",           actions: [], paramKey: "text",   paramLabel: "텍스트",  paramPlaceholder: "안녕하세요!" },
  goal_set:     { label: "목표 설정",      actions: [], paramKey: "target", paramLabel: "목표값",  paramPlaceholder: "1000" },
  goal_add:     { label: "목표 +추가",     actions: [], paramKey: "amount", paramLabel: "다이아",  paramPlaceholder: "100" },
  goal_reset:   { label: "목표 리셋",      actions: [] },
  light_stick:  { label: "라이트스틱",     actions: [] },
  cam_boost:    { label: "카메라 부스트",  actions: [], paramKey: "durationMs", paramLabel: "지속(ms)", paramPlaceholder: "3000" },
  "live-pet":   { label: "라이브 펫",      actions: ["regenerate","feed","evolve"], actionLabels: { regenerate: "재생성", feed: "먹이주기", evolve: "진화" } },
};

const DEFAULT_COMMANDS: Command[] = [
  { id: "c1", trigger: "룰렛", action: "broadcast", broadcastType: "roulette", broadcastAction: "spin" },
  { id: "c2", trigger: "코호스트", action: "cohost-test" },
  { id: "c3", trigger: "리셋", action: "broadcast", broadcastType: "reset" },
];

export function VoiceCommandSettings(): React.ReactElement {
  useLang();   // 언어를 구독해야 바꿨을 때 다시 그려진다
  const [enabled, setEnabled] = useState(false);
  const [wakeWord, setWakeWord] = useState("틱케");
  const [commands, setCommands] = useState<Command[]>(DEFAULT_COMMANDS);
  const [listening, setListening] = useState(false);
  const [lastHeard, setLastHeard] = useState<string>("");
  const [lastTriggered, setLastTriggered] = useState<{ cmd: string; at: number } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const activeRef = useRef(false); // 루프 중단 플래그
  const lastTriggerAt = useRef<Record<string, number>>({});

  const [groqKey, setGroqKey] = useState("");
  const [showKey, setShowKey] = useState(false);
  const [micDeviceId, setMicDeviceId] = useState<string>("");
  const [micDevices, setMicDevices] = useState<MediaDeviceInfo[]>([]);

  const settings = (window as unknown as TikkeWindow).tikke?.settings;

  // 마이크 목록 로드 — 권한 허용 후 label 채워짐
  useEffect(() => {
    async function loadDevices(): Promise<void> {
      try {
        const devices = await navigator.mediaDevices.enumerateDevices();
        setMicDevices(devices.filter((d) => d.kind === "audioinput"));
      } catch {}
    }
    void loadDevices();
    navigator.mediaDevices.addEventListener("devicechange", loadDevices);
    return () => navigator.mediaDevices.removeEventListener("devicechange", loadDevices);
  }, []);

  // 설정 로드
  useEffect(() => {
    if (!settings) return;
    void (async () => {
      const v = await Promise.all([
        settings.get("voiceCommandEnabled"),
        settings.get("voiceCommandWakeWord"),
        settings.get("voiceCommandList"),
        settings.get("cohostApiKey"),
        settings.get("voiceCommandMicDeviceId"),
      ]);
      setEnabled(!!v[0]);
      if (v[1]) setWakeWord(String(v[1]));
      if (v[2]) {
        try { setCommands(JSON.parse(String(v[2])) as Command[]); } catch {}
      }
      if (v[3]) setGroqKey(String(v[3]));
      if (v[4]) setMicDeviceId(String(v[4]));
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
      if (cmd.action === "broadcast") {
        let msg: Record<string, unknown>;
        if (cmd.broadcastType) {
          msg = { type: cmd.broadcastType };
          if (cmd.broadcastAction) msg.action = cmd.broadcastAction;
          const def = BROADCAST_TYPES[cmd.broadcastType];
          if (def?.paramKey && cmd.broadcastParam) {
            const numVal = Number(cmd.broadcastParam);
            msg[def.paramKey] = isNaN(numVal) ? cmd.broadcastParam : numVal;
          }
        } else if (cmd.payload) {
          msg = JSON.parse(cmd.payload) as Record<string, unknown>;
        } else {
          return;
        }
        await tikke?.cloudOverlay?.broadcast(msg);
      } else if (cmd.action === "cohost-test") {
        await tikke?.cohost?.test();
      }
    } catch (e) {
      console.warn("[voice-cmd] exec error:", e);
    }
  }

  // 오디오 청크 녹음 후 Blob 반환 — onstop 미발화 대비 타임아웃 포함
  function recordChunk(stream: MediaStream, durationMs: number): Promise<Blob> {
    return new Promise((resolve, reject) => {
      // 스트림 트랙이 이미 종료된 경우 즉시 실패
      if (!stream.active || stream.getAudioTracks().every((t) => t.readyState === "ended")) {
        reject(new Error("stream-ended"));
        return;
      }
      const mr = new MediaRecorder(stream);
      const chunks: Blob[] = [];
      let settled = false;
      const done = () => {
        if (settled) return;
        settled = true;
        resolve(new Blob(chunks, { type: mr.mimeType || "audio/webm" }));
      };
      mr.ondataavailable = (e) => { if (e.data.size > 0) chunks.push(e.data); };
      mr.onstop = done;
      mr.onerror = () => { if (!settled) { settled = true; reject(new Error("recorder-error")); } };
      mr.start();
      // durationMs 후 stop, +2초 타임아웃으로 onstop 미발화 방어
      const stopTimer = setTimeout(() => { try { mr.stop(); } catch {} }, durationMs);
      const fallbackTimer = setTimeout(() => done(), durationMs + 2000);
      mr.onstop = () => { clearTimeout(fallbackTimer); done(); };
      void stopTimer;
    });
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

  // 인식 시작/중지 — Groq Whisper STT (MediaRecorder 3초 청크 → IPC → Groq API)
  // Web Speech API는 Electron에서 Google API 키 미포함으로 network 오류 발생 → 대체
  useEffect(() => {
    if (!enabled) {
      activeRef.current = false;
      setListening(false);
      return;
    }

    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.speech?.transcribe) {
      setErr("speech IPC 미지원 — 앱을 재시작하세요");
      setEnabled(false);
      return;
    }

    activeRef.current = true;
    let stream: MediaStream | null = null;

    async function acquireStream(): Promise<MediaStream> {
      const audioConstraint: MediaTrackConstraints = micDeviceId ? { deviceId: { exact: micDeviceId } } : true as unknown as MediaTrackConstraints;
      return navigator.mediaDevices.getUserMedia({ audio: audioConstraint });
    }

    // 5초 청크 녹음 → Groq Whisper 전사 → 반복 루프
    // stream 죽으면 재획득, 예외는 모두 catch해 루프 유지
    async function runLoop(): Promise<void> {
      while (activeRef.current) {
        // 스트림 없거나 죽으면 재획득
        if (!stream || !stream.active || stream.getAudioTracks().every((t) => t.readyState === "ended")) {
          try {
            stream?.getTracks().forEach((t) => t.stop());
            stream = await acquireStream();
            setListening(true);
            setErr(null);
          } catch (e: unknown) {
            const err = e as Error;
            setErr(err.name === "NotAllowedError" ? t("마이크 권한 거부됨") : `${t("마이크 오류")}: ${err.message}`);
            await new Promise((r) => setTimeout(r, 3000)); // 3초 후 재시도
            continue;
          }
        }

        let blob: Blob;
        try {
          blob = await recordChunk(stream, 5000);
        } catch (e: unknown) {
          // stream-ended 등 — stream 무효화하고 다음 루프에서 재획득
          console.warn("[voice-cmd] recordChunk error:", e);
          stream = null;
          continue;
        }

        if (!activeRef.current) break;
        if (blob.size < 500) continue; // 무음 스킵

        let buf: ArrayBuffer;
        try { buf = await blob.arrayBuffer(); } catch { continue; }

        const result: { text?: string; error?: string } = await tikke!.speech!.transcribe(buf, "ko-KR").catch(() => ({ error: "IPC 오류" }));
        if (!activeRef.current) break;
        if (result.error) {
          if (result.error.includes("429")) {
            await new Promise((r) => setTimeout(r, 5000)); // 한도 초과 — 5초 대기
            continue;
          }
          setErr(result.error);
          if (result.error.includes("API 키") || result.error.includes("401")) {
            activeRef.current = false;
            setEnabled(false);
            void settings?.set("voiceCommandEnabled", false);
            break;
          }
          await new Promise((r) => setTimeout(r, 1000));
          continue;
        }
        if (result.text) {
          setErr(null);
          handleTranscript(result.text);
        }
      }
      setListening(false);
    }

    acquireStream()
      .then((s) => {
        stream = s;
        setListening(true);
        setErr(null);
        void runLoop();
      })
      .catch((e: Error) => {
        const msg = e.name === "NotAllowedError" ? t("마이크 권한 거부됨 — OS 설정에서 앱 마이크 허용 필요")
                  : e.name === "NotFoundError"   ? t("마이크 장치를 찾을 수 없음")
                  : `${t("마이크 오류")}: ${e.message}`;
        setErr(msg);
        setEnabled(false);
        void settings?.set("voiceCommandEnabled", false);
        activeRef.current = false;
      });

    return () => {
      activeRef.current = false;
      stream?.getTracks().forEach((t) => t.stop());
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, wakeWord, micDeviceId, JSON.stringify(commands)]);

  const inputStyle: React.CSSProperties = {
    background: "var(--surface-2)", border: "1px solid var(--border)", borderRadius: 6,
    padding: "6px 10px", color: "var(--text)", fontSize: 12, outline: "none",
  };

  return (
    <div style={{ padding: 24, color: "var(--text)", maxWidth: 880, margin: "0 auto", height: "100%", overflowY: "auto" }}>
      <h2 style={{ fontSize: 22, fontWeight: 800, marginBottom: 6 }}>{t("🎙️ 음성 명령")}</h2>
      <p style={{ fontSize: 12, color: "var(--text-muted)", marginBottom: 20 }}>
        {t("본인 목소리로 트리거 워드 + 명령어 말하면 자동 실행. 카메라 앞/손 더러움/게임 중에 키보드 못 만질 때 유용. Groq Whisper STT (무료, 코호스트 API 키 재사용).")}
      </p>

      {/* Groq API 키 */}
      <section style={{ marginBottom: 18 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: "block", marginBottom: 6 }}>
          {t("Groq API 키")} <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 400 }}>{t("(무료 —")} <a href="https://console.groq.com/keys" target="_blank" rel="noreferrer" style={{ color: "var(--primary)" }}>console.groq.com/keys</a>)</span>
        </label>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            type={showKey ? "text" : "password"}
            value={groqKey}
            onChange={(e) => {
              setGroqKey(e.target.value);
              void settings?.set("cohostApiKey", e.target.value);
            }}
            placeholder="gsk_..."
            style={{ ...inputStyle, flex: 1, fontFamily: "monospace" }}
          />
          <button
            onClick={() => setShowKey((v) => !v)}
            style={{ padding: "6px 10px", fontSize: 11, borderRadius: 5, cursor: "pointer", background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)" }}
          >
            {showKey ? t("숨기기") : t("보기")}
          </button>
        </div>
        {!groqKey && (
          <div style={{ fontSize: 11, color: "#FF6B35", marginTop: 4 }}>
            {t("⚠ API 키 없으면 음성 인식 불가. Groq 무료 계정 생성 후 키 입력.")}
          </div>
        )}
      </section>

      {/* 마이크 선택 */}
      <section style={{ marginBottom: 18 }}>
        <label style={{ fontSize: 13, fontWeight: 700, display: "block", marginBottom: 6 }}>
          {t("마이크 장치")}
        </label>
        <select
          value={micDeviceId}
          onChange={(e) => {
            setMicDeviceId(e.target.value);
            void settings?.set("voiceCommandMicDeviceId", e.target.value);
          }}
          style={{ ...inputStyle, width: "100%", maxWidth: 400 }}
        >
          <option value="">{t("기본 마이크")}</option>
          {micDevices.map((d) => (
            <option key={d.deviceId} value={d.deviceId}>
              {d.label || `${t("마이크")} ${d.deviceId.slice(0, 8)}...`}
            </option>
          ))}
        </select>
        {micDevices.length === 0 && (
          <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
            {t("마이크 권한 허용 후 목록이 표시됩니다.")}
          </div>
        )}
      </section>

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
            {enabled ? (listening ? t("🎤 듣는 중") : t("활성 (대기)")) : t("비활성")}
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
          {t("웨이크 워드")} <span style={{ fontSize: 11, color: "var(--text-muted)", fontWeight: 400 }}>{t("(이 단어 포함된 음성만 처리)")}</span>
        </label>
        <input type="text" value={wakeWord}
          onChange={(e) => { setWakeWord(e.target.value); void settings?.set("voiceCommandWakeWord", e.target.value); }}
          placeholder={t("예: 틱케, AI")} style={{ ...inputStyle, width: 200 }} />
        <div style={{ fontSize: 11, color: "var(--text-muted)", marginTop: 4 }}>
          {t('예: "')}<strong>{t("틱케 룰렛")}</strong>{t('" → 룰렛 실행. 본인 라이브 음성과 명령 구분 위해 필수.')}
        </div>
      </section>

      {/* 마지막 인식 */}
      {lastHeard && (
        <div style={{ padding: 10, marginBottom: 12, background: "var(--surface-2)", borderRadius: 8, fontSize: 12, color: "var(--text-muted)" }}>
          {t("최근 인식:")} <span style={{ color: "var(--text)", fontWeight: 600 }}>"{lastHeard}"</span>
        </div>
      )}

      {/* 명령 목록 */}
      <section>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
          <label style={{ fontSize: 13, fontWeight: 700 }}>{t("명령 매핑")}</label>
          <button onClick={() => {
            const newCmd: Command = { id: `c${Date.now()}`, trigger: "", action: "broadcast", payload: '{"type":"reset"}' };
            saveCommands([...commands, newCmd]);
          }} style={{ padding: "4px 10px", fontSize: 11, borderRadius: 5, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text)", cursor: "pointer" }}>
            {t("+ 추가")}
          </button>
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          {commands.map((cmd) => {
            const typeDef = cmd.broadcastType ? BROADCAST_TYPES[cmd.broadcastType] : null;
            return (
              <div key={cmd.id} style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", padding: 10, background: "var(--surface)", borderRadius: 6, border: "1px solid var(--border)" }}>
                {/* 트리거 */}
                <input
                  type="text" value={cmd.trigger} placeholder={t("트리거 단어")}
                  onChange={(e) => saveCommands(commands.map((c) => c.id === cmd.id ? { ...c, trigger: e.target.value } : c))}
                  style={{ ...inputStyle, width: 110 }}
                />

                {/* 액션 종류 */}
                <select
                  value={cmd.action}
                  onChange={(e) => saveCommands(commands.map((c) => c.id === cmd.id ? { ...c, action: e.target.value, broadcastType: undefined, broadcastAction: undefined, broadcastParam: undefined } : c))}
                  style={{ ...inputStyle, width: 130 }}
                >
                  <option value="broadcast">{t("오버레이 명령")}</option>
                  <option value="cohost-test">{t("코호스트 응답")}</option>
                </select>

                {/* broadcast 전용: type 드롭다운 */}
                {cmd.action === "broadcast" && (
                  <select
                    value={cmd.broadcastType ?? ""}
                    onChange={(e) => saveCommands(commands.map((c) => c.id === cmd.id ? { ...c, broadcastType: e.target.value || undefined, broadcastAction: undefined, broadcastParam: undefined } : c))}
                    style={{ ...inputStyle, width: 150 }}
                  >
                    <option value="">{t("-- 명령 선택 --")}</option>
                    {Object.entries(BROADCAST_TYPES).map(([k, v]) => (
                      <option key={k} value={k}>{t(v.label)}</option>
                    ))}
                  </select>
                )}

                {/* action 드롭다운 (type에 actions가 있을 때만) */}
                {cmd.action === "broadcast" && typeDef && typeDef.actions.length > 0 && (
                  <select
                    value={cmd.broadcastAction ?? ""}
                    onChange={(e) => saveCommands(commands.map((c) => c.id === cmd.id ? { ...c, broadcastAction: e.target.value || undefined } : c))}
                    style={{ ...inputStyle, width: 120 }}
                  >
                    <option value="">{t("-- 동작 --")}</option>
                    {typeDef.actions.map((a) => (
                      <option key={a} value={a}>{t(typeDef.actionLabels?.[a] ?? a)}</option>
                    ))}
                  </select>
                )}

                {/* 추가 파라미터 입력 (paramKey 있을 때만) */}
                {cmd.action === "broadcast" && typeDef?.paramKey && (
                  <div style={{ display: "flex", alignItems: "center", gap: 4 }}>
                    <span style={{ fontSize: 11, color: "var(--text-muted)", whiteSpace: "nowrap" }}>{typeDef.paramLabel}</span>
                    <input
                      type="text" value={cmd.broadcastParam ?? ""} placeholder={typeDef.paramPlaceholder}
                      onChange={(e) => saveCommands(commands.map((c) => c.id === cmd.id ? { ...c, broadcastParam: e.target.value } : c))}
                      style={{ ...inputStyle, width: 130 }}
                    />
                  </div>
                )}

                <button
                  onClick={() => saveCommands(commands.filter((c) => c.id !== cmd.id))}
                  style={{ padding: "4px 8px", fontSize: 11, borderRadius: 4, background: "var(--surface-2)", border: "1px solid var(--border)", color: "var(--text-muted)", cursor: "pointer", marginLeft: "auto" }}
                >
                  ✕
                </button>
              </div>
            );
          })}
        </div>
      </section>

      <div style={{ marginTop: 20, padding: 12, background: "var(--surface-2)", borderRadius: 8, fontSize: 11, color: "var(--text-muted)" }}>
        {t("ℹ️ 사용 팁: 트리거당 3초 쿨다운. 5초 단위 녹음 → Groq Whisper 전사 (분당 최대 12회 요청). Groq API 키 필요. 인터넷 연결 필요.")}
      </div>
    </div>
  );
}
