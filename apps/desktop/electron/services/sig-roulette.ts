// 시그니처 룰렛 — 등록한 시그 배너(이미지)와 음원 파일 관리.
// 파일은 userData/sig-roulette 에 복사해 두고, 목록은 settings JSON(sigRouletteItems)에 둔다.
// 오버레이는 overlay-server 의 /sig-roulette/config 와 /media/sig-roulette/<file> 로 읽는다.
import { app } from "electron";
import { existsSync, mkdirSync, copyFileSync, unlinkSync, statSync } from "fs";
import { join, extname, basename } from "path";
import { randomUUID } from "crypto";
import { getSetting, setSetting } from "./settings";

export interface SigRouletteItem {
  id: string;
  name: string;
  image: string;   // userData/sig-roulette 안 파일명
  audio: string;   // 〃 (없으면 "")
  weight: number;
}

export const SIG_IMAGE_EXT = ["png", "jpg", "jpeg", "webp", "gif"];
export const SIG_AUDIO_EXT = ["mp3", "wav", "ogg", "m4a"];
const MAX_IMAGE = 20 * 1024 * 1024;
const MAX_AUDIO = 50 * 1024 * 1024;

export function sigRouletteDir(): string {
  const dir = join(app.getPath("userData"), "sig-roulette");
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  return dir;
}

export function readSigItems(): SigRouletteItem[] {
  try {
    const list = JSON.parse(String(getSetting("sigRouletteItems") || "[]")) as unknown;
    if (!Array.isArray(list)) return [];
    return (list as Partial<SigRouletteItem>[])
      .filter((it) => it && typeof it.id === "string")
      .map((it) => ({
        id: String(it.id), name: String(it.name ?? ""), image: String(it.image ?? ""),
        audio: String(it.audio ?? ""), weight: Number(it.weight) > 0 ? Number(it.weight) : 1,
      }));
  } catch { return []; }
}

function save(items: SigRouletteItem[]): void {
  setSetting("sigRouletteItems", JSON.stringify(items));
}

function removeFile(file: string): void {
  if (!file) return;
  try { unlinkSync(join(sigRouletteDir(), file)); } catch { /* 이미 없음 */ }
}

/** 원본을 복사해 넣고 저장된 파일명을 돌려준다. 너무 크면 null */
function importFile(src: string, maxBytes: number): string | null {
  if (statSync(src).size > maxBytes) return null;
  const file = `${randomUUID()}${extname(src).toLowerCase()}`;
  copyFileSync(src, join(sigRouletteDir(), file));
  return file;
}

/** 배너 이미지 여러 장 → 시그 항목 여러 개. 이름은 파일명에서 딴다 */
export function addSigBanners(paths: string[]): { items: SigRouletteItem[]; skipped: string[] } {
  const added: SigRouletteItem[] = [];
  const skipped: string[] = [];
  for (const src of paths) {
    const file = importFile(src, MAX_IMAGE);
    if (!file) { skipped.push(basename(src)); continue; }
    added.push({ id: randomUUID(), name: basename(src, extname(src)).slice(0, 40), image: file, audio: "", weight: 1 });
  }
  const items = [...readSigItems(), ...added];
  if (added.length) save(items);
  return { items, skipped };
}

/** 항목의 배너 또는 음원을 새 파일로 교체 */
export function setSigFile(id: string, kind: "image" | "audio", src: string): { items: SigRouletteItem[]; error?: string } {
  const items = readSigItems();
  const target = items.find((it) => it.id === id);
  if (!target) return { items, error: "항목을 찾을 수 없습니다." };
  const file = importFile(src, kind === "image" ? MAX_IMAGE : MAX_AUDIO);
  if (!file) return { items, error: kind === "image" ? "20MB 이하 이미지만 등록할 수 있습니다." : "50MB 이하 음원만 등록할 수 있습니다." };
  removeFile(target[kind]);
  target[kind] = file;
  save(items);
  return { items };
}

export function updateSigItem(id: string, patch: { name?: unknown; weight?: unknown; clearAudio?: unknown }): SigRouletteItem[] {
  const items = readSigItems().map((it) => {
    if (it.id !== id) return it;
    const next = { ...it };
    if (typeof patch.name === "string") next.name = patch.name.slice(0, 40);
    if (Number(patch.weight) > 0) next.weight = Math.min(1000, Number(patch.weight));
    if (patch.clearAudio === true) { removeFile(next.audio); next.audio = ""; }
    return next;
  });
  save(items);
  return items;
}

export function deleteSigItem(id: string): SigRouletteItem[] {
  const items = readSigItems();
  const target = items.find((it) => it.id === id);
  if (target) { removeFile(target.image); removeFile(target.audio); }
  const next = items.filter((it) => it.id !== id);
  save(next);
  return next;
}
