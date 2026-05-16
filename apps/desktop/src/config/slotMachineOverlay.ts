// 벌칙머신 오버레이 중앙 설정 파일

export interface SlotItem {
  label: string;        // 릴에 표시될 텍스트
  icon?: string;        // 이모지 또는 아이콘 (선택)
  weight: number;       // 상대 확률 가중치 (높을수록 자주 나옴)
  message?: string;     // 결과 확정 후 표시 메시지 (없으면 label 사용)
}

export interface TriggerGift {
  giftId?: number;
  giftName?: string;
  minDiamonds?: number;
}

export interface SlotAnimationConfig {
  spinDurationMs: number;   // 스핀 총 시간
  showResultMs: number;     // 결과 표시 유지 시간
}

export interface SlotSoundConfig {
  enabled: boolean;
  tickIntervalMs: number;   // 스핀 틱 간격 (ms)
  // 추후 커스텀 사운드 파일 경로 (tikke-sound:// 프로토콜)
  customTickPath?: string;
  customWinPath?: string;
  customLosePath?: string;
}

export interface SlotMachineConfig {
  title: string;
  triggers: TriggerGift[];
  items: SlotItem[];
  animation: SlotAnimationConfig;
  sound: SlotSoundConfig;
}

export const SLOT_MACHINE_CONFIG: SlotMachineConfig = {
  title: "벌칙머신",

  // 이 선물들이 들어오면 슬롯 실행
  triggers: [
    { giftName: "장미" },
    { minDiamonds: 1 },
  ],

  // 결과 항목 목록 (weight 합계 기준 확률 계산)
  items: [
    { label: "벌칙 1",  icon: "😈", weight: 30, message: "팔굽혀펴기 10개!" },
    { label: "벌칙 2",  icon: "🔥", weight: 25, message: "노래 한 소절!" },
    { label: "벌칙 3",  icon: "💀", weight: 20, message: "춤 추기!" },
    { label: "행운",    icon: "🍀", weight: 15, message: "오늘은 운이 좋네요!" },
    { label: "면제",    icon: "✨", weight: 10, message: "이번엔 면제!" },
  ],

  animation: {
    spinDurationMs: 2400,
    showResultMs:   4500,
  },

  sound: {
    enabled:       true,
    tickIntervalMs: 80,
  },
};

// 가중치 기반 랜덤 인덱스 선택 (렌더러/테스트용)
export function weightedRandomIndex(items: SlotItem[]): number {
  const total = items.reduce((s, i) => s + i.weight, 0);
  let rand = Math.random() * total;
  for (let i = 0; i < items.length; i++) {
    rand -= items[i].weight;
    if (rand <= 0) return i;
  }
  return items.length - 1;
}
