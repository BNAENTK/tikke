// TikFinity 선물 브라우저에서 선물 데이터를 스크래핑하는 서비스
import { BrowserWindow } from "electron";

export interface TikfinityGift {
  id: number;
  name: string;
  diamondCount: number;
  imageUrl: string;
}

let pollTimer: ReturnType<typeof setInterval> | null = null;

export async function fetchTikfinityGifts(): Promise<TikfinityGift[]> {
  const win = new BrowserWindow({
    show: false,
    webPreferences: { nodeIntegration: false, contextIsolation: true, partition: "tikfinity-scrape" },
  });

  try {
    await win.loadURL("https://tikfinity.zerody.one/tiktok/obsoverlays");

    // 선물 카드가 로드될 때까지 대기 (최대 15초)
    const gifts = await win.webContents.executeJavaScript(`
      new Promise((resolve) => {
        const check = () => {
          const cards = document.querySelectorAll('.gift-card[class*="gift-card-#"]');
          if (cards.length > 0) {
            const result = [];
            cards.forEach(card => {
              const idMatch = card.className.match(/gift-card-#(\\d+)/);
              const nameEl = card.querySelector('.gift-name');
              const coinsEl = card.querySelector('.gift-coins');
              const imgEl = card.querySelector('img.gift-image');
              if (!idMatch || !nameEl || !coinsEl) return;
              const coinsMatch = coinsEl.textContent.match(/(\\d+(?:\\.\\d+)?)\\s*Coin/);
              result.push({
                id: parseInt(idMatch[1], 10),
                name: nameEl.textContent.trim(),
                diamondCount: coinsMatch ? Math.round(parseFloat(coinsMatch[1])) : 0,
                imageUrl: imgEl ? imgEl.src : '',
              });
            });
            resolve(result);
          } else {
            setTimeout(check, 500);
          }
        };
        setTimeout(check, 2000); // 초기 로드 대기
      })
    `, true);

    return Array.isArray(gifts) ? (gifts as TikfinityGift[]).filter((g) => g.id > 0) : [];
  } finally {
    win.destroy();
  }
}

export function startPolling(
  intervalMs: number,
  onChange: (gifts: TikfinityGift[]) => void
): void {
  stopPolling();
  const run = async () => {
    try {
      const gifts = await fetchTikfinityGifts();
      if (gifts.length > 0) onChange(gifts);
    } catch {}
  };
  void run();
  pollTimer = setInterval(() => void run(), intervalMs);
}

export function stopPolling(): void {
  if (pollTimer) {
    clearInterval(pollTimer);
    pollTimer = null;
  }
}

export function isPolling(): boolean {
  return pollTimer !== null;
}
