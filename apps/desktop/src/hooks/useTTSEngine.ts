import { useEffect, useRef, useCallback } from "react";
import { isPipWindow } from "../lib/isPipWindow";
import { useTTSStore, type TTSConfig, type TTSQueueItem, type MvpUser, DEFAULT_MVP_USER } from "../stores/ttsStore";
import { TIKTOK_VOICE_IDS, EDGE_VOICE_IDS, REMOVED_VOICE_IDS } from "../data/ttsVoices";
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
        edgeVoiceName?: string;
        googleSpeechV2Key?: string;
        googleSpeechV2Lang?: string;
        googleSpeechV2Gender?: string;
        googleSpeechV2Speed?: number;
        googleSpeechV2Pitch?: number;
        rate?: number;
        pitch?: number;
        supertoneToken?: string;
        supertoneVoiceId?: string;
        supertoneCloneVoiceId?: string;
        supertoneStyle?: string;
        supertoneModel?: string;
        supertoneLanguage?: string;
        tikketoneVoiceId?: string;
        tikketonicVoice?: string;
        tikketonicStyle?: string;
        tikketonicLang?: string;
        tikketonicSteps?: number;
        typecastVoiceId?: string;
      }) => Promise<{ audioBase64?: string; audioBytes?: Uint8Array<ArrayBuffer>; audioMimeType?: string; audioUrl?: string; useWebSpeech?: boolean; wsVoiceName?: string; rateApplied?: boolean; error?: string }>;
    };
  };
};

// ── Text formatting ───────────────────────────────────────────────────────────

const PROFANITY_LIST = ["씨발", "개새끼", "병신", "쓰레기"];

function stripEmoji(text: string): string {
  return text
    .replace(/\p{Emoji_Presentation}/gu, "")
    .replace(/[\u{FE00}-\u{FE0F}]/gu, "")  // variation selectors
    .replace(/\u{200D}/gu, "")              // ZWJ
    .replace(/\s+/g, " ")
    .trim();
}

function applyProfanityFilter(text: string): string {
  let result = text;
  for (const word of PROFANITY_LIST) {
    result = result.split(word).join("*".repeat(word.length));
  }
  return result;
}

function getMvpUser(event: TikkeEvent, config: TTSConfig): MvpUser | null {
  if (!config.allowMvpUsers || config.mvpUsers.length === 0) return null;
  const e = event as unknown as Record<string, unknown>;
  const user = e["user"] as Record<string, unknown> | undefined;
  const uniqueId = String(user?.["uniqueId"] ?? "").toLowerCase();
  return config.mvpUsers.find((u) => u.uniqueId.toLowerCase() === uniqueId) ?? null;
}

function isUserMvp(event: TikkeEvent, config: TTSConfig): boolean {
  return getMvpUser(event, config) !== null;
}

// 다양한 위치(top-level / userAttributes / user) 에서 boolean/숫자 추출
function readField(raw: Record<string, unknown> | undefined, user: Record<string, unknown> | undefined, key: string): unknown {
  if (raw?.[key] !== undefined) return raw[key];
  const ua = raw?.["userAttributes"] as Record<string, unknown> | undefined;
  if (ua?.[key] !== undefined) return ua[key];
  if (user?.[key] !== undefined) return user[key];
  return undefined;
}

// 팀 멤버(팬클럽) 레벨. main의 tiklive.ts가 rawData에서 Fans 배지(badgeScene 10) logExtra.level을
// 디코딩해 chat 이벤트 raw.teamMemberLevel로 주입함 (connector simplify는 이 값을 버림).
function readTeamMemberLevel(raw: Record<string, unknown> | undefined, user: Record<string, unknown> | undefined): number {
  return Number(readField(raw, user, "teamMemberLevel") ?? readField(raw, user, "badgeLevel") ?? 0);
}

function detectSubscriber(raw: Record<string, unknown> | undefined, user: Record<string, unknown> | undefined): boolean {
  if (Boolean(readField(raw, user, "isSubscriber"))) return true;
  const identity = raw?.["userIdentity"] as Record<string, unknown> | undefined;
  if (Boolean(identity?.["isSubscriberOfAnchor"])) return true;
  if (Number(readField(raw, user, "subscribingMonths") ?? 0) > 0) return true;
  if (Number(readField(raw, user, "subscriberLevel") ?? 0) > 0) return true;
  // badges 배열에 subscriber URL/타입 포함되는지 (라이브러리 v2.x 구조)
  const badgeSources = [raw?.["userBadges"], raw?.["badges"], (raw?.["userAttributes"] as Record<string, unknown> | undefined)?.["userBadges"]];
  for (const src of badgeSources) {
    if (!Array.isArray(src)) continue;
    for (const b of src as Record<string, unknown>[]) {
      const url = String(b?.["url"] ?? "").toLowerCase();
      const type = String(b?.["type"] ?? "").toLowerCase();
      const sceneType = Number(b?.["badgeSceneType"] ?? 0);
      if (url.includes("/sub_")) return true;
      if (type.includes("sub")) return true;
      if (sceneType === 4 || sceneType === 7) return true; // subscriber scene types
    }
  }
  return false;
}

function detectModerator(raw: Record<string, unknown> | undefined, user: Record<string, unknown> | undefined): boolean {
  if (Boolean(readField(raw, user, "isModerator"))) return true;
  const identity = raw?.["userIdentity"] as Record<string, unknown> | undefined;
  if (Boolean(identity?.["isModeratorOfAnchor"])) return true;
  const ua = raw?.["userAttributes"] as Record<string, unknown> | undefined;
  const badgeSources = [
    raw?.["userBadges"], raw?.["badges"],
    ua?.["userBadges"], ua?.["badges"],
    user?.["userBadges"], user?.["badges"],
  ];
  for (const src of badgeSources) {
    if (!Array.isArray(src)) continue;
    for (const b of src as Record<string, unknown>[]) {
      const type = String(b?.["type"] ?? "").toLowerCase();
      const sceneType = Number(b?.["badgeSceneType"] ?? 0);
      if (type.includes("moderator") || type === "mod") return true;
      if (sceneType === 1) return true;
    }
  }
  return false;
}

function isUserAllowed(event: TikkeEvent, config: TTSConfig): boolean {
  const e = event as unknown as Record<string, unknown>;
  const raw = e["raw"] as Record<string, unknown> | undefined;
  const user = e["user"] as Record<string, unknown> | undefined;
  const uniqueId = String(user?.["uniqueId"] ?? "").toLowerCase();

  // 차단 목록에 있으면 항상 거부
  if (config.blockedUsers?.some((u) => u.toLowerCase() === uniqueId)) return false;

  // MVP 목록에 있으면 항상 허용 (독립 엔진 사용)
  if (config.allowMvpUsers && config.mvpUsers.some((u) => u.uniqueId.toLowerCase() === uniqueId)) return true;

  // All Users — 누구든 허용
  if (config.allowNormal) return true;

  const followRole = Number(readField(raw, user, "followRole") ?? 0);
  const topGifterRank = Number(readField(raw, user, "topGifterRank") ?? 0);
  const badgeLevel = readTeamMemberLevel(raw, user);
  const isModerator = detectModerator(raw, user);
  const isSubscriber = detectSubscriber(raw, user);
  const identity = raw?.["userIdentity"] as Record<string, unknown> | undefined;
  const isFollower = followRole >= 1 || Boolean(identity?.["isFollowerOfAnchor"]);
  // 팀멤버 = 주입된 팬클럽 레벨이 Min Level 이상. (이전 `|| userSceneTypes.includes(10)`는 레벨 무시 전원통과 → Min Level 무력화라 제거)
  const isTeamMember = badgeLevel >= config.teamMembersMinLevel;

  if (config.allowModerators && isModerator) return true;
  if (config.allowSubscribers && isSubscriber) return true;
  if (config.allowFollowers && isFollower) return true;
  if (config.allowTeamMembers && isTeamMember) return true;
  if (config.allowTopGifters && topGifterRank > 0 && topGifterRank <= config.topGiftersTopN) return true;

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
      // 외부 플랫폼 후원(슈퍼챗·투네이션·펀네이션) — 금액 이름 + 후원 메시지를 읽는다.
      if (e["platform"] && e["platform"] !== "tiktok") {
        const note = String(e["donationMessage"] ?? "").trim();
        return `${prefix}${giftName} 후원${note ? ". " + note : ""}`.slice(0, config.maxTextLength);
      }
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

// TikTok provider지만 Web Speech API로 처리할 voice ID
const WEB_SPEECH_TIKTOK_IDS = new Set(["default", "google_female", "google_male"]);

// 환경별 한국어 음성 우선순위 (Chromium → Edge Neural → Windows SAPI → macOS → 폴백)
const KOREAN_VOICE_PRIORITY = [
  "Google 한국어",
  "Microsoft Seoyeon Online (Natural) - Korean (Korea)",
  "Microsoft Heami Online (Natural) - Korean (Korea)",
  "Microsoft SunHi Online - Korean (Korea)",
  "Microsoft Seoyeon Desktop - Korean (Korea)",
  "Microsoft Heami Desktop - Korean (Korea)",
  "Yuna",
  "Sora",
];

// 즉시 합성 결과 캐시 — 큐에 들어오면 바로 합성 시작, 재생 차례엔 결과만 await
type SynthResult = { audioBase64?: string; audioBytes?: Uint8Array<ArrayBuffer>; audioMimeType?: string; audioUrl?: string; error?: string; useWebSpeech?: boolean; wsVoiceName?: string; rateApplied?: boolean; [key: string]: unknown };
const synthCache = new Map<string, Promise<SynthResult>>();

// 재생 1건 동안 미리 합성해 둘 다음 항목 수. 1이면 채팅 도착 간격이 재생 시간보다
// 짧을 때 합성이 재생에 가려지지 못해 큐가 밀리고 스테일 드롭으로 이어진다.
// 캐시 상한(8)보다 낮게 둬서, 스테일로 버려질 항목까지 합성하는 낭비는 피한다.
const PREFETCH_DEPTH = 3;

// 반복 문구 즉시 재생 캐시 — Blob 최대 100개, LRU 방식
const audioCache = new Map<string, Blob>();

// rate(속도)를 합성 단계에서 이미 굽는 provider — 재생 playbackRate를 1.0으로 둬야 함(이중적용 방지).
// (pitch는 안 구워 detune은 그대로 적용.) edge는 별도로 result.rateApplied=true로 처리됨.
const RATE_BAKED_PROVIDERS = new Set(["tikketonic", "supertone", "supertone-clone", "qwen3-tts"]);

// 랜덤 보이스 — 현재 provider 음성 풀에서 무작위로 하나 골라 해당 voiceId 필드를 덮어쓴 cfg 반환.
// TikTok/Edge/브라우저(webspeech)만 지원. 동적·기타 provider는 풀이 없어 고정 음성 그대로 유지(폴백).
// rolled id는 기존 cfg 필드를 그대로 덮으므로 isWebSpeechTiktok 등 후속 분기가 정상 동작.
export function applyRandomVoice(cfg: TTSConfig): TTSConfig {
  let field: "tiktokVoiceId" | "edgeVoiceName" | "voiceName";
  let pool: string[];
  switch (cfg.provider) {
    case "tiktok": field = "tiktokVoiceId"; pool = TIKTOK_VOICE_IDS; break;
    case "edge": field = "edgeVoiceName"; pool = EDGE_VOICE_IDS; break;
    case "webspeech": field = "voiceName"; pool = cachedVoices.map((v) => v.name); break;
    default: return cfg; // supertone/tikketone/tikketonic/qwen 등 — 고정 음성 폴백
  }
  if (pool.length === 0) return cfg;
  const pick = pool[Math.floor(Math.random() * pool.length)];
  return { ...cfg, [field]: pick };
}

// 지금 cfg 가 가리키는 음성 id. 캐시 키의 재료다.
export function voiceIdOf(cfg: TTSConfig): string {
  switch (cfg.provider) {
    case "tiktok": return cfg.tiktokVoiceId ?? "";
    case "edge": return cfg.edgeVoiceName ?? "";
    case "webspeech": return cfg.voiceName ?? "";
    case "supertone": return cfg.supertoneVoiceId ?? "";
    case "supertone-clone": return cfg.supertoneCloneVoiceId ?? "";
    case "tikketone": return cfg.tikketoneVoiceId ?? "";
    case "tikketonic": return `${cfg.tikketonicVoice ?? ""}:${cfg.tikketonicStyle ?? ""}:${cfg.tikketonicLang ?? ""}`;
    default: return `${cfg.googleSpeechV2Lang ?? ""}:${cfg.googleSpeechV2Gender ?? ""}`;
  }
}

// 랜덤으로 굴린 음성 id 를 cfg 에 다시 박는다. applyRandomVoice 와 같은 필드 대응.
export function applyVoiceId(cfg: TTSConfig, voiceId: string): TTSConfig {
  switch (cfg.provider) {
    case "tiktok": return { ...cfg, tiktokVoiceId: voiceId };
    case "edge": return { ...cfg, edgeVoiceName: voiceId };
    case "webspeech": return { ...cfg, voiceName: voiceId };
    default: return cfg;
  }
}

// 합성 캐시 키. 예전 키는 음성 id 를 안 담아 랜덤 보이스에서 남의 음성 결과가 나올 수 있었고,
// 그래서 랜덤이면 캐시를 통째로 건너뛰었다. 건너뛰면 미리 합성이 무용지물이 되어
// **모든 합성이 재생 차례에(큐를 잠근 채) 일어난다** — 느린 응답 하나가 뒤 채팅을 다 날리는 원인.
export function makeSynthCacheKey(text: string, cfg: TTSConfig): string {
  return `${cfg.provider}|${voiceIdOf(cfg)}|${text}`;
}

export function makeAudioCacheKey(text: string, cfg: TTSConfig): string {
  return `${cfg.provider}|${voiceIdOf(cfg)}|${cfg.rate}|${cfg.pitch}|${text}`;
}

function saveToAudioCache(key: string, blob: Blob): void {
  if (audioCache.size >= 100) {
    const oldest = audioCache.keys().next().value;
    if (oldest) audioCache.delete(oldest);
  }
  audioCache.set(key, blob);
}

function speakFromAudioCache(
  cfg: TTSConfig,
  cacheKey: string,
  cachedBlob: Blob,
  stopAudioRef: { current: (() => void) | null },
  isSpeakingRef: { current: boolean },
  onDone: () => void,
  onFallback: () => void,
): void {
  const blobUrl = URL.createObjectURL(cachedBlob);
  const audio = new Audio(blobUrl);
  audio.volume = cfg.volume;
  const cleanup = () => { URL.revokeObjectURL(blobUrl); stopAudioRef.current = null; };
  // onerror 와 play() 거부는 **둘 다** 날 수 있다. 가드가 없으면 onFallback 이 두 번 돌아
  // speakExternal 이 동시에 두 개 뜨고, 뒤엣것이 stopAudioRef 를 덮어써 한 발화가 통째로 사라진다.
  let done = false;
  const once = (fn: () => void) => (): void => { if (done) return; done = true; fn(); };
  stopAudioRef.current = once(() => { audio.pause(); audio.src = ""; cleanup(); isSpeakingRef.current = false; onDone(); });
  audio.onended = once(() => { cleanup(); isSpeakingRef.current = false; onDone(); });
  const failOver = once(() => {
    console.error("[tts] audio cache playback failed, evicting and retrying:", cacheKey.slice(0, 60));
    audioCache.delete(cacheKey);
    cleanup();
    onFallback();
  });
  audio.onerror = failOver;
  void audio.play().catch(failOver);
}

// MDN 패턴: Chrome은 voiceschanged 이벤트 전까지 getVoices() → [] 반환
// speak 시점이 아닌 로딩 시점에 캐시해야 음성 누락 방지
let cachedVoices: SpeechSynthesisVoice[] = [];

function loadVoices(): void {
  cachedVoices = speechSynthesis.getVoices();
}

function pickKoreanVoice(): SpeechSynthesisVoice | null {
  for (const name of KOREAN_VOICE_PRIORITY) {
    const v = cachedVoices.find((v) => v.name === name);
    if (v) return v;
  }
  return cachedVoices.find((v) => v.lang.startsWith("ko")) ?? null;
}

function prefetchSynth(text: string, cfg: TTSConfig): void {
  if (cfg.provider === "webspeech") return; // 동기 합성, prefetch 불필요
  // 토큰/키 없으면 prefetch 스킵 (401 방지)
  if ((cfg.provider === "supertone" || cfg.provider === "supertone-clone") && !cfg.supertoneToken?.trim()) return;
  // Supertone은 호출 비용이 높아 prefetch가 rate limit 악화 — 차례 올 때 합성
  if (cfg.provider === "supertone" || cfg.provider === "supertone-clone") return;
  if ((cfg.provider as string) === "google" && !cfg.googleSpeechV2Key?.trim()) return;
  // 8개까지만 미리 합성해 둔다(rate limit 방지). 넘치면 **가장 오래된 것을 버린다** —
  // 예전처럼 그냥 return 하면 스테일 드롭으로 재생되지 못한 항목의 결과가 캐시에 영영 남아
  // 8칸이 차고, 그 뒤로 미리 합성이 세션 내내 죽는다(= 원래 증상으로 되돌아감).
  while (synthCache.size >= 8) {
    const oldest = synthCache.keys().next().value;
    if (oldest === undefined) break;
    synthCache.delete(oldest);
  }
  const cacheKey = makeSynthCacheKey(text, cfg);
  if (synthCache.has(cacheKey)) return;
  const tikke = (window as unknown as TikkeWindow).tikke;
  if (!tikke?.tts?.synthesize) return;
  const promise = tikke.tts.synthesize({
    provider: cfg.provider, text,
    tiktokSessionId: cfg.tiktokSessionId, tiktokVoiceId: cfg.tiktokVoiceId,
    edgeVoiceName: cfg.edgeVoiceName,
    googleSpeechV2Key: cfg.googleSpeechV2Key, googleSpeechV2Lang: cfg.googleSpeechV2Lang,
    googleSpeechV2Gender: cfg.googleSpeechV2Gender, googleSpeechV2Speed: cfg.googleSpeechV2Speed,
    googleSpeechV2Pitch: cfg.googleSpeechV2Pitch,
    rate: cfg.rate, pitch: cfg.pitch,
    supertoneToken: cfg.supertoneToken, supertoneVoiceId: cfg.supertoneVoiceId,
    supertoneCloneVoiceId: cfg.supertoneCloneVoiceId,
    supertoneStyle: cfg.supertoneStyle, supertoneModel: cfg.supertoneModel,
    supertoneLanguage: cfg.supertoneLanguage,
    tikketoneVoiceId: cfg.tikketoneVoiceId,
    typecastVoiceId: cfg.typecastVoiceId,
  });
  // 거부를 여기서 삼킨다 — 아무도 안 기다리는 사이(스테일로 버려짐 등) 거부하면
  // unhandled rejection 이 된다. error 로 바꿔 두면 재생 차례에 평소 경로로 처리된다.
  synthCache.set(cacheKey, promise.catch((e) => ({ error: String(e) })));
}

// ── Hook ──────────────────────────────────────────────────────────────────────

export function useTTSEngine(): void {
  // 모든 PIP 창에서 빠진다. 예전엔 chatpip 만 봐서 미니게임 PIP 에서 중복 실행됐다.
  const isPip = isPipWindow();

  // 일반 큐 처리용
  const isSpeakingRef = useRef(false);
  const utteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const stopAudioRef = useRef<(() => void) | null>(null);
  // MVP 독립 큐 처리용
  const isMvpSpeakingRef = useRef(false);
  const mvpUtteranceRef = useRef<SpeechSynthesisUtterance | null>(null);
  const mvpStopAudioRef = useRef<(() => void) | null>(null);

  // 양쪽 큐 함수 ref — 콜백에서 cross-trigger용 (호이스팅 회피)
  const processQueueRef = useRef<() => void>(() => {});
  const processMvpQueueRef = useRef<() => void>(() => {});
  const triggerBoth = (): void => {
    processQueueRef.current();
    processMvpQueueRef.current();
  };

  const configRef = useRef<TTSConfig>(useTTSStore.getState().config);

  useEffect(() => {
    return useTTSStore.subscribe((state) => {
      configRef.current = state.config;
    });
  }, []);

  // MDN 패턴: 즉시 + voiceschanged 이벤트 — Chrome은 비동기 로딩
  useEffect(() => {
    loadVoices();
    speechSynthesis.addEventListener("voiceschanged", loadVoices);
    return () => speechSynthesis.removeEventListener("voiceschanged", loadVoices);
  }, []);

  const processQueue = useCallback((): void => {
    // 일반 ↔ MVP 큐 단일 락 공유 — 동시 재생 방지
    if (isSpeakingRef.current || isMvpSpeakingRef.current) return;
    const state = useTTSStore.getState();
    if (state.queue.length === 0) {
      state.setSpeaking(false);
      state.setCurrentItem(null);
      return;
    }

    const item = state.dequeue();
    // 묵은 항목 전부 스킵돼 큐가 빈 경우 — speaking/currentItem 리셋(UI 잔존 방지)
    if (!item) { state.setSpeaking(false); state.setCurrentItem(null); return; }

    isSpeakingRef.current = true;
    state.setSpeaking(true);
    state.setCurrentItem(item);

    const baseCfg = configRef.current;
    // 음성은 큐에 넣을 때 이미 굴렸다. 그때의 provider 와 지금이 같을 때만 쓴다
    // (도중에 provider 를 바꾸면 그 id 는 남의 엔진 것이다).
    const cfg = item.voiceId && item.voiceProvider === baseCfg.provider
      ? applyVoiceId(baseCfg, item.voiceId)
      : baseCfg;

    // 다음 항목들 즉시 prefetch — 현재 재생 중에 미리 합성 완료.
    // 키에 음성 id 가 들어가므로 랜덤 모드도 그 항목이 굴린 음성으로 미리 합성한다.
    for (const nextItem of useTTSStore.getState().queue.slice(0, PREFETCH_DEPTH)) {
      const nextCfg = nextItem.voiceId && nextItem.voiceProvider === baseCfg.provider
        ? applyVoiceId(baseCfg, nextItem.voiceId)
        : baseCfg;
      prefetchSynth(nextItem.text, nextCfg);
    }

    let text = item.text;
    if (cfg.filterEmoji) text = stripEmoji(text);
    if (cfg.profanityFilter) text = applyProfanityFilter(text);
    if (!text.trim()) { isSpeakingRef.current = false; useTTSStore.getState().setCurrentItem(null); triggerBoth(); return; }

    const isWebSpeechTiktok = cfg.provider === "tiktok" &&
      (WEB_SPEECH_TIKTOK_IDS.has(cfg.tiktokVoiceId) || cfg.tiktokVoiceId.startsWith("webspeech:"));
    const useWebSpeech = cfg.provider === "webspeech" || isWebSpeechTiktok;

    if (useWebSpeech) {
      let wsVoiceName = cfg.provider === "webspeech" ? cfg.voiceName : "";
      if (isWebSpeechTiktok) {
        wsVoiceName = cfg.tiktokVoiceId.startsWith("webspeech:")
          ? cfg.tiktokVoiceId.slice(10)
          : (pickKoreanVoice()?.name ?? "");
      }
      const overrideCfg = { ...cfg, provider: "webspeech" as const, voiceName: wsVoiceName };
      speakWebSpeech(text, overrideCfg, utteranceRef, isSpeakingRef, () => {
        useTTSStore.getState().setCurrentItem(null);
        triggerBoth();
      });
    } else {
      const acKey = makeAudioCacheKey(text, cfg);
      const cachedBlob = audioCache.get(acKey);
      if (cachedBlob) {
        speakFromAudioCache(cfg, acKey, cachedBlob, stopAudioRef, isSpeakingRef, () => {
          useTTSStore.getState().setCurrentItem(null);
          triggerBoth();
        }, () => {
          speakExternal(text, cfg, stopAudioRef, isSpeakingRef, () => {
            useTTSStore.getState().setCurrentItem(null);
            triggerBoth();
          }).catch((e) => console.error("[tts] speakExternal error:", e));
        });
      } else {
        speakExternal(text, cfg, stopAudioRef, isSpeakingRef, () => {
          useTTSStore.getState().setCurrentItem(null);
          triggerBoth();
        }).catch((e) => console.error("[tts] speakExternal error:", e));
      }
    }
  }, []);

  const processMvpQueue = useCallback((): void => {
    // 일반 ↔ MVP 큐 단일 락 공유 — 동시 재생 방지
    if (isSpeakingRef.current || isMvpSpeakingRef.current) return;
    const state = useTTSStore.getState();
    if (state.mvpQueue.length === 0) {
      state.setMvpSpeaking(false);
      state.setMvpCurrentItem(null);
      return;
    }

    const item = state.dequeueMvp();
    if (!item) { state.setMvpSpeaking(false); state.setMvpCurrentItem(null); return; }

    isMvpSpeakingRef.current = true;
    state.setMvpSpeaking(true);
    state.setMvpCurrentItem(item);

    const cfg = configRef.current;

    // 다음 MVP 항목들 즉시 prefetch
    for (const nextMvpItem of useTTSStore.getState().mvpQueue.slice(0, PREFETCH_DEPTH)) {
      prefetchSynth(nextMvpItem.text, cfg);
    }

    let text = item.text;
    if (cfg.filterEmoji) text = stripEmoji(text);
    if (cfg.profanityFilter) text = applyProfanityFilter(text);
    if (!text.trim()) { isMvpSpeakingRef.current = false; useTTSStore.getState().setMvpCurrentItem(null); triggerBoth(); return; }

    // 해당 사용자의 개별 MVP 설정 조회
    const mvpUser = item.mvpUniqueId
      ? cfg.mvpUsers.find((u) => u.uniqueId.toLowerCase() === item.mvpUniqueId!.toLowerCase())
      : undefined;
    const mvpCfg: TTSConfig = mvpUser?.provider
      ? {
          ...cfg,
          provider: mvpUser.provider as TTSConfig["provider"],
          voiceName: mvpUser.voiceName || cfg.voiceName,
          tiktokVoiceId: mvpUser.tiktokVoiceId || cfg.tiktokVoiceId,
          edgeVoiceName: mvpUser.edgeVoiceName || cfg.edgeVoiceName,
          supertoneVoiceId: mvpUser.supertoneVoiceId || cfg.supertoneVoiceId,
          supertoneStyle: mvpUser.supertoneStyle || cfg.supertoneStyle,
          supertoneLanguage: mvpUser.supertoneLanguage || cfg.supertoneLanguage,
          supertoneModel: mvpUser.supertoneModel || cfg.supertoneModel,
          rate: mvpUser.rate ?? cfg.rate,
          pitch: mvpUser.pitch ?? cfg.pitch,
          volume: mvpUser.volume ?? cfg.volume,
          // 메인 패널과 동일 설정 — per-user 값 우선, 빈 값이면 전역 폴백
          tiktokSessionId: mvpUser.tiktokSessionId || cfg.tiktokSessionId,
          supertoneToken: mvpUser.supertoneToken || cfg.supertoneToken,
          supertoneCloneVoiceId: mvpUser.supertoneCloneVoiceId || cfg.supertoneCloneVoiceId,
          tikketoneVoiceId: mvpUser.tikketoneVoiceId || cfg.tikketoneVoiceId,
          qwenVoiceId: mvpUser.qwenVoiceId || cfg.qwenVoiceId,
          tikketonicVoice: mvpUser.tikketonicVoice || cfg.tikketonicVoice,
          tikketonicStyle: mvpUser.tikketonicStyle || cfg.tikketonicStyle,
          tikketonicLang: mvpUser.tikketonicLang || cfg.tikketonicLang,
          tikketonicSteps: mvpUser.tikketonicSteps ?? cfg.tikketonicSteps,
          googleSpeechV2Key: mvpUser.googleSpeechV2Key || cfg.googleSpeechV2Key,
          googleSpeechV2Lang: mvpUser.googleSpeechV2Lang || cfg.googleSpeechV2Lang,
          googleSpeechV2Gender: mvpUser.googleSpeechV2Gender || cfg.googleSpeechV2Gender,
          googleSpeechV2Speed: mvpUser.googleSpeechV2Speed ?? cfg.googleSpeechV2Speed,
          googleSpeechV2Pitch: mvpUser.googleSpeechV2Pitch ?? cfg.googleSpeechV2Pitch,
        }
      : cfg;

    const isMvpWebSpeechTiktok = mvpCfg.provider === "tiktok" &&
      (WEB_SPEECH_TIKTOK_IDS.has(mvpCfg.tiktokVoiceId) || mvpCfg.tiktokVoiceId.startsWith("webspeech:"));
    const useMvpWebSpeech = mvpCfg.provider === "webspeech" || isMvpWebSpeechTiktok;

    if (useMvpWebSpeech) {
      let mvpWsVoiceName = mvpCfg.provider === "webspeech" ? mvpCfg.voiceName : "";
      if (isMvpWebSpeechTiktok) {
        mvpWsVoiceName = mvpCfg.tiktokVoiceId.startsWith("webspeech:")
          ? mvpCfg.tiktokVoiceId.slice(10)
          : (pickKoreanVoice()?.name ?? "");
      }
      const overrideMvpCfg = { ...mvpCfg, provider: "webspeech" as const, voiceName: mvpWsVoiceName };
      speakWebSpeech(text, overrideMvpCfg, mvpUtteranceRef, isMvpSpeakingRef, () => {
        useTTSStore.getState().setMvpCurrentItem(null);
        triggerBoth();
      });
    } else {
      const acKey = makeAudioCacheKey(text, mvpCfg);
      const cachedBlob = audioCache.get(acKey);
      if (cachedBlob) {
        speakFromAudioCache(mvpCfg, acKey, cachedBlob, mvpStopAudioRef, isMvpSpeakingRef, () => {
          useTTSStore.getState().setMvpCurrentItem(null);
          triggerBoth();
        }, () => {
          speakExternal(text, mvpCfg, mvpStopAudioRef, isMvpSpeakingRef, () => {
            useTTSStore.getState().setMvpCurrentItem(null);
            triggerBoth();
          }).catch((e) => console.error("[tts] speakExternal(mvp) error:", e));
        });
      } else {
        speakExternal(text, mvpCfg, mvpStopAudioRef, isMvpSpeakingRef, () => {
          useTTSStore.getState().setMvpCurrentItem(null);
          triggerBoth();
        }).catch((e) => console.error("[tts] speakExternal(mvp) error:", e));
      }
    }
  }, []);

  // ref에 최신 함수 저장 — triggerBoth가 항상 최신 호출
  processQueueRef.current = processQueue;
  processMvpQueueRef.current = processMvpQueue;

  // Subscribe to TikTok events
  useEffect(() => {
    if (isPip) return;
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.events?.onEvent) return;

    return tikke.events.onEvent((event: TikkeEvent) => {
      const cfg = configRef.current;
      if (!cfg.enabled) return;

      const text = formatEventText(event, cfg);
      if (!text) return;

      const mvpUser = getMvpUser(event, cfg);
      const isMvp = mvpUser !== null;
      const e = event as unknown as Record<string, unknown>;
      const userUniqueId = String((e["user"] as Record<string, unknown> | undefined)?.["uniqueId"] ?? "");
      // 랜덤 보이스는 **여기서** 굴린다. 재생 차례에 굴리면 미리 합성이 어느 음성으로
      // 돌지 알 수 없어 그 결과를 못 쓴다 — 그래서 모든 합성이 큐를 잠근 채 일어났다.
      // MVP 는 사용자별 고정 음성이므로 굴리지 않는다(MVP 재생 경로는 자기 설정만 읽는다).
      const doRoll = cfg.randomVoice && !isMvp;
      const rolled = doRoll ? applyRandomVoice(cfg) : cfg;
      const item: TTSQueueItem = {
        id: event.id,
        text,
        eventType: event.type,
        timestamp: event.timestamp,
        isMvp,
        mvpUniqueId: isMvp ? userUniqueId : undefined,
        voiceId: doRoll ? voiceIdOf(rolled) : undefined,
        voiceProvider: doRoll ? cfg.provider : undefined,
      };

      // 즉시 합성 시작 (큐에 들어오자마자 API 호출 → 재생 차례엔 결과만 await)
      prefetchSynth(text, rolled);

      if (isMvp) {
        useTTSStore.getState().enqueueMvp(item);
        processMvpQueue();
      } else {
        useTTSStore.getState().enqueue(item);
        processQueue();
      }
    });
  }, [processQueue]);

  // Load config from settings — 프리셋 적용 시에도 재호출
  const loadConfig = useCallback(async () => {
    const tikke = (window as unknown as TikkeWindow).tikke;
    if (!tikke?.settings) { useTTSStore.getState().setLoaded(true); return; }
    const all = await tikke.settings.getAll() as Record<string, unknown>;
    const s = useTTSStore.getState();

    // 제거된 한글 불가 음성을 저장해둔 설정 마이그레이션 — 그대로 두면 매 발화 Edge "오디오 없음" 에러.
    // 멤버십 검증이 아니라 "제거한 ID만" 교체 → ko-KR-JiMinNeural 같은 정상 음성은 건드리지 않음.
    const rawTiktokVoiceId = String(all["ttsTiktokVoiceId"] ?? "gspeech:ko-KR:female");
    const tiktokVoiceId = REMOVED_VOICE_IDS.has(rawTiktokVoiceId) ? "gspeech:ko-KR:female" : rawTiktokVoiceId;
    if (tiktokVoiceId !== rawTiktokVoiceId) void tikke.settings.set("ttsTiktokVoiceId", tiktokVoiceId);
    const rawEdgeVoiceName = String(all["ttsEdgeVoiceName"] ?? "ko-KR-SunHiNeural");
    const edgeVoiceName = REMOVED_VOICE_IDS.has(rawEdgeVoiceName) ? "ko-KR-SunHiNeural" : rawEdgeVoiceName;
    if (edgeVoiceName !== rawEdgeVoiceName) void tikke.settings.set("ttsEdgeVoiceName", edgeVoiceName);
    const rawMvpUsers: MvpUser[] = (() => {
      const v = all["ttsMvpUsers"];
      if (Array.isArray(v)) return v as MvpUser[];
      try { return JSON.parse(String(v ?? "[]")) as MvpUser[]; }
      catch { return []; }
    })();
    let mvpMigrated = false;
    const mvpUsers = rawMvpUsers.map((u) => {
      // 구버전 저장 user는 새로 추가된 필드가 없음 → 기본값 머지로 undefined 방지(슬라이더/패널/합성 크래시 차단)
      const nu = { ...DEFAULT_MVP_USER, ...u };
      if (REMOVED_VOICE_IDS.has(u.tiktokVoiceId)) { nu.tiktokVoiceId = "gspeech:ko-KR:female"; mvpMigrated = true; }
      if (REMOVED_VOICE_IDS.has(u.edgeVoiceName)) { nu.edgeVoiceName = "ko-KR-SunHiNeural"; mvpMigrated = true; }
      return nu;
    });
    if (mvpMigrated) void tikke.settings.set("ttsMvpUsers", JSON.stringify(mvpUsers));

    s.setConfig({
        enabled: Boolean(all["ttsEnabled"] ?? true),
        provider: (String(all["ttsProvider"] ?? "tiktok")) as import("../stores/ttsStore").TTSProvider,
        randomVoice: Boolean(all["ttsRandomVoice"] ?? false),
        voiceName: String(all["ttsVoiceName"] ?? ""),
        rate: Number(all["ttsRate"] ?? 1.0),
        pitch: Number(all["ttsPitch"] ?? 1.0),
        volume: Number(all["ttsVolume"] ?? 1.0),
        tiktokSessionId: String(all["ttsTiktokSessionId"] ?? ""),
        tiktokVoiceId,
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
        filterEmoji: Boolean(all["ttsFilterEmoji"] ?? false),
        allowNormal: Boolean(all["ttsAllowNormal"] ?? true),
        allowFollowers: Boolean(all["ttsAllowFollowers"] ?? true),
        allowSubscribers: Boolean(all["ttsAllowSubscribers"] ?? true),
        allowModerators: Boolean(all["ttsAllowModerators"] ?? true),
        allowTeamMembers: Boolean(all["ttsAllowTeamMembers"] ?? true),
        teamMembersMinLevel: Number(all["ttsTeamMembersMinLevel"] ?? 1),
        allowTopGifters: Boolean(all["ttsAllowTopGifters"] ?? true),
        topGiftersTopN: Number(all["ttsTopGiftersTopN"] ?? 3),
        allowMvpUsers: Boolean(all["ttsAllowMvpUsers"] ?? false),
        edgeVoiceName,
        googleSpeechV2Key: String(all["ttsGoogleSpeechV2Key"] ?? ""),
        googleSpeechV2Lang: String(all["ttsGoogleSpeechV2Lang"] ?? "ko-KR"),
        googleSpeechV2Gender: (String(all["ttsGoogleSpeechV2Gender"] ?? "female")) as "female" | "male",
        googleSpeechV2Speed: Number(all["ttsGoogleSpeechV2Speed"] ?? 0.50),
        googleSpeechV2Pitch: Number(all["ttsGoogleSpeechV2Pitch"] ?? 0.50),
        supertoneToken: String(all["ttsSupertoneToken"] ?? ""),
        supertoneVoiceId: String(all["ttsSupertoneVoiceId"] ?? ""),
        supertoneCloneVoiceId: String(all["ttsSupertoneCloneVoiceId"] ?? ""),
        supertoneStyle: String(all["ttsSupertoneStyle"] ?? ""),
        supertoneModel: String(all["ttsSupertoneModel"] ?? "sona_speech_1"),
        supertoneLanguage: String(all["ttsSupertoneLanguage"] ?? "ko"),
        tikketoneVoiceId: String(all["ttsTikketoneVoiceId"] ?? ""),
        tikketonicVoice: String(all["ttsTikketonicVoice"] ?? "M1"),
        tikketonicStyle: String(all["ttsTikketonicStyle"] ?? ""),
        tikketonicLang: String(all["ttsTikketonicLang"] ?? "ko"),
        tikketonicSteps: Number(all["ttsTikketonicSteps"] ?? 8),
        mvpUsers,
        blockedUsers: (() => {
          const v = all["ttsBlockedUsers"];
          if (Array.isArray(v)) return v as string[];
          try { return JSON.parse(String(v ?? "[]")) as string[]; }
          catch { return []; }
        })(),
    });
    s.setLoaded(true);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // loadConfig ends

  useEffect(() => { void loadConfig(); }, [loadConfig]);

  // 프리셋 적용 시 config 리로드
  useEffect(() => {
    const handler = () => { void loadConfig(); };
    window.addEventListener("tikke:preset:applied", handler);
    return () => window.removeEventListener("tikke:preset:applied", handler);
  }, [loadConfig]);

  // Receive TTS speak requests from main process (e.g. command engine)
  useEffect(() => {
    if (isPip) return;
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
  utterance.lang = "ko-KR";
  utterance.rate = cfg.rate;
  utterance.pitch = cfg.pitch;
  utterance.volume = cfg.volume;

  // cachedVoices 사용 (voiceschanged 이후 보장) — speak 시점 getVoices() 호출 금지
  const voice = cfg.voiceName
    ? (cachedVoices.find((v) => v.name === cfg.voiceName) ?? pickKoreanVoice())
    : pickKoreanVoice();
  if (voice) utterance.voice = voice;

  // Chrome/Electron bug: 발화 ~15s 이상 시 speechSynthesis 묵음 정지
  // pause→resume 주기 호출로 방지
  const watchdog = window.setInterval(() => {
    if (!speechSynthesis.speaking) { clearInterval(watchdog); return; }
    speechSynthesis.pause();
    speechSynthesis.resume();
  }, 14000);

  utterance.onend = () => {
    clearInterval(watchdog);
    isSpeakingRef.current = false;
    onDone();
  };
  utterance.onerror = (e) => {
    clearInterval(watchdog);
    if (e.error !== "interrupted") console.error("[tts] utterance error:", e.error);
    isSpeakingRef.current = false;
    onDone();
  };

  utteranceRef.current = utterance;
  speechSynthesis.speak(utterance);
}

// suspended AudioContext(앱 백그라운드 중 생성) 방어 — resume + 재생시간 기반 타임아웃.
// onended가 영원히 안 오면 isSpeakingRef가 true로 고착돼 TTS 큐 전체가 영구 정지하던 버그 방지.
async function playBufferSafe(audioCtx: AudioContext, source: AudioBufferSourceNode): Promise<void> {
  // resume() 를 안 기다리면 벽시계 워치독이 재생보다 먼저 돌 수 있다. 방송 중 앱은 계속 뒤에
  // 있어(backgroundThrottling 유지) 컨텍스트가 suspended 로 시작하는 게 정상 상태다.
  // 그 사이 워치독이 source.stop() 을 때리면 소리는 안 나고 onDone 만 돌아 발화가 조용히 사라진다.
  if (audioCtx.state === "suspended") {
    try { await audioCtx.resume(); } catch { /* 재생은 그래도 시도한다 */ }
  }
  const durMs = ((source.buffer?.duration ?? 0) / (source.playbackRate.value || 1)) * 1000 + 5000;
  return new Promise<void>((resolve) => {
    let done = false;
    const finish = (): void => { if (done) return; done = true; clearTimeout(t); void audioCtx.close(); resolve(); };
    source.onended = finish;
    source.start(0);
    // 타이머는 start() 뒤에 건다 — resume 대기 시간이 재생 예산을 갉아먹지 않게.
    const t = setTimeout(() => { console.warn("[tts] playback watchdog fired"); try { source.stop(); } catch { /* already stopped */ } finish(); }, durMs);
  });
}

async function speakExternal(
  text: string,
  cfg: TTSConfig,
  stopAudioRef: { current: (() => void) | null },
  isSpeakingRef: { current: boolean },
  onDone: () => void,
): Promise<void> {
  try {
    await speakExternalInner(text, cfg, stopAudioRef, isSpeakingRef, onDone);
  } catch (e) {
    // 미포착 예외(IPC 거부 등)로 isSpeakingRef가 true 고착 → 큐 영구 정지 방지
    console.error("[tts] speakExternal uncaught:", e);
    isSpeakingRef.current = false;
    onDone();
  }
}

async function speakExternalInner(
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

  // 키에 음성 id 가 들어가므로 랜덤 모드에서도 그대로 읽는다(예전엔 voice-blind 라 통째로 건너뛰었다).
  const cacheKey = makeSynthCacheKey(text, cfg);
  const cached = synthCache.get(cacheKey);
  if (cached) synthCache.delete(cacheKey);
  const result = await (cached ?? tikke.tts.synthesize({
    provider: cfg.provider,
    text,
    tiktokSessionId: cfg.tiktokSessionId,
    tiktokVoiceId: cfg.tiktokVoiceId,
    edgeVoiceName: cfg.edgeVoiceName,
    googleSpeechV2Key: cfg.googleSpeechV2Key,
    googleSpeechV2Lang: cfg.googleSpeechV2Lang,
    googleSpeechV2Gender: cfg.googleSpeechV2Gender,
    googleSpeechV2Speed: cfg.googleSpeechV2Speed,
    googleSpeechV2Pitch: cfg.googleSpeechV2Pitch,
    rate: cfg.rate,
    pitch: cfg.pitch,
    supertoneToken: cfg.supertoneToken,
    supertoneVoiceId: cfg.supertoneVoiceId,
    supertoneCloneVoiceId: cfg.supertoneCloneVoiceId,
    supertoneStyle: cfg.supertoneStyle,
    supertoneModel: cfg.supertoneModel,
    supertoneLanguage: cfg.supertoneLanguage,
    tikketoneVoiceId: cfg.tikketoneVoiceId,
    tikketonicVoice: cfg.tikketonicVoice,
    tikketonicStyle: cfg.tikketonicStyle,
    tikketonicLang: cfg.tikketonicLang,
    tikketonicSteps: cfg.tikketonicSteps,
    typecastVoiceId: cfg.typecastVoiceId,
  }));


  // useWebSpeech: google_female 또는 webspeech:* — Web Speech API로 재생
  if (result.useWebSpeech) {
    let voiceName = result.wsVoiceName ?? "";
    if (!voiceName) {
      // google_female/default → Google 한국어 자동 선택
      voiceName = pickKoreanVoice()?.name ?? "";
    }
    // stopAudioRef는 "정지 함수"를 담는 ref다. 여기에 utterance를 넣으면 정지 핸들러가
    // stopAudioRef.current()를 호출할 때 TypeError가 나고, 그 뒤 정지 로직(큐 비우기 등)이
    // 통째로 건너뛰어진다. utterance는 지역 ref에 담고 stopAudioRef에는 정지 함수를 넣는다.
    const wsUtterRef: { current: SpeechSynthesisUtterance | null } = { current: null };
    stopAudioRef.current = () => { speechSynthesis.cancel(); wsUtterRef.current = null; };
    speakWebSpeech(text, { ...cfg, provider: "webspeech" as const, voiceName }, wsUtterRef, isSpeakingRef, onDone);
    return;
  }

  // audioUrl: fetch → blob URL → <audio> 재생
  // tts-proxy:// 커스텀 스킴은 Chromium 미디어 파이프라인 직접 사용 불가
  // → renderer fetch() (corsEnabled 스킴 허용) → blob URL 변환 후 재생
  if (result.audioUrl) {
    let blobUrl: string | null = null;
    try {
      const resp = await fetch(result.audioUrl);
      if (!resp.ok) throw new Error(`fetch ${resp.status}`);
      const blob = await resp.blob();
      blobUrl = URL.createObjectURL(blob);
    } catch (e) {
      console.error("[tts] audioUrl fetch failed:", e);
      isSpeakingRef.current = false;
      onDone();
      return;
    }
    await new Promise<void>((resolve) => {
      const audio = new Audio(blobUrl!);
      audio.volume = cfg.volume;
      stopAudioRef.current = () => { audio.pause(); audio.src = ""; URL.revokeObjectURL(blobUrl!); resolve(); };
      audio.onended = () => { stopAudioRef.current = null; URL.revokeObjectURL(blobUrl!); resolve(); };
      audio.onerror = () => { stopAudioRef.current = null; URL.revokeObjectURL(blobUrl!); resolve(); };
      void audio.play().catch(() => { URL.revokeObjectURL(blobUrl!); resolve(); });
    });
    isSpeakingRef.current = false;
    onDone();
    return;
  }

  // audioBytes + audioMimeType: Web Audio로 재생 → rate/pitch 적용 (gspeech 등)
  if (result.audioBytes && result.audioMimeType) {
    saveToAudioCache(makeAudioCacheKey(text, cfg), new Blob([result.audioBytes], { type: result.audioMimeType }));
    try {
      const audioCtx = new AudioContext();
      const audioBuffer = await audioCtx.decodeAudioData(new Uint8Array(result.audioBytes).buffer);
      const source = audioCtx.createBufferSource();
      source.buffer = audioBuffer;
      source.playbackRate.value = result.rateApplied ? 1.0 : cfg.rate;
      source.detune.value = result.rateApplied ? 0 : (cfg.pitch - 1.0) * 1200;
      const gain = audioCtx.createGain();
      gain.gain.value = cfg.volume;
      source.connect(gain);
      gain.connect(audioCtx.destination);
      stopAudioRef.current = () => { try { source.stop(); } catch { /* already stopped */ } void audioCtx.close(); };
      await playBufferSafe(audioCtx, source);
      stopAudioRef.current = null;
    } catch (e) {
      console.error("[tts] audioBytes web-audio error:", e);
    }
    isSpeakingRef.current = false;
    onDone();
    return;
  }

  // audioMimeType + audioBase64 fallback (다른 엔진용)
  if (result.audioMimeType && result.audioBase64) {
    const binary = atob(result.audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    const blob = new Blob([bytes], { type: result.audioMimeType });
    saveToAudioCache(makeAudioCacheKey(text, cfg), blob);
    const blobUrl = URL.createObjectURL(blob);
    await new Promise<void>((resolve) => {
      const audio = new Audio(blobUrl);
      audio.volume = cfg.volume;
      stopAudioRef.current = () => { audio.pause(); audio.src = ""; URL.revokeObjectURL(blobUrl); resolve(); };
      audio.onended = () => { stopAudioRef.current = null; URL.revokeObjectURL(blobUrl); resolve(); };
      audio.onerror = (e) => { console.error("[tts] blob audio error:", e); stopAudioRef.current = null; URL.revokeObjectURL(blobUrl); resolve(); };
      void audio.play().catch((e) => { console.error("[tts] blob play error:", e); URL.revokeObjectURL(blobUrl); resolve(); });
    });
    isSpeakingRef.current = false;
    onDone();
    return;
  }

  if (result.error || !result.audioBase64) {
    console.error("[tts] synthesize error:", result.error);
    isSpeakingRef.current = false;
    if (result.error === "rate_limited") await new Promise<void>(resolve => setTimeout(resolve, 3000));
    onDone();
    return;
  }

  try {
    const binary = atob(result.audioBase64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    // rateApplied=true: rate/pitch이 오디오에 이미 구워짐 → Blob 그대로 캐싱해도 소리 동일
    if (result.rateApplied) saveToAudioCache(makeAudioCacheKey(text, cfg), new Blob([bytes], { type: "audio/mpeg" }));
    // tikketonic(로컬 합성): rate는 합성에 구워져 캐시 재생 시 충실. pitch만 미구움이라
    // pitch=1일 때 캐싱(그땐 plain audio 재생 == 라이브). 반복 문구 ONNX 재추론 회피.
    else if (cfg.provider === "tikketonic" && cfg.pitch === 1) {
      saveToAudioCache(makeAudioCacheKey(text, cfg), new Blob([bytes], { type: "audio/wav" }));
    }

    const audioCtx = new AudioContext();
    const audioBuffer = await audioCtx.decodeAudioData(bytes.buffer);
    const source = audioCtx.createBufferSource();
    source.buffer = audioBuffer;
    // Edge TTS는 SSML에서 rate/pitch 적용 완료 → 후처리 스킵
    // tikketonic/supertone/supertone-clone/qwen3-tts는 rate를 합성 단계(speed=cfg.rate)에서 이미 구움
    // → 재생 playbackRate는 1.0으로(안 그러면 합성+재생 이중 적용). pitch는 미구움이라 detune은 그대로.
    const rateBaked = result.rateApplied || RATE_BAKED_PROVIDERS.has(cfg.provider);
    source.playbackRate.value = rateBaked ? 1.0 : cfg.rate;
    source.detune.value = result.rateApplied ? 0 : (cfg.pitch - 1.0) * 1200;
    const gain = audioCtx.createGain();
    gain.gain.value = cfg.volume;
    source.connect(gain);
    gain.connect(audioCtx.destination);

    stopAudioRef.current = () => {
      try { source.stop(); } catch { /* already stopped */ }
      void audioCtx.close();
    };

    await playBufferSafe(audioCtx, source);
    stopAudioRef.current = null;
  } catch (err) {
    console.error("[tts] audio playback error:", err);
  }

  isSpeakingRef.current = false;
  onDone();
}

export function stopTTS(): void {
  window.dispatchEvent(new Event("tikke:tts:stop"));
}
