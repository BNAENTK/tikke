// 설치 파일 단축 주소 — 제품마다 저장소가 다르다.
// 같은 저장소를 쓰면 latest.yml 이 하나라 자동 업데이트가 서로 엉킨다.
const URLS: Record<string, string> = {
  tikke: "https://github.com/BNAENTK/tikke-download/releases/latest/download/Tikke-Setup.exe",
  yukke: "https://github.com/BNAENTK/yukke-download/releases/latest/download/Yukke-Setup.exe",
};

export async function handleDownload(product = "tikke"): Promise<Response> {
  return Response.redirect(URLS[product] ?? URLS.tikke, 302);
}
