// 폰트 선택 드롭다운 — 각 옵션을 해당 폰트로 미리보기
import React, { useState, useEffect, useRef, useCallback } from "react";
import { createPortal } from "react-dom";
import type { FontEntry } from "../config/fonts";

const PREVIEW_TEXT = "Font Name: ";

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

export function FontSelect({ value, onChange, entries, placeholder = "(기본값)", valueIsFontFamily = false }: FontSelectProps): React.ReactElement {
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
          top: rect.bottom + 4,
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
          {selected?.value ? selected.label : placeholder}
        </span>
        <span style={{ marginLeft: 6, opacity: 0.5, fontSize: 10, flexShrink: 0 }}>
          {open ? "▲" : "▼"}
        </span>
      </button>

      {/* 드롭다운 — body portal로 stacking context 탈출 */}
      {open && createPortal(
        <div ref={dropdownRef} style={{
          ...dropdownStyle,
          background: "#0d0d14", border: "1px solid rgba(0,242,234,0.3)",
          borderRadius: 8, boxShadow: "0 8px 32px rgba(0,0,0,0.7)",
          overflow: "hidden",
        }}>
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

          {/* 목록 */}
          <div ref={listRef} style={{ maxHeight: 280, overflowY: "auto" }}>
            {filtered.map(entry => {
              const isSelected = entry.value === value;
              const fontFamily = !entry.value
                ? "inherit"
                : valueIsFontFamily || entry.value.includes(",") || entry.value.includes("'") || entry.value.includes('"')
                  ? entry.value
                  : `"${entry.value}", "Noto Sans KR", sans-serif`;
              const previewName = entry.label || entry.value || "(기본값)";
              return (
                <div
                  key={entry.value}
                  data-selected={isSelected}
                  onClick={() => handleSelect(entry.value)}
                  style={{
                    padding: "7px 12px",
                    fontFamily,
                    fontSize: 15,
                    color: isSelected ? "#00F2EA" : "#e0e0e0",
                    background: isSelected ? "rgba(0,242,234,0.08)" : "transparent",
                    cursor: "pointer",
                    borderLeft: isSelected ? "2px solid #00F2EA" : "2px solid transparent",
                    transition: "background 0.1s",
                    whiteSpace: "nowrap",
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                  }}
                  onMouseEnter={e => { (e.currentTarget as HTMLElement).style.background = isSelected ? "rgba(0,242,234,0.1)" : "rgba(255,255,255,0.06)"; }}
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
