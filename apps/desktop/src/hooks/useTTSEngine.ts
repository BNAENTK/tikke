import { useEffect, useRef, useCallback } from "react";
import { useTTSStore, type TTSConfig, type TTSQueueItem } from "../stores/ttsStore";
import type { TikkeEvent } from "@tikke/shared";

type TikkeWindow = {
  tikke?: {
    events?: { onEvent: (cb: (e: TikkeEvent) => void) => () => void };
    settings?: {
      getAll: () => Promise<Record<string, unknown>>;
      set: (key: string, value: unknown) => Promise<void>;
    };
    tts?: {
      onSpeak: (cb: (payload: { text: string }) => void) => () => void;
      tiktokLogin: () => Promise<{ sessionId?: string; error?: string }>;
      synthesize: (req: {
        provider: string;
        text: string;
        tiktokSessionId?: string;
        tiktokVoiceId?: string;
        naverClientId?: string;
        naverClientSecret?: string;
        naverSpeaker?: string;
      }) => Promise<{ audioBase64?: string; error?: string }>;
    };
  };
};

// ── Text formatting ───────────────────────────────────────────────────────────

const PROFANITY_LIST = ["씨발", "개새끼", "병신", "쓰레기"];

function applyProfanityFilter(text: string): string {
  let result = text;
  for (const word of PROFANITY_LIST) {
    result = result.split(word).join("*".repeat(word.length));
  }
  return result;
}

function isUserMvp(event: TikkeEvent, config: TTSConfig): boolean {
  if (!config.allowMvpUsers || !config.mvpUsersList.trim()) return false;
  const e = event as unknown as Record<string, unknown>;
  const user = e["user"] as Record<string, unknown> | undefined;
  const uniqueId = String(user?.["uniqueId"] ?? "").toLowerCase();
  const list = config.mvpUsersList.split(",").map((u) => u.trim().toLowerCase()).filter(Boolean);
  return list.includes(uniqueId);
}

function isUserAllowed(event: TikkeEvent, config: TTSConfig): boolean {
  const e = event as unknown as Record<string, unknown>;
  const raw = e["raw"] as Record<string, unknown> | undefined;
  const user = e["user"] as Record<string, unknown> | undefined;
  const uniqueId = String(user?.["uniqueId"] ?? "").toLowerCase();

  // MVP users list takes priority when enabled
  if (config.allowMvpUsers && config.mvpUsersList.trim()) {
    const list = config.mvpUsersList.split(",").map((u) => u.trim().toLowerCase()).filter(Boolean);
    if (list.includes(uniqueId)) return true;
  }

  const followRole = Number(raw?.["followRole"] ?? 0);
  const isModerator = Boolean(raw?.["isModerator"]);
  const isSubscriber = Boolean(raw?.["isSubscriber"]);
  const topGifterRank = Number(raw?.["topGifterRank"] ?? 0);
  const badgeLevel = Number(raw?.["badgeLevel"] ?? raw?.["teamMemberLevel"] ?? 0);

  const isFollower = followRole >= 1;
  const isNormal = !isFollower && !isModerator && !isSubscriber;

  if (config.allowModerators && isModerator) return true;
  if (config.allowSubscribers && isSubscriber) return true;
  if (config.allowFollowers && isFollower) return true;
  if (config.allowTeamMembers && badgeLevel >= config.teamMembersMinLevel) return true;
  if (config.allowTopGifters && topGifterRank > 0 && topGifterRank <= config.topGiftersTopN) return true;
  if (config.allowNormal && isNormal) return true;

  return false;
}

function formatEventText(event: TikkeEvent, config: TTSConfig): string | null {
  if (!isUserAllowed(event, config)) return null;

  const e = event as unknown as Record<string, unknown>;
  const nick = (e["user"] as Record<string, unknown> | undefined)?.["nickname"] as string | undefined
    ?? (e["user"] as Record<string, unknown> | undefined)?.["uniqueId"] as string | undefined
    ?? "";
  const prefix = config.readUsername && nick ? `${nick}님 ` : "";

  switch (event.type) {
    case "chat": {
      if (!config.eventChat) return null;
      const msg = String(e["message"] ?? "");
      if (!msg.trim()) return null;
      const text = prefix + msg;
      return text.slice(0, config.maxTextLength);
    }
    case "gift": {
      if (!config.eventGift) return null;
      const diamonds = (Number(e["repeatCount"] ?? 1)) * (Number(e["diamondCount"] ?? 0));
      if (diamonds < config.giftMinDiamonds) return null;
      const giftName = String(e["giftName"] ?? "선물");
      const count = Number(e["repeatCount"] ?? 1);
      return `${prefix}${giftName} ${count > 1 ? count + "개 " : ""}보내셨습니다`;
    }
    case "follow":
      if (!config.eventFollow) return null;
      return `${nick ? nick + "님이 " : ""}팔로우했습니다`;
    case "member":
      if (!config.eventMember) return null;
      return `${nick ? nick + "님이 " : ""}입장했습니다`;
    case "share":
      if (!config.eventShare) return null;
      return `${nick ? nick + "님이 " : ""}공유했습니다`;
    case "subscribe":
      if (!config.eventSubscribe) return null;
      return `${nick ? nick + "님이 " : ""}구독했습니다`;
    default:
      return null;
  }
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useTTSEngine(): void {
  const isSpeakingRef = useRef(false);
  const configRef = useRef<TTSConfig>(useTTSStore.getState().config);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const stopAudioRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return useTTSStore.subscribe((state) => {
      configRef.current = state.config;
    });
  }, []);

  const processQueue = useCallback((): void => {
    if (isSpeakingRef.current) return;
    const state = useTTSStore.getState();
    if (state.queue.length === 0) {
      state.setSpeaking(false);
      state.setCurrentItem(null);
      return;
    }

    const item = state.dequeue();
    if (!item) return;

    isSpeakingRef.current = true;
    state.setSpeaking(true);
    state.setCurrentItem(item);

    const cfg = configRef.current;
    let text = item.text;
    if (cfg.profanityFilter) text = applyProfanityFilter(text);

    // MVP 유저는 전용 엔진 적용 (설정된 경우)
    const effectiveCfg: TTSConfig = (item.isMvp && cfg.mvpProvider)
      ? {
          ...cfg,
          provider: cfg.mvpProvider as TTSConfig["provider"],
          voiceName: cfg.mvpVoiceName || cfg.voiceName,
          tiktokVoiceId: cfg.mvpTiktokVoiceId || cfg.tiktokVoiceId,
          naverClientId: cfg.mvpNaverClientId || cfg.naverClientId,
          naverClientSecret: cfg.mvpNaverClientSecret || cfg.naverClientSecret,
          naverSpeaker: cfg.mvpNaverSpeaker || cfg.naverSpeaker,
          edgeVoiceName: cfg.mvpEdgeVoiceName || cfg.edgeVoiceName,
        }
      : cfg;

    if (effectiveCfg.provider === "webspeech") {
      speakWebSpeech(text, effectiveCfg, utteranceRef, isSpeakingRef, () => {
        useTTSStore.getState().setCurrentItem(null);
        processQueue();
      });
    } else if (effectiveCfg.provider === "edge") {
      void speakEdge(effectiveCfg.edgeVoiceName || "ko-KR-SunHiNeural", text, effectiveCfg, stopAudioRef, isSpeakingRef, () => {
        useTTSStore.getState().setCurrentItem(null);
        processQueue();
      });
    } else {
      void speakExternal(text, effectiveCfg, stopAudioRef, isSpeakingRef, () => {
        useTTSStore.getState().setCurrentItem(null);
        processQueue();
      });
    }
  }, []);

  // Subscribe to TikTok events
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.events?.onEvent) return;

    return tikke.events.onEvent((event: TikkeEvent) => {
      const cfg = configRef.current;
      if (!cfg.enabled) return;

      const text = formatEventText(event, cfg);
      if (!text) return;

      const item: TTSQueueItem = {
        id: event.id,
        text,
        eventType: event.type,
        timestamp: event.timestamp,
        isMvp: isUserMvp(event, cfg),
      };
      useTTSStore.getState().enqueue(item);
      processQueue();
    });
  }, [processQueue]);

  // Load config from settings on mount
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.settings) {
      useTTSStore.getState().setLoaded(true);
      return;
    }

    tikke.settings.getAll().then((all: Record<string, unknown>) => {
      const s = useTTSStore.getState();
      s.setConfig({
        enabled: Boolean(all["ttsEnabled"] ?? true),
        provider: (String(all["ttsProvider"] ?? "tiktok")) as import("../stores/ttsStore").TTSProvider,
        voiceName: String(all["ttsVoiceName"] ?? ""),
        rate: Number(all["ttsRate"] ?? 1.0),
        pitch: Number(all["ttsPitch"] ?? 1.0),
        volume: Number(all["ttsVolume"] ?? 1.0),
        tiktokSessionId: String(all["ttsTiktokSessionId"] ?? ""),
        tiktokVoiceId: String(all["ttsTiktokVoiceId"] ?? "kr_002"),
        naverClientId: String(all["ttsNaverClientId"] ?? ""),
        naverClientSecret: String(all["ttsNaverClientSecret"] ?? ""),
        naverSpeaker: String(all["ttsNaverSpeaker"] ?? "nara"),
        readUsername: Boolean(all["ttsReadUsername"] ?? true),
        eventChat: Boolean(all["ttsEventChat"] ?? true),
        eventGift: Boolean(all["ttsEventGift"] ?? true),
        eventFollow: Boolean(all["ttsEventFollow"] ?? true),
        eventMember: Boolean(all["ttsEventMember"] ?? false),
        eventShare: Boolean(all["ttsEventShare"] ?? false),
        eventSubscribe: Boolean(all["ttsEventSubscribe"] ?? true),
        giftMinDiamonds: Number(all["ttsGiftMinDiamonds"] ?? 0),
        maxTextLength: Number(all["ttsMaxTextLength"] ?? 100),
        profanityFilter: Boolean(all["ttsProfanityFilter"] ?? false),
        allowNormal: Boolean(all["ttsAllowNormal"] ?? true),
        allowFollowers: Boolean(all["ttsAllowFollowers"] ?? true),
        allowSubscribers: Boolean(all["ttsAllowSubscribers"] ?? true),
        allowModerators: Boolean(all["ttsAllowModerators"] ?? true),
        allowTeamMembers: Boolean(all["ttsAllowTeamMembers"] ?? true),
        teamMembersMinLevel: Number(all["ttsTeamMembersMinLevel"] ?? 1),
        allowTopGifters: Boolean(all["ttsAllowTopGifters"] ?? true),
        topGiftersTopN: Number(all["ttsTopGiftersTopN"] ?? 3),
        allowMvpUsers: Boolean(all["ttsAllowMvpUsers"] ?? false),
        mvpUsersList: String(all["ttsMvpUsersList"] ?? ""),
        mvpProvider: String(all["ttsMvpProvider"] ?? "") as TTSConfig["mvpProvider"],
        mvpVoiceName: String(all["ttsMvpVoiceName"] ?? ""),
        mvpTiktokVoiceId: String(all["ttsMvpTiktokVoiceId"] ?? "kr_002"),
        mvpNaverClientId: String(all["ttsMvpNaverClientId"] ?? ""),
        mvpNaverClientSecret: String(all["ttsMvpNaverClientSecret"] ?? ""),
        mvpNaverSpeaker: String(all["ttsMvpNaverSpeaker"] ?? "nara"),
        edgeVoiceName: String(all["ttsEdgeVoiceName"] ?? "ko-KR-SunHiNeural"),
        mvpEdgeVoiceName: String(all["ttsMvpEdgeVoiceName"] ?? ""),
      });
      s.setLoaded(true);
    }).catch(() => {
      useTTSStore.getState().setLoaded(true);
    });
  }, []);

  // Receive TTS speak requests from main process (e.g. command engine)
  useEffect(() => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.tts?.onSpeak) return;
    return tikke.tts.onSpeak(({ text }) => {
      const cfg = configRef.current;
      if (!cfg.enabled) return;
      const item: TTSQueueItem = {
        id: `cmd_${Date.now()}`,
        text,
        eventType: "command",
        timestamp: Date.now(),
      };
      useTTSStore.getState().enqueue(item);
      processQueue();
    });
  }, [processQueue]);

  // Expose stop/clear globally via store
  useEffect(() => {
    const handler = (): void => {
      speechSynthesis.cancel();
      if (stopAudioRef.current) {
        stopAudioRef.current();
        stopAudioRef.current = null;
      }
      isSpeakingRef.current = false;
      utteranceRef.current = null;
      const state = useTTSStore.getState();
      state.clearQueue();
      state.setSpeaking(false);
      state.setCurrentItem(null);
    };
    window.addEventListener("tikke:tts:stop", handler);
    return () => window.removeEventListener("tikke:tts:stop", handler);
  }, []);
}

// ── Provider implementations ──────────────────────────────────────────────────

function speakWebSpeech(
  text: string,
  cfg: TTSConfig,
  utteranceRef: { current: SpeechSynthesisUtterance | null },
  isSpeakingRef: { current: boolean },
  onDone: () => void,
): void {
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.rate = cfg.rate;
  utterance.pitch = cfg.pitch;
  utterance.volume = cfg.volume;
  utterance.lang = "ko-KR";

  if (cfg.voiceName) {
    const voice = speechSynthesis.getVoices().find((v) => v.name === cfg.voiceName);
    if (voice) utterance.voice = voice;
  }

  utterance.onend = () => { isSpeakingRef.current = false; onDone(); };
  utterance.onerror = (e) => {
    if (e.error !== "interrupted") console.error("[tts] utterance error:", e.error);
    isSpeakingRef.current = false;
    onDone();
  };

  utteranceRef.current = utterance;
  speechSynthesis.speak(utterance);
}

async function speakExternal(
  text: string,
  cfg: TTSConfig,
  stopAudioRef: { current: (() => void) | null },
  isSpeakingRef: { current: boolean },
  onDone: () => void,
): Promise<void> {
  const tikke = (window as unknown as TikkeWindow).tikke;
  if (!tikke?.tts?.synthesize) {
    console.error("[tts] synthesize IPC not available");
    isSpeakingRef.current = false;
    onDone();
    return;
  }

  const result = await tikke.tts.synthesize({
    provider: cfg.provider,
    text,
    tiktokSessionId: cfg.tiktokSessionId,
    tiktokVoiceId: cfg.tiktokVoiceId,
    naverClientId: cfg.naverClientId,
    naverClientSecret: cfg.naverClientSecret,
    naverSpeaker: cfg.naverSpeaker,
  });

  if (result.error || !result.audioBase64) {
    console.error("[tts] synthesize error:", result.error);
    isSpeakingRef.current = false;
    onDone();
    return;
  }

  try {
    const binary = atob(result.audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    const audioCtx = new AudioContext();
    const audioBuffer = await audioCtx.decodeAudioData(bytes.buffer);
    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = cfg.rate;
    source.detune.value = (cfg.pitch - 1.0) * 1200;
    const gain = audioCtx.createGain();
    gain.gain.value = cfg.volume;
    source.connect(gain);
    gain.connect(audioCtx.destination);

    stopAudioRef.current = () => {
      try { source.stop(); } catch { /* already stopped */ }
      void audioCtx.close();
    };

    await new Promise<void>((resolve) => {
      source.onended = () => { void audioCtx.close(); stopAudioRef.current = null; resolve(); };
      source.start(0);
    });
  } catch (err) {
    console.error("[tts] audio playback error:", err);
  }

  isSpeakingRef.current = false;
  onDone();
}

export function stopTTS(): void {
  window.dispatchEvent(new Event("tikke:tts:stop"));
}

// ── Edge TTS via chrome-extension:// iframe ───────────────────────────────────
// Chromium enforces WebSocket Origin = page origin. session.webRequest cannot
// override Origin (security restriction). Solution: serve a hidden iframe from
// chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold registered in index.ts.
// The iframe's WebSocket Origin is automatically that extension ID, which
// speech.platform.bing.com accepts (Edge Read Aloud).

const _EDGE_ORIGIN = "chrome-extension://jdiccldimpdaibmpdkjnbmckianbfold";
let _edgeFrame: HTMLIFrameElement | null = null;
let _edgeFrameInit: Promise<void> | null = null;
const _edgePending = new Map<string, (r: { audioBase64?: string; error?: string }) => void>();

// Set up message listener once at module load
if (typeof window !== "undefined") {
  window.addEventListener("message", (e: MessageEvent) => {
    const d = e.data as { type?: string; id?: string; audioBase64?: string; error?: string };
    if (d?.type === "edge-tts-result" && d.id) {
      const cb = _edgePending.get(d.id);
      if (cb) { _edgePending.delete(d.id); cb({ audioBase64: d.audioBase64, error: d.error }); }
    }
  });
}

function initEdgeFrame(): Promise<void> {
  if (_edgeFrameInit) return _edgeFrameInit;
  _edgeFrameInit = new Promise<void>((resolve) => {
    const frame = document.createElement("iframe");
    frame.src = _EDGE_ORIGIN + "/";
    frame.style.cssText = "display:none;width:0;height:0;border:0;position:absolute;top:-9999px";
    const onReady = (e: MessageEvent): void => {
      if ((e.data as { type?: string })?.type === "edge-tts-ready") {
        window.removeEventListener("message", onReady);
        resolve();
      }
    };
    window.addEventListener("message", onReady);
    document.body.appendChild(frame);
    _edgeFrame = frame;
    setTimeout(() => { window.removeEventListener("message", onReady); resolve(); }, 4000);
  });
  return _edgeFrameInit;
}

async function synthesizeEdgeChunk(
  text: string,
  voiceName: string,
): Promise<{ audioBase64?: string; error?: string }> {
  await initEdgeFrame();
  const fw = _edgeFrame?.contentWindow;
  if (!fw) return { error: "Edge TTS iframe 초기화 실패" };

  const idBytes = new Uint8Array(8);
  window.crypto.getRandomValues(idBytes);
  const id = Array.from(idBytes).map((b) => b.toString(16).padStart(2, "0")).join("");

  return new Promise((resolve) => {
    _edgePending.set(id, resolve);
    fw.postMessage({ type: "edge-tts-request", id, text, voiceName }, _EDGE_ORIGIN);
    setTimeout(() => {
      if (_edgePending.has(id)) {
        _edgePending.delete(id);
        resolve({ error: "Edge TTS 시간 초과" });
      }
    }, 15000);
  });
}

function edgeChunk(text: string, max: number): string[] {
  if (text.length <= max) return [text];
  const out: string[] = [];
  let rem = text;
  while (rem.length > 0) {
    let cut = max;
    const b = rem.lastIndexOf(" ", max);
    if (b > max * 0.5) cut = b;
    out.push(rem.slice(0, cut).trim());
    rem = rem.slice(cut).trim();
  }
  return out.filter((c) => c.length > 0);
}

function uint8ToBase64(bytes: Uint8Array): string {
  let bin = "";
  const N = 8192;
  for (let i = 0; i < bytes.length; i += N) {
    bin += String.fromCharCode(...Array.from(bytes.subarray(i, Math.min(i + N, bytes.length))));
  }
  return btoa(bin);
}

export async function synthesizeEdgeViaIframe(
  voiceName: string,
  text: string,
): Promise<{ audioBase64?: string; error?: string }> {
  const chunks = edgeChunk(text, 900);
  const parts: Uint8Array[] = [];
  for (const chunk of chunks) {
    const r = await synthesizeEdgeChunk(chunk, voiceName);
    if (r.error) return r;
    if (r.audioBase64) {
      const bin = atob(r.audioBase64);
      const b = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
      parts.push(b);
    }
  }
  const total = parts.reduce((s, p) => s + p.length, 0);
  const merged = new Uint8Array(total);
  let off = 0;
  for (const p of parts) { merged.set(p, off); off += p.length; }
  return { audioBase64: uint8ToBase64(merged) };
}

async function speakEdge(
  voiceName: string,
  text: string,
  cfg: TTSConfig,
  stopAudioRef: { current: (() => void) | null },
  isSpeakingRef: { current: boolean },
  onDone: () => void,
): Promise<void> {
  const result = await synthesizeEdgeViaIframe(voiceName, text);

  if (result.error || !result.audioBase64) {
    console.error("[tts] Edge error:", result.error);
    isSpeakingRef.current = false;
    onDone();
    return;
  }

  try {
    const binary = atob(result.audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);

    const audioCtx = new AudioContext();
    const audioBuffer = await audioCtx.decodeAudioData(bytes.buffer);
    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    source.playbackRate.value = cfg.rate;
    source.detune.value = (cfg.pitch - 1.0) * 1200;
    const gain = audioCtx.createGain();
    gain.gain.value = cfg.volume;
    source.connect(gain);
    gain.connect(audioCtx.destination);

    stopAudioRef.current = () => {
      try { source.stop(); } catch { /* */ }
      void audioCtx.close();
    };

    await new Promise<void>((resolve) => {
      source.onended = () => { void audioCtx.close(); stopAudioRef.current = null; resolve(); };
      source.start(0);
    });
  } catch (err) {
    console.error("[tts] Edge playback error:", err);
  }

  isSpeakingRef.current = false;
  onDone();
}
