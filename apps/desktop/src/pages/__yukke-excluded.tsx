// tikke 빌드에서 yukke 화면 자리에 끼우는 빈 껍데기.
//
// electron.vite.config.ts 가 APP_BRAND 가 Yukke 가 아닐 때 yukke 페이지 경로를
// 이 파일로 바꿔치기한다. 그래서 tikke 설치 파일에는 yukke 화면 코드가 아예 안 들어간다.
// (사이드바 게이팅은 그대로 둔다 — 화면에 닿을 일이 없지만 두 겹으로 막는다.)
import React from "react";

function Excluded(): React.JSX.Element | null {
  return null;
}

export default Excluded;
export const YukkeStudio = Excluded;
export const YukkeGuide = Excluded;
export const PointsSettings = Excluded;
