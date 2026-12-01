# Tikke

**A Windows desktop toolkit for TikTok LIVE streamers — built for Korean creators.**

Tikke connects to your TikTok LIVE stream and turns chat, gifts, likes and follows into
text-to-speech, sound alerts, mini-games and on-stream overlays you can add to
TikTok LIVE Studio as browser sources (local or cloud URLs).

Website: [tikke.kr](https://tikke.kr) · Downloads: [BNAENTK/tikke-download](https://github.com/BNAENTK/tikke-download/releases)

[한국어 안내는 아래에 있습니다.](#한국어)

## Features

- **Live connection** — connect by TikTok username; auto-connects when you go live.
- **Real-time events** — chat, gifts, likes, follows, shares, subscriptions.
- **Text-to-speech** — reads chat and gifts aloud with several Korean TTS engines.
- **Sound alerts** — per-gift and per-event sound rules, with a sound library.
- **Overlays** — 60+ browser-source overlays: alerts, rankings, top donors, goals, timers, subtitles, translations and more. They are served locally and through a Cloudflare Worker for cloud URLs.
- **Mini-games and commands** — chat games (quizzes, word games), custom chat commands and voice commands.
- **TikFinity-compatible Event API** — existing tools built for TikFinity's `{event, data}` WebSocket keep working.
- **League tools** — TikTok league cutoff tracking and a live league badge overlay.
- **Local storage** — events and viewer history stored locally (SQLite).

## Repository layout

| Path | What it is |
|---|---|
| `apps/desktop` | Electron app (electron-vite, React, Zustand) |
| `apps/worker` | Cloudflare Worker — cloud overlay rooms (Durable Objects) and data APIs |
| `apps/web` | Static website (tikke.kr, Cloudflare Pages) |
| `apps/tikketone` | Voice-cloning TTS companion app |
| `packages/shared` | Shared types and utilities |
| `services/qwen-tts` | Local Python TTS server |

## Requirements

- Node.js 20+
- pnpm 9+
- Windows 10/11

## Getting started

```bash
pnpm install
pnpm dev            # desktop app
pnpm dev:web        # website
pnpm dev:worker     # Cloudflare Worker
```

## Tests (event harnesses)

```bash
pnpm harness:chat
pnpm harness:gift
pnpm harness:tts
pnpm harness:overlay
pnpm harness:stress
pnpm typecheck
```

## Build

```bash
pnpm build:desktop
pnpm dist:win
```

## Docs

- [Setup](docs/SETUP.md)
- [Supabase](docs/SUPABASE.md)
- [Cloudflare](docs/CLOUDFLARE.md)
- [Build](docs/BUILD.md)
- [Harness](docs/HARNESS.md)
- [Security](docs/SECURITY.md)

Docs are written in Korean.

## License

[MIT](LICENSE) © 2026 BNAENTK

Tikke is an independent project and is not affiliated with or endorsed by TikTok or ByteDance.

---

## 한국어

TikTok LIVE 방송인을 위한 Windows 데스크탑 툴킷입니다.

라이브에 연결하면 채팅·선물·좋아요·팔로우를 다음으로 바꿔 줍니다.
- TTS 읽기와 사운드 알림
- 미니게임
- 방송 오버레이(TikTok LIVE Studio 브라우저 소스, 로컬·클라우드 주소)

### 주요 기능

- TikTok LIVE 연결(사용자 이름 기반, 방송 시작 시 자동 연결)
- 실시간 이벤트 수신(채팅, 선물, 좋아요, 팔로우…)
- 선물·이벤트 사운드, TTS 읽기
- 오버레이 60여 종(알림, 랭킹, 탑 도네이터, 목표, 타이머, 자막, 번역 등)
- 채팅 미니게임, 커스텀 명령어, 음성 명령
- 틱피니티 호환 이벤트 API
- 리그 컷 추적, 리그 배지 오버레이

설치·개발 방법은 위 영어 안내와 같습니다. 문서는 `docs/` 에 있습니다.

### 라이선스

[MIT](LICENSE)
