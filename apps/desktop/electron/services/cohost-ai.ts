// 가상 코호스트 AI — 채팅 트리거 → LLM 응답 → TTS 출력. 보조 진행자 역할
import { net } from "electron";
import { getSetting } from "./settings";
import { eventBus } from "./event-bus";
import type { TikkeEvent } from "@tikke/shared";

void eventBus;

const GEMINI_MODEL = "gemini-2.0-flash";
const GROQ_MODEL = "llama-3.3-70b-versatile";
const GROQ_API = "https://api.groq.com/openai/v1/chat/completions";

type TriggerMode = "keyword" | "interval" | "auto";
type Provider = "gemini" | "groq";

interface CohostConfig {
  enabled: boolean;
  provider: Provider;
  apiKey: string;
  persona: string;
  triggerMode: TriggerMode;
  triggerWord: string;
  intervalSec: number;
  minChatGapSec: number;
  maxResponseChars: number;
  voiceProvider: "edge" | "tikketonic";
  voiceId: string;
}

const DEFAULT_PERSONA = "당신은 친근하고 재치 있는 라이브 방송 보조 진행자입니다. 시청자 채팅에 짧고 자연스러운 한국어로 응답하세요. 1~2문장 이내. 이모지 사용 가능하지만 절제. 라이브 분위기를 띄우는 데 집중.";

function loadConfig(): CohostConfig {
  const providerRaw = String(getSetting("cohostProvider" as never) ?? "gemini");
  const provider: Provider = (["gemini", "groq"] as const).includes(providerRaw as Provider)
    ? (providerRaw as Provider)
    : "gemini";
  return {
    enabled: !!getSetting("cohostEnabled" as never),
    provider,
    apiKey: String(getSetting("cohostApiKey" as never) ?? ""),
    persona: String(getSetting("cohostPersona" as never) ?? DEFAULT_PERSONA),
    triggerMode: (String(getSetting("cohostTriggerMode" as never) ?? "keyword") as TriggerMode),
    triggerWord: String(getSetting("cohostTriggerWord" as never) ?? "코호스트"),
    intervalSec: Number(getSetting("cohostIntervalSec" as never) ?? 90),
    minChatGapSec: Number(getSetting("cohostMinChatGapSec" as never) ?? 8),
    maxResponseChars: Number(getSetting("cohostMaxResponseChars" as never) ?? 80),
    voiceProvider: (String(getSetting("cohostVoiceProvider" as never) ?? "edge") as "edge" | "tikketonic"),
    voiceId: String(getSetting("cohostVoiceId" as never) ?? "ko-KR-SunHiNeural"),
  };
}

// 최근 채팅 컨텍스트 (LLM 입력용 짧은 메모리)
const recentChat: Array<{ nick: string; message: string; ts: number }> = [];
const RECENT_MAX = 8;

let lastResponseAt = 0;
let lastChatAt = 0;
let intervalTimer: ReturnType<typeof setInterval> | null = null;
let busy = false;

// 마지막 응답 (UI 디버그용)
let lastResponse: { input: string; output: string; ts: number; error?: string } | null = null;

export function getLastResponse(): typeof lastResponse {
  return lastResponse;
}

function pushRecentChat(nick: string, message: string): void {
  recentChat.push({ nick, message, ts: Date.now() });
  while (recentChat.length > RECENT_MAX) recentChat.shift();
}

async function callGemini(cfg: CohostConfig, userPrompt: string): Promise<string | null> {
  if (!cfg.apiKey) return null;
  try {
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${encodeURIComponent(cfg.apiKey)}`;
    const res = await net.fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: cfg.persona }] },
        contents: [{ role: "user", parts: [{ text: userPrompt }] }],
        generationConfig: {
          temperature: 0.85,
          maxOutputTokens: Math.ceil(cfg.maxResponseChars * 1.5),
        },
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      console.warn(`[cohost] Gemini HTTP ${res.status}: ${txt.slice(0, 200)}`);
      return null;
    }
    const json = (await res.json()) as { candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }> };
    const text = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "";
    return text.slice(0, cfg.maxResponseChars);
  } catch (err) {
    console.warn("[cohost] Gemini call error:", err);
    return null;
  }
}

async function callGroq(cfg: CohostConfig, userPrompt: string): Promise<string | null> {
  if (!cfg.apiKey) return null;
  try {
    const res = await net.fetch(GROQ_API, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${cfg.apiKey}` },
      body: JSON.stringify({
        model: GROQ_MODEL,
        messages: [
          { role: "system", content: cfg.persona },
          { role: "user", content: userPrompt },
        ],
        max_tokens: Math.ceil(cfg.maxResponseChars * 1.5),
        temperature: 0.85,
      }),
    });
    if (!res.ok) {
      const txt = await res.text();
      console.warn(`[cohost] Groq HTTP ${res.status}: ${txt.slice(0, 200)}`);
      return null;
    }
    const json = (await res.json()) as { choices?: Array<{ message?: { content?: string } }> };
    return (json.choices?.[0]?.message?.content?.trim() ?? "").slice(0, cfg.maxResponseChars);
  } catch (err) {
    console.warn("[cohost] Groq call error:", err);
    return null;
  }
}

async function callLLM(cfg: CohostConfig, userPrompt: string): Promise<string | null> {
  if (cfg.provider === "groq") return callGroq(cfg, userPrompt);
  return callGemini(cfg, userPrompt);
}

async function speakResponse(text: string, cfg: CohostConfig): Promise<void> {
  // 렌더러에 TTS 발사 요청 — 기존 TTS 파이프라인 재사용
  try {
    const { BrowserWindow } = await import("electron");
    for (const w of BrowserWindow.getAllWindows()) {
      if (!w.isDestroyed()) {
        w.webContents.send("tikke:cohost:speak", {
          text,
          voiceProvider: cfg.voiceProvider,
          voiceId: cfg.voiceId,
        });
      }
    }
  } catch (err) {
    console.warn("[cohost] speak error:", err);
  }
}

function buildPrompt(cfg: CohostConfig, currentMsg?: { nick: string; message: string }): string {
  const ctx = recentChat
    .slice(-5)
    .map((c) => `${c.nick}: ${c.message}`)
    .join("\n");
  if (currentMsg) {
    return `최근 채팅:\n${ctx}\n\n${currentMsg.nick}님이 방금 말했습니다: "${currentMsg.message}"\n자연스럽게 응답해 주세요.`;
  }
  return `최근 채팅 흐름:\n${ctx}\n\n분위기에 맞춰 짧은 한마디 던져 주세요. 너무 거창하지 않게.`;
}

async function respondNow(cfg: CohostConfig, trigger?: { nick: string; message: string }): Promise<void> {
  if (busy) return;
  const now = Date.now();
  if (now - lastResponseAt < cfg.minChatGapSec * 1000) return;
  busy = true;
  // 시도 시점에 쿨다운을 건다. 성공했을 때만 갱신하면 API 키가 틀리거나 네트워크가 끊겨
  // callLLM이 계속 null을 반환할 때 게이트가 영원히 열려 채팅마다 요청이 나간다.
  lastResponseAt = now;
  try {
    const prompt = buildPrompt(cfg, trigger);
    const output = await callLLM(cfg, prompt);
    if (!output) {
      lastResponse = { input: prompt, output: "", ts: now, error: "응답 없음 (API 키/네트워크 확인)" };
      return;
    }
    lastResponse = { input: prompt, output, ts: now };
    await speakResponse(output, cfg);
  } finally {
    busy = false;
  }
}

function handleChat(event: TikkeEvent): void {
  if (event.type !== "chat") return;
  const ev = event as TikkeEvent & { message?: string };
  const nick = event.user?.nickname || event.user?.uniqueId || "익명";
  const message = ev.message ?? "";
  if (!message) return;

  pushRecentChat(nick, message);
  lastChatAt = Date.now();

  const cfg = loadConfig();
  if (!cfg.enabled) return;

  // 자기 자신 응답 무시 (피드백 방지)
  if (event.user?.uniqueId === "cohost-ai") return;

  if (cfg.triggerMode === "keyword") {
    const word = cfg.triggerWord.trim();
    if (word && message.includes(word)) {
      void respondNow(cfg, { nick, message });
    }
  } else if (cfg.triggerMode === "auto") {
    // 모든 채팅마다 응답 (간격 제한만 적용)
    void respondNow(cfg, { nick, message });
  }
}

function intervalTick(): void {
  const cfg = loadConfig();
  if (!cfg.enabled || cfg.triggerMode !== "interval") return;
  const now = Date.now();
  // 마지막 채팅 발생 후 너무 오래면 응답 안 함 (라이브 죽었으면 SKIP)
  if (now - lastChatAt > 5 * 60 * 1000) return;
  void respondNow(cfg);
}

export function startCohost(): void {
  eventBus.subscribe("chat", handleChat);
  if (intervalTimer) clearInterval(intervalTimer);
  intervalTimer = setInterval(() => {
    const cfg = loadConfig();
    if (cfg.enabled && cfg.triggerMode === "interval") intervalTick();
  }, 10_000);
  console.log("[cohost] started");
}

// N5 — 단골 입장 자동 인사 (CRM 데이터 + LLM)
const greetSeen = new Map<string, number>(); // uniqueId → 마지막 인사 ts
const GREET_COOLDOWN_MS_PER_USER = 30 * 60 * 1000; // 같은 단골 30분 내 중복 인사 X
let lastGreetAt = 0;

interface ViewerCardLite {
  uniqueId: string;
  nickname?: string;
  tier?: string;
  totalDiamond?: number;
  visitCount?: number;
  giftCount?: number;
  tags?: string[];
  notes?: string;
  followerCount?: number;
  isVerified?: boolean;
  region?: string;
  lastSeen?: string;
}

export async function greetViewerAuto(card: ViewerCardLite): Promise<{ ok: boolean; output?: string; error?: string }> {
  const enabled = !!getSetting("cohostGreetEnabled" as never);
  if (!enabled) return { ok: false, error: "disabled" };

  const minTier = String(getSetting("cohostGreetMinTier" as never) ?? "regular").toLowerCase();
  const tierRank: Record<string, number> = { new: 0, regular: 1, vip: 2, legend: 3 };
  const cardRank = tierRank[(card.tier ?? "new").toLowerCase()] ?? 0;
  const minRank = tierRank[minTier] ?? 1;
  if (cardRank < minRank) return { ok: false, error: "below min tier" };

  // 사용자별 쿨다운
  if (!card.uniqueId) return { ok: false, error: "no uniqueId" };
  const now = Date.now();
  const prevAt = greetSeen.get(card.uniqueId) ?? 0;
  if (now - prevAt < GREET_COOLDOWN_MS_PER_USER) return { ok: false, error: "user cooldown" };

  // 전역 인사 간격 (도배 방지) — 마지막 인사 후 N초
  const greetGapSec = Number(getSetting("cohostGreetGapSec" as never) ?? 10);
  if (now - lastGreetAt < greetGapSec * 1000) return { ok: false, error: "global cooldown" };

  const cfg = loadConfig();
  if (!cfg.apiKey) return { ok: false, error: "API 키 없음" };

  // 프롬프트 구성
  const persona = String(getSetting("cohostGreetPersona" as never) ?? cfg.persona);
  const userParts: string[] = [];
  userParts.push(`단골 시청자가 입장했습니다. 짧고 자연스럽게 1문장 환영해 주세요.`);
  userParts.push(`- 닉네임: ${card.nickname ?? card.uniqueId}`);
  userParts.push(`- 등급: ${card.tier ?? "regular"}`);
  if (card.visitCount != null) userParts.push(`- 방문 ${card.visitCount}회째`);
  if (card.totalDiamond != null && card.totalDiamond > 0) userParts.push(`- 누적 후원 ${card.totalDiamond}💎`);
  if (card.tags && card.tags.length > 0) userParts.push(`- 태그: ${card.tags.join(", ")}`);
  if (card.notes) userParts.push(`- 메모: ${card.notes}`);
  if (card.lastSeen) {
    try {
      const lastD = new Date(card.lastSeen);
      const days = Math.floor((Date.now() - lastD.getTime()) / 86400000);
      if (days > 0) userParts.push(`- 지난번 방문: ${days}일 전`);
    } catch {}
  }
  userParts.push(`\n자연스럽게 1문장만. 이모지 1개 이내. 거창하지 않게.`);

  const tempCfg = { ...cfg, persona };
  const output = await callLLM(tempCfg, userParts.join("\n"));
  if (!output) return { ok: false, error: "응답 실패" };

  lastGreetAt = now;
  greetSeen.set(card.uniqueId, now);
  await speakResponse(output, cfg);
  lastResponse = { input: userParts.join("\n"), output, ts: now };
  return { ok: true, output };
}

export async function testRespond(): Promise<{ ok: boolean; output?: string; error?: string }> {
  const cfg = loadConfig();
  if (!cfg.apiKey) return { ok: false, error: `${cfg.provider} API 키 없음` };
  const prompt = buildPrompt(cfg, { nick: "테스터", message: "안녕하세요!" });
  const output = await callLLM(cfg, prompt);
  if (!output) return { ok: false, error: "응답 실패 — API 키/네트워크 확인" };
  await speakResponse(output, cfg);
  lastResponse = { input: prompt, output, ts: Date.now() };
  lastResponseAt = Date.now();
  return { ok: true, output };
}
