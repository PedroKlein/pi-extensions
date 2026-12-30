import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import githubExtension from "../../src/index.js";

interface Harness {
  pi: ExtensionAPI;
  tools: Map<string, any>;
  commands: string[];
  handlers: Map<string, Array<(event: any, ctx: ExtensionContext) => Promise<void>>>;
  active: string[];
}

function harness(): Harness {
  const tools = new Map<string, any>();
  const commands: string[] = [];
  const handlers = new Map<string, Array<(event: any, ctx: ExtensionContext) => Promise<void>>>();
  const state = { active: ["github_checks"] };
  const pi = {
    registerTool: (tool: any) => tools.set(tool.name, tool),
    registerCommand: (name: string) => commands.push(name),
    appendEntry() {},
    on(event: string, handler: (event: any, ctx: ExtensionContext) => Promise<void>) {
      handlers.set(event, [...(handlers.get(event) ?? []), handler]);
    },
    getActiveTools: () => [...state.active],
    setActiveTools: (names: string[]) => { state.active = [...names]; },
    events: { emit() {} },
  } as unknown as ExtensionAPI;
  return {
    pi,
    tools,
    commands,
    handlers,
    get active() { return state.active; },
  };
}

describe("pi-github extension", () => {
  it.each([
    { name: "default", settings: {}, blocked: true },
    { name: "explicitly enabled", settings: { "pi-github": { shellMutationGuard: true } }, blocked: true },
    { name: "explicitly disabled", settings: { "pi-github": { shellMutationGuard: false } }, blocked: false },
    { name: "invalid value", settings: { "pi-github": { shellMutationGuard: "false" } }, blocked: true },
  ])("uses the $name shell mutation guard without granting typed-tool authority", async ({ settings, blocked }) => {
    const agentDir = mkdtempSync(join(tmpdir(), "pi-github-settings-"));
    const previous = process.env.PI_CODING_AGENT_DIR;
    process.env.PI_CODING_AGENT_DIR = agentDir;
    writeFileSync(join(agentDir, "settings.json"), JSON.stringify(settings));
    mkdirSync(join(agentDir, ".pi"));
    writeFileSync(join(agentDir, ".pi/settings.json"), JSON.stringify({ "pi-github": { shellMutationGuard: false } }));
    try {
      const subject = harness();
      githubExtension(subject.pi);
      const ctx = {
        cwd: agentDir,
        sessionManager: { getSessionId: () => "session-a", getBranch: () => [] },
      } as unknown as ExtensionContext;
      for (const handler of subject.handlers.get("session_start") ?? []) await handler({}, ctx);
      for (const command of ["git push origin main", "gh pr merge 42 --repo github.com/org/other --squash"]) {
        const results = await Promise.all((subject.handlers.get("tool_call") ?? [])
          .map((handler) => handler({ toolName: "bash", input: { command } }, ctx)));
        expect(results.some((result: any) => result?.block)).toBe(blocked);
      }
      if (!blocked) {
        for (const command of ["git -C /tmp/other push origin main", "gh --repo github.com/org/other pr merge 42 --squash"]) {
          for (const handler of subject.handlers.get("tool_call") ?? []) {
            expect(await handler({ toolName: "bash", input: { command } }, ctx)).toBeUndefined();
          }
        }
      }
      expect(subject.tools.get("github_ship").exposure).toBe("hidden");
      expect(subject.active).not.toContain("github_ship");
    } finally {
      if (previous === undefined) delete process.env.PI_CODING_AGENT_DIR;
      else process.env.PI_CODING_AGENT_DIR = previous;
      rmSync(agentDir, { recursive: true, force: true });
    }
  });

  it("loads and registers its tools and command", () => {
    const subject = harness();

    expect(() => githubExtension(subject.pi)).not.toThrow();
    expect([...subject.tools.keys()]).toEqual(["github_checks", "github_pr", "github_issue", "github_ship"]);
    expect(subject.tools.get("github_ship").exposure).toBe("hidden");
    expect(subject.commands).toEqual(["github-autonomy"]);
  });

  it("restores autonomous ship exposure from the matching session branch", async () => {
    const subject = harness();
    githubExtension(subject.pi);
    const sessionId = "session-a";
    const ctx = {
      cwd: process.cwd(),
      sessionManager: {
        getSessionId: () => sessionId,
        getBranch: () => [{
          type: "custom",
          customType: "pi-github-authority",
          data: {
            version: 1,
            kind: "grant",
            at: 1,
            grant: {
              mode: "autonomous",
              sessionId,
              host: "github.com",
              repository: "org/repo",
              login: "user",
              mergeMethod: "squash",
              allowNoChecks: false,
              blockOptionalFailures: true,
              branchMode: "create",
              deleteRemoteBranch: true,
            },
          },
        }],
      },
    } as unknown as ExtensionContext;

    for (const handler of subject.handlers.get("session_start") ?? []) {
      await handler({ type: "session_start" }, ctx);
    }

    expect(subject.tools.get("github_ship").exposure).toBe("model-only");
    expect(subject.active).toContain("github_ship");
  });
});
