// HU-6: `kj report-issue --attach`. gh uploads a file only for who can write to the repo and
// refuses the whole issue for anyone else, so both kinds of reporter have their own path.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import os from "node:os";
import { join } from "node:path";
import { reportIssueCommand } from "../../src/commands/report-issue.js";

const ISSUE = "https://github.com/manufosela/karajan-code/issues/99";
const fetchFn = vi.fn();
const runCmd = vi.fn();
let dir;
let shot;
let clip;

const PNG = "\x89PNG\r\n\x1A\n\0\0\0\rIHDR";
const MP4 = "\0\0\0\x20ftypisom\0\0\x02\0\0\0\0\x2Dhdlr\0\0\0\0\0\0\0\0vide";
const mov = (atom) => `\0\0\0\x14${atom}\0\0\0\x2Dhdlr\0\0\0\0mhlrvide`;
/** A webm or matroska header with its DocType, and one track with its codec: each string carries its length. */
const sized = (text) => String.fromCharCode(0x80 + text.length) + text;
const ebml = (docType, codec) => `\x1A\x45\xDF\xA3\x9F\x42\x86\x81\x01\x42\x82${sized(docType)}\x86${sized(codec)}`;
const file = (name, bytes = PNG) => {
  const path = join(dir, name);
  writeFileSync(path, bytes, "latin1");
  return path;
};
const gh = (permission, created) => runCmd.mockImplementation(async (_bin, [noun]) =>
  noun === "repo" ? { exitCode: 0, stdout: `${permission}\n`, stderr: "" } : created);
const created = () => runCmd.mock.calls.map(([, args]) => args).filter(([noun]) => noun === "issue");
const run = async (flags) => {
  const res = await reportIssueCommand({ flags: { title: "Tour is covered", ...flags }, deps: { fetchFn, runCmd } });
  return { res, out: console.log.mock.calls.flat().join("\n") };
};

beforeEach(() => {
  vi.resetAllMocks();
  fetchFn.mockResolvedValue({ ok: true, json: async () => [] });
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
  dir = mkdtempSync(join(os.tmpdir(), "kj-attach-"));
  vi.stubEnv("KJ_PRIVACY_CONFIG", join(dir, "privacy.yml"));
  shot = file("tour.png");
  clip = file("tour.mp4", MP4);
  process.exitCode = 0;
});
afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  process.exitCode = undefined;
  rmSync(dir, { recursive: true, force: true });
});

describe("before publishing", () => {
  it("the preview lists every file and publishes none", async () => {
    const { res, out } = await run({ attach: [shot, clip] });
    expect(res).toMatchObject({ published: false, attachments: [shot, clip] });
    expect(out).toContain(`  ${shot}\n  ${clip}`);
    expect(res.body).not.toContain("tour.png");
    expect(runCmd).not.toHaveBeenCalled();
  });

  it.each([{}, { json: true }, { publish: true }, { publish: true, json: true }])(
    "%j: stderr says that kj cannot see the files and keeps their metadata, before gh runs", async (flags) => {
      gh("WRITE", { exitCode: 0, stdout: `${ISSUE}\n`, stderr: "" });
      const { res, out } = await run({ ...flags, attach: [shot] });
      expect(console.error).toHaveBeenCalledExactlyOnceWith(expect.stringMatching(/cannot see .* metadata, .*location and author.* is not removed/));
      if (flags.json) expect(JSON.parse(out)).toEqual(res);
      const [warned] = console.error.mock.invocationCallOrder;
      for (const ran of runCmd.mock.invocationCallOrder) expect(warned).toBeLessThan(ran);
      expect(runCmd).toHaveBeenCalledTimes(flags.publish ? 2 : 0);
    });

  it("with no files there is nothing to warn about", async () => {
    await run({});
    expect(console.error).not.toHaveBeenCalled();
  });

  it.each(["missing.png", "."])("%s is not a file: nothing leaves the machine", async (name) => {
    const path = join(dir, name);
    await expect(run({ publish: true, attach: [shot, path] })).rejects.toThrow(`--attach: ${path} is not a file`);
    expect([fetchFn.mock.calls, runCmd.mock.calls]).toEqual([[], []]);
  });

  it.each([
    ["png", "a header chunk", PNG], ["PNG", "a header chunk", PNG], ["webp", "every mark", "RIFF\x24\0\0\0WEBPVP8 "],
    ["jpg", "a JFIF header", "\xFF\xD8\xFF\xE0\0\x10JFIF\0\x01\x01\0\0\x01"],
    ["jpeg", "a color profile first", "\xFF\xD8\xFF\xE2\x0C\x58ICC_PROFILE\0\x01\x01"],
    ["jpg", "a long comment first", `\xFF\xD8\xFF\xFE\x0A\x20${"a".repeat(0x0A1E)}\xFF\xC0\0\x11\x08`],
    ["gif", "the 89a mark", "GIF89a\x01\0\x01\0\x80\0\0\0\0\0"], ["gif", "the 87a mark", "GIF87a\x01\0\x01\0\x80\0\0\0\0\0"],
    ["gif", "no zero byte, as ffmpeg writes it", "GIF89a\x80\x02\xE0\x01\xF7\x1F\x31\xFF\xFF\xFF"],
    ["gif", "a long color table", `GIF89a@@@@\xF7\x1F\x31${"\xFF".repeat(768)},\0\0\0\0@@@@\0\x3B`],
    ["mp4", "a video track", MP4],
    ...["ftypqt  ", "wide", "mdat", "moov", "free", "skip"].map((atom) => ["mov", `${atom} first`, mov(atom)]),
    ...["V_VP8", "V_VP9", "V_AV1"].map((codec) => ["webm", codec, ebml("webm", codec)]),
  ])("takes a .%s with %s", async (ext, _detail, bytes) => {
    const path = file(`media.${ext}`, bytes);
    expect((await run({ attach: [path] })).res.attachments).toEqual([path]);
  });

  it.each([
    ["png", "a text", "TOKEN=1"], ["png", "an empty file", ""], ["png", "only the png prefix", "\x89PNG"],
    ["png", "a png with no header chunk", "\x89PNG\r\n\x1A\nTOKEN=12"], ["jpg", "a cut jpeg", "\xFF\xD8\xFF\xE0\0\x10JFIF"],
    ["gif", "a text with the gif mark", "GIF89a\nTOKEN=abcdefgh"], ["gif", "a text with half the gif mark", "GIF8 is not a gif"],
    ["webp", "a text with the webp mark", "TOKEN=1 WEBP and more"], ["webp", "a text with every webp mark", "RIFF1234WEBPVP8 TOKEN=1"],
    ["mp4", "a text with the mp4 mark", "leftftyp=notes and more"], ["mp4", "a png", PNG], ["png", "an mp4", MP4],
    ["mp4", "an audio", "\0\0\0\x1CftypM4A \0\0\x02\0hdlr\0\0\0\0\0\0\0\0soun"],
    ["mp4", "an audio titled like a video track", "\0\0\0\x1CftypM4A \0\0\x02\0\0\0\0\x20data\0\0\0\x01\0\0\0\0hdlr12345678vide"],
    ["mp4", "a heic", "\0\0\0\x24ftypheic\0\0\0\0hdlr\0\0\0\0\0\0\0\0pict"],
    ["webm", "an audio", ebml("webm", "A_OPUS")], ["webm", "an audio titled like a codec", `${ebml("webm", "A_OPUS")}\x7B\xA9\x85V_VP8`],
    ["webm", "a matroska video", ebml("matroska", "V_VP9")],
    ["svg", "an svg, which is text", "<svg xmlns='x'>\0</svg>"], ["mkv", "a video GitHub does not take", ebml("webm", "V_VP9")], ["", "a png with no extension", PNG],
  ])(
    "refuses a .%s that is %s, also behind a link: nothing leaves the machine", async (ext, _kind, bytes) => {
      const path = file(`env.${ext}`, bytes);
      const link = join(dir, `link.${ext}`);
      symlinkSync(path, link);
      for (const attach of [path, link]) {
        await expect(run({ publish: true, attach: [attach] })).rejects.toThrow(`--attach: ${attach} is not an image or video`);
      }
      expect([fetchFn.mock.calls, runCmd.mock.calls]).toEqual([[], []]);
    });

  it.each([
    ["denylist", "Acme Secret Project.png"],
    ["github-token", `${["gh", "p_", "a1B2".repeat(9)].join("")}.png`],
    ["personal-data", "jdoe screen.png"],
  ])("a file name with %s is refused, masked", async (type, name) => {
    writeFileSync(process.env.KJ_PRIVACY_CONFIG, "personal: [Acme Secret Project]\n");
    vi.spyOn(os, "userInfo").mockReturnValue({ username: "jdoe" });
    const { res, out } = await run({ publish: true, attach: [shot, file(name)] });
    expect(res.published).toBe(false);
    expect(res.blocked).toContainEqual(expect.objectContaining({ type, where: "attachment 2" }));
    expect(out).toMatch(/rename that file/);
    expect(out).not.toContain(name);
    expect([fetchFn.mock.calls, runCmd.mock.calls, process.exitCode]).toEqual([[], [], 1]);
  });

  it("a private folder does not block: only the file name reaches GitHub", async () => {
    vi.spyOn(os, "userInfo").mockReturnValue({ username: dir.split("/").at(-1) });
    expect((await run({ attach: [shot] })).res.blocked).toBeUndefined();
  });
});

describe("--publish", () => {
  it.each(["ADMIN", "MAINTAIN", "WRITE"])("%s: gh uploads every file", async (permission) => {
    gh(permission, { exitCode: 0, stdout: `${ISSUE}\n`, stderr: "" });
    const { res } = await run({ publish: true, attach: [shot, clip] });
    expect(created()).toHaveLength(1);
    expect(created()[0].slice(-4)).toEqual(["--attach", shot, "--attach", clip]);
    expect(res).toMatchObject({ published: true, url: ISSUE, pendingAttachments: [] });
    expect(process.exitCode).toBe(0);
  });

  it.each(["READ", "TRIAGE", ""])("%j: the text issue is created and the files to drag in are named", async (permission) => {
    gh(permission, { exitCode: 0, stdout: `${ISSUE}\n`, stderr: "" });
    const { res, out } = await run({ publish: true, attach: [shot, clip] });
    expect(created()).toHaveLength(1);
    expect(created()[0]).not.toContain("--attach");
    expect(res).toMatchObject({ published: true, url: ISSUE, pendingAttachments: [shot, clip] });
    expect(out).toMatch(/write access/);
    expect(out).toContain(`  ${shot}\n  ${clip}`);
    expect(process.exitCode).toBe(0);
  });

  it("a permission gh cannot read stops the publishing", async () => {
    runCmd.mockResolvedValue({ exitCode: 1, stdout: "", stderr: "not logged in" });
    const { res, out } = await run({ publish: true, attach: [shot] });
    expect(created()).toEqual([]);
    expect(res).toMatchObject({ published: false, error: "not logged in" });
    expect(out).toContain(`  ${shot}`);
    expect(process.exitCode).toBe(1);
  });

  it("an issue created with a failed upload is published, so nobody files it twice", async () => {
    gh("WRITE", { exitCode: 1, stdout: `${ISSUE}\n`, stderr: `could not upload ${clip}: rate limited` });
    const { res, out } = await run({ publish: true, attach: [shot, clip] });
    expect(res).toMatchObject({ published: true, url: ISSUE, attachError: `could not upload ${clip}: rate limited` });
    expect(out).toContain(ISSUE);
    expect(out).toContain("rate limited");
    expect(out).not.toMatch(/issues\/new/);
    expect(process.exitCode).toBe(1);
  });

  it("a gh without --attach is told apart by the version it needs", async () => {
    gh("WRITE", { exitCode: 1, stdout: "", stderr: "unknown flag: --attach\n\nUsage: gh issue create" });
    const { res } = await run({ publish: true, attach: [shot] });
    expect(res).toMatchObject({ published: false, error: "attaching files needs gh 2.99.0 or later" });
  });

  it("with no files gh is not asked for the permission", async () => {
    gh("READ", { exitCode: 0, stdout: `${ISSUE}\n`, stderr: "" });
    const { res } = await run({ publish: true });
    expect(runCmd).toHaveBeenCalledTimes(1);
    expect(res).toMatchObject({ published: true, pendingAttachments: [] });
  });
});
