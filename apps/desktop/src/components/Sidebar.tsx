// 좌측 네비게이션 — 섹션별 NavItem 트리. 자식 항목은 expand 토글로 표시.
import React from "react";
import { useHasLockAccess } from "../hooks/useAccessTier";

export type SidebarPage =
  | "broadcasthistory"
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
  | "giftfx"
  | "videorules"
  | "ytmp3";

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
      { id: "dashboard", label: "대시보드", icon: "📊" },
      { id: "whatsnew", label: "새 기능 둘러보기", icon: "✨" },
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
      { id: "roomobserver", label: "룸 관찰", icon: "👁️" },
    ],
  },
  {
    title: "오버레이",
    items: [
      { id: "eventoverlay", label: "이벤트 오버레이", icon: "🎬" },
      { id: "topdonor", label: "최고 후원자", icon: "👑" },
      { id: "subtitle", label: "텍스트 자막", icon: "📜" },
      { id: "translation", label: "번역 자막", icon: "🌐" },
      { id: "menuboard", label: "메뉴판 설정", icon: "🎛" },
      { id: "timer", label: "타이머", icon: "⏱️" },
      { id: "giphybrowser", label: "GIF 브라우저", icon: "🎞" },
      { id: "videorules", label: "영상 재생", icon: "🎬" },
    ],
  },
  {
    title: "사운드",
    items: [
      {
        id: "sounds", label: "사운드 관리", icon: "🎵",
        children: [
          { id: "soundbrowser", label: "사운드 브라우저", icon: "🌐" },
          { id: "giftsound", label: "선물 사운드", icon: "🔊" },
        ],
      },
      { id: "ytmp3", label: "유튜브 음원 추출", icon: "🎧" },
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
  ...(import.meta.env.DEV ? [{
    title: "개발자",
    items: [
      { id: "broadcasthistory" as SidebarPage, label: "방송 기록", icon: "📈" },
      { id: "giftfx" as SidebarPage, label: "선물 이펙트", icon: "🎁" },
    ],
  }] : []),
  {
    title: "시스템",
    items: [
      { id: "integrations", label: "연동 🔒", icon: "🔗", locked: true },
      { id: "gta5", label: "GTA5 🔒", icon: "🎮", locked: true },
      { id: "settings", label: "설정", icon: "⚙️" },
      { id: "overlays", label: "오버레이 URL 설정 🔒", icon: "🔧", locked: true },
      { id: "buildinfo", label: "업데이트", icon: "🔄" },
    ],
  },
];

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
  const hasLockAccess = useHasLockAccess();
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

  // ── 드래그 재정렬 (최상위 항목, 같은 섹션 내). 순서 localStorage 저장 ──
  const [order, setOrder] = React.useState<Record<number, SidebarPage[]>>(() => {
    try { return JSON.parse(localStorage.getItem("tikke:sidebarOrder") || "{}"); } catch { return {}; }
  });
  const [dragging, setDragging] = React.useState<{ idx: number; id: SidebarPage } | null>(null);
  const [dragOverId, setDragOverId] = React.useState<SidebarPage | null>(null);

  function orderedItems(idx: number, items: NavItem[]): NavItem[] {
    const saved = order[idx];
    if (!saved || !saved.length) return items;
    const byId = new Map(items.map((it) => [it.id, it]));
    const out: NavItem[] = [];
    for (const id of saved) { const it = byId.get(id); if (it) { out.push(it); byId.delete(id); } }
    for (const it of items) if (byId.has(it.id)) out.push(it); // 저장에 없는 신규 항목은 뒤에
    return out;
  }
  function handleDrop(idx: number, targetId: SidebarPage, items: NavItem[]): void {
    if (!dragging || dragging.idx !== idx || dragging.id === targetId) return;
    const ids = orderedItems(idx, items).map((it) => it.id);
    const from = ids.indexOf(dragging.id), to = ids.indexOf(targetId);
    if (from < 0 || to < 0) return;
    ids.splice(to, 0, ids.splice(from, 1)[0]);
    const next = { ...order, [idx]: ids };
    setOrder(next);
    try { localStorage.setItem("tikke:sidebarOrder", JSON.stringify(next)); } catch {}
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
      </div>

      {/* Navigation */}
      <div style={{ flex: 1, padding: "8px 0 12px", overflowY: "auto" }}>
        {NAV_SECTIONS.map((section, si) => (
          <div key={si} style={{ marginBottom: si < NAV_SECTIONS.length - 1 ? 4 : 0 }}>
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
                {section.title}
              </div>
            )}
            {orderedItems(si, section.items).map((item) => (
              <div
                key={item.id}
                draggable
                onDragStart={(e) => { setDragging({ idx: si, id: item.id }); e.dataTransfer.effectAllowed = "move"; try { e.dataTransfer.setData("text/plain", item.id); } catch { /* noop */ } }}
                onDragOver={(e) => { if (dragging && dragging.idx === si && dragging.id !== item.id) { e.preventDefault(); if (dragOverId !== item.id) setDragOverId(item.id); } }}
                onDragLeave={() => { if (dragOverId === item.id) setDragOverId(null); }}
                onDrop={(e) => { e.preventDefault(); handleDrop(si, item.id, section.items); setDragOverId(null); }}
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
                />
              </div>
            ))}
          </div>
        ))}
      </div>

      {/* 문의사항 — 카카오 오픈채팅 */}
      <div style={{ padding: "10px 12px", borderTop: "1px solid var(--border)", flexShrink: 0 }}>
        <ContactButton />
      </div>
    </nav>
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
}

function NavTree({ item, depth, current, expanded, onNavigate, onToggle, hasUpdate, hasLockAccess }: NavTreeProps): React.ReactElement {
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
  active: boolean;
  depth: number;
  hasChildren: boolean;
  open: boolean;
  onClick: () => void;
  onToggleClick?: () => void;
  badge?: boolean | null;
}

function NavButton({ item, active, depth, hasChildren, open, onClick, onToggleClick, badge }: NavButtonProps): React.ReactElement {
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
        {item.label}
      </span>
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
