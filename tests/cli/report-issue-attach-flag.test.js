// HU-6: kj report-issue takes --attach more than once and hands every file to the command.
import { Command } from "commander";
import { expect, it, vi } from "vitest";

vi.mock("../../src/commands/report-issue.js", () => ({ reportIssueCommand: vi.fn() }));

const { registerMeta } = await import("../../src/cli/register-meta.js");
const { reportIssueCommand } = await import("../../src/commands/report-issue.js");

it.each([
  [["--attach", "a.png", "--attach", "b,c.mp4"], ["a.png", "b,c.mp4"]],
  [[], []],
])("%j → %j", async (args, attach) => {
  const program = new Command().exitOverride();
  registerMeta(program, { pkgVersion: "0.0.0-test" });
  await program.parseAsync(["node", "kj", "report-issue", "--title", "t", ...args]);
  expect(reportIssueCommand).toHaveBeenLastCalledWith(expect.objectContaining({ flags: expect.objectContaining({ attach }) }));
});
