// 초성퀴즈 라이브 게임 — 카테고리별 단어 초성 출제, 채팅 정답 판정, 시청자 점수 리더보드, 오버레이 브로드캐스트
import type { ChatEvent } from "@tikke/shared";
import { eventBus } from "./event-bus";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import { getSetting, setSetting } from "./settings";
import { chatRoleEligible } from "./semantle-service";

// 자체 제작 단어 DB — 카테고리별. 외부 사이트 데이터 미사용.
const WORD_DB: Record<string, string[]> = {
  "동물": [
    "사자", "호랑이", "코끼리", "기린", "얼룩말", "하마", "악어", "고릴라", "침팬지", "판다",
    "코알라", "캥거루", "펭귄", "돌고래", "고래", "상어", "문어", "오징어", "해파리", "거북이",
    "토끼", "다람쥐", "고슴도치", "너구리", "여우", "늑대", "곰", "사슴", "노루", "수달",
    "부엉이", "독수리", "참새", "까치", "비둘기", "두더지", "박쥐", "카멜레온", "이구아나", "미어캣",
  ],
  "과일": [
    "사과", "바나나", "포도", "딸기", "수박", "참외", "메론", "복숭아", "자두", "살구",
    "체리", "블루베리", "라즈베리", "오렌지", "귤", "레몬", "라임", "자몽", "키위", "망고",
    "파인애플", "파파야", "코코넛", "석류", "무화과", "감", "홍시", "대추", "밤", "배",
    "리치", "용과", "두리안", "아보카도", "청포도", "샤인머스캣", "한라봉", "천혜향",
  ],
  "과자": [
    "새우깡", "감자깡", "고구마깡", "양파링", "꼬깔콘", "포카칩", "프링글스", "허니버터칩", "오징어집", "맛동산",
    "초코파이", "몽쉘", "오예스", "카스타드", "초코송이", "빼빼로", "포키", "칸쵸", "홈런볼", "에이스",
    "하리보", "마이쮸", "츄파춥스", "멘토스", "월드콘", "죠스바", "메로나", "빠삐코", "누가바", "스크류바",
    "바나나킥", "콘칩", "치토스", "꿀꽈배기", "자갈치", "고래밥", "닭다리", "인디안밥",
  ],
  "라면": [
    "신라면", "진라면", "너구리", "안성탕면", "삼양라면", "짜파게티", "불닭볶음면", "비빔면", "열라면", "틈새라면",
    "육개장", "김치라면", "사리곰탕", "무파마", "오징어짬뽕", "짜왕", "진짬뽕", "불그리", "카구리", "왕뚜껑",
    "육개장사발면", "튀김우동", "새우탕", "참깨라면", "컵누들", "도시락", "폭풍저격", "배홍동",
  ],
  "사자성어": [
    "일석이조", "동상이몽", "유비무환", "고진감래", "새옹지마", "괄목상대", "각골난망", "감언이설", "군계일학", "금상첨화",
    "다다익선", "대기만성", "동고동락", "명불허전", "박학다식", "백발백중", "부전자전", "사면초가", "살신성인", "선견지명",
    "설상가상", "속수무책", "송구영신", "십중팔구", "아전인수", "안하무인", "어부지리", "역지사지", "오리무중", "온고지신",
    "우왕좌왕", "유유상종", "이심전심", "일사천리", "일취월장", "자업자득", "적반하장", "전화위복", "죽마고우", "천고마비",
    "청출어람", "칠전팔기", "타산지석", "파죽지세", "학수고대", "호시탐탐", "환골탈태", "회자정리",
  ],
  "나라": [
    "대한민국", "일본", "중국", "미국", "캐나다", "멕시코", "브라질", "아르헨티나", "칠레", "페루",
    "영국", "프랑스", "독일", "이탈리아", "스페인", "포르투갈", "네덜란드", "벨기에", "스위스", "오스트리아",
    "스웨덴", "노르웨이", "핀란드", "덴마크", "폴란드", "체코", "헝가리", "그리스", "터키", "러시아",
    "인도", "태국", "베트남", "필리핀", "인도네시아", "말레이시아", "싱가포르", "호주", "뉴질랜드", "이집트",
  ],
  "직업": [
    "의사", "간호사", "약사", "수의사", "치과의사", "교사", "교수", "변호사", "판사", "검사",
    "경찰관", "소방관", "군인", "요리사", "제빵사", "바리스타", "미용사", "디자이너", "프로그래머", "과학자",
    "우주비행사", "조종사", "승무원", "운전기사", "농부", "어부", "목수", "건축가", "회계사", "은행원",
    "기자", "아나운서", "작가", "화가", "가수", "배우", "피디", "유튜버", "운동선수", "심판",
  ],
};

const CHO = ["ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ", "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];

// 한글 음절 → 초성 문자열 (한글 아닌 문자는 그대로)
function toChoseong(word: string): string {
  let out = "";
  for (const ch of word) {
    const code = ch.charCodeAt(0);
    if (code >= 0xac00 && code <= 0xd7a3) out += CHO[Math.floor((code - 0xac00) / 588)];
    else out += ch;
  }
  return out;
}

const NEXT_DELAY_MS = 4000;       // 정답/스킵 후 다음 문제 자동 출제 지연
const BROADCAST_DEBOUNCE_MS = 50;
const TOP_N = 3;                  // 리더보드 노출 인원

interface ScoreEntry {
  nickname: string;
  count: number;
}

class ChoseongQuizService {
  private running = false;
  private category = "동물";
  private word: string | null = null;          // 현재 정답
  private solved = false;
  private solvedBy: string | null = null;      // 정답자 닉네임
  private hintShown = false;                   // 첫 글자 힌트 공개 여부
  private usedWords = new Set<string>();       // 카테고리 내 중복 출제 방지 (소진 시 리셋)
  private round = 0;
  private scores = new Map<string, ScoreEntry>(); // uid → 누적 정답 수 (세션)
  private nextTimer: ReturnType<typeof setTimeout> | null = null;
  private broadcastTimer: ReturnType<typeof setTimeout> | null = null;

  constructor() {
    eventBus.subscribe("chat", (e) => this.handleChat(e as ChatEvent));
    eventBus.subscribe("streamEnd", () => this.stop());
  }

  listCategories(): string[] {
    return Object.keys(WORD_DB);
  }

  setCategory(cat: string): boolean {
    if (!WORD_DB[cat]) return false;
    this.category = cat;
    this.usedWords.clear();
    // 진행 중이면 새 카테고리에서 바로 다음 문제
    if (this.running) this.nextWord();
    else this.broadcast();
    return true;
  }

  start(): void {
    this.running = true;
    this.round = 0;
    this.scores.clear();
    this.usedWords.clear();
    this.nextWord();
  }

  stop(): void {
    this.running = false;
    if (this.nextTimer) { clearTimeout(this.nextTimer); this.nextTimer = null; }
    this.broadcast();
  }

  // 스킵 — 정답 공개 후 다음 문제
  skip(): void {
    if (!this.running || !this.word || this.solved) return;
    this.solved = true;
    this.solvedBy = null; // null = 스킵(정답자 없음)
    this.broadcast();
    this.scheduleNext();
  }

  // 호스트 직접 정답 입력 — 자격 체크 없음. 맞으면 "호스트"로 발표 + 리더보드 누적
  hostGuess(word: string): void {
    if (!this.running || this.solved || !this.word) return;
    const w = String(word ?? "").replace(/\s+/g, "");
    if (!w || w !== this.word) return;
    this.solved = true;
    this.solvedBy = "호스트";
    const prev = this.scores.get("__host__") ?? { nickname: "호스트", count: 0 };
    this.scores.set("__host__", { nickname: "호스트", count: prev.count + 1 });
    this.broadcast();
    this.scheduleNext();
  }

  // 배경 투명도 실시간 변경 — 저장 + 즉시 오버레이 push (semantle 동일 패턴)
  setBgOpacity(v: number): void {
    const clamped = Math.max(0, Math.min(1, Number(v)));
    if (isNaN(clamped)) return;
    setSetting("choseongBgOpacity", clamped);
    this.broadcast();
  }

  // 첫 글자 힌트 공개
  hint(): void {
    if (!this.running || !this.word || this.solved || this.hintShown) return;
    this.hintShown = true;
    this.broadcast();
  }

  private nextWord(): void {
    if (this.nextTimer) { clearTimeout(this.nextTimer); this.nextTimer = null; }
    const pool = WORD_DB[this.category].filter((w) => !this.usedWords.has(w));
    if (pool.length === 0) {
      this.usedWords.clear(); // 소진 → 풀 리셋 후 재출제
      return this.nextWord();
    }
    this.word = pool[Math.floor(Math.random() * pool.length)];
    this.usedWords.add(this.word);
    this.solved = false;
    this.solvedBy = null;
    this.hintShown = false;
    this.round++;
    this.broadcast();
  }

  private scheduleNext(): void {
    if (this.nextTimer) clearTimeout(this.nextTimer);
    this.nextTimer = setTimeout(() => {
      this.nextTimer = null;
      if (this.running) this.nextWord();
    }, NEXT_DELAY_MS);
  }

  private handleChat(e: ChatEvent): void {
    if (!this.running || this.solved || !this.word) return;
    if (!chatRoleEligible(e, String(getSetting("choseongMinRole") ?? "all"))) return;
    const msg = String(e.message ?? "").replace(/\s+/g, "");
    if (!msg || msg !== this.word) return;
    const uid = e.user?.uniqueId || e.user?.userId || "익명";
    const nickname = e.user?.nickname || uid;
    this.solved = true;
    this.solvedBy = nickname;
    const prev = this.scores.get(uid) ?? { nickname, count: 0 };
    this.scores.set(uid, { nickname, count: prev.count + 1 });
    this.broadcast();
    this.scheduleNext();
  }

  getState(): Record<string, unknown> {
    const leaderboard = [...this.scores.values()]
      .sort((a, b) => b.count - a.count)
      .slice(0, TOP_N);
    return {
      running: this.running,
      category: this.category,
      choseong: this.word ? toChoseong(this.word) : null,
      wordLength: this.word ? this.word.length : 0,
      hint: this.hintShown && this.word ? this.word[0] : null,
      solved: this.solved,
      // 정답은 solved일 때만 노출 — 오버레이 소스 노출로 정답 유출 방지
      answer: this.solved ? this.word : null,
      solvedBy: this.solvedBy,
      round: this.round,
      leaderboard,
      bgOpacity: Number(getSetting("choseongBgOpacity") ?? 0.9),
    };
  }

  private broadcast(): void {
    if (this.broadcastTimer) clearTimeout(this.broadcastTimer);
    this.broadcastTimer = setTimeout(() => {
      const msg = { type: "choseong_quiz" as const, action: "update" as const, data: this.getState() };
      try { overlayServer.broadcast(msg as Parameters<typeof overlayServer.broadcast>[0]); } catch {}
      void cloudOverlayService.broadcastMessage(msg as Parameters<typeof cloudOverlayService.broadcastMessage>[0]);
    }, BROADCAST_DEBOUNCE_MS);
  }
}

export const choseongQuizService = new ChoseongQuizService();
