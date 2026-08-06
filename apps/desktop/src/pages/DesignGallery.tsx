// 디자인 갤러리 — 사용자들이 올린 오버레이 디자인을 둘러보고 클릭 한 번으로 적용
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { t, useLang } from "../i18n";
import { decodeShareCode, encodeShareCode } from "../lib/overlayShareCode";
import { defaultsOf, type TabKind } from "./TopDonor";
import { useAuthStore } from "../stores/authStore";
import { useAccessTier } from "../hooks/useAccessTier";

interface Preset {
  id: string; kind: string; name: string; description: string | null;
  share_code: string; author_id: string; author_name: string | null;
  uses: number; reports: number; hidden: boolean; created_at: string;
}
type Sort = "popular" | "recent";
type Tab = "browse" | "mine" | "review";

interface GalleryIpc {
  list: (kind: string, sort: Sort, page: number) => Promise<{ presets?: Preset[]; error?: string }>;
  mine: (userId: string) => Promise<{ presets?: Preset[]; error?: string }>;
  upload: (i: { kind: string; name: string; description?: string; shareCode: string; authorId: string; authorName?: string }) => Promise<{ ok?: boolean; error?: string }>;
  remove: (id: string) => Promise<{ ok?: boolean; error?: string }>;
  use: (id: string) => Promise<{ ok: boolean }>;
  report: (id: string) => Promise<{ ok?: boolean; error?: string }>;
  adminQueue: () => Promise<{ presets?: Preset[]; error?: string }>;
  adminClear: (id: string) => Promise<{ ok?: boolean; error?: string }>;
  adminHide: (id: string) => Promise<{ ok?: boolean; error?: string }>;
}
interface TopDonorIpc {
  getSettings: (type: string) => Promise<{ settings?: Record<string, unknown> | null }>;
  setSettings: (type: string, s: Record<string, unknown>) => Promise<{ ok?: boolean; error?: string }>;
}
interface W {
  tikke?: { gallery?: GalleryIpc; topDonor?: TopDonorIpc; openExternal?: (u: string) => Promise<void> };
}
const ipc = (): GalleryIpc | null => (window as unknown as W).tikke?.gallery ?? null;
const donorIpc = (): TopDonorIpc | null => (window as unknown as W).tikke?.topDonor ?? null;

// 공유 대상 종류. 기본값은 TopDonor 의 것을 그대로 쓴다 — 같은 정의를 두 벌 두면 어긋난다.
// 기본값이 곧 공유 허용 목록이므로 여기서 갈라지면 값이 조용히 버려진다.
//
// 오버레이 파일명은 종류명과 다르다(anim 은 top-gift-ani.html). 배율도 종류마다 다르다.
// 'card' 는 저장 가능한 종류가 아니라(TOP_DONOR_TYPES 에 없음) 넣지 않는다.
const KINDS: Array<{ k: TabKind; label: string; file: string; fit: number }> = [
  { k: "a",    label: "최고 후원자 A",  file: "top-donor-a.html", fit: 0.55 },
  { k: "b",    label: "최고 후원자 B",  file: "top-donor-b.html", fit: 0.55 },
  { k: "anim", label: "애니메이션",     file: "top-gift-ani.html", fit: 0.22 },
  { k: "c",    label: "타입 C",         file: "top-donor-c.html", fit: 0.45 },
  { k: "d",    label: "타입 D",         file: "top-donor-d.html", fit: 0.35 },
  { k: "e",    label: "타입 E",         file: "top-donor-e.html", fit: 0.45 },
  { k: "f",    label: "타입 F",         file: "top-donor-f.html", fit: 0.35 },
  { k: "g",    label: "타입 G",         file: "top-donor-g.html", fit: 0.45 },
  { k: "h",    label: "타입 H",         file: "top-donor-h.html", fit: 0.55 },
  { k: "i",    label: "타입 I",         file: "top-donor-i.html", fit: 0.45 },
  { k: "j",    label: "타입 J",         file: "top-donor-j.html", fit: 1.2 },
];
const kindInfo = (k: TabKind) => KINDS.find((x) => x.k === k) ?? KINDS[0];
const defaultsFor = (k: TabKind): Record<string, unknown> =>
  defaultsOf(k) as unknown as Record<string, unknown>;
/** 오버레이가 메시지에서 자기 것인지 판별하는 이름 — 파일명에서 유도한다 */
const slugOf = (k: TabKind): string => kindInfo(k).file.replace(/\.html$/, "");
const CARD_W = 320, CARD_H = 150, STAGE_W = 900, STAGE_H = 420;

const C = {
  bg: "var(--surface)", bg2: "var(--surface-2)", line: "var(--border)",
  text: "var(--text)", dim: "var(--text-muted)", cyan: "#00F2EA", pink: "#FF0050",
};

/** 카드 미리보기 — 실제 오버레이 HTML 을 축소해 띄운다.
 *  화면에 들어온 카드만 iframe 을 만든다. 안 그러면 목록을 여는 순간 iframe 수십 개가 뜬다. */
function CardPreview({ preset }: { preset: Preset }): React.ReactElement {
  const info = kindInfo(preset.kind as TabKind);
  const slug = slugOf(preset.kind as TabKind);
  const defs = defaultsFor(preset.kind as TabKind);
  const boxRef = useRef<HTMLDivElement | null>(null);
  const frameRef = useRef<HTMLIFrameElement | null>(null);
  const [show, setShow] = useState(false);

  useEffect(() => {
    const el = boxRef.current;
    if (!el) return;
    const io = new IntersectionObserver((entries) => {
      for (const e of entries) if (e.isIntersecting) { setShow(true); io.disconnect(); }
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const push = useCallback(() => {
    const win = frameRef.current?.contentWindow;
    if (!win) return;
    const r = decodeShareCode(preset.share_code, preset.kind, defs);
    const values = r.ok ? r.values : {};
    // 기본값 위에 공유 값을 얹어 보낸다 — 빠진 키가 있어도 화면이 깨지지 않는다
    win.postMessage(JSON.stringify({
      type: slug, action: "settings", data: { ...defs, ...values },
    }), "*");
    // 설정만 보내면 화면이 빈다 — 오버레이는 표시할 후원자 데이터가 있어야 그린다.
    // 실제 DB 값이 아니라 표본을 넣는다(갤러리는 남의 디자인을 보는 곳이지 내 기록을 보는 곳이 아니다).
    //
    // **설정과 같은 틱에 보내면 안 된다.** 설정 적용이 화면을 다시 그리면서 데이터를 지운다.
    // 한 틱 뒤에 보내야 남는다(기존 TopDonor 미리보기도 같은 이유로 지연을 둔다).
    setTimeout(() => win.postMessage({
      type: slug, action: "update", data: {
        nickname: "테스트유저", uniqueId: "test_user", profilePictureUrl: "",
        totalCoins: 12345, maxGiftCoins: 1999, maxGiftName: "유니버스", maxGiftPictureUrl: "",
        topFreqGiftName: "장미", topFreqGiftPictureUrl: "",
        lastGiftName: "장미", lastGiftPictureUrl: "",
        entries: [
          { nickname: "테스트유저1", uniqueId: "t1", profilePictureUrl: "", coins: 1999, giftName: "유니버스", giftPictureUrl: "", count: 1 },
          { nickname: "테스트유저2", uniqueId: "t2", profilePictureUrl: "", coins: 500, giftName: "머니건", giftPictureUrl: "", count: 2 },
          { nickname: "테스트유저3", uniqueId: "t3", profilePictureUrl: "", coins: 99, giftName: "하트", giftPictureUrl: "", count: 5 },
        ],
      },
    }, "*"), 120);
  }, [preset.share_code, preset.kind, slug, defs]);

  return (
    <div ref={boxRef} style={{
      width: CARD_W, height: CARD_H, borderRadius: 10, overflow: "hidden",
      background: "repeating-conic-gradient(#1a1a26 0% 25%, #12121c 0% 50%) 50%/16px 16px",
      border: `1px solid ${C.line}`, position: "relative",
    }}>
      {show && (
        <iframe
          ref={frameRef} title={preset.name}
          src={`http://localhost:18181/overlay/${info.file}?test=1&preview=1`}
          // 오버레이는 로드 직후 바로 받지 못한다(내부 초기화에 1초 남짓 걸린다).
          // 한 번만 보내면 조용히 무시돼 카드가 빈 채로 남는다 — 몇 번 더 보낸다.
          onLoad={() => { [200, 700, 1500, 2500].forEach((ms) => setTimeout(push, ms)); }}
          style={{
            width: STAGE_W, height: STAGE_H, border: 0, pointerEvents: "none",
            transform: `scale(${Math.min(CARD_W / STAGE_W, CARD_H / STAGE_H)})`,
            transformOrigin: "top left", position: "absolute", left: 0, top: 0,
          }}
        />
      )}
    </div>
  );
}

export function DesignGallery(): React.ReactElement {
  useLang();   // 언어를 구독해야 바꿨을 때 다시 그려진다
  const session = useAuthStore((s) => s.session);
  const tier = useAccessTier();
  const userId = session?.user?.id ?? null;
  const [tab, setTab] = useState<Tab>("browse");
  const [kind, setKind] = useState<TabKind>("a");
  const [sort, setSort] = useState<Sort>("popular");
  const [items, setItems] = useState<Preset[]>([]);
  const [loading, setLoading] = useState(true);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [upName, setUpName] = useState("");
  const [upDesc, setUpDesc] = useState("");
  const [upOpen, setUpOpen] = useState(false);

  const load = useCallback(async () => {
    const g = ipc();
    if (!g) { setErr(t("앱을 다시 시작해 주세요.")); setLoading(false); return; }
    setLoading(true); setErr(null);
    const r = tab === "mine"
      ? (userId ? await g.mine(userId) : { error: "로그인이 필요합니다." })
      : tab === "review" ? await g.adminQueue()
        : await g.list(kind, sort, 0);
    if (r.error) setErr(r.error); else setItems(r.presets ?? []);
    setLoading(false);
  }, [tab, sort, userId, kind]);

  useEffect(() => { void load(); }, [load]);

  const flash = (m: string): void => { setMsg(m); setTimeout(() => setMsg(null), 2500); };

  const apply = async (p: Preset): Promise<void> => {
    const d = donorIpc();
    if (!d) { flash("적용 실패 — 앱을 다시 시작해 주세요."); return; }
    const defs = defaultsFor(p.kind as TabKind);
    const r = decodeShareCode(p.share_code, p.kind, defs);
    if (!r.ok) { flash(r.error); return; }
    const cur = (await d.getSettings(p.kind)).settings ?? {};
    // 공유 코드는 **기본값과 같은 값을 빼고** 담는다(코드를 짧게 하려고).
    // 그래서 "멀티 끈 디자인"의 코드에는 multiGift 가 아예 없다.
    // 현재 설정을 공유 값보다 뒤에 두면 그 빠진 키가 현재 값(켜짐)으로 남아
    // 디자인을 바꿔도 안 꺼진다(실측 신고).
    //
    // 공유 대상 키(=기본값에 있는 키)는 **전부 이 디자인이 결정**해야 한다.
    // 코드에 없으면 기본값으로 되돌린다. 공유 대상이 아닌 키만 현재 값을 유지한다.
    const shareable = { ...defs, ...r.values };
    const next = { ...cur, ...shareable };
    const res = await d.setSettings(p.kind, next);
    if (res.error) { flash(res.error); return; }
    void ipc()?.use(p.id);
    flash(`"${p.name}" 적용됨${r.skipped ? ` (호환 안 되는 값 ${r.skipped}개 제외)` : ""}`);
  };

  const upload = async (): Promise<void> => {
    const g = ipc(); const d = donorIpc();
    if (!g || !d || !userId) { flash("로그인이 필요합니다."); return; }
    const defs = defaultsFor(kind);
    const cur = (await d.getSettings(kind)).settings;
    if (!cur) { flash("먼저 그 종류의 디자인을 설정해 주세요."); return; }
    const code = encodeShareCode(kind, cur, defs);
    const r = await g.upload({
      kind, name: upName, description: upDesc, shareCode: code,
      authorId: userId, authorName: session?.user?.email?.split("@")[0],
    });
    if (r.error) { flash(r.error); return; }
    setUpName(""); setUpDesc(""); setUpOpen(false);
    flash("올렸습니다.");
    void load();
  };

  const act = async (fn: () => Promise<{ ok?: boolean; error?: string }>, okMsg: string): Promise<void> => {
    const r = await fn();
    flash(r.error ?? okMsg);
    void load();
  };

  const tabs: Array<{ k: Tab; label: string; show: boolean }> = useMemo(() => [
    { k: "browse", label: t("둘러보기"), show: true },
    { k: "mine", label: "내 디자인", show: !!userId },
    { k: "review", label: "검토 대기", show: tier === "admin" },
  ], [userId, tier]);

  return (
    <div style={{ padding: 24, color: C.text, height: "100%", overflowY: "auto" }}>
      <div style={{ display: "flex", alignItems: "flex-end", justifyContent: "space-between", flexWrap: "wrap", gap: 10, marginBottom: 14 }}>
        <div>
          <h2 style={{ fontSize: 22, fontWeight: 900 }}>{t("🎨 디자인 갤러리")}</h2>
          <p style={{ color: C.dim, fontSize: 13 }}>{t("다른 방송인의 최고 후원자 디자인을 클릭 한 번으로 가져옵니다.")}</p>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {tab !== "review" && (
            <select value={kind} onChange={(e) => setKind(e.target.value as TabKind)}
              style={{ background: C.bg2, color: C.text, border: `1px solid ${C.line}`, borderRadius: 8, padding: "6px 10px", fontSize: 13 }}>
              {KINDS.map((k) => <option key={k.k} value={k.k}>{t(k.label)}</option>)}
            </select>
          )}
          {tab === "browse" && (
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}
              style={{ background: C.bg2, color: C.text, border: `1px solid ${C.line}`, borderRadius: 8, padding: "6px 10px", fontSize: 13 }}>
              <option value="popular">{t("인기순")}</option>
              <option value="recent">{t("최신순")}</option>
            </select>
          )}
          <button onClick={() => setUpOpen((v) => !v)} disabled={!userId}
            style={{ padding: "6px 14px", borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: userId ? "pointer" : "not-allowed",
              background: "rgba(0,242,234,0.1)", border: `1px solid ${C.cyan}55`, color: C.cyan }}>
            {t("+ 내 디자인 올리기")}
          </button>
        </div>
      </div>

      {!userId && (
        <div style={{ padding: "10px 14px", background: C.bg2, border: `1px solid ${C.line}`, borderRadius: 8, fontSize: 13, color: C.dim, marginBottom: 12 }}>
          {t("로그인하면 내 디자인을 올릴 수 있습니다. 가져다 쓰는 것은 로그인 없이도 됩니다.")}
        </div>
      )}

      {upOpen && userId && (
        <div style={{ padding: 14, background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, marginBottom: 14, display: "flex", gap: 10, flexWrap: "wrap", alignItems: "center" }}>
          <input value={upName} onChange={(e) => setUpName(e.target.value)} placeholder={t("디자인 이름 (40자)")} maxLength={40}
            style={{ flex: "1 1 200px", background: C.bg2, color: C.text, border: `1px solid ${C.line}`, borderRadius: 8, padding: "8px 10px", fontSize: 13 }} />
          <input value={upDesc} onChange={(e) => setUpDesc(e.target.value)} placeholder={t("설명 (선택, 200자)")} maxLength={200}
            style={{ flex: "2 1 260px", background: C.bg2, color: C.text, border: `1px solid ${C.line}`, borderRadius: 8, padding: "8px 10px", fontSize: 13 }} />
          <button onClick={() => void upload()}
            style={{ padding: "8px 16px", borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer", background: C.cyan, border: "none", color: "#000" }}>
            {t("지금 설정으로 올리기")}
          </button>
        </div>
      )}

      <div style={{ display: "flex", gap: 6, marginBottom: 14 }}>
        {tabs.filter((x) => x.show).map((kind) => (
          <button key={kind.k} onClick={() => setTab(kind.k)}
            style={{ padding: "5px 14px", borderRadius: 999, fontSize: 13, fontWeight: 700, cursor: "pointer",
              background: tab === kind.k ? C.cyan : C.bg2, color: tab === kind.k ? "#000" : C.dim,
              border: `1px solid ${tab === kind.k ? C.cyan : C.line}` }}>
            {t(kind.label)}
          </button>
        ))}
      </div>

      {msg && <div style={{ padding: "10px 14px", background: "rgba(0,242,234,0.08)", border: `1px solid ${C.cyan}44`, borderRadius: 8, fontSize: 13, marginBottom: 12 }}>{msg}</div>}
      {err && <div style={{ padding: "10px 14px", background: "rgba(255,0,80,0.08)", border: "1px solid rgba(255,0,80,0.25)", borderRadius: 8, fontSize: 13, color: "#f87171", marginBottom: 12 }}>{err}</div>}
      {loading && <div style={{ textAlign: "center", padding: 40, color: C.dim }}>{t("불러오는 중...")}</div>}

      {!loading && !items.length && (
        <div style={{ textAlign: "center", padding: 48, color: C.dim, fontSize: 13 }}>
          {tab === "mine" ? "아직 올린 디자인이 없습니다." : tab === "review" ? "검토할 항목이 없습니다." : t("아직 올라온 디자인이 없습니다. 첫 번째로 올려보세요.")}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: `repeat(auto-fill, minmax(${CARD_W}px, 1fr))`, gap: 14 }}>
        {items.map((p) => (
          <div key={p.id} style={{ background: C.bg, border: `1px solid ${C.line}`, borderRadius: 12, padding: 12 }}>
            <CardPreview preset={p} />
            <div style={{ marginTop: 10, display: "flex", alignItems: "baseline", gap: 6 }}>
              <div style={{ fontSize: 14, fontWeight: 800, flex: 1, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.name}</div>
              <span style={{ fontSize: 10, color: C.dim, border: `1px solid ${C.line}`, borderRadius: 4, padding: "1px 5px" }}>{t(kindInfo(p.kind as TabKind).label)}</span>
              {p.hidden && <span style={{ fontSize: 10, color: "#f87171", fontWeight: 700 }}>{t("숨김")}</span>}
              <span style={{ fontSize: 11, color: C.dim }}>👤 {p.uses}</span>
            </div>
            {p.description && <div style={{ fontSize: 12, color: C.dim, marginTop: 3, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{p.description}</div>}
            <div style={{ fontSize: 11, color: C.dim, marginTop: 3 }}>{p.author_name ?? "익명"}{p.reports > 0 && ` · 신고 ${p.reports}`}</div>

            <div style={{ display: "flex", gap: 6, marginTop: 10 }}>
              <button onClick={() => void apply(p)}
                style={{ flex: 1, padding: "7px 0", borderRadius: 8, fontSize: 13, fontWeight: 700, cursor: "pointer", background: C.cyan, border: "none", color: "#000" }}>
                {t("적용")}
              </button>
              {/* 내 디자인은 어느 탭에서 보든 지울 수 있어야 한다 — 예전엔 '내 디자인' 탭에서만
                  버튼이 떠서, 둘러보기에서 자기 것을 찾아도 지울 방법이 없었다(K 신고). */}
              {p.author_id === userId && (
                <button onClick={() => void act(() => ipc()!.remove(p.id), "삭제했습니다.")}
                  style={{ padding: "7px 12px", borderRadius: 8, fontSize: 12, cursor: "pointer", background: C.bg2, border: `1px solid ${C.line}`, color: C.dim }}>{t("삭제")}</button>
              )}
              {tab === "browse" && p.author_id !== userId && (
                <button onClick={() => void act(() => ipc()!.report(p.id), "신고했습니다.")}
                  style={{ padding: "7px 10px", borderRadius: 8, fontSize: 12, cursor: "pointer", background: C.bg2, border: `1px solid ${C.line}`, color: C.dim }}>{t("신고")}</button>
              )}
              {tab === "review" && (
                <>
                  <button onClick={() => void act(() => ipc()!.adminClear(p.id), "확인 완료 — 다시 공개됩니다.")}
                    style={{ padding: "7px 10px", borderRadius: 8, fontSize: 12, cursor: "pointer", background: "rgba(52,211,153,0.12)", border: "1px solid #34D39955", color: "#34D399" }}>{t("이상 없음")}</button>
                  <button onClick={() => void act(() => ipc()!.adminHide(p.id), "숨겼습니다.")}
                    style={{ padding: "7px 10px", borderRadius: 8, fontSize: 12, cursor: "pointer", background: "rgba(255,0,80,0.1)", border: `1px solid ${C.pink}55`, color: C.pink }}>{t("숨기기")}</button>
                </>
              )}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
