/**
 * HU-6: the images and videos `kj report-issue --attach` puts in the issue, uploaded by gh.
 * GitHub takes an upload only from who can write to the repo; for anyone else gh creates no
 * issue at all, so kj reads that permission first.
 */
import { readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import { REPO } from "./issue-report.js";

const CAN_UPLOAD = new Set(["ADMIN", "MAINTAIN", "WRITE"]);

const JPEG = /^\xFF\xD8\xFF/;
/** An audio, or a heic, opens like a video. Only a video has this header of a video track, binary so no title matches. */
const MOV = /^[^]{4}(?:ftyp|wide|mdat|moov|free|skip)[^]*?\0\0[^]{2}hdlr\0{4}(?:\0{4}|mhlr)vide/;
/** The extensions gh uploads and what each file holds. gh takes svg too, but it is text. A mkv is a webm but for its DocType. */
const MEDIA = new Map([
  [".png", /^\x89PNG\r\n[^]{6}IHDR/], [".jpg", JPEG], [".jpeg", JPEG], [".gif", /^GIF8[79]a/], [".webp", /^RIFF[^]{4}WEBP/],
  [".mp4", MOV], [".mov", MOV], [".webm", /^[^]\x45\xDF\xA3[^]*?\x42\x82\x84webm[^]*?\x86\x85V_(?:VP8|VP9|AV1)/],
]);

function isMedia(path) {
  const format = MEDIA.get(extname(path).toLowerCase());
  if (!format) return false;
  const bytes = readFileSync(path);
  // Shorter than any image, or a text that opens with the same letters: only binary has a byte under 9 (tab), at any point.
  return bytes.length >= 16 && bytes.some((byte) => byte < 9) && format.test(bytes.toString("latin1"));
}

/** Judged by content, links followed: a key or a log named .png would be published unscanned. */
export function checkAttachments(paths) {
  for (const path of paths) {
    if (!statSync(path, { throwIfNoEntry: false })?.isFile()) throw new Error(`--attach: ${path} is not a file`);
    if (!isMedia(path)) throw new Error(`--attach: ${path} is not an image or video by its extension and content (${[...MEDIA.keys()].join(", ")})`);
  }
}

function ghError({ exitCode, stderr = "" }) {
  if (stderr.includes("unknown flag: --attach")) return new Error("attaching files needs gh 2.99.0 or later");
  return new Error(stderr.trim() || `gh exited ${exitCode}`);
}

async function canUpload(runCmd) {
  const gh = await runCmd("gh", ["repo", "view", REPO, "--json", "viewerPermission", "--jq", ".viewerPermission"]);
  if (gh.exitCode !== 0) throw ghError(gh);
  return CAN_UPLOAD.has(gh.stdout.trim());
}

/** `pendingAttachments` are the files the reporter has to drag into the issue. */
export async function createIssue({ title, body, files, runCmd }) {
  const upload = files.length > 0 && await canUpload(runCmd);
  const attach = upload ? files.flatMap((file) => ["--attach", file]) : [];
  const gh = await runCmd("gh", ["issue", "create", "--repo", REPO, "--title", title, "--body", body, ...attach]);
  const issue = { url: gh.stdout?.trim().split("\n").pop(), pendingAttachments: upload ? [] : files };
  if (gh.exitCode === 0) return issue;
  // gh creates the issue even when an upload fails: called unpublished, it would be filed twice.
  if (upload && issue.url?.startsWith(`https://github.com/${REPO}/issues/`)) return { ...issue, attachError: ghError(gh).message };
  throw ghError(gh);
}
