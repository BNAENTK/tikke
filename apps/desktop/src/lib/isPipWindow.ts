// PIP 창 판별 — 소리·타이머처럼 "앱에 하나만 있어야 하는" 엔진이 중복 실행되는 것을 막는다
//
// PIP 창은 본창과 **같은 앱 URL**을 로드한다. 그래서 App 이 통째로 한 번 더 렌더되고,
// 그 안의 전역 훅(TTS·사운드·타이머·dB미터)도 같이 돈다. 훅 규칙 때문에 조건부 return
// 앞에서 호출해야 하므로, 훅 내부에서 스스로 빠지는 수밖에 없다.
//
// 예전엔 훅마다 `chatpip` 하나만 검사했다. 채팅 PIP 를 만들 때 넣은 가드인데 그 뒤에
// 추가된 미니게임·과일상자·덱 PIP 가 빠져 **사과게임 PIP 를 열면 TTS 가 두 번 읽혔다**.
// 새 PIP 가 생길 때마다 훅 네 곳을 고쳐야 하는 구조라 또 어긋난다 — 여기 한 곳에 모은다.
const PIP_MODES = [
  { hash: "#chat-pip", param: "chatpip" },
  { hash: "#fruitbox-pip", param: "fruitboxpip" },
  { hash: "#deck-pip", param: "deckpip" },
  { hash: "#minigame-pip", param: "minigamepip" },
] as const;

/** 이 창이 PIP 창인가. 새 PIP 를 만들면 위 목록에만 추가하면 된다. */
export function isPipWindow(): boolean {
  if (typeof window === "undefined") return false;
  const hash = window.location.hash;
  const params = new URLSearchParams(window.location.search);
  return PIP_MODES.some((m) => hash === m.hash || params.get(m.param) === "1");
}
