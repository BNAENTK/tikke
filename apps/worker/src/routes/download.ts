const DOWNLOAD_URL = "https://github.com/BNAENTK/tikke-download/releases/latest/download/Tikke-Setup.exe";

export async function handleDownload(): Promise<Response> {
  return Response.redirect(DOWNLOAD_URL, 302);
}
