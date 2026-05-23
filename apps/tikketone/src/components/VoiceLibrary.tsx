// 보이스 라이브러리 — 카드 그리드, 선택/삭제
import React from "react";
import { VoiceEntry, tt } from "../lib/tt";

interface Props {
  voices: VoiceEntry[];
  selectedId: string | null;
  onSelect: (id: string, name: string) => void;
  onChanged: () => void;
}

export function VoiceLibrary({ voices, selectedId, onSelect, onChanged }: Props): React.ReactElement {
  async function handleSelect(v: VoiceEntry): Promise<void> {
    const res = await tt()?.voice.select(v.id);
    if (res?.ok) onSelect(v.id, v.name);
    else alert(res?.error ?? "보이스 로드 실패");
  }

  async function handleDelete(v: VoiceEntry, e: React.MouseEvent): Promise<void> {
    e.stopPropagation();
    if (!confirm(`"${v.name}" 보이스를 삭제하시겠습니까?`)) return;
    await tt()?.voice.delete(v.id);
    onChanged();
  }

  return (
    <div className="tt-card">
      <div className="tt-section-title">보이스 라이브러리 · {voices.length}개</div>
      {voices.length === 0 ? (
        <div style={{ padding: "24px 0", textAlign: "center", color: "var(--text-dim)", fontSize: 12 }}>
          저장된 보이스가 없습니다. 왼쪽에서 참조 음성을 추가하세요.
        </div>
      ) : (
        <div style={{ display: "flex", gap: 10, overflowX: "auto", padding: "4px 2px" }}>
          {voices.map((v) => {
            const selected = v.id === selectedId;
            return (
              <div
                key={v.id}
                className={`tt-voice-card ${selected ? "selected" : ""}`}
                onClick={() => void handleSelect(v)}
              >
                <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
                  <div style={{ fontSize: 13, fontWeight: 600, color: selected ? "var(--primary)" : "var(--text)" }}>
                    {v.name}
                  </div>
                  <button
                    onClick={(e) => void handleDelete(v, e)}
                    style={{ fontSize: 11, color: "var(--text-dim)", padding: 4 }}
                    title="삭제"
                  >
                    ✕
                  </button>
                </div>
                <div style={{ fontSize: 10, color: "var(--text-dim)" }}>
                  {(v.size / 1024).toFixed(0)} KB · {new Date(v.createdAt).toLocaleDateString()}
                </div>
                {selected && <div style={{ fontSize: 10, color: "var(--primary)", marginTop: 2 }}>✓ 사용 중</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
