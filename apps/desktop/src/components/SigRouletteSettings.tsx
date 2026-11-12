// 시그니처 룰렛 설정 — 시그 배너·음원 등록, 확률, 선물 트리거. 오버레이 페이지 카드 안에 들어간다.
import React, { useEffect, useState } from "react";
import { GiftPicker } from "./GiftPicker";
import { NumberInput } from "./NumberInput";
import { refreshSigItems, setSigItems, sigRouletteApi, type SigItem } from "../lib/sigRoulette";

export function SigRouletteSettings({ config, setConfig, saveSetting, onChanged }: {
  config: Record<string, unknown>;
  setConfig: React.Dispatch<React.SetStateAction<Record<string, unknown>>>;
  saveSetting: (key: string, value: unknown) => Promise<void>;
  /** 항목이 바뀌었다 — 미리보기와 방송 중인 오버레이가 목록을 다시 읽게 한다 */
  onChanged: () => void;
}): React.ReactElement {
  const [items, setItems] = useState<SigItem[]>([]);
  const [notice, setNotice] = useState("");

  useEffect(() => { void refreshSigItems().then(setItems); }, []);

  const apply = (next: SigItem[] | undefined): void => {
    if (!next) return;
    setItems(next);
    setSigItems(next);
    onChanged();
  };

  const addBanners = async (): Promise<void> => {
    const r = await sigRouletteApi()?.addBanners();
    if (!r || r.canceled) return;
    apply(r.items);
    setNotice(r.skipped?.length ? `20MB 를 넘어 건너뛴 파일: ${r.skipped.join(", ")}` : "");
  };
  const pick = async (id: string, kind: "image" | "audio"): Promise<void> => {
    const r = await sigRouletteApi()?.pickFile(id, kind);
    if (!r || r.canceled) return;
    setNotice(r.error ?? "");
    apply(r.items);
  };
  const update = async (id: string, patch: { name?: string; weight?: number; clearAudio?: boolean }): Promise<void> => {
    apply(await sigRouletteApi()?.update(id, patch));
  };
  const remove = async (id: string): Promise<void> => {
    apply(await sigRouletteApi()?.delete(id));
  };

  const triggerGiftId = Number(config.sigRouletteGiftTrigger ?? 0);
  const duration = Number(config.sigRouletteSpinDuration ?? 5000);
  const totalW = items.reduce((s, it) => s + it.weight, 0) || 1;
  const noAudio = items.filter((it) => !it.audio).length;

  const input: React.CSSProperties = {
    background: "var(--surface)", border: "1px solid var(--border)", borderRadius: 5,
    padding: "5px 8px", color: "var(--text)", fontSize: 12, outline: "none", width: "100%", minWidth: 0,
  };
  const smallBtn: React.CSSProperties = {
    padding: "5px 8px", borderRadius: 5, border: "1px solid var(--border)", background: "var(--surface)",
    color: "var(--text)", fontSize: 11, cursor: "pointer", whiteSpace: "nowrap",
  };

  return (
    <>
      <div style={{ display: "flex", flexDirection: "column", gap: 4, padding: "8px 10px", background: "rgba(167,139,250,0.06)", border: "1px solid rgba(167,139,250,0.2)", borderRadius: 8 }}>
        <label style={{ fontSize: 11, fontWeight: 700, color: "#A78BFA" }}>🎁 선물 트리거</label>
        <div style={{ fontSize: 10, color: "var(--text-dim)" }}>이 선물이 오면 룰렛이 돌고, 멈춘 시그니처의 음원이 재생됩니다.</div>
        <GiftPicker
          value={triggerGiftId ? { giftId: triggerGiftId } : undefined}
          onChange={(g) => void saveSetting("sigRouletteGiftTrigger", g?.giftId ?? 0)}
          placeholder="선물을 선택하세요"
        />
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <label style={{ fontSize: 11, color: "var(--text-muted)" }}>도는 시간 (초)</label>
        <NumberInput
          value={duration / 1000} min={2} max={15} step={0.5} style={{ ...input, width: 90 }}
          onChangeNum={(n) => setConfig((prev) => ({ ...prev, sigRouletteSpinDuration: Math.round(n * 1000) }))}
          onBlurNum={(n) => void saveSetting("sigRouletteSpinDuration", Math.round(Math.min(15, Math.max(2, n)) * 1000))}
        />
      </div>

      <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
        <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 8 }}>
          <label style={{ fontSize: 11, color: "var(--text-muted)" }}>시그니처 {items.length}개</label>
          <button onClick={() => void addBanners()} style={{ ...smallBtn, background: "var(--accent, #00F2EA)", color: "#000", border: "none", fontWeight: 700 }}>
            + 배너 이미지 추가
          </button>
        </div>

        {items.length === 0 && (
          <p style={{ fontSize: 12, color: "var(--text-muted)", margin: 0, lineHeight: 1.6 }}>
            배너 이미지를 추가하면 시그니처가 하나씩 생깁니다. 여러 장을 한 번에 고를 수 있습니다. 그다음 시그니처마다 음원을 붙이세요.
          </p>
        )}

        {items.map((it) => (
          <div key={it.id} style={{ display: "grid", gridTemplateColumns: "1fr 54px auto auto auto", gap: 4, alignItems: "center" }}>
            <input
              type="text" value={it.name} style={input} placeholder="시그니처 이름" aria-label="시그니처 이름"
              onChange={(e) => setItems((prev) => prev.map((p) => (p.id === it.id ? { ...p, name: e.target.value } : p)))}
              onBlur={(e) => void update(it.id, { name: e.target.value })}
            />
            <NumberInput
              value={it.weight} min={1} max={1000} style={input}
              onBlurNum={(n) => void update(it.id, { weight: Math.max(1, Math.round(n)) })}
            />
            <button onClick={() => void pick(it.id, "audio")} title={it.audio ? "음원 바꾸기" : "음원 붙이기"}
              style={{ ...smallBtn, color: it.audio ? "#10B981" : "#F59E0B", borderColor: it.audio ? "rgba(16,185,129,0.4)" : "rgba(245,158,11,0.4)" }}>
              {it.audio ? "🔊 음원 있음" : "🔇 음원 없음"}
            </button>
            <button onClick={() => void pick(it.id, "image")} title="배너 이미지 바꾸기" style={smallBtn}>배너 교체</button>
            <button onClick={() => void remove(it.id)} title="삭제" aria-label={`${it.name} 삭제`}
              style={{ ...smallBtn, background: "rgba(239,68,68,0.15)", color: "#EF4444", border: "none" }}>✕</button>
            <div style={{ gridColumn: "1 / -1", fontSize: 10, color: "var(--text-dim)", marginTop: -2 }}>
              당첨 확률 {((it.weight / totalW) * 100).toFixed(1)}%
            </div>
          </div>
        ))}

        {items.length > 0 && (
          <div style={{ fontSize: 10, color: "var(--text-dim)", lineHeight: 1.6 }}>
            숫자 칸은 확률 비중입니다 (클수록 자주 당첨).
            {noAudio > 0 && ` 음원이 없는 시그니처 ${noAudio}개는 당첨되면 짧은 효과음만 납니다.`}
            {" "}음원은 오버레이(브라우저 소스)에서 재생되니 TikTok LIVE Studio 에서 그 소스의 소리를 켜 두세요.
          </div>
        )}
        {notice && <div style={{ fontSize: 11, color: "#F59E0B" }}>{notice}</div>}
      </div>
    </>
  );
}
