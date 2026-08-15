// 좌측 네비게이션 — 섹션별 NavItem 트리. 자식 항목은 expand 토글로 표시.
import React from "react";
import { t, useLang } from "../i18n";
import { useHasLockAccess } from "../hooks/useAccessTier";
import { usePlatform, TIKTOK_ONLY_PAGES, YOUTUBE_ONLY_PAGES } from "../hooks/usePlatform";
import { useTTSStore } from "../stores/ttsStore";

export type SidebarPage =
  | "broadcasthistory"
  | "adminblocked"
  | "yukkestudio"
  | "dashboard"
  | "connection"
  | "eventlog"
  | "chat"
  | "gifts"
  | "giftbrowser"
  | "giphybrowser"
  | "menuboard"
  | "giftsound"
  | "topdonor"
  | "points"
  | "yukkeguide"
  | "sounds"
  | "soundbrowser"
  | "tts"
  | "translation"
  | "subtitle"
  | "ev-gift" | "ev-roulette" | "ev-chat" | "ev-info" | "ev-reaction" | "ev-like" | "ev-levelup"
  | "whatsnew"
  | "overlays"
  | "eventoverlay"
  | "commands"
  | "autolike"
  | "deck"
  | "integrations"
  | "gta5"
  | "settings"
  | "timer"
  | "dbmeter"
  | "buildinfo"
  | "leaguecutoffs"
  | "viewercrm"
  | "ev-redcarpet"
  | "cohost"
  | "voicecmd"
  | "roomobserver"
  | "semantle"
  | "choseong"
  | "drawquiz"
  | "fruitbox"
  | "minigame-apple"
  | "minigame-tiles"
  | "giftfx"
  | "trollgift"
  | "leagueranking"
  | "designgallery"
  | "videorules"
  | "ytmp3"
  | "songrequest";

interface NavItem {
  id: SidebarPage;
  label: string;
  icon: string;
  children?: NavItem[];
  locked?: boolean;
}

interface NavSection {
  title?: string;
  items: NavItem[];
}

const NAV_SECTIONS: NavSection[] = [
  {
    items: [
      { id: "dashboard", label: "홈", icon: "📊" },
      { id: "roomobserver", label: "매치정보", icon: "⚔️" },
      { id: "whatsnew", label: "새 기능 둘러보기", icon: "✨" },
    ],
  },
  {
    title: "오버레이",
    items: [
      { id: "eventoverlay", label: "이벤트 오버레이", icon: "🎬" },
      { id: "yukkeguide", label: "yukke 사용법", icon: "📖" },
      { id: "yukkestudio", label: "yukke 스튜디오", icon: "🎛" },
      { id: "topdonor", label: "탑기프트", icon: "👑" },
      { id: "points", label: "통합 포인트", icon: "🎯" },
      { id: "designgallery", label: "탑기프트 갤러리", icon: "🎨" },
      { id: "subtitle", label: "텍스트", icon: "📜" },
      { id: "translation", label: "번역기", icon: "🌐" },
      { id: "menuboard", label: "메뉴판 설정", icon: "🎛" },
      { id: "timer", label: "타이머", icon: "⏱️" },
      { id: "giphybrowser", label: "GIF 브라우저", icon: "🎞" },
      { id: "videorules", label: "영상 재생", icon: "🎬" },
      { id: "trollgift", label: "선물 낚시 🔒", icon: "🎬", locked: true },
    ],
  },
  {
    title: "사운드",
    items: [
      {
        id: "sounds", label: "선물 사운드", icon: "🎵",
        children: [
          { id: "soundbrowser", label: "사운드 브라우저", icon: "🌐" },
          { id: "giftsound", label: "선물 사운드", icon: "🔊" },
        ],
      },
      { id: "ytmp3", label: "유튜브 음원 추출", icon: "🎧" },
      { id: "songrequest", label: "유튜브 신청곡", icon: "🎵" },
      { id: "tts", label: "TTS", icon: "🗣️" },
      { id: "dbmeter", label: "dB 측정기", icon: "🎚️" },
    ],
  },
  {
    title: "게임",
    items: [
      { id: "semantle", label: "시맨틀 게임", icon: "🔤" },
      { id: "choseong", label: "초성퀴즈", icon: "🅲" },
      { id: "drawquiz", label: "그림 퀴즈", icon: "🎨" },
      { id: "fruitbox", label: "사과게임", icon: "🍎" },
      { id: "minigame-apple", label: "사과게임 (멀티)", icon: "🍏" },
      { id: "minigame-tiles", label: "컬러 매치 (멀티)", icon: "🧩" },
    ],
  },
  {
    title: "도구",
    items: [
      { id: "giftbrowser", label: "선물 브라우저", icon: "🎁" },
      { id: "cohost", label: "코호스트 AI", icon: "🤖" },
      { id: "voicecmd", label: "음성 명령", icon: "🎙️" },
      { id: "commands", label: "명령어", icon: "⌨️" },
      { id: "autolike", label: "자동 좋아요", icon: "❤️" },
    ],
  },
  {
    title: "라이브",
    items: [
      { id: "eventlog", label: "이벤트 로그", icon: "📋" },
      { id: "chat", label: "채팅 로그", icon: "💬" },
      { id: "gifts", label: "선물 로그", icon: "🎀" },
      {
        id: "viewercrm", label: "단골 카드", icon: "🎬",
        children: [
          { id: "ev-redcarpet", label: "레드카펫 오버레이", icon: "🎬" },
        ],
      },
      { id: "leaguecutoffs", label: "리그 조각컷 🔒", icon: "🏆", locked: true },
      { id: "leagueranking", label: "리그 순위 🔒", icon: "🏆", locked: true },
    ],
  },
  ...(import.meta.env.DEV ? [{
    title: "개발자",
    items: [
      { id: "broadcasthistory" as SidebarPage, label: "방송 기록", icon: "📈" },
      { id: "giftfx" as SidebarPage, label: "선물 이펙트", icon: "🎁" },
      { id: "adminblocked" as SidebarPage, label: "차단 계정", icon: "🚫" },
    ],
  }] : []),
  {
    title: "시스템",
    items: [
      { id: "deck", label: "덱", icon: "🎛️" },
      { id: "integrations", label: "연동 🔒", icon: "🔗", locked: true },
      { id: "gta5", label: "GTA5 🔒", icon: "🎮", locked: true },
      { id: "settings", label: "설정", icon: "⚙️" },
      { id: "overlays", label: "오버레이 URL 설정 🔒", icon: "🔧", locked: true },
      { id: "buildinfo", label: "업데이트", icon: "🔄" },
    ],
  },
];

/**
 * 메뉴 라벨 번역. 일부 라벨은 "연동 🔒" 처럼 자물쇠가 붙어 있어 그대로는 사전에 안 걸린다.
 * 접미사를 떼고 번역한 뒤 다시 붙인다 — 사전에 자물쇠 붙은 변형을 따로 넣지 않기 위해서다.
 */
function tLabel(label: string): string {
  const m = label.match(/^(.*?)(\s*🔒)$/);
  if (m) return t(m[1]) + m[2];
  return t(label);
}

function descendantsContain(item: NavItem, target: SidebarPage): boolean {
  if (item.id === target) return true;
  if (!item.children) return false;
  return item.children.some((c) => descendantsContain(c, target));
}

interface SidebarProps {
  current: SidebarPage;
  onNavigate: (page: SidebarPage) => void;
  hasUpdate?: boolean;
}

export function Sidebar({ current, onNavigate, hasUpdate }: SidebarProps): React.ReactElement {
  useLang(); // 언어가 바뀌면 메뉴 라벨을 다시 그린다
  const hasLockAccess = useHasLockAccess();
  const platform = usePlatform();
  const guardedNavigate = (page: SidebarPage): void => {
    // 잠금 메뉴 접근 차단
    for (const section of NAV_SECTIONS) {
      for (const item of section.items) {
        const walk = (n: NavItem): NavItem | null => {
          if (n.id === page) return n;
          if (n.children) for (const c of n.children) { const r = walk(c); if (r) return r; }
          return null;
        };
        const found = walk(item);
        if (found?.locked && !hasLockAccess) {
          alert("🔒 권한 없음");
          return;
        }
      }
    }
    onNavigate(page);
  };
  // 자식 항목이 활성화되면 부모 자동 expand
  const initialExpanded = React.useMemo(() => {
    const set = new Set<SidebarPage>();
    for (const section of NAV_SECTIONS) {
      for (const item of section.items) {
        if (item.children && descendantsContain(item, current) && item.id !== current) {
          set.add(item.id);
        }
      }
    }
    return set;
  }, [current]);

  const [expanded, setExpanded] = React.useState<Set<SidebarPage>>(initialExpanded);

  // current가 자식으로 바뀌면 부모도 펼침
  React.useEffect(() => {
    setExpanded((prev) => {
      const next = new Set(prev);
      for (const section of NAV_SECTIONS) {
        for (const item of section.items) {
          if (item.children && item.children.some((c) => descendantsContain(c, current))) {
            next.add(item.id);
          }
        }
      }
      return next;
    });
  }, [current]);

  function toggle(id: SidebarPage): void {
    setExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // ── 즐겨찾기 — 별표 누른 항목은 원래 섹션에서 빠져 맨 위 "즐겨찾기"로 모인다 ──
  const [favorites, setFavorites] = React.useState<SidebarPage[]>(() => {
    try {
      const raw = JSON.parse(localStorage.getItem("tikke:sidebarFavorites") || "[]");
      return Array.isArray(raw) ? (raw as SidebarPage[]) : [];
    } catch { return []; }
  });
  const favSet = React.useMemo(() => new Set(favorites), [favorites]);

  function toggleFavorite(id: SidebarPage): void {
    setFavorites((prev) => {
      const next = prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id];
      try { localStorage.setItem("tikke:sidebarFavorites", JSON.stringify(next)); } catch { /* noop */ }
      return next;
    });
  }

  // 즐겨찾기 섹션을 맨 앞에 끼우고, 원래 섹션에서는 해당 항목을 뺀다. 빈 섹션은 감춘다.
  const sections = React.useMemo<NavSection[]>(() => {
    // 유튜브(yukke) 빌드에서는 틱톡 전용 화면을 아예 뺀다. 남겨두면 빈 화면이 떠 버그로 보인다.
    // 여기서 한 번 거르면 즐겨찾기·검색·드래그 순서까지 전부 따라온다.
    const hidden = platform === "youtube"
      ? new Set<string>(TIKTOK_ONLY_PAGES)
      : new Set<string>(YOUTUBE_ONLY_PAGES);
    const visible = (it: NavItem): boolean => !hidden.has(it.id);
    const byId = new Map<SidebarPage, NavItem>();
    for (const sec of NAV_SECTIONS) for (const it of sec.items) if (visible(it)) byId.set(it.id, it);
    const favItems = favorites.map((id) => byId.get(id)).filter((it): it is NavItem => !!it);
    const rest = NAV_SECTIONS
      .map((sec) => ({ ...sec, items: sec.items.filter((it) => visible(it) && !favSet.has(it.id)) }))
      .filter((sec) => sec.items.length > 0);
    return favItems.length > 0 ? [{ title: "즐겨찾기", items: favItems }, ...rest] : rest;
  }, [favorites, favSet, platform]);

  // ── 드래그 재정렬 (최상위 항목, 같은 섹션 내). 순서 localStorage 저장 ──
  // 키는 섹션 제목 — 즐겨찾기 섹션이 생기고 사라져도 다른 섹션 순서가 어긋나지 않는다.
  const [order, setOrder] = React.useState<Record<string, SidebarPage[]>>(() => {
    try { return JSON.parse(localStorage.getItem("tikke:sidebarOrderV2") || "{}"); } catch { return {}; }
  });
  const [dragging, setDragging] = React.useState<{ key: string; id: SidebarPage } | null>(null);
  const [dragOverId, setDragOverId] = React.useState<SidebarPage | null>(null);

  function orderedItems(key: string, items: NavItem[]): NavItem[] {
    const saved = order[key];
    if (!saved || !saved.length) return items;
    const byId = new Map(items.map((it) => [it.id, it]));
    const out: NavItem[] = [];
    for (const id of saved) { const it = byId.get(id); if (it) { out.push(it); byId.delete(id); } }
    for (const it of items) if (byId.has(it.id)) out.push(it); // 저장에 없는 신규 항목은 뒤에
    return out;
  }
  function handleDrop(key: string, targetId: SidebarPage, items: NavItem[]): void {
    if (!dragging || dragging.key !== key || dragging.id === targetId) return;
    const ids = orderedItems(key, items).map((it) => it.id);
    const from = ids.indexOf(dragging.id), to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    const next = { ...order, [key]: ids };
    setOrder(next);
    try { localStorage.setItem("tikke:sidebarOrderV2", JSON.stringify(next)); } catch { /* noop */ }
    // 즐겨찾기 섹션은 저장 순서 자체가 목록이라 favorites도 같이 갱신
    if (key === "즐겨찾기") {
      setFavorites(ids);
      try { localStorage.setItem("tikke:sidebarFavorites", JSON.stringify(ids)); } catch { /* noop */ }
    }
  }

  return (
    <nav
      style={{
        width: 200,
        background: "var(--surface)",
        borderRight: "1px solid var(--border)",
        display: "flex",
        flexDirection: "column",
        flexShrink: 0,
      }}
    >
      {/* Brand */}
      <div
        style={{
          padding: "18px 16px 14px",
          borderBottom: "1px solid var(--border)",
          display: "flex",
          alignItems: "center",
          gap: 10,
        }}
      >
        <img src="logo.png" alt="Tikke" className="logo-anim" style={{ width: 28, height: 28, borderRadius: 7, flexShrink: 0, objectFit: "cover" }} />
        <span
          style={{
            fontSize: 16,
            fontWeight: 800,
            color: "var(--text)",
            letterSpacing: -0.4,
          }}
        >
          Tikke
        </span>
        <div style={{ flex: 1 }} />
        {/* Deck — 어느 화면에 있든 항상 위에 뜨는 작은 버튼판을 연다 */}
        <button
          onClick={() => void (window as unknown as { tikke?: { deck?: { openPip: () => Promise<{ ok: boolean }> } } })
            .tikke?.deck?.openPip()}
          title="Deck — 항상 위에 뜨는 작은 버튼판"
          style={{
            display: "flex", alignItems: "center", gap: 4, flexShrink: 0,
            padding: "3px 8px", borderRadius: 6, cursor: "pointer",
            fontSize: 11, fontWeight: 800, letterSpacing: -0.2,
            border: "1px solid rgba(0,242,234,0.45)", background: "rgba(0,242,234,0.10)",
            color: "var(--primary)",
          }}
        >
          <span style={{ fontSize: 12 }}>🎛️</span> Deck
        </button>
      </div>

      {/* Navigation */}
      <div style={{ flex: 1, padding: "8px 0 12px", overflowY: "auto" }}>
        {sections.map((section, si) => {
          const secKey = section.title ?? "__top__";
          return (
          <div key={secKey} style={{ marginBottom: si < sections.length - 1 ? 4 : 0 }}>
            {section.title && (
              <div
                style={{
                  padding: "10px 16px 4px",
                  fontSize: 9,
                  fontWeight: 700,
                  letterSpacing: "0.08em",
                  textTransform: "uppercase",
                  color: "var(--text-dim)",
                }}
              >
                {t(section.title)}
              </div>
            )}
            {orderedItems(secKey, section.items).map((item) => (
              <div
                key={item.id}
                draggable
                onDragStart={(e) => { setDragging({ key: secKey, id: item.id }); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", item.id); } catch { /* noop */ } }}
                onDragOver={(e) => { if (dragging && dragging.key === secKey && dragging.id !== item.id) { e.preventDefault(); if (dragOverId !== item.id) setDragOverId(item.id); } }}
                onDragLeave={() => { if (dragOverId === item.id) setDragOverId(null); }}
                onDrop={(e) => { e.preventDefault(); handleDrop(secKey, item.id, section.items); setDragOverId(null); }}
                onDragEnd={() => { setDragging(null); setDragOverId(null); }}
                style={{ opacity: dragging?.id === item.id ? 0.4 : 1, borderRadius: 8, boxShadow: dragOverId === item.id ? "inset 0 2px 0 0 var(--primary)" : "none" }}
              >
                <NavTree
                  item={item}
                  depth={0}
                  current={current}
                  expanded={expanded}
                  onNavigate={guardedNavigate}
                  onToggle={toggle}
                  hasUpdate={hasUpdate}
                  hasLockAccess={hasLockAccess}
                  favorite={favSet.has(item.id)}
                  onToggleFavorite={toggleFavorite}
                />
              </div>
            ))}
          </div>
          );
        })}
      </div>

      {/* TTS 켜기/끄기 + 문의사항 */}
      <div style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", flexShrink: 0, display: "flex", flexDirection: "column", gap: 8 }}>
        <TtsToggleButton />
        <ContactButton />
      </div>
    </nav>
  );
}

// TTS 켜기/끄기 — TTS 설정 페이지의 활성화 스위치와 같은 값(ttsEnabled)을 공유한다
function TtsToggleButton(): React.ReactElement {
  const enabled = useTTSStore((s) => s.config.enabled);
  const [hovered, setHovered] = React.useState(false);

  const toggle = (): void => {
    const next = !enabled;
    useTTSStore.getState().setConfig({ enabled: next });
    void (window as unknown as { tikke?: { settings?: { set: (k: string, v: unknown) => Promise<void> } } })
      .tikke?.settings?.set("ttsEnabled", next);
  };

  return (
    <button
      onClick={toggle}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      title={enabled ? "TTS 켜짐 — 누르면 끕니다" : "TTS 꺼짐 — 누르면 켭니다"}
      style={{
        display: "flex", alignItems: "center", gap: 8,
        width: "100%", padding: "8px 12px",
        background: enabled
          ? (hovered ? "rgba(0,242,234,0.18)" : "rgba(0,242,234,0.12)")
          : (hovered ? "rgba(255,255,255,0.08)" : "var(--surface-2)"),
        border: `1px solid ${enabled ? "rgba(0,242,234,0.4)" : "var(--border)"}`,
        borderRadius: "var(--radius-sm)",
        color: enabled ? "var(--primary)" : "var(--text-muted)",
        cursor: "pointer", fontSize: 13, fontWeight: 700,
        transition: "all var(--transition)",
      }}
    >
      <span style={{ fontSize: 14, flexShrink: 0 }}>{enabled ? "🗣️" : "🔇"}</span>
      <span style={{ flex: 1, textAlign: "left" }}>TTS {enabled ? "켜짐" : "꺼짐"}</span>
      {/* 스위치 */}
      <span style={{
        width: 28, height: 16, borderRadius: 999, flexShrink: 0, position: "relative",
        background: enabled ? "var(--primary)" : "rgba(255,255,255,0.18)",
        transition: "background var(--transition)",
      }}>
        <span style={{
          position: "absolute", top: 2, left: enabled ? 14 : 2,
          width: 12, height: 12, borderRadius: "50%", background: enabled ? "#06060c" : "#94A3B8",
          transition: "left var(--transition)",
        }} />
      </span>
    </button>
  );
}

function ContactButton(): React.ReactElement {
  const [hovered, setHovered] = React.useState(false);
  return (
    <button
      onClick={() => {
        void (window as unknown as { tikke?: { openExternal?: (url: string) => Promise<void> } }).tikke?.openExternal?.("https://open.kakao.com/o/sbGTDIYh");
      }}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
        gap: 8,
        width: "100%",
        padding: "8px 12px",
        background: hovered ? "#FFE812" : "#FEE500",
        border: "none",
        borderRadius: "var(--radius-sm)",
        color: "#191919",
        cursor: "pointer",
        fontSize: 13,
        fontWeight: 700,
        transition: "all var(--transition)",
      }}
    >
      <KakaoTalkIcon />
      문의사항
    </button>
  );
}

// 카카오톡 앱 아이콘 — 노란 라운드 사각형 + 검은 말풍선 + TALK
function KakaoTalkIcon(): React.ReactElement {
  return (
    <svg width="16" height="16" viewBox="0 0 512 512" style={{ flexShrink: 0, borderRadius: 4 }} aria-hidden="true">
      <rect width="512" height="512" rx="110" fill="#FFE812" />
      <path d="M256 100c-97 0-176 60-176 134 0 47 32 88 80 111l-17 62c-2 6 5 11 10 7l72-47c10 1 20 2 31 2 97 0 176-60 176-135S353 100 256 100z" fill="#191919" />
      <text x="256" y="266" textAnchor="middle" fill="#FFE812" fontSize="96" fontWeight="900" fontFamily="Arial, sans-serif">TALK</text>
    </svg>
  );
}

interface NavTreeProps {
  item: NavItem;
  depth: number;
  current: SidebarPage;
  expanded: Set<SidebarPage>;
  onNavigate: (page: SidebarPage) => void;
  onToggle: (id: SidebarPage) => void;
  hasUpdate?: boolean;
  hasLockAccess: boolean;
  favorite?: boolean;
  onToggleFavorite?: (id: SidebarPage) => void;
}

function NavTree({ item, depth, current, expanded, onNavigate, onToggle, hasUpdate, hasLockAccess, favorite, onToggleFavorite }: NavTreeProps): React.ReactElement {
  const active = item.id === current;
  const hasChildren = !!item.children && item.children.length > 0;
  const open = expanded.has(item.id);

  return (
    <>
      <NavButton
        item={item}
        active={active}
        depth={depth}
        hasChildren={hasChildren}
        open={open}
        onClick={() => {
          onNavigate(item.id);
          if (hasChildren) onToggle(item.id);
        }}
        onToggleClick={hasChildren ? () => onToggle(item.id) : undefined}
        badge={item.id === "buildinfo" && hasUpdate}
        favorite={favorite}
        onToggleFavorite={depth === 0 ? onToggleFavorite : undefined}
      />
      {hasChildren && open && item.children!.map((child) => (
        <NavTree
          key={child.id}
          item={child}
          depth={depth + 1}
          current={current}
          expanded={expanded}
          onNavigate={onNavigate}
          onToggle={onToggle}
          hasUpdate={hasUpdate}
          hasLockAccess={hasLockAccess}
        />
      ))}
    </>
  );
}

interface NavButtonProps {
  item: NavItem;
  favorite?: boolean;
  onToggleFavorite?: (id: SidebarPage) => void;
  active: boolean;
  depth: number;
  hasChildren: boolean;
  open: boolean;
  onClick: () => void;
  onToggleClick?: () => void;
  badge?: boolean | null;
}

function NavButton({ item, active, depth, hasChildren, open, onClick, onToggleClick, badge, favorite, onToggleFavorite }: NavButtonProps): React.ReactElement {
  const [hovered, setHovered] = React.useState(false);
  const indent = depth * 14;

  const isGlowing = item.id === "eventoverlay" && !active;
  const isGlowingGreen = item.id === "sounds" && !active;

  return (
    <button
      onClick={onClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      className={isGlowing ? "nav-glow-pulse" : isGlowingGreen ? "nav-glow-pulse-green" : undefined}
      style={{
        display: "flex",
        alignItems: "center",
        gap: 9,
        padding: `7px 14px 7px ${14 + indent}px`,
        margin: "1px 8px",
        background: active
          ? "linear-gradient(90deg, rgba(0,229,255,0.09) 0%, rgba(124,58,237,0.05) 100%)"
          : hovered
          ? "rgba(255,255,255,0.03)"
          : "transparent",
        border: "none",
        borderRadius: "var(--radius-sm)",
        color: active ? "#00E5FF" : hovered ? "var(--text)" : "var(--text-muted)",
        cursor: "pointer",
        textAlign: "left",
        fontSize: depth > 0 ? 12 : 13,
        fontWeight: active ? 600 : 400,
        transition: "all var(--transition)",
        width: "calc(100% - 16px)",
        position: "relative",
        boxShadow: active ? "inset 0 0 0 1px rgba(0,229,255,0.12)" : "none",
      }}
    >
      {active && (
        <span
          style={{
            position: "absolute",
            left: 0,
            top: "50%",
            transform: "translateY(-50%)",
            width: 3,
            height: "60%",
            background: "linear-gradient(180deg, #00E5FF 0%, #7C3AED 100%)",
            borderRadius: "0 3px 3px 0",
            boxShadow: "0 0 8px rgba(0,229,255,0.5)",
          }}
        />
      )}
      <span
        className={active ? "nav-icon-active" : hovered ? "nav-icon-hover" : "nav-icon-idle"}
        style={{
          fontSize: 14,
          width: 18,
          textAlign: "center",
          flexShrink: 0,
          opacity: active ? 1 : hovered ? 0.9 : 0.65,
        }}
      >
        {item.icon}
      </span>
      <span style={{ flex: 1, minWidth: 0, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
        {tLabel(item.label)}
      </span>
      {/* 즐겨찾기 별표 — 켜져 있으면 항상, 아니면 마우스 올렸을 때만 보인다 (자리는 항상 차지해 라벨이 밀리지 않음) */}
      {onToggleFavorite && (
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => { e.stopPropagation(); onToggleFavorite(item.id); }}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); e.preventDefault(); onToggleFavorite(item.id); } }}
          aria-label={favorite ? "즐겨찾기 해제" : "즐겨찾기 추가"}
          title={favorite ? "즐겨찾기 해제" : "즐겨찾기에 추가"}
          style={{
            width: 16, height: 16, flexShrink: 0,
            display: "flex", alignItems: "center", justifyContent: "center",
            fontSize: 11, lineHeight: 1, borderRadius: 4, cursor: "pointer",
            color: favorite ? "#FBBF24" : "var(--text-dim)",
            visibility: favorite || hovered ? "visible" : "hidden",
          }}
        >
          {favorite ? "★" : "☆"}
        </span>
      )}
      {hasChildren && (
        <span
          role="button"
          tabIndex={0}
          onClick={(e) => { e.stopPropagation(); onToggleClick?.(); }}
          onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.stopPropagation(); e.preventDefault(); onToggleClick?.(); } }}
          aria-label={open ? "접기" : "펼치기"}
          style={{
            width: 18, height: 18,
            display: "flex", alignItems: "center", justifyContent: "center",
            borderRadius: 4,
            fontSize: 13, lineHeight: 1, fontWeight: 700,
            color: active ? "#00E5FF" : "var(--text-dim)",
            background: hovered ? "rgba(255,255,255,0.05)" : "transparent",
            transition: "transform var(--transition)",
            transform: open ? "rotate(45deg)" : "rotate(0deg)",
            cursor: "pointer",
            flexShrink: 0,
          }}
        >
          +
        </span>
      )}
      {badge && (
        <span style={{
          marginLeft: hasChildren ? 0 : "auto",
          width: 8, height: 8,
          borderRadius: "50%",
          background: "#FF0050",
          boxShadow: "0 0 6px rgba(255,0,80,0.7)",
          flexShrink: 0,
        }} />
      )}
    </button>
  );
}
