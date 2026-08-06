// 새 기능 둘러보기 — v1.8.0 신규 오버레이 + 카테고리 사이드바 소개
import React, { useState } from "react";

interface Feature {
  id: string;
  emoji: string;
  title: string;
  category: string;
  description: string;
  steps: string[];
  tips?: string[];
}

// 업데이트 릴리즈 노트 팝업 데이터 — 앱 버전이 이 버전과 같고 아직 안 본 경우 1회 표시
export const LATEST_UPDATE = {
  version: "1.8.278",
  title: "새로운 기능이 추가되었습니다!",
  items: [
    "🎵 유튜브 신청곡 — 가수+제목 검색 또는 유튜브 링크로 신청, 오버레이에서 순서대로 재생",
    "🎟️ 신청곡 조건 설정 — 등급(팔로워·팀 멤버·구독자), 코인 기준 또는 특정 선물로 신청권 지급",
    "⏭ 신청곡 넘기기 / 차단 — 넘기면 다음 곡으로만 넘어가고, 차단해야 그 방송 동안 다시 신청되지 않습니다",
    "🎛️ 덱 — 자주 쓰는 기능을 버튼판으로. 항상 위에 뜨는 작은 창으로 방송 중에도 바로 누르기",
    "⌨️ 스트림덱 연동 — 버튼별 URL을 복사해 스트림덱·매크로·폰에서 앱 기능 실행",
    "🌐 다국어 — 상단에서 한국어 / 日本語 / English 선택",
    "👑 최고 후원자(애니) 닉네임·카운터 색상이 적용되지 않던 문제 수정",
    "🎨 디자인 갤러리 — 내가 올린 디자인을 어느 탭에서든 삭제할 수 있게 수정",
    "🎧 유튜브 음원 추출 — 다운로드가 중간에 끊기면 자동으로 다시 받습니다",
  ],
};

const FEATURES: Feature[] = [
  {
    id: "song-request",
    emoji: "🎵",
    title: "유튜브 신청곡",
    category: "v1.8.278 NEW",
    description: "시청자가 채팅으로 곡을 신청하면 자동으로 유튜브에서 찾아 대기열에 담고, 오버레이에서 순서대로 재생합니다. 곡이 끝나면 다음 곡이 이어지고, 대기열이 비어 있다가 첫 곡이 들어오면 바로 시작합니다.",
    steps: [
      "사이드바 → 사운드 → '유튜브 신청곡' 을 엽니다.",
      "'신청곡 받기' 를 켜고 채팅 명령어를 정합니다 (기본 !신청).",
      "'신청 가능 등급' 에서 누가 신청할 수 있는지 고릅니다 — 기본은 모두입니다.",
      "선물한 사람만 받고 싶으면 '선물한 사람만 신청 가능' 을 켭니다.",
      "지급 조건을 고릅니다 — 코인 기준 / 지정한 선물만 / 둘 중 하나.",
      "오버레이 URL 설정에서 '유튜브 신청곡' 주소를 복사해 TikTok LIVE Studio 브라우저 소스로 넣습니다.",
      "시청자가 !신청 아이유 밤편지 처럼 치면 대기열에 담깁니다.",
      "유튜브 링크를 그대로 붙여도 됩니다 — !신청 https://youtu.be/... (원하는 영상이 검색으로 안 걸릴 때)",
    ],
    tips: [
      "선물 티켓은 조건을 만족하는 선물마다 1장 쌓이고, 신청이 성공해야 차감됩니다.",
      "특정 선물만 받고 싶으면 '지정한 선물만' 을 고르고 선물을 추가하세요 — 코인 값과 무관하게 그 선물에만 지급됩니다.",
      "곡을 못 찾으면 티켓과 쿨다운이 그대로라 다시 신청할 수 있습니다.",
      "티켓은 방송이 끝나면 초기화됩니다.",
      "대기열 화면에서 다음 곡으로 넘기거나 특정 곡만 뺄 수 있습니다.",
      "덱에 '신청곡 다음 곡' 버튼을 넣어 두면 방송 중에 앱을 열지 않고도 넘길 수 있습니다.",
      "넘기기는 다음 곡으로 넘어가기만 합니다. 다시 안 나오게 하려면 '차단' 을 누르세요 — 그 방송 동안 다시 신청되지 않습니다. 필요하면 '차단 해제' 로 되돌립니다.",
    ],
  },
  {
    id: "deck",
    emoji: "🎛️",
    title: "덱 — 버튼판 + 스트림덱 연동",
    category: "v1.8.278 NEW",
    description: "자주 쓰는 기능을 버튼으로 모아 한 번에 누릅니다. 항상 위에 뜨는 작은 창으로 뽑을 수 있어 방송 중 앱을 앞으로 꺼내지 않아도 됩니다. 스트림덱이 있으면 버튼별 주소를 붙여 기기에서 바로 누를 수 있습니다.",
    steps: [
      "사이드바 위쪽 Tikke 옆 'Deck' 버튼을 누르면 작은 창이 뜹니다.",
      "창 안 '편집' 을 누르면 버튼을 추가하거나 뺄 수 있습니다.",
      "스트림덱에서 쓰려면 사이드바 → 시스템 → 덱 에서 버튼의 'URL' 을 복사합니다.",
      "스트림덱의 Website 액션에 붙여넣고 'Access in background' 를 켜면 끝입니다.",
    ],
    tips: [
      "엘가토가 아니어도 주소를 열 수 있는 매크로·폰 앱이면 똑같이 동작합니다.",
      "주소 끝의 키는 다른 프로그램이 함부로 앱을 조작하지 못하게 막는 잠금입니다. 밖에 공유하지 마세요.",
    ],
  },
  {
    id: "app-language",
    emoji: "🌐",
    title: "앱 언어 — 한국어 / 日本語 / English",
    category: "v1.8.278 NEW",
    description: "앱 화면 언어를 바꿉니다. 고른 언어는 저장되어 다시 켜도 유지됩니다.",
    steps: [
      "상단 🌐 버튼을 누릅니다.",
      "한국어 / 日本語 / English 중에 고릅니다.",
    ],
    tips: [
      "아직 번역되지 않은 화면은 한국어로 보입니다 — 순차적으로 넓혀 갑니다.",
    ],
  },
  {
    id: "match-info",
    emoji: "⚔️",
    title: "매치정보 — PK 실시간 현황",
    category: "v1.8.210 NEW",
    description: "PK(매치)가 시작되면 자동으로 인식해 양 팀의 점수와 호스트별 매치 파워, 후원 순위를 실시간으로 보여줍니다. 상대 팀 정보도 함께 나옵니다. 따로 설정할 것은 없고, 라이브에 연결만 되어 있으면 됩니다.",
    steps: [
      "사이드바 → ⚔️ 매치정보 (대시보드 바로 아래)",
      "라이브 연결 상태에서 매치가 시작되면 자동으로 표시됩니다",
      "내 팀이 항상 1팀 위쪽에 오고 내 이름 옆에 '나' 표시가 붙습니다",
      "매치가 끝나면 최근 3개까지 기록이 남습니다",
    ],
    tips: [
      "후원 순위는 TikTok이 팀별 상위 3명까지만 보내줍니다",
      "매치 중 앱을 연결해도 참가자 이름을 뒤늦게 채워 표시합니다",
    ],
  },
  {
    id: "subtitle-font-cafe24",
    emoji: "🔤",
    title: "번역 자막 폰트 — 카페24 36종 + 통합 선택",
    category: "v1.8.210 NEW",
    description: "영어 폰트와 한글 폰트를 따로 고르던 방식을 하나로 합쳤습니다. 이제 폰트 하나를 고르면 한글과 영어에 같이 적용됩니다. 카페24 무료 폰트 36종(써라운드, 아네모네, 동동, 쑥쑥, 슈퍼매직 등)이 새로 추가됐습니다.",
    steps: [
      "사이드바 → 오버레이 → 🌐 번역 자막",
      "'한국어+영어 폰트'에서 원하는 폰트 선택 — 목록이 각 폰트 모양으로 보입니다",
      "고르는 즉시 미리보기와 방송 자막에 함께 반영됩니다",
    ],
    tips: [
      "카페24 폰트는 상업적 사용이 가능한 무료 폰트입니다",
      "'(영문)' 표시가 붙은 폰트는 영어만 바뀌고 한글은 기본 글꼴로 나옵니다",
    ],
  },
  {
    id: "minigame-apple-versus",
    emoji: "🍏",
    title: "사과게임 (멀티) — 방송인끼리 실시간 대전",
    category: "v1.8.209 NEW",
    description: "다른 방송인과 같은 사과판으로 겨루는 멀티 대전입니다. 방을 만들면 6글자 방코드가 생기고, 상대는 코드만 입력하면 참가됩니다. 리더보드에서 참가자 전원의 보드가 미니어처로 실시간 보입니다.",
    steps: [
      "사이드바 → 게임 → 🍏 사과게임 (멀티)",
      "이름을 입력하고 '방 만들기' — 제한시간은 60/120/180/300초 중 선택",
      "'코드 복사'로 방코드를 상대에게 전달, 상대는 코드를 입력하고 '참가'",
      "드래그로 감싼 숫자의 합이 10이면 제거 — 제한시간 안에 점수 경쟁",
    ],
    tips: [
      "'🖥 큰 화면으로 플레이' 버튼으로 별도 창을 띄워 편하게 플레이할 수 있습니다",
      "오버레이 URL을 TikTok LIVE Studio 브라우저 소스로 넣으면 대전 화면이 방송에 나갑니다",
    ],
  },
  {
    id: "minigame-tiles-versus",
    emoji: "🧩",
    title: "컬러 매치 (멀티) — 같은 색 타일 지우기 대전",
    category: "v1.8.209 NEW",
    description: "빈 칸을 누르면 상하좌우로 처음 만나는 타일을 봅니다. 두 방향 이상에서 같은 색이면 그 타일들이 지워집니다. 사과게임 멀티와 같은 방식으로 방을 만들고 방코드로 대전합니다.",
    steps: [
      "사이드바 → 게임 → 🧩 컬러 매치 (멀티)",
      "'방 만들기' 또는 방코드 6글자 입력 후 '참가'",
      "빈 칸을 눌러 같은 색 타일을 지우고 점수를 모읍니다",
    ],
    tips: [
      "리더보드에서 상대 보드가 미니어처로 실시간 보입니다",
      "'🖥 큰 화면으로 플레이'와 오버레이 송출은 사과게임 멀티와 동일합니다",
    ],
  },
  {
    id: "sidebar-favorites",
    emoji: "⭐",
    title: "사이드바 즐겨찾기",
    category: "v1.8.191 NEW",
    description: "자주 쓰는 메뉴를 맨 위 '즐겨찾기'로 모아둘 수 있습니다. 즐겨찾기에 넣은 메뉴는 원래 있던 자리에서 빠지고, 해제하면 제자리로 돌아갑니다.",
    steps: [
      "사이드바 메뉴에 마우스를 올리면 오른쪽에 별표(☆)가 나타납니다",
      "별표를 누르면 맨 위 '즐겨찾기'로 이동합니다",
      "노란 별(★)을 다시 누르면 원래 섹션으로 돌아갑니다",
    ],
    tips: [
      "즐겨찾기 안에서 드래그하면 순서를 바꿀 수 있습니다",
      "한 섹션의 메뉴를 전부 즐겨찾기에 넣으면 그 섹션 제목도 같이 사라집니다",
      "사이드바 아래 TTS 켜기/끄기 버튼으로 방송 중 음성을 한 번에 차단할 수 있습니다",
    ],
  },
  {
    id: "overlay-live-config",
    emoji: "⚡",
    title: "오버레이 설정이 바로 반영됩니다",
    category: "v1.8.191 NEW",
    description: "지금까지는 표시 시간이나 크기를 바꾸면 URL을 다시 복사해 TikTok LIVE Studio 소스에 넣어야 했습니다. 이제 설정을 바꾸는 즉시 방송에 나가는 화면이 바뀝니다. 방송 중에 시청자 반응을 보며 조절할 수 있습니다.",
    steps: [
      "적용 오버레이 — 환영 배너, 레드카펫, 단골 환생, 선물 추첨, 진화 펫",
      "톱 라이커, 좋아요 마일스톤, dB 측정기, 채팅도 함께 적용",
      "이벤트 오버레이에서 설정을 바꾸면 그 즉시 방송 화면에 반영됩니다",
    ],
    tips: [
      "이미 넣어둔 URL은 그대로 두셔도 됩니다 — 바꿀 필요 없습니다",
      "오버레이를 새로고침해도 마지막 설정이 그대로 복원됩니다",
    ],
  },
  {
    id: "fruitbox-big-screen",
    emoji: "🍎",
    title: "사과게임 — 큰 화면 플레이와 보드 크기",
    category: "v1.8.191 NEW",
    description: "사과 숫자가 작아 읽기 어렵다는 의견을 반영했습니다. 방송에 나가는 보드 크기를 조절할 수 있고, 방송인이 직접 플레이할 큰 창을 따로 띄울 수 있습니다.",
    steps: [
      "사이드바 → 게임 → 🍎 사과게임",
      "'보드 크기' 슬라이더로 방송 화면 크기 조절 (50~250%)",
      "보드 위 '🗗 큰 화면으로 플레이' 버튼으로 별도 창 열기",
      "창을 키우면 사과도 같이 커집니다 — 최대화하면 모니터 전체 사용",
    ],
    tips: [
      "큰 창에서도 남은 시간·리더보드·선물 효과가 함께 보이고 시작/정지를 할 수 있습니다",
      "보드 크기는 슬라이더를 움직이는 즉시 방송 화면에 반영됩니다",
    ],
  },
  {
    id: "fruitbox-gift-coords",
    emoji: "🎁",
    title: "사과게임 — 묶음 선물과 좌표 인식 개선",
    category: "v1.8.191 NEW",
    description: "장미 10개처럼 묶어 보낸 선물이 1개로만 계산되던 문제를 고쳤습니다. 이제 개수만큼 시간이 배로 적용됩니다. 좌표도 두 개만이 아니라 몇 개를 보내든 전부 감싸는 영역으로 인식하고, 합이 맞지 않으면 고른 칸이 붉게 세 번 깜빡입니다.",
    steps: [
      "선물 시간 규칙의 초는 선물 1개 기준입니다",
      "+10초 규칙에 장미 10개를 보내면 +100초가 됩니다",
      "시청자는 'A1 C3'처럼 두 개, 'A1 B2 C3'처럼 여러 개 모두 보낼 수 있습니다",
    ],
    tips: [
      "방송인이 채팅에 직접 좌표를 입력해도 참여됩니다 ('호스트'로 집계)",
      "남은 시간이 10초 이하면 타이머가 깜빡이고 카운트다운 소리가 납니다",
      "시간이 끝나면 대기 화면 대신 총 제거 개수와 최종 순위가 나옵니다",
    ],
  },
  {
    id: "translation-font-stack",
    emoji: "🔤",
    title: "번역 자막 — 폰트 적용 수정 + 자막 쌓기",
    category: "v1.8.191 NEW",
    description: "폰트를 골라도 자막에 적용되지 않던 문제를 고쳤습니다. 이제 고르는 즉시 바뀝니다. 자막이 위로 쌓이는 것도 켜고 끌 수 있어, 끄면 최신 한 줄만 표시됩니다.",
    steps: [
      "사이드바 → 오버레이 → 🌐 번역 자막",
      "'자막 폰트'에서 영어·한글 폰트 선택 — 바로 반영됩니다",
      "'자막 쌓기' 체크를 끄면 최신 자막 한 줄만 남습니다",
    ],
    tips: [
      "폰트를 바꿔도 URL을 다시 복사할 필요 없습니다",
      "쌓기를 끄는 순간 이미 쌓여 있던 자막도 바로 정리됩니다",
    ],
  },
  {
    id: "fruitbox-game",
    emoji: "🍎",
    title: "사과게임 — 채팅 좌표 합 10 게임",
    category: "v1.8.185 NEW",
    description: "17×10 사과판에서 시청자가 채팅으로 좌표(예: A1 C3)를 보내 합 10을 묶어 제거하는 라이브 게임. 방송인은 보드를 직접 드래그해서 플레이할 수 있고, 합 10 성공 시 효과음이 재생됩니다. 리더보드로 시청자 순위 표시.",
    steps: [
      "사이드바 → 게임 → 🍎 사과게임",
      "URL 복사 → TikTok LIVE Studio 브라우저 소스로 추가 (권장 780×620)",
      "시작 버튼 → 시청자가 채팅에 좌표 입력 (예: A1 C3) → 합 10이면 제거 + 점수",
      "선물 시간 규칙에서 선물별 +/-초 등록 — 선물이 오면 제한시간이 늘거나 줄어듦",
    ],
    tips: [
      "선물 선택은 이미지 그리드 모달 — 이름 검색 + 다이아 표시",
      "참가자격(전체/팔로워/팀)과 제한시간은 게임 패널에서 설정",
      "방송인 화면에서 사과를 드래그로 감싸면 직접 제거 가능",
    ],
  },
  {
    id: "ytmp3",
    emoji: "🎧",
    title: "유튜브 음원 추출",
    category: "v1.8.185 NEW",
    description: "유튜브 URL을 붙여넣으면 mp3로 변환해 선물 사운드로 바로 사용. 구간 잘라내기 편집기(재생 슬라이더 + 시작/끝 핸들 드래그 + 볼륨 조절) 내장.",
    steps: [
      "사이드바 → 사운드 → 🎧 유튜브 음원 추출",
      "유튜브 URL 붙여넣기 → 추출 시작",
      "구간 편집기에서 시작/끝 핸들 드래그로 원하는 부분만 잘라내기",
      "저장하면 선물 사운드 목록에서 바로 선택 가능",
    ],
    tips: ["변환 진행 중 다른 탭으로 이동해도 진행 상태 유지"],
  },
  {
    id: "auto-like",
    emoji: "❤️",
    title: "자동 좋아요",
    category: "v1.8.185 NEW",
    description: "더블클릭 자동 입력으로 틱톡 라이브 좋아요를 연타. 카운트다운 후 현재 활성 창에 10초당 40회 더블클릭을 주입합니다. 커서는 움직이지 않습니다.",
    steps: [
      "사이드바 → 도구 → ❤️ 자동 좋아요",
      "시작 → 카운트다운 동안 틱톡 라이브 창을 클릭해 활성화",
      "카운트다운 종료 시점의 창에만 입력 주입 — 다른 창으로 바뀌면 자동 스킵",
    ],
    tips: [
      "Ctrl+Shift+F9 = 비상 정지 (전역 단축키)",
      "자동 종료 타이머로 지정 시간 후 자동 중단",
    ],
  },
  {
    id: "sound-rate",
    emoji: "⏩",
    title: "선물 사운드 재생 배속",
    category: "v1.8.185 NEW",
    description: "선물 사운드 매핑별로 0.5x~2.0x 재생 속도를 슬라이더로 조절. 긴 사운드를 빠르게 돌리거나 느리게 늘릴 수 있습니다.",
    steps: [
      "사이드바 → 선물 사운드 → 사운드 관리",
      "매핑 행의 배속 슬라이더 조절 (0.5x~2.0x)",
      "미리듣기로 바로 확인",
    ],
  },
  {
    id: "gift-browser-live",
    emoji: "🆕",
    title: "선물 브라우저 실시간 수집 + 최신순 기본",
    category: "v1.8.185 NEW",
    description: "선물 목록을 30분마다 자동 수집해 신규 선물이 바로 반영됩니다. 기본 정렬이 최신순으로 바뀌어 새로 나온 선물이 맨 위에 보입니다.",
    steps: [
      "사이드바 → 선물 브라우저 — 자동 동작, 별도 설정 불필요",
      "정렬 버튼으로 🆕 최신순 ↔ ◈ 다이아순 전환",
    ],
  },
  {
    id: "overlay-browser",
    emoji: "🎬",
    title: "이벤트 오버레이 브라우저 개편",
    category: "v1.8.169 NEW",
    description: "이벤트 오버레이 메뉴가 카테고리 브라우저로 바뀌었습니다. 좌측에서 검색·카테고리 목차로 탐색하고, 우측 타일을 클릭하면 상세 설정으로 이동. 게임(시맨틀·초성퀴즈·그림 퀴즈) 섹션과 GIF·메뉴판·타이머 바로가기도 포함됩니다.",
    steps: [
      "사이드바 → 이벤트 오버레이 클릭",
      "좌측 검색창에서 이름/설명으로 검색하거나 카테고리 제목 클릭 → 해당 섹션 이동",
      "타일 클릭 → URL 복사·미리보기·설정이 있는 상세 화면",
      "상세에서 ← 목록 버튼 또는 사이드바 이벤트 오버레이 재클릭으로 복귀",
    ],
    tips: [
      "오버레이 상세에서 ★ 별표를 누르면 '⭐ 사용 중' 섹션 최상단에 고정",
      "게임·GIF·메뉴판·타이머 타일은 전용 관리 페이지로 바로 이동",
    ],
  },
  {
    id: "top-liker",
    emoji: "🏆",
    title: "톱 라이커 — 좋아요 랭킹 오버레이",
    category: "v1.8.169 NEW",
    description: "좋아요를 가장 많이 누른 시청자 TOP 5(기본)를 실시간 랭킹으로 표시. 1~3위 메달 + 아바타 + 누적 좋아요, 순위가 바뀌면 행이 부드럽게 재정렬됩니다.",
    steps: [
      "이벤트 오버레이 → ❤️ 좋아요/랭킹 → 🏆 톱 라이커",
      "URL 복사 → TikTok LIVE Studio 브라우저 소스로 추가 (권장 420×480)",
      "라이브 연결하면 좋아요 이벤트가 자동 누적·랭킹 갱신",
    ],
    tips: [
      "URL 끝에 &count=3 처럼 붙이면 표시 인원 변경 (1~10)",
      "&title=문구 로 상단 헤더 문구 변경, &title=0 은 헤더 숨김",
    ],
  },
  {
    id: "top-gift-crown-motion",
    emoji: "👑",
    title: "최고 후원자 — 왕관 장식 + 선물 전용 모션",
    category: "v1.8.169 NEW",
    description: "애니메이션 오버레이 상단 장식을 켜고 끄거나 6종 디자인(크리스탈·골드 왕관·별·하트·다이아·트로피) 중 선택. 모션 효과도 텍스트용과 선물 이미지용으로 분리되어 각각 다른 모션을 걸 수 있습니다 (모든 최고 후원자 오버레이 A~J 지원).",
    steps: [
      "사이드바 → 최고 후원자 → 🏆 애니메이션 탭",
      "👑 왕관 장식 섹션에서 표시 토글 + 디자인 선택",
      "✨ 모션 효과 = 타이틀·닉네임·왕관 / 🎁 선물 이미지 섹션의 '선물 모션 효과' = 선물만",
    ],
    tips: [
      "기본 모션과 선물 모션을 동시에 켜도 선물에 이중 적용되지 않음",
      "A~J 다른 디자인 탭에서도 선물 모션 효과 사용 가능",
    ],
  },
  {
    id: "translation-flags",
    emoji: "🌐",
    title: "번역 자막 국기 표시 온·오프",
    category: "v1.8.169 NEW",
    description: "자막 줄 앞의 언어 국기 아이콘(🇰🇷🇺🇸🇯🇵…)을 설정에서 켜고 끌 수 있습니다. 끄면 텍스트만 깔끔하게 표시.",
    steps: [
      "사이드바 → 번역 자막 → 표시 언어 섹션",
      "'언어 표시(국기) 보이기' 체크박스로 토글 — 오버레이에 즉시 반영",
    ],
  },
  {
    id: "anchor-badge-auto-id",
    emoji: "💠",
    title: "앵커 리그 배지 아이디 자동 입력",
    category: "v1.8.169 NEW",
    description: "틱톡 라이브에 연결하면 연결된 계정 아이디가 앵커 리그 배지 설정에 자동으로 입력됩니다. 더 이상 직접 입력할 필요 없음.",
    steps: [
      "대시보드에서 틱톡 라이브 연결 (수동/자동 모두)",
      "이벤트 오버레이 → 앵커 리그 배지 → 아이디가 자동으로 채워져 있음",
    ],
    tips: ["다른 아이디로 수동 수정도 가능 — 다음 연결 시점에만 다시 동기화"],
  },
  {
    id: "league-pop-badge",
    emoji: "💠",
    title: "리그 팝 배지 — 실시간 조각·유지 갭",
    category: "v1.8.156 NEW",
    description: "틱톡 리그 현황을 방송 화면에 팝 스타일로 표시. 라운드 남은 시간 + 티어/조각 젬 + '2.3k 더 있으면 유지' 부족분이 선물 들어올 때마다 실시간으로 줄어듭니다. 리그 그룹별 색상(A골드·B블루·C틸·D브론즈) 자동 적용.",
    steps: [
      "이벤트 오버레이 → 🏅 앵커 배지 카드 → TikTok 아이디 입력 (@ 제외)",
      "테마 스타일 → '리그 팝' 선택",
      "URL 복사 → TikTok LIVE Studio 링크 소스에 추가",
      "라이브 연결하면 3분마다 자동 수집 + 선물 들어올 때마다 갭 즉시 감소",
    ],
    tips: [
      "유지컷/조각컷 돌파 순간 배너 + 젬 팝 + 차임 연출 자동 (URL 끝에 &fx=0 붙이면 끔)",
      "시청자가 채팅에 !리그 입력하면 TTS로 현황 응답 (30초 쿨다운)",
      "부족분은 틱톡 공식 수치 우선 표시 — 방송 중 틱톡 앱과 동일한 값",
      "다음 목표까지 진행률 게이지가 갭 아래 표시됨",
    ],
  },
  {
    id: "level-plaque-fit",
    emoji: "🏅",
    title: "레벨업 상패 잘림 수정 + 자동 맞춤",
    category: "v1.8.155 NEW",
    description: "레벨업 상패 오버레이가 브라우저 소스 크기에 맞춰 자동 축소됩니다. 상하단(크리스탈 꼭짓점/명판)이 잘리던 문제 해결 — 소스 크기를 어떻게 잡아도 전체가 보입니다.",
    steps: [
      "기존 URL 그대로 사용 — 별도 설정 불필요",
      "TTLS 브라우저 소스 캐시 때문에 안 바뀌면 소스 새로고침 1회",
    ],
    tips: ["?scale= 파라미터로 수동 크기를 지정하면 자동 맞춤은 개입하지 않음"],
  },
  {
    id: "crm-tier-config",
    emoji: "⚙️",
    title: "단골/VIP/레전드 등급 기준 직접 설정",
    category: "v1.8.103 NEW",
    description: "승급 기준(누적 다이아·방문 횟수)을 내 방송 규모에 맞게 직접 설정. 저장하면 기존 시청자 전체 등급도 새 기준으로 즉시 재계산됩니다.",
    steps: [
      "사이드바 → 라이브 → 🎬 단골 카드 → ⚙️ 등급 기준",
      "등급별 누적 다이아 / 방문 횟수 입력 — 둘 중 하나만 충족해도 승급",
      "0 입력 = 그 조건 사용 안 함 (예: 레전드는 다이아만)",
      "💾 저장 + 재계산 → 등급 바뀐 인원 수 표시",
    ],
    tips: [
      "레드카펫 오버레이·코호스트 자동 인사 등 등급 쓰는 기능 전부에 새 기준 적용",
      "기본값은 기존과 동일 — 단골 100💎/3회, VIP 1000💎/20회, 레전드 10000💎",
    ],
  },
  {
    id: "red-carpet-glass",
    emoji: "✨",
    title: "레드카펫 미니멀 글래스 리디자인",
    category: "v1.8.103 NEW",
    description: "영화제 카펫 연출을 세련된 글래스 카드로 전면 교체. 블러 카드 + 등급별 색 포인트(단골 실버 / VIP 골드 / 레전드 그라데이션) + 깔끔한 슬라이드 애니메이션.",
    steps: [
      "🎬 단골 카드 펼침 → 레드카펫 오버레이 → URL 복사 → TikTok LIVE Studio 추가",
      "기존에 추가해 둔 URL은 그대로 사용 가능 — 설정 파라미터 동일",
    ],
    tips: [
      "표시 시간·최소 등급·💎/방문/팔로워 표시 토글 등 기존 옵션 전부 유지",
    ],
  },
  {
    id: "tikfinity-import",
    emoji: "📥",
    title: "틱피니티 사운드 가져오기",
    category: "v1.8.67 NEW",
    description: "틱피니티에서 내보낸 .tfc 설정 파일을 그대로 가져와 선물→사운드 매핑을 한 번에 등록. 틱피니티 로그인·창 없이 오프라인으로 복호화하므로 빠르고 안전.",
    steps: [
      "사이드바 → 선물 사운드 → 사운드 관리 → 📥 틱피니티 가져오기",
      "안내 모달의 '틱피니티 설정 페이지 열기'에서 Export → Sound Alerts 체크 → Download",
      "받은 .tfc 파일을 'tfc 파일 선택'으로 고르기",
      "선물별 사운드가 자동으로 목록에 추가됨 (볼륨·ON/OFF 포함)",
    ],
    tips: [
      "myinstants 사운드 URL을 그대로 사용 — 다운로드 불필요",
      "이미 있는 항목은 건너뛰고 새 매핑만 추가",
    ],
  },
  {
    id: "sound-manager",
    emoji: "🎵",
    title: "사운드 관리 개편",
    category: "v1.8.67 NEW",
    description: "선물→사운드 매핑을 틱피니티처럼 한 테이블에서 관리. 선물 선택 + Myinstants 검색/내 파일 + 볼륨을 한 화면에서 처리.",
    steps: [
      "사이드바 → 선물 사운드 → 사운드 관리",
      "+ 새 사운드 알림 → 선물 선택 → 사운드 선택(Myinstants 검색 또는 내 파일) → 저장",
      "행에서 ON/OFF·볼륨·미리듣기·삭제 바로 조작",
      "상단에서 동시 재생·최대 대기열·이모티콘 중복방지 설정",
    ],
    tips: [
      "사운드 선택 시 [Myinstants 검색] / [내 파일] 토글",
      "사운드 활성화 체크 해제하면 전체 음소거",
    ],
  },
  {
    id: "pk-autodetect",
    emoji: "⚔️",
    title: "PK 상대 자동 감지",
    category: "v1.8.67 NEW",
    description: "방송 중 PK 매칭이 잡히면 상대 계정을 다중 룸 관찰 목록에 자동 등록. ⚔️ PK 뱃지로 표시.",
    steps: [
      "본인 라이브 연결 상태에서 PK 시작",
      "상대가 👁️ 룸 관찰 목록에 자동 추가됨",
      "PK 뱃지로 자동 등록된 상대 구분",
    ],
    tips: [
      "배틀이 끝나도 목록 유지 — 정찰 기록으로 누적",
      "수동 등록 항목은 그대로 보존",
    ],
  },
  {
    id: "room-observer-fix",
    emoji: "👁️",
    title: "다중 룸 관찰 수정",
    category: "v1.8.67 NEW",
    description: "방송 중인 아이디를 추가해도 오프라인으로 표시되던 문제 해결. 시청자 수·제목·라이브 상태가 정상 표시됩니다.",
    steps: [
      "사이드바 → 라이브 → 👁️ 룸 관찰",
      "TikTok uniqueId (@제외) 입력 → 추가",
      "라이브 중이면 LIVE + 시청자 수 정상 표시",
    ],
    tips: ["자동 연결과 동일한 검증된 방식으로 라이브 판정"],
  },
  {
    id: "sidebar-reorder",
    emoji: "↕️",
    title: "사이드바 메뉴 순서 변경",
    category: "v1.8.67 NEW",
    description: "사이드바 최상위 메뉴를 드래그해서 원하는 순서로 재배치. 변경한 순서는 자동 저장되어 앱을 재시작해도 유지됩니다.",
    steps: [
      "사이드바에서 메뉴 항목을 끌어서 같은 섹션 내 원하는 위치로 이동",
      "놓으면 즉시 순서 적용 + 저장",
    ],
    tips: ["같은 섹션 안에서만 이동 가능"],
  },
  {
    id: "goal-bar",
    emoji: "🎯",
    title: "목표 달성 바",
    category: "목표 달성",
    description: "다이아 / 팔로워 / 좋아요 목표 진행률을 게이지로 시각화. 일자형 / 원형 두 가지 디자인.",
    steps: [
      "좌측 사이드바 → 이벤트 오버레이 → 🎯 목표 달성 → 목표 달성 바 카드 선택",
      "변형 탭에서 '📊 일자' 또는 '⭕ 원형' 선택",
      "🎯 목표 설정 섹션에서 제목 / 목표 숫자 / 집계 종류(다이아·팔로워·좋아요) 입력",
      "URL 복사 → TikTok LIVE Studio 링크 소스에 붙여넣기",
    ],
    tips: [
      "방송 중 자정 지나도 누적 안 사라짐",
      "시청자가 진행률 보면 후원 동기 자극됨",
    ],
  },
  {
    id: "big-spender",
    emoji: "💥",
    title: "빅 스펜더 풀스크린",
    category: "선물 효과",
    description: "설정한 다이아 이상 후원 시 화면 전체에 폭발 연출. 닉네임 + 선물 + 코인 강조.",
    steps: [
      "선물 효과 → 빅 스펜더 카드 선택",
      "최소 다이아 (예: 1000) + 표시 시간 설정",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: [
      "임계값 이상 후원 시 자동으로 풀스크린 폭발",
      "다음 후원자의 욕심을 자극하는 강한 인상",
    ],
  },
  {
    id: "welcome-banner",
    emoji: "🌟",
    title: "시청자 환영 배너",
    category: "시청자 반응",
    description: "시청자 입장 시 우측 슬라이드인 환영 카드 (닉네임 + 프로필).",
    steps: [
      "시청자 반응 → 환영 배너 카드 선택",
      "표시 시간 + 최대 동시 표시 개수 설정",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: [
      "같은 사용자 30초 내 재입장 자동 차단",
      "친밀도를 높여 단골 시청자 만드는 데 효과",
    ],
  },
  {
    id: "gift-tornado",
    emoji: "🌪️",
    title: "선물 회오리",
    category: "선물 효과",
    description: "선물 수신 시 화면 중앙으로 빨려드는 회오리 파티클. 다이아 강도 비례.",
    steps: [
      "선물 효과 → 선물 회오리 카드 선택",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: ["별도 설정 없이 모든 선물에 자동 발동"],
  },
  {
    id: "cam-frame",
    emoji: "📺",
    title: "카메라 프레임 (네온 테두리)",
    category: "시청자 반응",
    description: "화면 가장자리 네온 테두리. 선물·좋아요 강도에 따라 글로우 강해짐.",
    steps: [
      "시청자 반응 → 카메라 프레임 카드 선택",
      "URL 복사 → TikTok LIVE Studio 가장 위 레이어에 (1920×1080)",
    ],
    tips: ["전체 화면 위에 얹는 장식 — 분위기 한 단계 업"],
  },
  {
    id: "emoji-rain",
    emoji: "💧",
    title: "이모지 비",
    category: "채팅·자막",
    description: "채팅 이모지를 화면 위에서 비처럼 떨어뜨림. 선물·emote 이벤트도 트리거.",
    steps: [
      "채팅·자막 → 이모지 비 카드 선택",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: ["채팅 활성도가 높을수록 화면이 더 풍성"],
  },
  {
    id: "light-stick",
    emoji: "✨",
    title: "응원봉 라이트",
    category: "시청자 반응",
    description: "좋아요 시 화면 가장자리 빛 점멸 + 별 파티클. 콘서트 분위기.",
    steps: ["시청자 반응 → 응원봉 라이트 카드 선택 → URL 복사 → TikTok LIVE Studio에 추가"],
    tips: ["좋아요 많을수록 화면이 빛으로 가득"],
  },
  {
    id: "gift-raffle",
    emoji: "🎰",
    title: "선물 추첨 박스",
    category: "룰렛",
    description: "최소 다이아 이상 선물 보낸 시청자만 자동 추첨에 자동 참여. 당첨자 강조.",
    steps: [
      "룰렛 → 선물 추첨 카드 선택",
      "최소 다이아 자격 입력 (예: 10)",
      "추첨 시작 버튼 → 자동 추첨",
      "URL 복사 → TikTok LIVE Studio에 추가",
    ],
    tips: ["참여자 명단 30초마다 자동 갱신"],
  },
  {
    id: "viewer-crm",
    emoji: "🎬",
    title: "단골 카드 + 레드카펫 오버레이",
    category: "v1.8.9 NEW",
    description: "시청자별 누적 후원/방문 자동 추적. 단골/VIP/레전드 등급 자동 분류. 단골 입장 시 화면에 영화제 카펫 풀스크린 카드 자동 표시.",
    steps: [
      "사이드바 → 라이브 → 🎬 단골 카드 — 누적 데이터 확인",
      "🎬 단골 카드 펼침 → 레드카펫 오버레이 → URL 복사 → TikTok LIVE Studio 추가",
      "단골/VIP/레전드 자동 등급 — 기준은 ⚙️ 등급 기준에서 직접 설정 가능",
      "카드 클릭 → 메모/태그 추가 (자유 기록)",
    ],
    tips: [
      "TikTok 프로필도 자동 페치 — ✓ 인증 / 팔로워 수 / 지역 표시",
      "누적 다이아 / 방문 횟수 표시 ON/OFF 토글",
    ],
  },
  {
    id: "cohost-ai",
    emoji: "🤖",
    title: "가상 코호스트 AI (무료)",
    category: "v1.8.9 NEW",
    description: "AI가 채팅 흐름 보고 자동 멘트 발사. Gemini / Groq 무료 API. 키워드/주기/자동 모드.",
    steps: [
      "사이드바 → 도구 → 🤖 코호스트 AI",
      "🆓 Gemini 또는 ⚡ Groq 선택 → '🔑 API 키 발급받기' 버튼 → 무료 발급",
      "API 키 입력 → 활성 체크 → 테스트 발사",
      "트리거 모드 선택 (키워드 '코호스트' 포함 시 응답 / 90초마다 / 모든 채팅)",
    ],
    tips: [
      "단골 입장 시 자동 환영 멘트 추가 활성 가능 (CRM 데이터 기반)",
      "응답은 PC 스피커로 재생 → 폰 마이크로 시청자에게 전달",
    ],
  },
  {
    id: "interest-score",
    emoji: "📊",
    title: "라이브 흥미도 점수",
    category: "v1.8.9 NEW",
    description: "채팅 빈도 + 다이아 분당 + 시청자 수 → 0-100 실시간 점수. Dashboard sparkline.",
    steps: [
      "라이브 연결 → Dashboard 자동 표시",
      "5초마다 갱신, 1분 윈도우",
      "흥미도 하락 시 자동 'PK 콜 타이밍' 알림",
      "피크 시 '광고/대형 공지 타이밍' 알림",
    ],
    tips: [
      "객관적 분위기 측정 → 액션 타이밍 자동 추천",
      "Windows 시스템 알림으로도 발송",
    ],
  },
  {
    id: "room-observer",
    emoji: "👁️",
    title: "다중 룸 관찰 (PK 정찰)",
    category: "v1.8.9 NEW",
    description: "본인 라이브 외 다른 룸 백그라운드 모니터링. PK 상대 사전 정찰. 시청자 수/제목/라이브 상태 5분 폴링.",
    steps: [
      "사이드바 → 라이브 → 👁️ 룸 관찰",
      "TikTok uniqueId (@제외) 입력 → 추가",
      "5분마다 자동 갱신",
      "라이브 중인 룸 자동 정렬 (시청자 많은 순)",
    ],
    tips: [
      "PK 전 상대 분석 → 이길 만한 매치 선택",
      "경쟁 라이버 콘텐츠 시간대 파악",
    ],
  },
  {
    id: "chat-universe",
    emoji: "🌌",
    title: "채팅 우주",
    category: "v1.8.9 NEW",
    description: "채팅이 우주 공간 행성/별로 떠다님. 닉네임별 고유 색상, 글로우 + 회전 + 트레일.",
    steps: [
      "이벤트 오버레이 → 채팅·자막 → 🌌 채팅 우주 카드",
      "URL 복사 → TikTok LIVE Studio 추가 (1920×1080 권장)",
    ],
    tips: ["차별화된 비주얼. 일반 채팅박스 대안"],
  },
  {
    id: "clip-markers",
    emoji: "🆕",
    title: "신규 선물 자동 발견 알림",
    category: "v1.8.9 NEW",
    description: "캐시에 없는 신규 99다이아+ 선물 도착 시 시스템 알림 + Dashboard 토스트. 카탈로그 자동 추가.",
    steps: ["라이브 연결 → 신규 선물 도착 시 자동", "확인만 하면 끝"],
    tips: ["TikTok 신규 선물 추가 시 즉시 인지"],
  },
  {
    id: "voice-cmd",
    emoji: "🎙️",
    title: "음성 명령",
    category: "v1.8.9 NEW",
    description: "본인 목소리로 'XX 룰렛' 말하면 자동 실행. 카메라 앞 / 손 더러움 / 게임 중 키보드 못 만질 때.",
    steps: [
      "사이드바 → 도구 → 🎙️ 음성 명령",
      "활성 체크 → 마이크 권한 허용",
      "웨이크 워드 설정 (기본 '틱케')",
      "명령 매핑 (트리거 단어 + 액션)",
    ],
    tips: [
      "트리거당 3초 쿨다운 (도배 방지)",
      "기본 명령: 룰렛 / 감사 / 코호스트 / 리셋",
    ],
  },
  {
    id: "live-gift",
    emoji: "🎁",
    title: "선물 브라우저 라이브 업데이트 + 사전 페치",
    category: "v1.8.9 NEW",
    description: "라이브 시작 시 전체 선물 카탈로그 자동 페치 (99다이아 캡처 기다릴 필요 X). 캡처되는 순간 그리드 즉시 push + 깜빡임.",
    steps: [
      "선물 브라우저 자동 동작 — 별도 설정 불필요",
      "라이브 갤러리 카드에서 상태 확인 (X개 사전 로드됨)",
    ],
    tips: [
      "새 선물 캡처 즉시 화면 깜빡임",
      "신규 발견 선물은 별도 시스템 알림",
    ],
  },
  {
    id: "csv-export",
    emoji: "💾",
    title: "CSV/JSON 익스포트",
    category: "v1.8.9 NEW",
    description: "시청자 CRM / 캡처된 선물 / 이벤트 로그를 CSV+JSON으로 저장. Excel 분석 / 세금 신고 / 광고주 보고서용.",
    steps: [
      "사이드바 → 설정 → 데이터 익스포트",
      "데이터셋 선택 → CSV 또는 JSON",
      "저장 위치 선택",
    ],
    tips: ["CSV는 UTF-8 BOM 포함 (Excel 한글 자동 인식)"],
  },
  {
    id: "rank-types",
    emoji: "🏆",
    title: "랭킹 타입 다양화",
    category: "v1.8.9 NEW",
    description: "시간별/주간/리그/명예의 전당 등 14종 랭킹 호출 지원 (기존 일간만).",
    steps: ["내부 인프라 확장 — 향후 UI에서 노출 예정"],
    tips: ["ProfitRankType 14종 enum 지원"],
  },
  {
    id: "stability",
    emoji: "🛡️",
    title: "안정성 강화",
    category: "v1.8.9 NEW",
    description: "cloudOverlay 자동 재시도 (300/800ms backoff) + Dashboard 인디케이터. 이벤트 피드 가상화 (12시간 라이브 부드럽게).",
    steps: ["대시보드 상단 ☁ 인디케이터로 오버레이 상태 확인"],
    tips: [
      "OK / 불안정 / 끊김 3단계 표시",
      "이벤트 로그 10000건까지 cap 상향",
    ],
  },
  {
    id: "anchor-badge",
    emoji: "🏅",
    title: "앵커 리그 배지",
    category: "v1.8.9 NEW",
    description: "연결된 앵커의 리그 등급(A1/C4/S 등) + 오늘 순위 + 백분위 자동 표시.",
    steps: ["라이브 연결 시 Dashboard 자동 표시"],
    tips: ["1분마다 자동 새로고침"],
  },
  {
    id: "memory-echo",
    emoji: "💭",
    title: "단골 환생 알림",
    category: "v1.8.9 NEW",
    description: "N일 만에 돌아온 단골 시청자 입장 시 마지막 채팅·선물 기록을 폴라로이드 카드로 회상. CRM 데이터 + 이벤트 로그 결합으로 시청자가 자신의 기록이 보존됨을 인지 → 단골 유지율 상승.",
    steps: [
      "라이브 → 단골 카드 펼침 → 레드카펫 오버레이 → 💭 단골 환생 알림 카드 선택",
      "URL 복사 → TikTok LIVE Studio 링크 소스에 추가",
      "3일 이상 안 본 단골 자동 감지 → 폴라로이드 카드 우측 슬라이드인 (7초)",
      "마지막 채팅 인용 또는 마지막 선물 명칭 자동 표시. 별도 설정 불필요.",
    ],
    tips: [
      "같은 시청자는 1분 내 중복 표시 X",
      "3일 미만 방문 갭은 표시 안 됨 (URL 파라미터 minDays로 조정 가능)",
    ],
  },
  {
    id: "live-pet",
    emoji: "🥚",
    title: "진화 펫 (무작위 종족)",
    category: "v1.8.9 NEW",
    description: "라이브 컴패니언. 매 라이브마다 288,000+ 조합 중 무작위 종족 등장. 알→부화→새끼→성체→신화 5단계 진화. 시간 + 다이아 누적이 진화 조건.",
    steps: [
      "오버레이 → 이벤트 오버레이 → 선물 효과 → 🥚 진화 펫 카드 선택",
      "URL 복사 → TikTok LIVE Studio에 추가",
      "'🎲 새 펫 뽑기' 버튼으로 즉시 다른 종족 생성",
      "선물 이벤트 수신 시 자동으로 다이아 누적 + 진화 체크.",
    ],
    tips: [
      "URL에 ?seed=숫자 추가하면 특정 펫 고정 (매 라이브 같은 펫 유지)",
      "진화 시 폭죽 + 빛나는 배너 효과 자동 재생",
      "단계명 옆에 종족 이름 표시 (예: '성체 · dragon')",
    ],
  },
];

// 이 페이지를 열면 제일 먼저 보이는 큰 문구다. 아래 목록(FEATURES)은 계속 쌓이지만
// 여기는 "이번에 새로 나온 것" 한 줄이라, 새 기능을 낼 때 LATEST_UPDATE 와 같이 갱신한다.
const NEW_FEATURES_META = {
  version: "v1.8.278",
  title: "시청자가 채팅으로 신청한 곡이 방송에서 재생됩니다",
  intro: "채팅으로 곡을 신청하면 유튜브에서 찾아 대기열에 담고 오버레이에서 순서대로 재생합니다. 누가 신청할 수 있는지, 코인이나 특정 선물로 신청권을 줄지 정할 수 있고 이상한 곡은 바로 넘길 수 있습니다. 자주 쓰는 기능을 모아 두는 덱이 생겨 스트림덱이나 폰에서도 누를 수 있고, 앱 언어를 한국어·日本語·English 중에서 고를 수 있습니다.",
};

export function WhatsNew(): React.ReactElement {
  const [activeId, setActiveId] = useState<string>(FEATURES[0].id);
  const active = FEATURES.find((f) => f.id === activeId) ?? FEATURES[0];

  return (
    <div style={{ display: "flex", flexDirection: "column", height: "100%", overflow: "hidden" }}>
      {/* Hero */}
      <div style={{
        padding: "28px 32px 20px",
        background: "linear-gradient(135deg, rgba(0,242,234,0.08) 0%, rgba(167,139,250,0.08) 50%, rgba(255,0,80,0.08) 100%)",
        borderBottom: "1px solid var(--border)",
      }}>
        <div style={{ display: "flex", alignItems: "baseline", gap: 12, marginBottom: 6 }}>
          <span style={{
            fontSize: 11, fontWeight: 700, letterSpacing: 0.18 + "em", textTransform: "uppercase",
            padding: "3px 10px", borderRadius: 99,
            background: "linear-gradient(135deg,#00F2EA,#FF0050)",
            color: "#000",
          }}>
            {NEW_FEATURES_META.version}
          </span>
          <span style={{ fontSize: 11, color: "var(--text-dim)" }}>새로 추가된 기능</span>
        </div>
        <h1 style={{
          fontSize: 26, fontWeight: 800, lineHeight: 1.15, marginBottom: 8,
          background: "linear-gradient(135deg,#00F2EA,#A78BFA,#FF0050)",
          WebkitBackgroundClip: "text", backgroundClip: "text",
          WebkitTextFillColor: "transparent",
        }}>
          {NEW_FEATURES_META.title}
        </h1>
        <p style={{ fontSize: 13, color: "var(--text-muted)", lineHeight: 1.6, maxWidth: 720 }}>
          {NEW_FEATURES_META.intro}
        </p>
      </div>

      {/* Main */}
      <div style={{ display: "flex", flex: 1, overflow: "hidden" }}>
        {/* 좌측: 기능 리스트 */}
        <div style={{
          width: 260, flexShrink: 0,
          borderRight: "1px solid var(--border)",
          overflowY: "auto",
          padding: "12px 8px",
        }}>
          {FEATURES.map((f) => {
            const isActive = f.id === activeId;
            return (
              <button
                key={f.id}
                onClick={() => setActiveId(f.id)}
                style={{
                  width: "100%", textAlign: "left",
                  padding: "12px 14px",
                  marginBottom: 4,
                  borderRadius: 8,
                  background: isActive ? "rgba(0,242,234,0.08)" : "transparent",
                  border: isActive ? "1px solid rgba(0,242,234,0.3)" : "1px solid transparent",
                  cursor: "pointer",
                  color: isActive ? "var(--text)" : "var(--text-muted)",
                  display: "flex", alignItems: "center", gap: 10,
                  transition: "all 0.15s",
                }}
              >
                <span style={{ fontSize: 22 }}>{f.emoji}</span>
                <div style={{ display: "flex", flexDirection: "column", gap: 2, minWidth: 0 }}>
                  <span style={{ fontSize: 13, fontWeight: 700 }}>{f.title}</span>
                  <span style={{ fontSize: 10, color: "var(--text-dim)" }}>{f.category}</span>
                </div>
              </button>
            );
          })}
        </div>

        {/* 우측: 상세 */}
        <div style={{ flex: 1, overflowY: "auto", padding: "28px 36px" }}>
          <div style={{ display: "flex", alignItems: "center", gap: 16, marginBottom: 12 }}>
            <span style={{ fontSize: 56 }}>{active.emoji}</span>
            <div>
              <h2 style={{ fontSize: 24, fontWeight: 800, color: "var(--text)", marginBottom: 4 }}>{active.title}</h2>
              <span style={{ fontSize: 11, padding: "3px 10px", borderRadius: 99, background: "rgba(167,139,250,0.12)", color: "#A78BFA", fontWeight: 700, letterSpacing: 0.1 + "em" }}>{active.category}</span>
            </div>
          </div>

          <p style={{ fontSize: 14, color: "var(--text-muted)", lineHeight: 1.7, marginBottom: 24, paddingLeft: 4 }}>
            {active.description}
          </p>

          <div style={{ marginBottom: 24 }}>
            <h3 style={{ fontSize: 12, fontWeight: 700, letterSpacing: 0.18 + "em", textTransform: "uppercase", color: "var(--text-muted)", marginBottom: 12 }}>📝 사용 방법</h3>
            <ol style={{ paddingLeft: 0, listStyle: "none", display: "flex", flexDirection: "column", gap: 8 }}>
              {active.steps.map((step, i) => (
                <li key={i} style={{
                  display: "flex", gap: 12, alignItems: "flex-start",
                  padding: "10px 12px",
                  background: "var(--surface-2)",
                  borderRadius: 8,
                  border: "1px solid var(--border)",
                  fontSize: 13, color: "var(--text)",
                  lineHeight: 1.6,
                }}>
                  <span style={{
                    flexShrink: 0,
                    width: 22, height: 22, borderRadius: "50%",
                    background: "linear-gradient(135deg,#00F2EA,#FF0050)",
                    color: "#000", fontSize: 11, fontWeight: 800,
                    display: "flex", alignItems: "center", justifyContent: "center",
                  }}>{i + 1}</span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </div>

          {active.tips && active.tips.length > 0 && (
            <div style={{
              padding: "14px 16px",
              background: "rgba(251,191,36,0.08)",
              border: "1px solid rgba(251,191,36,0.25)",
              borderRadius: 10,
            }}>
              <h3 style={{ fontSize: 11, fontWeight: 700, letterSpacing: 0.18 + "em", textTransform: "uppercase", color: "#FBBF24", marginBottom: 8 }}>💡 팁</h3>
              <ul style={{ paddingLeft: 16, display: "flex", flexDirection: "column", gap: 5 }}>
                {active.tips.map((tip, i) => (
                  <li key={i} style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.6 }}>{tip}</li>
                ))}
              </ul>
            </div>
          )}

          {/* 사이드바 카테고리 안내 */}
          <div style={{ marginTop: 32, padding: "18px 20px", background: "linear-gradient(135deg, rgba(0,242,234,0.05), rgba(167,139,250,0.05))", border: "1px solid rgba(0,242,234,0.18)", borderRadius: 12 }}>
            <h3 style={{ fontSize: 13, fontWeight: 700, color: "var(--text)", marginBottom: 8 }}>🗂 사이드바 카테고리 그룹</h3>
            <p style={{ fontSize: 12, color: "var(--text-muted)", lineHeight: 1.7 }}>
              좌측 메뉴 <strong style={{ color: "var(--primary)" }}>오버레이 → 이벤트 오버레이</strong>는 기능별로 정리되었습니다:<br/>
              🎁 선물 효과 · 🎰 룰렛 · 💬 채팅·자막 · 🎯 목표 달성 · ✨ 시청자 반응 · 👑 최고 후원자 · 📜 텍스트 자막<br/>
              레드카펫 오버레이는 <strong style={{ color: "var(--primary)" }}>라이브 → 단골 카드</strong> 하위에 있습니다.<br/>
              자주 쓰는 오버레이는 카드의 <strong style={{ color: "#FBBF24" }}>★</strong> 별표를 누르면 메인 페이지에 "사용 중"으로 모입니다.
            </p>
          </div>
        </div>
      </div>
    </div>
  );
}
