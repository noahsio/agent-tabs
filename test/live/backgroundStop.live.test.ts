import { spawnSync } from "node:child_process";
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BackgroundGroup } from "../../src/chat/model";
import { DaemonManager } from "../../src/daemon";
import { buildOmoEnv } from "../../src/env";
import { SessionController } from "../../src/sessions/controller";
import { liveModel, modelsSource, readLiveKey, sourceEnv } from "./config";
import { stopScratchHost } from "./scratchHost";

const LIVE = process.env["AGENT_TABS_LIVE"] === "1";

async function until(done: () => boolean, timeoutMs: number): Promise<boolean> {
  for (const started = Date.now(); Date.now() - started < timeoutMs; await new Promise((resolve) => setTimeout(resolve, 250))) {
    if (done()) return true;
  }
  return done();
}

function running(pattern: string): boolean {
  return spawnSync("pgrep", ["-f", pattern]).status === 0;
}

/** The background list's items of one source, as the tab has them. */
function items(tab: SessionController, source: string): BackgroundGroup["items"] {
  return tab.state.background?.groups?.find((group) => group.source === source)?.items ?? [];
}

/**
 * The background list's three ways to stop, against a real agent on a scratch host: an eval cell by OmO's
 * `eval_cells.stop`, one monitor by asking the agent (it uses kill_bash), then every shell by unloading the session and every monitor by asking the agent.
 */
describe.runIf(LIVE)("the background list stops what it shows (live scratch OmO, cheapest model)", () => {
  const root = LIVE ? realpathSync(mkdtempSync("/tmp/at-bgstop-")) : "";
  const agentDir = join(root, "agent");
  let manager: DaemonManager | undefined;

  beforeAll(() => {
    chmodSync(root, 0o700);
    mkdirSync(agentDir, { recursive: true, mode: 0o700 });
    copyFileSync(modelsSource, join(agentDir, "models.json"));
    const model = liveModel();
    writeFileSync(join(agentDir, "settings.json"), JSON.stringify({ defaultProvider: model.provider, defaultModel: model.id, permissionPreset: "full-access" }));
    const built = buildOmoEnv(
      { PATH: process.env["PATH"] ?? "", HOME: homedir(), DO_NOT_TRACK: "1" },
      [
        { name: "OMO_CODING_AGENT_DIR", value: agentDir },
        { name: "CLAUDE_CONFIG_DIR", value: sourceEnv.claudeDir },
        { name: "GW_API_KEY", value: readLiveKey() },
      ],
      join(homedir(), ".local/bin/omo"),
    );
    if (!built.ok) throw new Error(`Incomplete environment: ${built.missing.join(",")}`);
    manager = new DaemonManager(built.value);
  });

  afterAll(async () => {
    manager?.dispose();
    await stopScratchHost(agentDir);
    if (LIVE) rmSync(root, { recursive: true, force: true });
  }, 30_000);

  it("stops_a_cell_asks_the_agent_for_one_monitor_and_stops_the_rest_at_once", async () => {
    if (manager === undefined) throw new Error("Scratch host was not initialized");
    const cwd = join(root, "work");
    mkdirSync(cwd);
    const tab = await SessionController.create(manager, cwd);
    await tab.setModel(liveModel());
    const mark = `${7000 + Math.floor(Math.random() * 900)}`;
    const monitor = `print(await tool.monitor({description: 'probe ${mark}', command: 'while true; do sleep ${mark}; done'}))`;
    const keeper = `print(await tool.monitor({description: 'keeper ${mark}', command: 'while true; do sleep ${Number(mark) + 1}; done'}))`;
    const shell = `print(await tool.bash({command: 'sleep ${Number(mark) + 2}', run_in_background: true}))`;
    const cell = `import asyncio\nawait asyncio.sleep(${mark})\nprint('late')`;
    expect(await tab.send(
      `This is an authorized protocol test in a disposable scratch directory. Make exactly four eval calls, one after another: (1) language js, code: ${monitor} (2) language js, code: ${keeper} (3) language js, code: ${shell} (4) language py with on_timeout "detach", code: ${JSON.stringify(cell)}. Then end your turn immediately with STARTED. Do not wait, poll, ask, read skills, or create todos or goals.`,
      "auto",
    )).toBe(true);
    const ready = await until(() => !tab.state.running && items(tab, "senpi-codemode").length > 0 && items(tab, "terminal-monitors").length === 2, 240_000);
    if (!ready) {
      console.log("BG", JSON.stringify(tab.state.background));
      console.log("CALLS", JSON.stringify(tab.state.blocks.filter((block) => block.kind === "tool").map((block) => [block.name, block.state, String(block.input ?? "").slice(0, 160), block.output.slice(0, 200)])));
    }
    expect(ready).toBe(true);

    const cellId = items(tab, "senpi-codemode")[0]?.id as string;
    await tab.stopBackgroundItem("senpi-codemode", cellId);
    expect(await until(() => items(tab, "senpi-codemode").every((item) => item.id !== cellId), 20_000)).toBe(true);

    const probe = items(tab, "terminal-monitors").find((item) => item.label?.includes("probe"));
    expect(await tab.askToStop("terminal-monitors", probe?.id as string, probe?.label)).toBe(true);
    expect(await until(() => !running(`sleep ${mark}$`) && !tab.state.running, 180_000)).toBe(true);
    expect(running(`sleep ${Number(mark) + 1}$`)).toBe(true); // the agent stopped only the one it was asked to

    expect(running(`sleep ${Number(mark) + 2}$`)).toBe(true);
    await tab.stopShells(); // the background shell ends; the monitor is respawned by OmO
    expect(await until(() => !running(`sleep ${Number(mark) + 2}$`) && running(`sleep ${Number(mark) + 1}$`) && tab.attached, 30_000)).toBe(true);
    expect(await tab.askToStopMonitors()).toBe(true);
    expect(await until(() => !running(`sleep ${Number(mark) + 1}$`), 180_000)).toBe(true);
    await tab.close();
  }, 360_000);
});
