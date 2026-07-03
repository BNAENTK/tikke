// 초성퀴즈 라이브 게임 — 카테고리별 단어 초성 출제, 채팅 정답 판정, 시청자 점수 리더보드, 오버레이 브로드캐스트
import type { ChatEvent } from "@tikke/shared";
import { eventBus } from "./event-bus";
import { overlayServer } from "./overlay-server";
import { cloudOverlayService } from "./cloud-overlay";
import { getSetting, setSetting } from "./settings";
import { chatRoleEligible } from "./semantle-service";

// 자체 제작 단어 DB — 카테고리별. 외부 사이트 데이터 미사용. 순수 한글 단어(공백 없음) 위주.
// export: 그림 퀴즈 등 다른 단어 기반 게임과 공유
export const WORD_DB: Record<string, string[]> = {
  "동물": [
    "사자", "호랑이", "코끼리", "기린", "얼룩말", "하마", "악어", "고릴라", "침팬지", "판다",
    "코알라", "캥거루", "펭귄", "돌고래", "고래", "상어", "문어", "오징어", "해파리", "거북이",
    "토끼", "다람쥐", "고슴도치", "너구리", "여우", "늑대", "사슴", "노루", "수달", "족제비",
    "부엉이", "독수리", "참새", "까치", "비둘기", "두더지", "박쥐", "카멜레온", "이구아나", "미어캣",
    "코뿔소", "표범", "치타", "재규어", "물소", "낙타", "당나귀", "염소", "양", "돼지",
    "원숭이", "오랑우탄", "나무늘보", "개미핥기", "아르마딜로", "라쿤", "스컹크", "비버", "수리부엉이", "펠리컨",
    "플라밍고", "타조", "공작", "앵무새", "딱따구리", "제비", "황새", "두루미", "물개", "바다표범",
  ],
  "과일": [
    "사과", "바나나", "포도", "딸기", "수박", "참외", "메론", "복숭아", "자두", "살구",
    "체리", "블루베리", "라즈베리", "오렌지", "레몬", "라임", "자몽", "키위", "망고", "파인애플",
    "파파야", "코코넛", "석류", "무화과", "홍시", "대추", "리치", "용과", "두리안", "아보카도",
    "청포도", "샤인머스캣", "한라봉", "천혜향", "망고스틴", "구아바", "패션프루트", "람부탄", "블랙베리", "크랜베리",
    "앵두", "매실", "모과", "유자", "금귤", "천도복숭아", "백향과", "멜론", "골드키위", "거봉",
  ],
  "채소": [
    "배추", "무", "당근", "양파", "대파", "마늘", "생강", "감자", "고구마", "호박",
    "오이", "가지", "고추", "피망", "파프리카", "토마토", "상추", "깻잎", "시금치", "브로콜리",
    "콜리플라워", "양배추", "미나리", "부추", "쑥갓", "청경채", "우엉", "연근", "도라지", "더덕",
    "버섯", "표고버섯", "팽이버섯", "새송이", "느타리", "콩나물", "숙주", "옥수수", "완두콩", "강낭콩",
    "아스파라거스", "셀러리", "비트", "래디시", "루꼴라", "케일", "고사리", "취나물", "냉이", "달래",
  ],
  "음식": [
    "김밥", "떡볶이", "순대", "튀김", "라볶이", "김치찌개", "된장찌개", "부대찌개", "비빔밥", "볶음밥",
    "불고기", "삼겹살", "갈비", "제육볶음", "찜닭", "닭갈비", "치킨", "피자", "햄버거", "파스타",
    "돈까스", "카레", "짜장면", "짬뽕", "탕수육", "만두", "냉면", "칼국수", "수제비", "국수",
    "삼계탕", "설렁탕", "곰탕", "육개장", "갈비탕", "감자탕", "해장국", "순두부", "잡채", "전",
    "김치전", "파전", "해물파전", "빈대떡", "떡국", "쌈밥", "쌈장", "제육", "보쌈", "족발",
    "초밥", "우동", "규동", "덮밥", "오므라이스", "타코", "부리토", "쌀국수", "월남쌈", "팟타이",
  ],
  "과자": [
    "새우깡", "감자깡", "고구마깡", "양파링", "꼬깔콘", "포카칩", "프링글스", "허니버터칩", "오징어집", "맛동산",
    "초코파이", "몽쉘", "오예스", "카스타드", "초코송이", "빼빼로", "포키", "칸쵸", "홈런볼", "에이스",
    "하리보", "마이쮸", "츄파춥스", "멘토스", "월드콘", "죠스바", "메로나", "빠삐코", "누가바", "스크류바",
    "바나나킥", "콘칩", "치토스", "꿀꽈배기", "자갈치", "고래밥", "닭다리", "인디안밥", "다이제", "쿠크다스",
    "빠다코코넛", "예감", "썬칩", "포테토칩", "오감자", "구운감자", "허니통통", "포키초코", "칙촉", "웨하스",
  ],
  "라면": [
    "신라면", "진라면", "너구리", "안성탕면", "삼양라면", "짜파게티", "불닭볶음면", "비빔면", "열라면", "틈새라면",
    "김치라면", "사리곰탕", "무파마", "오징어짬뽕", "짜왕", "진짬뽕", "카구리", "왕뚜껑", "튀김우동", "새우탕",
    "참깨라면", "컵누들", "도시락", "폭풍저격", "배홍동", "육개장사발면", "김치사발면", "너구리컵", "치즈라면", "짜계치",
  ],
  "음료": [
    "콜라", "사이다", "환타", "제로콜라", "밀키스", "칠성사이다", "웰치스", "포카리스웨트", "게토레이", "파워에이드",
    "레드불", "몬스터", "박카스", "비타민워터", "핫식스", "커피", "아메리카노", "라떼", "카푸치노", "바닐라라떼",
    "카페모카", "에스프레소", "녹차", "홍차", "우유", "초코우유", "딸기우유", "바나나우유", "요구르트", "식혜",
    "수정과", "오렌지주스", "포도주스", "토마토주스", "레모네이드", "에이드", "스무디", "밀크셰이크", "탄산수", "이온음료",
  ],
  "디저트": [
    "케이크", "마카롱", "티라미수", "푸딩", "젤리", "아이스크림", "빙수", "팥빙수", "와플", "크로플",
    "도넛", "타르트", "에그타르트", "슈크림", "크루아상", "베이글", "머핀", "스콘", "쿠키", "브라우니",
    "치즈케이크", "롤케이크", "카스텔라", "약과", "호떡", "붕어빵", "국화빵", "계란빵", "델리만쥬", "찹쌀떡",
    "인절미", "송편", "경단", "약식", "양갱", "젠코", "판나코타", "몽블랑", "에클레어", "휘낭시에",
  ],
  "사자성어": [
    "일석이조", "동상이몽", "유비무환", "고진감래", "새옹지마", "괄목상대", "각골난망", "감언이설", "군계일학", "금상첨화",
    "다다익선", "대기만성", "동고동락", "명불허전", "박학다식", "백발백중", "부전자전", "사면초가", "살신성인", "선견지명",
    "설상가상", "속수무책", "송구영신", "십중팔구", "아전인수", "안하무인", "어부지리", "역지사지", "오리무중", "온고지신",
    "우왕좌왕", "유유상종", "이심전심", "일사천리", "일취월장", "자업자득", "적반하장", "전화위복", "죽마고우", "천고마비",
    "청출어람", "칠전팔기", "타산지석", "파죽지세", "학수고대", "호시탐탐", "환골탈태", "회자정리", "감개무량", "견물생심",
  ],
  "나라": [
    "대한민국", "일본", "중국", "미국", "캐나다", "멕시코", "브라질", "아르헨티나", "칠레", "페루",
    "영국", "프랑스", "독일", "이탈리아", "스페인", "포르투갈", "네덜란드", "벨기에", "스위스", "오스트리아",
    "스웨덴", "노르웨이", "핀란드", "덴마크", "폴란드", "체코", "헝가리", "그리스", "터키", "러시아",
    "인도", "태국", "베트남", "필리핀", "인도네시아", "말레이시아", "싱가포르", "호주", "뉴질랜드", "이집트",
    "몽골", "네팔", "미얀마", "캄보디아", "우크라이나", "아일랜드", "아이슬란드", "남아공", "케냐", "모로코",
  ],
  "도시": [
    "서울", "부산", "대구", "인천", "광주", "대전", "울산", "수원", "성남", "고양",
    "용인", "청주", "전주", "천안", "포항", "창원", "김해", "제주", "강릉", "춘천",
    "도쿄", "오사카", "베이징", "상하이", "홍콩", "타이베이", "방콕", "싱가포르", "하노이", "마닐라",
    "뉴욕", "로스앤젤레스", "시카고", "런던", "파리", "베를린", "로마", "마드리드", "바르셀로나", "암스테르담",
    "시드니", "멜버른", "두바이", "이스탄불", "모스크바", "카이로", "토론토", "밴쿠버", "라스베이거스", "샌프란시스코",
  ],
  "직업": [
    "의사", "간호사", "약사", "수의사", "치과의사", "교사", "교수", "변호사", "판사", "검사",
    "경찰관", "소방관", "군인", "요리사", "제빵사", "바리스타", "미용사", "디자이너", "프로그래머", "과학자",
    "우주비행사", "조종사", "승무원", "운전기사", "농부", "어부", "목수", "건축가", "회계사", "은행원",
    "기자", "아나운서", "작가", "화가", "가수", "배우", "피디", "유튜버", "운동선수", "심판",
    "선생님", "사진작가", "통역사", "번역가", "간호조무사", "물리치료사", "영양사", "제과제빵사", "정비사", "택배기사",
  ],
  "스포츠": [
    "축구", "야구", "농구", "배구", "탁구", "테니스", "배드민턴", "골프", "볼링", "당구",
    "수영", "다이빙", "육상", "마라톤", "체조", "역도", "레슬링", "유도", "태권도", "복싱",
    "펜싱", "양궁", "사격", "승마", "스키", "스노보드", "스케이트", "피겨스케이팅", "아이스하키", "컬링",
    "럭비", "핸드볼", "하키", "클라이밍", "서핑", "카누", "조정", "사이클", "스쿼시", "크리켓",
  ],
  "악기": [
    "피아노", "기타", "바이올린", "첼로", "비올라", "콘트라베이스", "하프", "플루트", "클라리넷", "오보에",
    "색소폰", "트럼펫", "트롬본", "호른", "튜바", "드럼", "실로폰", "마림바", "심벌즈", "탬버린",
    "트라이앵글", "캐스터네츠", "하모니카", "아코디언", "리코더", "오카리나", "우쿨렐레", "만돌린", "밴조", "신디사이저",
    "가야금", "거문고", "해금", "아쟁", "대금", "단소", "피리", "장구", "북", "꽹과리",
  ],
  "꽃": [
    "장미", "튤립", "해바라기", "국화", "백합", "카네이션", "안개꽃", "수국", "라벤더", "프리지아",
    "벚꽃", "매화", "목련", "진달래", "개나리", "철쭉", "동백", "수선화", "민들레", "제비꽃",
    "코스모스", "봉선화", "채송화", "나팔꽃", "무궁화", "연꽃", "수련", "붓꽃", "라일락", "동백꽃",
    "히아신스", "아네모네", "다알리아", "글라디올러스", "거베라", "데이지", "팬지", "메리골드", "카라", "안스리움",
  ],
  "곤충": [
    "나비", "잠자리", "매미", "메뚜기", "여치", "귀뚜라미", "사마귀", "무당벌레", "풍뎅이", "장수풍뎅이",
    "사슴벌레", "하늘소", "개미", "벌", "말벌", "꿀벌", "파리", "모기", "바퀴벌레", "진딧물",
    "반딧불이", "거미", "지네", "노래기", "달팽이", "지렁이", "송충이", "애벌레", "번데기", "물방개",
    "소금쟁이", "물장군", "방아깨비", "베짱이", "쇠똥구리", "딱정벌레", "바구미", "노린재", "매미충", "실잠자리",
  ],
  "공룡": [
    "티라노사우루스", "트리케라톱스", "브라키오사우루스", "스테고사우루스", "벨로시랩터", "안킬로사우루스", "파라사우롤로푸스", "이구아노돈", "알로사우루스", "디플로도쿠스",
    "프테라노돈", "스피노사우루스", "브론토사우루스", "케라토사우루스", "오비랩터", "갈리미무스", "데이노니쿠스", "마이아사우라", "카르노타우루스", "기가노토사우루스",
    "아파토사우루스", "플레시오사우루스", "모사사우루스", "람베오사우루스", "코엘로피시스", "컴프소그나투스", "테리지노사우루스", "파키케팔로사우루스", "네오벨라토르", "울트라사우루스",
  ],
  "교통수단": [
    "자동차", "버스", "지하철", "기차", "고속철도", "택시", "트럭", "오토바이", "자전거", "킥보드",
    "비행기", "헬리콥터", "배", "여객선", "요트", "잠수함", "보트", "카누", "케이블카", "모노레일",
    "트램", "전동차", "구급차", "소방차", "경찰차", "레미콘", "포클레인", "불도저", "지게차", "트랙터",
    "인력거", "마차", "썰매", "열기구", "패러글라이더", "제트스키", "스노모빌", "세그웨이", "전동휠", "리무진",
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
