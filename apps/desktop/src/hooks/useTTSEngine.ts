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
        edgeVoiceName?: string;
        typecastApiKey?: string;
        typecastActorId?: string;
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

  // MVP 목록에 있으면 항상 허용 (독립 엔진 사용)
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
  // 일반 큐 처리용
  const isSpeakingRef = useRef(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const stopAudioRef = useRef<(() => void) | null>(null);
  // MVP 독립 큐 처리용
  const isMvpSpeakingRef = useRef(false);
  const mvpUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const mvpStopAudioRef = useRef<(() => void) | null>(null);

  const configRef = useRef<TTSConfig>(useTTSStore.getState().config);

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

    if (cfg.provider === "webspeech") {
      speakWebSpeech(text, cfg, utteranceRef, isSpeakingRef, () => {
        useTTSStore.getState().setCurrentItem(null);
        processQueue();
      });
    } else {
      void speakExternal(text, cfg, stopAudioRef, isSpeakingRef, () => {
        useTTSStore.getState().setCurrentItem(null);
        processQueue();
      });
    }
  }, []);

  const processMvpQueue = useCallback((): void => {
    if (isMvpSpeakingRef.current) return;
    const state = useTTSStore.getState();
    if (state.mvpQueue.length === 0) {
      state.setMvpSpeaking(false);
      state.setMvpCurrentItem(null);
      return;
    }

    const item = state.dequeueMvp();
    if (!item) return;

    isMvpSpeakingRef.current = true;
    state.setMvpSpeaking(true);
    state.setMvpCurrentItem(item);

    const cfg = configRef.current;
    let text = item.text;
    if (cfg.profanityFilter) text = applyProfanityFilter(text);

    const mvpCfg: TTSConfig = cfg.mvpProvider
      ? {
          ...cfg,
          provider: cfg.mvpProvider as TTSConfig["provider"],
          voiceName: cfg.mvpVoiceName || cfg.voiceName,
          tiktokVoiceId: cfg.mvpTiktokVoiceId || cfg.tiktokVoiceId,
          naverClientId: cfg.mvpNaverClientId || cfg.naverClientId,
          naverClientSecret: cfg.mvpNaverClientSecret || cfg.naverClientSecret,
          naverSpeaker: cfg.mvpNaverSpeaker || cfg.naverSpeaker,
          edgeVoiceName: cfg.mvpEdgeVoiceName || cfg.edgeVoiceName,
          typecastActorId: cfg.mvpTypecastActorId || cfg.typecastActorId,
          rate: cfg.mvpRate ?? cfg.rate,
          pitch: cfg.mvpPitch ?? cfg.pitch,
          volume: cfg.mvpVolume ?? cfg.volume,
        }
      : cfg;

    if (mvpCfg.provider === "webspeech") {
      speakWebSpeech(text, mvpCfg, mvpUtteranceRef, isMvpSpeakingRef, () => {
        useTTSStore.getState().setMvpCurrentItem(null);
        processMvpQueue();
      });
    } else {
      void speakExternal(text, mvpCfg, mvpStopAudioRef, isMvpSpeakingRef, () => {
        useTTSStore.getState().setMvpCurrentItem(null);
        processMvpQueue();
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

      const isMvp = isUserMvp(event, cfg);
      const item: TTSQueueItem = {
        id: event.id,
        text,
        eventType: event.type,
        timestamp: event.timestamp,
        isMvp,
      };

      if (isMvp) {
        useTTSStore.getState().enqueueMvp(item);
        processMvpQueue();
      } else {
        useTTSStore.getState().enqueue(item);
        processQueue();
      }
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
        typecastApiKey: String(all["ttsTypecastApiKey"] ?? ""),
        typecastActorId: String(all["ttsTypecastActorId"] ?? ""),
        mvpTypecastActorId: String(all["ttsMvpTypecastActorId"] ?? ""),
        mvpRate: Number(all["ttsMvpRate"] ?? 1.0),
        mvpPitch: Number(all["ttsMvpPitch"] ?? 1.0),
        mvpVolume: Number(all["ttsMvpVolume"] ?? 1.0),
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
      if (stopAudioRef.current) { stopAudioRef.current(); stopAudioRef.current = null; }
      if (mvpStopAudioRef.current) { mvpStopAudioRef.current(); mvpStopAudioRef.current = null; }
      isSpeakingRef.current = false;
      isMvpSpeakingRef.current = false;
      utteranceRef.current = null;
      mvpUtteranceRef.current = null;
      const state = useTTSStore.getState();
      state.clearQueue();
      state.setSpeaking(false);
      state.setCurrentItem(null);
      state.clearMvpQueue();
      state.setMvpSpeaking(false);
      state.setMvpCurrentItem(null);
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
    edgeVoiceName: cfg.edgeVoiceName,
    typecastApiKey: cfg.typecastApiKey,
    typecastActorId: cfg.typecastActorId,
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
