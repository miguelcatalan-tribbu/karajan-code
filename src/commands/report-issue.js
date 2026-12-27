/**
 * `kj report-issue` (AB-F 2/2, KJC-TSK-0655) — the brain files kj
 * frictions to the public repo. Default output is a sanitized preview
 * plus a prefilled new-issue URL: publishing stays a human decision.
 * A secret or a denylisted value stops both (HU-5205): no issue, no URL.
 * `--publish` uses the gh CLI; the playbook orders the brain to confirm
 * with its user before passing it.
 */
import os from "node:os";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { basename, resolve } from "node:path";
import { runCommand } from "../utils/process.js";
import { checkAttachments, createIssue } from "../environment/issue-attach.js";
import { composeIssue, findSimilarIssues, newIssueUrl, REPO } from "../environment/issue-report.js";
import { scanIssue } from "../environment/issue-scan.js";

function kjVersion() {
  try {
    const pkg = resolve(fileURLToPath(import.meta.url), "../../../package.json");
    return JSON.parse(readFileSync(pkg, "utf8")).version;
  } catch { return "unknown"; }
}

function refuse(blocked, flags) {
  const res = { published: false, blocked };
  const lines = blocked.map(({ type, where, masked }) => `  [${type}] ${where}: ${masked}`);
  if (flags.json) console.log(JSON.stringify(res));
  else console.log(["✗ not published: the report carries secrets or private data. Rewrite that text (or rename that file) and run it again:", ...lines].join("\n"));
  process.exitCode = 1;
  return res;
}

const listed = (files) => files.map((file) => `\n  ${file}`).join("");
const dragIn = (files) => (files.length > 0 ? `\nThe link carries no files, drag them in there:${listed(files)}` : "");

function publishedLines({ url, pendingAttachments, attachError }) {
  const lines = [`✓ issue published: ${url}`];
  if (attachError) lines.push(`✗ not every file was attached (${attachError}): open the issue and drag in what is missing`);
  if (pendingAttachments.length > 0) {
    lines.push(`⚠ no file was attached: that needs write access to ${REPO}. Edit the issue and drag them in:${listed(pendingAttachments)}`);
  }
  return lines.join("\n");
}

export async function reportIssueCommand({ logger: _logger = null, flags = {}, deps = {} }) {
  if (!flags.title || !flags.title.trim()) {
    throw new Error("kj report-issue requires --title \"<one-line summary>\"");
  }
  const { fetchFn = globalThis.fetch, runCmd = runCommand } = deps;
  const files = flags.attach ?? [];
  checkAttachments(files);

  const draft = {
    title: flags.title,
    description: flags.description || "",
    command: flags.command || "",
    error: flags.error || "",
    env: { kjVersion: kjVersion(), nodeVersion: process.version, platform: `${os.platform()}-${os.arch()}` },
  };
  const { title, body } = composeIssue(draft);
  // Before the similar-issues lookup, the URL and gh: nothing leaves the machine unscanned.
  const blocked = scanIssue({
    raw: composeIssue({ ...draft, clean: String }),
    composed: { title, body },
    fileNames: files.map((file) => basename(file)),
  });
  if (blocked.length > 0) return refuse(blocked, flags);
  const url = newIssueUrl({ title, body });

  const similar = await findSimilarIssues(title, { fetchFn });
  if (similar.length > 0 && !flags.force) {
    const res = { published: false, title, body, similar, url };
    if (flags.json) console.log(JSON.stringify(res));
    else {
      console.log(`✗ ${similar.length} similar open issue(s) — comment there instead of duplicating (or re-run with --force):`);
      for (const s of similar) console.log(`  #${s.number} ${s.title}\n     ${s.html_url}`);
    }
    process.exitCode = 1;
    return res;
  }

  // stderr: it comes before gh uploads anything and leaves --json clean.
  if (files.length > 0) console.error("⚠ kj cannot see what the attached files show, and their metadata, which can hold the location and author, is not removed: check each one before it is public.");
  if (flags.publish) {
    try {
      const issue = await createIssue({ title, body, files, runCmd });
      const res = { published: true, title, similar, ...issue };
      console.log(flags.json ? JSON.stringify(res) : publishedLines(issue));
      process.exitCode = issue.attachError ? 1 : 0;
      return res;
    } catch (err) {
      const res = { published: false, title, body, similar, url, error: err.message };
      if (flags.json) console.log(JSON.stringify(res));
      else console.log(`✗ could not publish via gh (${err.message}) — open it manually:\n${url}${dragIn(files)}`);
      process.exitCode = 1;
      return res;
    }
  }

  const res = { published: false, title, body, similar, url, attachments: files };
  if (flags.json) console.log(JSON.stringify(res));
  else {
    console.log(`--- issue preview (sanitized) ---\n# ${title}\n\n${body}\n---`);
    console.log(`Open (and edit) it here:\n${url}${dragIn(files)}`);
    console.log("Or publish directly with --publish (requires gh; confirm with your user first).");
  }
  process.exitCode = 0;
  return res;
}
