// 폰트 선택 드롭다운 — 각 옵션을 해당 폰트로 미리보기 + 드롭 애니메이션 + 자석 효과
import React, { useState, useEffect, useRef, useCallback } from "react";
import { t, useLang } from "../i18n";
import { createPortal } from "react-dom";
import type { FontEntry } from "../config/fonts";

const PREVIEW_TEXT = "Font Name: ";

// 모듈 로드 시 1회 — 드롭 애니메이션 keyframes 주입
(function injectFontSelectKeyframes() {
  if (typeof document === "undefined") return;
  if (document.getElementById("fontselect-keyframes")) return;
  const style = document.createElement("style");
  style.id = "fontselect-keyframes";
  style.textContent = `
    @keyframes fontSelectDrop {
      0%   { opacity: 0; transform: scaleY(0.6) scaleX(0.98); }
      60%  { opacity: 1; transform: scaleY(1.02) scaleX(1); }
      100% { opacity: 1; transform: scaleY(1) scaleX(1); }
    }
  `;
  document.head.appendChild(style);
})();

// CSS font-family 문자열에서 첫 번째 실제 폰트명 추출
// e.g. '"Bangers", Pretendard, sans-serif' → "Bangers"
function extractFirstFontName(value: string): string {
  const m = value.match(/["']([^"']+)["']/) ?? value.match(/^([^,]+)/);
  return m ? m[1].trim() : value.trim();
}

const SYSTEM_FONTS = new Set(["sans-serif","serif","monospace","Malgun Gothic","Apple SD Gothic Neo","Noto Sans KR","Pretendard","Segoe UI","Arial","Impact"]);

// 폰트별 개별 link 태그로 로드 — 하나 실패해도 나머지 정상 로드
function loadAllFonts(entries: FontEntry[]): void {
  for (const entry of entries) {
    if (!entry.value) continue;
    const safeId = "font-" + entry.value.replace(/[^a-zA-Z0-9]/g, "-");
    if (document.getElementById(safeId)) continue;

    if (entry.cdnUrl) {
      // 카페24처럼 CSS 하나가 여러 폰트를 선언하는 경우 — 같은 URL은 한 번만 주입
      if (document.querySelector(`link[href="${entry.cdnUrl}"]`)) continue;
      const link = document.createElement("link");
      link.id = safeId;
      link.rel = "stylesheet";
      link.href = entry.cdnUrl;
      document.head.appendChild(link);
    } else {
      const name = extractFirstFontName(entry.value);
      if (!name || SYSTEM_FONTS.has(name)) continue;
      const link = document.createElement("link");
      link.id = safeId;
      link.rel = "stylesheet";
      link.href = `https://fonts.googleapis.com/css2?family=${name.replace(/ /g, "+")}:wght@400;700&display=swap`;
      document.head.appendChild(link);
    }
  }
}

interface FontSelectProps {
  value: string;
  onChange: (value: string) => void;
  entries: FontEntry[];
  placeholder?: string;
  /** value가 이미 완전한 CSS font-family 문자열인 경우 (e.g. FONT_OPTIONS) */
  valueIsFontFamily?: boolean;
}

export function FontSelect({ value, onChange, entries, placeholder = "", valueIsFontFamily = false }: FontSelectProps): React.ReactElement {
  useLang();
  const ph = placeholder || t("(기본값)");   // 기본값은 번역 대상이라 인자 기본값으로 못 둔다
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [dropdownStyle, setDropdownStyle] = useState<React.CSSProperties>({});
  const containerRef = useRef<HTMLDivElement>(null);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const selected = entries.find(e => e.value === value) ?? entries[0];

  useEffect(() => {
    const handleClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node) &&
          (!dropdownRef.current || !dropdownRef.current.contains(e.target as Node))) {
        setOpen(false);
        setSearch("");
      }
    };
    document.addEventListener("mousedown", handleClick);
    return () => document.removeEventListener("mousedown", handleClick);
  }, []);

  const handleOpen = useCallback(() => {
    if (!open) {
      loadAllFonts(entries);
      // 트리거 위치 계산 → portal 위치 설정
      if (containerRef.current) {
        const rect = containerRef.current.getBoundingClientRect();
        setDropdownStyle({
          position: "fixed",
          top: rect.bottom,
          left: rect.left,
          width: rect.width,
          zIndex: 999999,
        });
      }
    }
    setOpen(o => !o);
    setSearch("");
  }, [open, entries]);

  const handleSelect = useCallback((val: string) => {
    onChange(val);
    setOpen(false);
    setSearch("");
  }, [onChange]);

  // 선택 항목으로 스크롤
  useEffect(() => {
    if (!open || !listRef.current) return;
    const el = listRef.current.querySelector("[data-selected=true]") as HTMLElement;
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [open]);

  // 드롭다운 위치 동기화 — 페이지/조상 스크롤·리사이즈 시 트리거 위치에 다시 붙임
  useEffect(() => {
    if (!open) return;
    const reposition = (): void => {
      if (!containerRef.current) return;
      const rect = containerRef.current.getBoundingClientRect();
      setDropdownStyle({
        position: "fixed",
        top: rect.bottom,
        left: rect.left,
        width: rect.width,
        zIndex: 999999,
      });
    };
    reposition();
    // capture: true → 모든 조상 스크롤 컨테이너 이벤트도 캐치
    window.addEventListener("scroll", reposition, true);
    window.addEventListener("resize", reposition);
    const ro = new ResizeObserver(reposition);
    if (containerRef.current) ro.observe(containerRef.current);
    return () => {
      window.removeEventListener("scroll", reposition, true);
      window.removeEventListener("resize", reposition);
      ro.disconnect();
    };
  }, [open]);

  const filtered = search
    ? entries.filter(e => e.label.toLowerCase().includes(search.toLowerCase()))
    : entries;

  const triggerFont = !selected?.value
    ? "inherit"
    : valueIsFontFamily || selected.value.includes(",") || selected.value.includes("'") || selected.value.includes('"')
      ? selected.value
      : `"${selected.value}", sans-serif`;

  return (
    <div ref={containerRef} style={{ position: "relative", flex: 1 }}>
      {/* 트리거 버튼 */}
      <button
        onClick={handleOpen}
        style={{
          width: "100%", display: "flex", alignItems: "center", justifyContent: "space-between",
          background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 5,
          padding: "5px 8px", color: "var(--text)", fontSize: 13, cursor: "pointer",
          fontFamily: triggerFont, outline: "none",
          boxShadow: open ? "0 0 0 2px rgba(0,242,234,0.25)" : "none",
          borderColor: open ? "rgba(0,242,234,0.4)" : "var(--border)",
          transition: "all 0.15s",
        }}
      >
        <span style={{ overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
          {selected?.value ? t(selected.label) : ph}
        </span>
        <span style={{ marginLeft: 6, opacity: 0.5, fontSize: 10, flexShrink: 0 }}>
          {open ? "▲" : "▼"}
        </span>
      </button>

      {/* 드롭다운 — body portal로 stacking context 탈출 */}
      {open && createPortal(
        <div
          ref={dropdownRef}
          style={{
            ...dropdownStyle,
            background: "#0d0d14", border: "1px solid rgba(0,242,234,0.3)",
            borderRadius: "0 0 8px 8px",
            borderTop: "none",
            marginTop: -1,
            boxShadow: "0 8px 32px rgba(0,0,0,0.7)",
            overflow: "hidden",
            animation: "fontSelectDrop 0.28s cubic-bezier(0.34, 1.4, 0.64, 1)",
            transformOrigin: "top center",
          }}
          onMouseLeave={() => {
            // 마우스 이탈 시 자석 효과 리셋
            if (!listRef.current) return;
            listRef.current.querySelectorAll<HTMLElement>("[data-magnet-item]").forEach((el) => {
              el.style.transform = "";
            });
          }}
        >
          {/* 검색 */}
          <div style={{ padding: "8px 8px 4px" }}>
            <input
              autoFocus
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="폰트 검색..."
              style={{
                width: "100%", background: "rgba(255,255,255,0.06)",
                border: "1px solid rgba(255,255,255,0.1)", borderRadius: 5,
                padding: "4px 8px", color: "var(--text)", fontSize: 12, outline: "none",
              }}
            />
          </div>

          {/* 목록 — 자석 효과: 커서 근처 항목이 부풀고 가까이 끌림 */}
          <div
            ref={listRef}
            style={{ maxHeight: 280, overflowY: "auto" }}
            onMouseMove={(e) => {
              const list = listRef.current;
              if (!list) return;
              const cursorY = e.clientY;
              list.querySelectorAll<HTMLElement>("[data-magnet-item]").forEach((el) => {
                const r = el.getBoundingClientRect();
                const center = r.top + r.height / 2;
                const dist = Math.abs(cursorY - center);
                const MAX = 90;
                if (dist > MAX) {
                  el.style.transform = "";
                  el.style.fontSize = "";
                  el.style.letterSpacing = "";
                  return;
                }
                const t = 1 - dist / MAX;
                const scale = 1 + t * 0.18;
                const shift = t * 8;
                el.style.transform = `translateX(${shift}px) scale(${scale})`;
                el.style.transformOrigin = "left center";
              });
            }}
          >
            {filtered.map(entry => {
              const isSelected = entry.value === value;
              const fontFamily = !entry.value
                ? "inherit"
                : valueIsFontFamily || entry.value.includes(",") || entry.value.includes("'") || entry.value.includes('"')
                  ? entry.value
                  : `"${entry.value}", "Noto Sans KR", sans-serif`;
              const previewName = entry.label ? t(entry.label) : (entry.value || t("(기본값)"));
              return (
                <div
                  key={entry.value}
                  data-selected={isSelected}
                  data-magnet-item
                  onClick={() => handleSelect(entry.value)}
                  style={{
                    padding: "7px 12px",
                    fontFamily,
                    fontSize: 15,
                    color: isSelected ? "#00F2EA" : "#e0e0e0",
                    background: isSelected ? "rgba(0,242,234,0.08)" : "transparent",
                    cursor: "pointer",
                    borderLeft: isSelected ? "2px solid #00F2EA" : "2px solid transparent",
                    transition: "background 0.1s, transform 0.15s cubic-bezier(0.22,1,0.36,1), font-size 0.15s, color 0.15s",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    willChange: "transform",
                  }}
                  onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = isSelected ? "rgba(0,242,234,0.14)" : "rgba(0,242,234,0.10)"; }}
                  onMouseLeave={e => { (e.currentTarget as HTMLElement).style.background = isSelected ? "rgba(0,242,234,0.08)" : "transparent"; }}
                >
                  {PREVIEW_TEXT}{previewName}
                </div>
              );
            })}
            {filtered.length === 0 && (
              <div style={{ padding: "12px", color: "rgba(255,255,255,0.3)", fontSize: 12, textAlign: "center" }}>
                검색 결과 없음
              </div>
            )}
          </div>
        </div>,
        document.body
      )}
    </div>
  );
}
