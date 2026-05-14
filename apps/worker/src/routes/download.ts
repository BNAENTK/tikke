const RELEASES_PAGE = "https://github.com/BNAENTK/tikke-download/releases/latest";

export async function handleDownload(): Promise<Response> {
  return Response.redirect(RELEASES_PAGE, 302);
}
