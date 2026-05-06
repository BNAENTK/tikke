const GITHUB_REPO = "BNAENTK/tikke";
const DIRECT_DOWNLOAD = `https://github.com/${GITHUB_REPO}/releases/latest/download/Tikke-Setup.exe`;

export async function handleDownload(): Promise<Response> {
  return Response.redirect(DIRECT_DOWNLOAD, 302);
}
