// 완전히 비워지는 숫자 입력 — 편집 중 빈 문자열 허용, 부모엔 숫자만 커밋(기능 로직 불변)
import React, { useState, useEffect } from "react";

interface NumberInputProps {
  value: number;
  onChangeNum?: (n: number) => void;  // 유효 숫자 입력 시마다 (기존 onChange 대체)
  onBlurNum?: (n: number) => void;    // 포커스 아웃 시 (기존 onBlur 대체)
  min?: number;
  max?: number;
  step?: number;
  style?: React.CSSProperties;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
}

export function NumberInput({
  value, onChangeNum, onBlurNum, min, max, step, style, className, disabled, placeholder,
}: NumberInputProps): React.ReactElement {
  // 화면에 보이는 값 = draft 문자열. 빈 칸 허용을 위해 내부 관리.
  const [draft, setDraft] = useState<string>(String(value));

  // 외부에서 value가 바뀌면(리셋 버튼 등) draft 동기화. 입력 중엔 onChangeNum이 value를 같은 값으로 유지하므로 방해 안 됨.
  useEffect(() => { setDraft(String(value)); }, [value]);

  return (
    <input
      type="number"
      min={min}
      max={max}
      step={step}
      style={style}
      className={className}
      disabled={disabled}
      placeholder={placeholder}
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw); // 빈 칸 포함 그대로 표시 → 완전히 지워짐
        if (raw !== "" && !Number.isNaN(Number(raw))) onChangeNum?.(Number(raw));
      }}
      onBlur={() => {
        // 빈 칸/무효 상태로 떠나면 마지막 값으로 복원(0 강제 안 함), 유효하면 커밋
        if (draft === "" || Number.isNaN(Number(draft))) {
          setDraft(String(value));
          return;
        }
        onBlurNum?.(Number(draft));
      }}
    />
  );
}
