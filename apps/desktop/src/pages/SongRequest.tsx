// 유튜브 신청곡 — 큐 관리와 설정. 실제 재생은 오버레이(song-request.html)가 한다.
import React, { useCallback, useEffect, useState } from "react";
import { t, useLang } from "../i18n";
import { GiftPicker, type GiftRef } from "../components/GiftPicker";

interface SongItem {
  id: string; videoId: string; title: string; duration: number;
  uploader: string; requestedBy: string; addedAt: number;
}
interface SongFailure { at: number; nick: string; query: string; reason: string }
interface SongWindow {
  tikke?: {
    song?: {
      getState: () => Promise<{ current: SongItem | null; queue: SongItem[]; playing: boolean; tickets?: Array<{ uid: string; n: number }>; blocked?: string[]; failures?: SongFailure[] }>;
      skip: () => Promise<{ ok: boolean }>;
      remove: (id: string) => Promise<{ ok: boolean }>;
      clear: () => Promise<{ ok: boolean }>;
      clearBlocked: () => Promise<{ ok: boolean }>;
      clearFailures?: () => Promise<{ ok: boolean }>;
      resend: () => Promise<{ ok: boolean }>;
      reinstall?: () => Promise<{ ok: boolean }>;
      control: (action: "play" | "pause") => Promise<{ ok: boolean }>;
      add: (query: string) => Promise<{ ok: boolean; reason?: string }>;
      block: (videoId?: string) => Promise<{ ok: boolean }>;
      login: () => Promise<{ ok?: boolean; error?: string }>;
      openPlayer: (url: string) => Promise<{ ok?: boolean; error?: string; alreadyRunning?: boolean }>;
    };
    settings?: { get: (k: string) => Promise<unknown>; set: (k: string, v: unknown) => Promise<void> };
    cloudOverlay?: { getUrls: () => Promise<Record<string, string>> };
    clipboard?: { write: (text: string) => Promise<void> };
  };
}
const api = (): SongWindow["tikke"] => (window as unknown as SongWindow).tikke;

function fmt(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${String(s).padStart(2, "0")}`;
}

const C = { line: "var(--border)", dim: "var(--text-muted)", bg2: "rgba(255,255,255,0.03)", cyan: "var(--primary)" };

export function SongRequest(): React.ReactElement {
  useLang();
  const [state, setState] = useState<{
    current: SongItem | null; queue: SongItem[]; playing: boolean;
    tickets?: Array<{ uid: string; n: number }>; blocked?: string[]; failures?: SongFailure[];
  }>({ current: null, queue: [], playing: false });
  const [cfg, setCfg] = useState<Record<string, unknown>>({});
  // 오버레이 주소 — 이 주소를 TikTok LIVE Studio 브라우저 소스에 넣어야 곡이 재생된다.
  // 오버레이 페이지에도 카드가 있지만, 설정하다 바로 복사할 수 있게 여기에도 둔다.
  const [overlayUrl, setOverlayUrl] = useState("");
  const [copied, setCopied] = useState(false);
  // 슬라이더 표시값. 설정을 불러오면 맞춰 준다(0 도 유효한 값이라 ?? 로만 걸러야 한다).
  const [vol, setVol] = useState(100);
  // 방송인이 직접 담기 — 검색어 또는 유튜브 링크
  const [addQuery, setAddQuery] = useState("");
  const [adding, setAdding] = useState(false);
  const [addMsg, setAddMsg] = useState("");
  // 검색 구성요소(yt-dlp) 강제 재설치 — 자동 갱신이 못 잡는 손상 상태의 탈출구
  const [reinstalling, setReinstalling] = useState(false);
  const [reinstallMsg, setReinstallMsg] = useState("");

  useEffect(() => {
    api()?.cloudOverlay?.getUrls().then((u) => setOverlayUrl(u["유튜브 신청곡"] ?? "")).catch(() => {});
  }, []);

  function copyUrl(): void {
    void api()?.clipboard?.write(overlayUrl).then(() => {
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    });
  }

  // 시청자 신청 실패도 같은 표를 쓴다 — 사유가 화면에 그대로 보여야 원인을 찾을 수 있다.
  const REASON: Record<string, string> = {
    "not-found": "곡을 못 찾았습니다 — 검색어를 바꾸거나 유튜브 링크를 붙여 보세요.",
    "queue-full": "대기열이 가득 찼습니다.",
    "blocked": "차단한 곡이라 다시 담기지 않습니다. 차단 목록을 비우면 담을 수 있습니다.",
    "no-ytdlp": "검색 구성요소를 준비하지 못했습니다. 인터넷 연결을 확인하고 다시 시도하세요(첫 사용 시 약 17MB를 내려받습니다).",
    "yt-blocked": "유튜브가 검색을 막았습니다. 잠시 후 다시 시도하거나, 유튜브 링크를 직접 붙여 보세요.",
    "disabled": "‘신청곡 받기’가 꺼져 있습니다. 아래 설정에서 켜세요.",
    "cooldown": "쿨다운 중입니다.",
    "user-limit": "1인당 신청 수를 넘었습니다.",
    "too-long": "곡 길이 제한을 넘었습니다.",
    "permission": "신청 권한이 없는 등급입니다.",
    "no-ticket": "선물 티켓이 없습니다.",
  };

  async function handleAdd(): Promise<void> {
    const q = addQuery.trim();
    if (!q || adding) return;
    setAdding(true);
    setAddMsg("");
    try {
      const r = await api()?.song?.add(q);
      if (r?.ok) { setAddQuery(""); setAddMsg("담았습니다."); void load(); }
      else setAddMsg(REASON[String(r?.reason)] ?? "담지 못했습니다.");
    } catch { setAddMsg("담지 못했습니다."); }
    finally {
      setAdding(false);
      setTimeout(() => setAddMsg(""), 4000);
    }
  }

  async function handleReinstall(): Promise<void> {
    if (reinstalling) return;
    setReinstalling(true);
    setReinstallMsg("");
    try {
      const r = await api()?.song?.reinstall?.();
      setReinstallMsg(r?.ok ? "구성요소를 새로 받았습니다." : "다시 받지 못했습니다. 인터넷 연결을 확인해주세요.");
    } catch { setReinstallMsg("다시 받지 못했습니다. 인터넷 연결을 확인해주세요."); }
    finally {
      setReinstalling(false);
      setTimeout(() => setReinstallMsg(""), 5000);
    }
  }

  const load = useCallback(async () => {
    const s = await api()?.song?.getState();
    if (s) setState(s);
  }, []);

  useEffect(() => {
    void load();
    // 큐는 채팅으로 계속 바뀐다 — 화면에 있는 동안만 짧게 폴링한다(마운트 중에만 도므로 백그라운드 비용 없음)
    const h = setInterval(() => { void load(); }, 2000);
    return () => clearInterval(h);
  }, [load]);

  useEffect(() => {
    const keys = ["songRequestEnabled", "songRequestCommand", "songRequestCooldownSec",
      "songRequestMaxQueue", "songRequestPerUser", "songRequestMaxDurationSec",
      "songRequestPermission", "songRequestGiftEnabled", "songRequestGiftMinCoins",
      "songRequestGiftMatch", "songRequestGiftIds",
      // 표시·재생 설정도 같이 불러온다 — 빠지면 앱을 껐다 켤 때마다 토글이 꺼짐으로 보인다
      "songRequestShowThumb", "songRequestExternalPlayer", "songRequestVolume",
      "songRequestTtsAnnounce"];
    void Promise.all(keys.map((k) => api()?.settings?.get(k).then((v) => [k, v] as const)))
      .then((rows) => {
        const next = Object.fromEntries(rows.filter(Boolean) as Array<readonly [string, unknown]>);
        setCfg(next);
        const v = Number(next["songRequestVolume"]);
        if (Number.isFinite(v)) setVol(Math.max(0, Math.min(100, Math.round(v))));   // 0 도 유효한 값
      });
  }, []);

  // 지정 선물 목록 — 설정에는 JSON 문자열로 들어간다
  const giftList: GiftRef[] = (() => {
    try {
      const arr = JSON.parse(String(cfg["songRequestGiftIds"] ?? "[]")) as GiftRef[];
      return Array.isArray(arr) ? arr : [];
    } catch { return []; }
  })();
  const setGiftList = (list: GiftRef[]): void => setKey("songRequestGiftIds", JSON.stringify(list));

  const setKey = (k: string, v: unknown): void => {
    setCfg((c) => ({ ...c, [k]: v }));
    void api()?.settings?.set(k, v);
  };

  const num = (k: string, dflt: number): number => {
    const v = Number(cfg[k]);
    return Number.isFinite(v) && v > 0 ? v : dflt;
  };

  const row = (label: string, key: string, dflt: number, unit: string): React.ReactElement => (
    <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0" }}>
      <div style={{ flex: 1, fontSize: 13 }}>{t(label)}</div>
      <input type="number" min={1} value={num(key, dflt)}
        onChange={(e) => setKey(key, Number(e.target.value))}
        style={{ width: 90, padding: "5px 8px", background: "var(--surface-2)", border: `1px solid ${C.line}`,
          borderRadius: 6, color: "var(--text)", outline: "none", fontSize: 13 }} />
      <span style={{ fontSize: 12, color: C.dim, width: 30 }}>{t(unit)}</span>
    </div>
  );

  return (
    // 앱 셸의 <main> 이 overflow:hidden 이라 페이지가 **자기 스크롤 컨테이너를 직접 가져야** 한다.
    // 이게 없어서 아래쪽 설정이 잘리고 휠도 안 먹었다(다른 페이지는 전부 갖고 있다).
    // minWidth:0 은 flex 아이템이 콘텐츠 폭 아래로 줄어들게 — 없으면 좁은 창에서 우측이 잘린다.
    <div style={{ padding: 20, overflowY: "auto", flex: 1, minWidth: 0, minHeight: 0 }}>
      <div style={{ maxWidth: 900 }}>
      <h2 style={{ margin: "0 0 4px", fontSize: 18 }}>🎵 {t("유튜브 신청곡")}</h2>
      <p style={{ fontSize: 12, color: C.dim, margin: "0 0 4px" }}>
        {t("시청자가 채팅으로 신청하면 오버레이에서 순서대로 재생됩니다.")}
      </p>
      <p style={{ fontSize: 12, color: C.dim, margin: "0 0 16px" }}>
        {t("가수 + 제목으로 검색하거나, 유튜브 링크를 그대로 붙여도 됩니다.")}
        <span style={{ color: "var(--text-dim)" }}>
          {"  "}{t("ex) !신청 아이유 밤편지  /  !신청 https://youtu.be/...")}
        </span>
      </p>

      <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 14, marginBottom: 14 }}>
        <div style={{ fontSize: 12, fontWeight: 700, marginBottom: 6 }}>
          {t("오버레이 주소")}
          <span style={{ fontSize: 11, fontWeight: 400, color: C.dim, marginLeft: 8 }}>
            {t("TikTok LIVE Studio 브라우저 소스에 넣어야 곡이 재생됩니다. 권장 크기 660 × 120.")}
          </span>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <input readOnly value={overlayUrl} style={{
            flex: 1, background: "var(--surface-2)", border: `1px solid ${C.line}`,
            borderRadius: 7, padding: "8px 12px", color: "var(--text)",
            fontSize: 11, fontFamily: "monospace", outline: "none",
          }} />
          <button onClick={copyUrl} disabled={!overlayUrl} style={{
            padding: "8px 14px", background: "rgba(0,242,234,0.12)",
            border: "1px solid rgba(0,242,234,0.3)", borderRadius: 7,
            color: copied ? "#34D399" : "var(--primary)",
            fontSize: 12, fontWeight: 700, cursor: overlayUrl ? "pointer" : "not-allowed",
            whiteSpace: "nowrap",
          }}>
            {copied ? t("✓ 복사됨") : t("복사")}
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
          <div style={{ flex: 1, fontSize: 12 }}>
            {t("오버레이에 썸네일 표시")}
            <span style={{ fontSize: 11, color: C.dim, marginLeft: 8 }}>
              {t("끄면 🎵 아이콘만 나옵니다. 켜고 끄면 방송 화면에 바로 반영됩니다.")}
            </span>
          </div>
          {/* 저장이 끝난 뒤에 재전송해야 한다 — 먼저 보내면 오버레이가 옛 설정값을 받는다 */}
          <button
            onClick={() => {
              const next = !cfg["songRequestShowThumb"];
              setCfg((c) => ({ ...c, songRequestShowThumb: next }));
              void api()?.settings?.set("songRequestShowThumb", next).then(() => api()?.song?.resend());
            }}
            style={{ padding: "5px 14px", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
              background: cfg["songRequestShowThumb"] ? C.cyan : "transparent",
              color: cfg["songRequestShowThumb"] ? "#000" : C.dim,
              border: `1px solid ${cfg["songRequestShowThumb"] ? C.cyan : C.line}` }}>
            {cfg["songRequestShowThumb"] ? t("켜짐") : t("꺼짐")}
          </button>
        </div>
        {/* 볼륨 — 끄는 동안은 화면 값만 바꾸고, 손을 뗄 때 저장 + 오버레이에 반영한다.
            드래그 내내 보내면 요청이 폭주한다. 0 도 유효한 값(음소거)이다. */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
          <div style={{ fontSize: 12, minWidth: 60 }}>{t("볼륨")}</div>
          <input
            type="range" min={0} max={100} step={1}
            value={vol}
            onChange={(e) => setVol(Number(e.target.value))}
            onMouseUp={(e) => {
              const v = Number((e.target as HTMLInputElement).value);
              setCfg((c) => ({ ...c, songRequestVolume: v }));
              void api()?.settings?.set("songRequestVolume", v).then(() => api()?.song?.resend());
            }}
            style={{ flex: 1, accentColor: "var(--primary)" }}
          />
          <span style={{ fontSize: 11, color: C.dim, minWidth: 34, textAlign: "right" }}>{vol}%</span>
        </div>
        {/* 안내 음성 — 신청이 몰리면 곡 제목을 매번 읽어 시끄럽다. 기본은 켜짐(기존 동작). */}
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginTop: 10 }}>
          <div style={{ flex: 1, fontSize: 12 }}>
            {t("신청 안내 음성 (TTS)")}
            <span style={{ fontSize: 11, color: C.dim, marginLeft: 8 }}>
              {t("곡이 담기면 \"○○ 님 신청곡 △△ 담았습니다\" 를 읽습니다.")}
            </span>
          </div>
          <button
            onClick={() => setKey("songRequestTtsAnnounce", cfg["songRequestTtsAnnounce"] === false)}
            style={{ padding: "5px 14px", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
              background: cfg["songRequestTtsAnnounce"] !== false ? C.cyan : "transparent",
              color: cfg["songRequestTtsAnnounce"] !== false ? "#000" : C.dim,
              border: `1px solid ${cfg["songRequestTtsAnnounce"] !== false ? C.cyan : C.line}` }}>
            {cfg["songRequestTtsAnnounce"] !== false ? t("켜짐") : t("꺼짐")}
          </button>
        </div>
      </div>

      {/* 유튜브 프리미엄 — 광고 없이 들으려면 재생하는 브라우저가 프리미엄 계정으로
          로그인돼 있어야 한다. TikTok LIVE Studio 브라우저 소스는 로그인이 안 되므로
          앱이 전용 Chrome 창을 띄운다. 프로필이 유지돼 로그인은 한 번만 하면 된다. */}
      <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 14, marginBottom: 14 }}>
        <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>{t("유튜브 프리미엄 (광고 없이 재생)")}</div>
        <div style={{ fontSize: 11, color: C.dim, marginBottom: 10, lineHeight: 1.6 }}>
          {t("광고가 붙는지는 재생하는 브라우저가 프리미엄 계정으로 로그인돼 있는지로 갈립니다. TikTok LIVE Studio 브라우저 소스는 로그인이 안 되므로, 프리미엄 구독자라면 아래 전용 창에 본인 계정으로 한 번 로그인해 두세요. 로그인은 이 PC에 저장돼 다음부터는 바로 재생됩니다.")}
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <button
            onClick={() => void api()?.song?.login()}
            style={{ padding: "6px 14px", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
              background: "rgba(255,0,80,0.12)", border: "1px solid rgba(255,0,80,0.35)", color: "#FF3B6B" }}>
            {t("① 유튜브 로그인")}
          </button>
          <button
            onClick={() => { if (overlayUrl) void api()?.song?.openPlayer(overlayUrl); }}
            disabled={!overlayUrl}
            style={{ padding: "6px 14px", borderRadius: 6, fontSize: 12, fontWeight: 700,
              cursor: overlayUrl ? "pointer" : "not-allowed",
              background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.3)", color: C.cyan }}>
            {t("② 재생 창 열기")}
          </button>
          <span style={{ fontSize: 11, color: C.dim }}>
            {t("재생 창은 소리만 냅니다. 열어 두면 방송 내내 여기서 재생됩니다.")}
          </span>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <div style={{ flex: 1, fontSize: 12 }}>
            {t("방송 화면에서는 소리 끄기")}
            <span style={{ fontSize: 11, color: C.dim, marginLeft: 8 }}>
              {t("재생 창을 쓸 때 켜세요. 안 켜면 같은 곡이 두 군데서 겹쳐 나옵니다.")}
            </span>
          </div>
          <button
            onClick={() => {
              const next = !cfg["songRequestExternalPlayer"];
              setCfg((c) => ({ ...c, songRequestExternalPlayer: next }));
              void api()?.settings?.set("songRequestExternalPlayer", next).then(() => api()?.song?.resend());
            }}
            style={{ padding: "5px 14px", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
              background: cfg["songRequestExternalPlayer"] ? C.cyan : "transparent",
              color: cfg["songRequestExternalPlayer"] ? "#000" : C.dim,
              border: `1px solid ${cfg["songRequestExternalPlayer"] ? C.cyan : C.line}` }}>
            {cfg["songRequestExternalPlayer"] ? t("켜짐") : t("꺼짐")}
          </button>
        </div>
      </div>

      <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 14, marginBottom: 14 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
          <div style={{ flex: 1, fontSize: 14, fontWeight: 700 }}>{t("신청곡 받기")}</div>
          <button
            onClick={() => setKey("songRequestEnabled", !cfg["songRequestEnabled"])}
            style={{ padding: "5px 14px", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
              background: cfg["songRequestEnabled"] ? C.cyan : "transparent",
              color: cfg["songRequestEnabled"] ? "#000" : C.dim,
              border: `1px solid ${cfg["songRequestEnabled"] ? C.cyan : C.line}` }}>
            {cfg["songRequestEnabled"] ? t("켜짐") : t("꺼짐")}
          </button>
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0" }}>
          <div style={{ flex: 1, fontSize: 13 }}>{t("채팅 명령어")}</div>
          <input value={String(cfg["songRequestCommand"] ?? "!신청")}
            onChange={(e) => setKey("songRequestCommand", e.target.value)}
            style={{ width: 130, padding: "5px 8px", background: "var(--surface-2)", border: `1px solid ${C.line}`,
              borderRadius: 6, color: "var(--text)", outline: "none", fontSize: 13 }} />
        </div>
        <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0" }}>
          <div style={{ flex: 1, fontSize: 13 }}>{t("신청 가능 등급")}</div>
          <select
            value={String(cfg["songRequestPermission"] ?? "all")}
            onChange={(e) => setKey("songRequestPermission", e.target.value)}
            style={{ padding: "5px 8px", background: "var(--surface-2)", border: `1px solid ${C.line}`,
              borderRadius: 6, color: "var(--text)", outline: "none", fontSize: 13, minWidth: 170 }}>
            <option value="all">{t("모두")}</option>
            <option value="follower">{t("팔로워 이상")}</option>
            <option value="team">{t("팀 멤버 이상")}</option>
            <option value="subscriber">{t("구독자 이상")}</option>
            <option value="top_gifter">{t("최고 후원자")}</option>
            <option value="moderator">{t("모더레이터")}</option>
          </select>
        </div>

        {/* 선물 티켓제 — 기준 코인 이상 선물한 사람만 신청. 등급 제한과 함께 걸린다(둘 다 통과해야 함). */}
        <div style={{ marginTop: 6, padding: 10, borderRadius: 8, background: C.bg2, border: `1px solid ${C.line}` }}>
          <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
            <div style={{ flex: 1, fontSize: 13, fontWeight: 700 }}>{t("선물한 사람만 신청 가능")}</div>
            <button
              onClick={() => setKey("songRequestGiftEnabled", !cfg["songRequestGiftEnabled"])}
              style={{ padding: "4px 12px", borderRadius: 6, fontSize: 12, fontWeight: 700, cursor: "pointer",
                background: cfg["songRequestGiftEnabled"] ? C.cyan : "transparent",
                color: cfg["songRequestGiftEnabled"] ? "#000" : C.dim,
                border: `1px solid ${cfg["songRequestGiftEnabled"] ? C.cyan : C.line}` }}>
              {cfg["songRequestGiftEnabled"] ? t("켜짐") : t("꺼짐")}
            </button>
          </div>
          {cfg["songRequestGiftEnabled"] ? (
            <>
              <div style={{ display: "flex", alignItems: "center", gap: 10, padding: "8px 0" }}>
                <div style={{ flex: 1, fontSize: 13 }}>{t("지급 조건")}</div>
                <select
                  value={String(cfg["songRequestGiftMatch"] ?? "coins")}
                  onChange={(e) => setKey("songRequestGiftMatch", e.target.value)}
                  style={{ padding: "5px 8px", background: "var(--surface-2)", border: `1px solid ${C.line}`,
                    borderRadius: 6, color: "var(--text)", outline: "none", fontSize: 13, minWidth: 170 }}>
                  <option value="coins">{t("코인 기준")}</option>
                  <option value="gifts">{t("지정한 선물만")}</option>
                  <option value="either">{t("둘 중 하나")}</option>
                </select>
              </div>

              {String(cfg["songRequestGiftMatch"] ?? "coins") !== "gifts" &&
                row("티켓 지급 기준 코인", "songRequestGiftMinCoins", 100, "코인")}

              {String(cfg["songRequestGiftMatch"] ?? "coins") !== "coins" && (
                <div style={{ padding: "6px 0" }}>
                  <GiftPicker label={t("지정 선물 추가")} value={null} placeholder={t("선물 선택...")}
                    onChange={(g?: GiftRef) => {
                      if (!g) return;
                      if (giftList.some((x) => x.giftId === g.giftId)) return;
                      setGiftList([...giftList, g]);
                    }} />
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                    {giftList.length === 0 ? (
                      <span style={{ fontSize: 11, color: C.dim }}>{t("지정한 선물이 없습니다.")}</span>
                    ) : giftList.map((g) => (
                      <span key={g.giftId} style={{ display: "flex", alignItems: "center", gap: 5,
                        padding: "3px 8px", borderRadius: 999, fontSize: 11,
                        background: "rgba(0,242,234,0.10)", border: "1px solid rgba(0,242,234,0.35)" }}>
                        🎁 {g.giftName}
                        <button onClick={() => setGiftList(giftList.filter((x) => x.giftId !== g.giftId))}
                          style={{ border: "none", background: "transparent", color: C.dim, cursor: "pointer", fontSize: 12 }}>×</button>
                      </span>
                    ))}
                  </div>
                </div>
              )}

              <div style={{ fontSize: 11, color: C.dim, marginTop: 2 }}>
                {t("조건을 만족하는 선물마다 신청권 1장. 신청이 성공해야 차감됩니다.")}
              </div>
              <div style={{ fontSize: 11, color: C.cyan, marginTop: 6 }}>
                {t("보유 중인 신청권")}: {(state.tickets ?? []).length}{t("명")}
                {(state.tickets ?? []).length > 0 && " — " + (state.tickets ?? []).map((x) => `${x.uid}(${x.n})`).join(", ")}
              </div>
            </>
          ) : null}
        </div>

        {row("사용자당 쿨다운", "songRequestCooldownSec", 60, "초")}
        {row("큐 최대 곡 수", "songRequestMaxQueue", 20, "곡")}
        {row("1인당 대기 곡 수", "songRequestPerUser", 1, "곡")}
        {row("곡 길이 상한", "songRequestMaxDurationSec", 600, "초")}
      </div>

      <div style={{ border: `1px solid ${C.line}`, borderRadius: 10, padding: 14 }}>
        {/* 방송인이 직접 담기 — 시청자와 달리 쿨다운·티켓·등급·1인당 제한을 안 탄다.
            "신청곡 받기" 가 꺼져 있어도 담을 수 있다(혼자 틀어 두는 용도). */}
        <div style={{ display: "flex", gap: 8, marginBottom: 4 }}>
          <input
            value={addQuery}
            onChange={(e) => setAddQuery(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") void handleAdd(); }}
            placeholder={t("직접 담기 — 가수 + 제목 또는 유튜브 링크")}
            style={{ flex: 1, padding: "8px 12px", background: "var(--surface-2)",
              border: `1px solid ${C.line}`, borderRadius: 7, color: "var(--text)",
              fontSize: 13, outline: "none" }} />
          <button onClick={() => void handleAdd()} disabled={adding || !addQuery.trim()}
            style={{ padding: "8px 16px", borderRadius: 7, fontSize: 12, fontWeight: 700,
              cursor: adding || !addQuery.trim() ? "not-allowed" : "pointer",
              background: "rgba(0,242,234,0.12)", border: "1px solid rgba(0,242,234,0.3)",
              color: adding || !addQuery.trim() ? C.dim : C.cyan, whiteSpace: "nowrap" }}>
            {adding ? t("찾는 중…") : t("담기")}
          </button>
        </div>
        <div style={{ fontSize: 11, color: C.dim, minHeight: 16, marginBottom: 10 }}>{addMsg ? t(addMsg) : ""}</div>

        {/* 구성요소가 있어도 손상됐을 수 있다 — 사용자가 직접 다시 받을 길을 남긴다.
            자동 갱신(3주 낡음·차단 감지)이 있지만, 검색만 계속 실패하는 상태에서 손쓸 수단이 필요하다. */}
        <div style={{ display: "flex", alignItems: "center", justifyContent: "flex-end", gap: 8, marginBottom: 10 }}>
          {reinstallMsg && <span style={{ fontSize: 11, color: C.dim }}>{t(reinstallMsg)}</span>}
          <button onClick={() => void handleReinstall()} disabled={reinstalling}
            title={t("검색이 계속 실패할 때 검색 구성요소(약 17MB)를 새로 받습니다")}
            style={{ padding: "4px 10px", fontSize: 11, fontWeight: 600, borderRadius: 5,
              cursor: reinstalling ? "wait" : "pointer", background: "transparent",
              border: `1px solid ${C.line}`, color: C.dim }}>
            {reinstalling ? t("다시 받는 중...") : t("구성요소 다시 설치")}
          </button>
        </div>

        {/* 시청자 신청이 실패하면 채팅으로 되돌릴 통로가 없어 통째로 사라졌다.
            방송인은 "명령어를 쳤는데 아무 일도 안 일어난다"만 보고 원인을 알 수 없었다. */}
        {(state.failures?.length ?? 0) > 0 && (
          <div style={{ border: "1px solid rgba(255,0,80,0.3)", background: "rgba(255,0,80,0.06)",
            borderRadius: 8, padding: "8px 10px", marginBottom: 10 }}>
            <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 4 }}>
              <div style={{ flex: 1, fontSize: 12, fontWeight: 700 }}>{t("신청 실패")}</div>
              <button onClick={() => void api()?.song?.clearFailures?.().then(load)}
                style={{ padding: "2px 8px", borderRadius: 5, fontSize: 11, cursor: "pointer",
                  background: "transparent", border: `1px solid ${C.line}`, color: C.dim }}>{t("지우기")}</button>
            </div>
            {(state.failures ?? []).slice(0, 5).map((f, i) => (
              <div key={i} style={{ fontSize: 11, color: C.dim, lineHeight: 1.6 }}>
                <span style={{ color: "var(--text)" }}>{f.nick}</span>
                {" — "}{t(REASON[f.reason] ?? f.reason)}
              </div>
            ))}
          </div>
        )}

        <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 10 }}>
          <div style={{ flex: 1, fontSize: 14, fontWeight: 700 }}>{t("재생 목록")}</div>
          <button onClick={() => void api()?.song?.control(state.playing ? "pause" : "play")}
            disabled={!state.current}
            title={t("자동 재생이 막혔을 때도 여기서 시작할 수 있습니다")}
            style={{ padding: "5px 12px", borderRadius: 6, fontSize: 12, cursor: state.current ? "pointer" : "not-allowed",
              background: C.bg2, border: `1px solid ${C.line}`, color: state.current ? "var(--text)" : C.dim }}>
            {state.playing ? `⏸ ${t("일시정지")}` : `▶ ${t("재생")}`}</button>
          <button onClick={() => void api()?.song?.skip().then(load)}
            style={{ padding: "5px 12px", borderRadius: 6, fontSize: 12, cursor: "pointer",
              background: C.bg2, border: `1px solid ${C.line}`, color: "var(--text)" }}>⏭ {t("다음 곡")}</button>
          <button onClick={() => void api()?.song?.block().then(load)}
            disabled={!state.current}
            title={t("넘기기는 차단하지 않습니다. 이 버튼만 이번 방송 동안 막습니다")}
            style={{ padding: "5px 12px", borderRadius: 6, fontSize: 12,
              cursor: state.current ? "pointer" : "not-allowed",
              background: "transparent", border: "1px solid rgba(255,0,80,0.35)",
              color: state.current ? "#FF3B6B" : C.dim }}>🚫 {t("차단")}</button>
          <button onClick={() => void api()?.song?.clear().then(load)}
            style={{ padding: "5px 12px", borderRadius: 6, fontSize: 12, cursor: "pointer",
              background: C.bg2, border: `1px solid ${C.line}`, color: C.dim }}>{t("큐 비우기")}</button>
        </div>

        {state.current ? (
          <div style={{ display: "flex", gap: 12, padding: 10, borderRadius: 8, background: "rgba(0,242,234,0.08)",
            border: "1px solid rgba(0,242,234,0.3)", marginBottom: 10 }}>
            {/* 지금 나가는 곡이 뭔지 눈으로 바로 확인. 앱 CSP 가 frame-src 를 localhost 로 묶어 둬서
                유튜브 플레이어는 못 띄운다 — 썸네일은 img-src https: 로 허용된다.
                소리는 오버레이 한 곳에서만 나야 하므로 여기서 재생하지 않는다. */}
            <img
              src={`https://i.ytimg.com/vi/${state.current.videoId}/mqdefault.jpg`}
              alt=""
              style={{ width: 160, height: 90, objectFit: "cover", borderRadius: 6, flexShrink: 0, background: C.bg2 }}
              onError={(e) => { (e.currentTarget as HTMLImageElement).style.visibility = "hidden"; }}
            />
            <div style={{ minWidth: 0, flex: 1 }}>
              <div style={{ fontSize: 11, color: C.cyan, fontWeight: 800, marginBottom: 3 }}>
                {state.playing ? t("재생 중") : t("대기 중 — 오버레이에서 자동 재생이 막혔을 수 있습니다")}
              </div>
              <div style={{ fontSize: 14, fontWeight: 700 }}>{state.current.title}</div>
              <div style={{ fontSize: 12, color: C.dim, marginTop: 2 }}>
                🙋 {state.current.requestedBy} · {fmt(state.current.duration)}
              </div>
            </div>
          </div>
        ) : (
          <div style={{ fontSize: 12, color: C.dim, padding: "6px 0 10px" }}>{t("재생 중인 곡이 없습니다.")}</div>
        )}

        {(state.blocked?.length ?? 0) > 0 && (
          <div style={{ display: "flex", alignItems: "center", gap: 8, marginBottom: 8, padding: "6px 9px",
            borderRadius: 6, background: "rgba(200,40,60,0.10)", border: "1px solid rgba(200,40,60,0.35)" }}>
            <span style={{ fontSize: 11, color: "#f87171", flex: 1 }}>
              🚫 {t("차단한 곡 {n}개는 이번 방송 동안 다시 신청되지 않습니다.", { n: state.blocked?.length ?? 0 })}
            </span>
            <button onClick={() => void api()?.song?.clearBlocked().then(load)}
              style={{ padding: "3px 8px", borderRadius: 5, fontSize: 11, cursor: "pointer",
                background: "transparent", border: `1px solid ${C.line}`, color: C.dim }}>{t("차단 해제")}</button>
          </div>
        )}

        {state.queue.length === 0 ? (
          <div style={{ fontSize: 12, color: C.dim }}>{t("대기 중인 신청곡이 없습니다.")}</div>
        ) : state.queue.map((q, i) => (
          <div key={q.id} style={{ display: "flex", alignItems: "center", gap: 8, padding: "7px 0",
            borderTop: `1px solid ${C.line}` }}>
            <span style={{ fontSize: 12, color: C.dim, width: 18 }}>{i + 1}</span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontSize: 13, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{q.title}</div>
              <div style={{ fontSize: 11, color: C.dim }}>🙋 {q.requestedBy} · {fmt(q.duration)}</div>
            </div>
            <button onClick={() => void api()?.song?.remove(q.id).then(load)}
              style={{ padding: "3px 8px", borderRadius: 5, fontSize: 11, cursor: "pointer",
                background: "transparent", border: `1px solid ${C.line}`, color: C.dim }}>{t("삭제")}</button>
            {/* 삭제는 이번만 뺀다. 차단은 그 방송 동안 다시 못 올라오게 막는다 */}
            <button onClick={() => void api()?.song?.block(q.videoId).then(load)}
              title={t("이 곡을 이번 방송 동안 차단합니다")}
              style={{ padding: "3px 8px", borderRadius: 5, fontSize: 11, cursor: "pointer",
                background: "transparent", border: "1px solid rgba(255,0,80,0.35)", color: "#FF3B6B" }}>{t("차단")}</button>
          </div>
        ))}
      </div>
      </div>
    </div>
  );
}
