// 시맨틀 경합 하네스 — "guess 응답 대기 중 판이 바뀌면 결과를 버리는가"
//
// 한계를 먼저 밝힌다. semantle-service.ts 는 settings 가 app.getAppPath() 를 부르기 때문에
// Electron 밖에서 import 되지 않는다(실측). 그래서 이 하네스는 drain 루프의 판정 부분을
// **같은 코드로 옮겨** 검증한다. 서비스 파일을 고칠 때 이 파일도 같이 봐야 한다.
//
// 검증 대상은 두 가지다.
//  1) 판이 바뀐 뒤 도착한 결과를 보드에 올리지 않는가
//  2) 그 결과를 **캐시에도 넣지 않는가** — 다음 판 키로 저장되면 그 단어는 이후 계속
//     네트워크를 안 타고 틀린 유사도를 캐시에서 받는다(진짜 위험한 쪽)

interface Guess { word: string; simPct: number }

class Board {
  generation = 0;
  gameKey: string | null = "판1";
  adapterId = "newmantle";
  guesses = new Map<string, Guess>();
  cache = new Map<string, Guess>();
  private queue: string[] = [];

  cacheKeyOf(adapterId: string, gameKey: string | null, word: string): string {
    return `${adapterId}:${gameKey}:${word}`;
  }

  resetBoard(nextKey: string | null): void {
    this.generation++;           // 서비스의 resetBoard 와 같은 자리
    this.guesses.clear();
    this.queue = [];
    this.gameKey = nextKey;
  }

  push(word: string): void { this.queue.push(word); }

  // drain 의 판정 부분만 옮긴 것
  async drain(fetch: (w: string, key: string | null) => Promise<Guess>): Promise<void> {
    while (this.queue.length) {
      const word = this.queue.shift()!;
      const gen = this.generation;
      const adapterId = this.adapterId;
      const gameKey = this.gameKey;
      const ng = await fetch(word, gameKey);
      if (gen === this.generation) {
        this.cache.set(this.cacheKeyOf(adapterId, gameKey, word), ng);
        this.guesses.set(word, ng);
      }
    }
  }
}

const 대기 = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));

async function run(): Promise<void> {
  let 통과 = 0, 전체 = 0;
  const 확인 = (이름: string, 조건: boolean): void => {
    전체++; if (조건) 통과++;
    console.log(`${조건 ? "통과" : "실패"}  ${이름}`);
  };

  // ── 1) 응답 대기 중 새 게임 시작 → 결과 폐기 ──────────────────────
  {
    const b = new Board();
    b.push("사과");
    const drain = b.drain(async (w) => { await 대기(50); return { word: w, simPct: 88.8 }; });
    await 대기(10);
    b.resetBoard("판2");                       // 응답 오기 전 새 게임
    await drain;

    확인("판 바뀐 뒤 도착한 결과가 보드에 안 올라간다", b.guesses.size === 0);
    확인("그 결과가 캐시에도 안 들어간다", b.cache.size === 0);
    확인("다음 판 키가 오염되지 않았다", !b.cache.has("newmantle:판2:사과"));
  }

  // ── 2) 판이 안 바뀌면 정상 동작 ───────────────────────────────────
  {
    const b = new Board();
    b.push("사과");
    await b.drain(async (w) => { await 대기(10); return { word: w, simPct: 77.7 }; });

    확인("정상일 때는 보드에 올라간다", b.guesses.get("사과")?.simPct === 77.7);
    확인("정상일 때는 그 판 키로 캐시된다", b.cache.has("newmantle:판1:사과"));
  }

  // ── 3) 큐 여러 개 중간에 리셋 — 이전 것만 버리고 이후 것은 살린다 ──
  {
    const b = new Board();
    b.push("사과"); b.push("배");
    let 호출 = 0;
    const drain = b.drain(async (w) => {
      호출++;
      await 대기(30);
      return { word: w, simPct: 50 + 호출 };
    });
    await 대기(10);
    b.resetBoard("판2");                       // 첫 단어 응답 오기 전
    await drain;

    확인("리셋 이후 큐는 비워져 두 번째 단어는 요청조차 안 한다", 호출 === 1);
    확인("리셋 전 요청 결과는 버려진다", b.guesses.size === 0 && b.cache.size === 0);
  }

  console.log(`\n${통과}/${전체} 통과`);
  if (통과 !== 전체) process.exit(1);
}

void run();
