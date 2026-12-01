import { afterEach, beforeEach, expect, it, vi } from "vitest";
import install from "../../src/index.js";

const boundary = vi.hoisted(() => ({
  config: { apps: [{ name: "shell", cmd: "$SHELL", key: "ctrl+shift+t", toggle: true }] },
  processes: [] as any[],
}));

vi.mock("node:fs/promises", () => ({
  readFile: vi.fn(async () => JSON.stringify(boundary.config)),
}));
vi.mock("node-pty", () => ({
  spawn: vi.fn(() => {
    let onExit: (event: { exitCode: number }) => void = () => {};
    const process = {
      write: vi.fn(), resize: vi.fn(), onData: vi.fn(),
      onExit: (callback: typeof onExit) => { onExit = callback; },
      exit: (exitCode = 0) => onExit({ exitCode }),
      kill: vi.fn(() => onExit({ exitCode: 0 })),
    };
    boundary.processes.push(process);
    return process;
  }),
}));

beforeEach(() => {
  vi.useFakeTimers();
  boundary.processes.length = 0;
  boundary.config.apps[0].toggle = true;
});
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

async function session() {
  const events = new Map<string, any>();
  const shortcuts = new Map<string, any>();
  const commands = new Map<string, any>();
  const screens: any[] = [];
  const theme = { fg: (_: string, text: string) => text, bold: (text: string) => text };
  const ctx = { hasUI: true, cwd: "/tmp", ui: {
    notify: vi.fn(), setWidget: vi.fn(),
    custom: (factory: any, options: any) => new Promise(resolve => {
      const screen = {
        hidden: false, closed: false, component: undefined as any,
        handle: { setHidden: vi.fn((hidden: boolean) => { screen.hidden = hidden; }) },
      };
      screen.component = factory({ requestRender: vi.fn() }, theme, {}, (value: any) => {
        screen.closed = true;
        resolve(value);
      });
      options.onHandle?.(screen.handle);
      screens.push(screen);
    }),
  } };
  install({
    on: (name: string, handler: any) => events.set(name, handler),
    registerShortcut: (key: string, shortcut: any) => shortcuts.set(key, shortcut),
    registerCommand: (name: string, command: any) => commands.set(name, command),
    registerMessageRenderer: vi.fn(),
  } as any);
  await events.get("session_start")({}, ctx);
  return { ctx, screens, commands, events,
    launch: () => shortcuts.get("ctrl+shift+t").handler(ctx),
    key: "\x1b[116;6u",
  };
}

it("hides and restores the same PTY with the configured toggle shortcut", async () => {
  const s = await session();
  const launch = s.launch();
  await vi.advanceTimersByTimeAsync(0);
  expect(boundary.processes).toHaveLength(1);
  const screen = s.screens[0];
  screen.component.handleInput(s.key);
  expect(screen.hidden).toBe(true);
  expect(screen.closed).toBe(false);
  expect(boundary.processes[0].kill).not.toHaveBeenCalled();
  await s.launch();
  expect(screen.hidden).toBe(false);
  expect(s.screens).toHaveLength(1);
  expect(boundary.processes).toHaveLength(1);
  screen.component.handleInput("echo still-here\r");
  expect(boundary.processes[0].write).toHaveBeenCalledWith("echo still-here\r");
  screen.component.handleInput("\x11");
  await launch;
});

it.each([
  ["Ctrl+Space", "\x1b[32;5u", "\x00"],
  ["Ctrl+Alt+Space", "\x1b[32;7u", "\x1b\x00"],
  ["Ctrl+Shift+Space", "\x1b[32;6u", "\x00"],
  ["Shift+Tab", "\x1b[9;2u", "\x1b[Z"],
  ["Alt+Shift+Tab", "\x1b[9;4u", "\x1b\x1b[Z"],
  ["Space", "\x1b[32u", " "],
  ["Tab", "\x1b[9u", "\t"],
  ["legacy Shift+Tab", "\x1b[Z", "\x1b[Z"],
])("forwards %s to the PTY without losing its modifier", async (_name, input, expected) => {
  const s = await session();
  const launch = s.launch();
  await vi.advanceTimersByTimeAsync(0);
  try {
    s.screens[0].component.handleInput(input);
    expect(boundary.processes[0].write).toHaveBeenCalledWith(expected);
  } finally {
    s.screens[0].component.handleInput("\x11");
    await launch;
  }
});

it("replaces an exited hidden PTY without leaving its old overlay open", async () => {
  const s = await session();
  const first = s.launch();
  await vi.advanceTimersByTimeAsync(0);
  s.screens[0].component.handleInput(s.key);
  boundary.processes[0].exit();
  const second = s.launch();
  await vi.advanceTimersByTimeAsync(0);
  await first;
  expect(s.screens[0].closed).toBe(true);
  expect(boundary.processes).toHaveLength(2);
  await s.commands.get("term").handler("shell", s.ctx);
  expect(s.screens[1].hidden).toBe(true);
  expect(s.screens).toHaveLength(2);
  s.screens[1].component.handleInput("\x11");
  await second;
});

it("closes hidden terminals when the Pi session shuts down", async () => {
  const s = await session();
  const launch = s.launch();
  await vi.advanceTimersByTimeAsync(0);
  s.screens[0].component.handleInput(s.key);
  await s.events.get("session_shutdown")();
  await launch;
  expect(boundary.processes[0].kill).toHaveBeenCalledOnce();
  expect(s.screens[0].closed).toBe(true);
});

it("still closes one-shot apps when their shortcut is pressed", async () => {
  boundary.config.apps[0].toggle = false;
  const s = await session();
  const launch = s.launch();
  await vi.advanceTimersByTimeAsync(0);
  s.screens[0].component.handleInput(s.key);
  await launch;
  expect(s.screens[0].closed).toBe(true);
  expect(boundary.processes[0].kill).toHaveBeenCalledOnce();
});

it("permanently closes with Ctrl+Q and starts a new PTY on the next launch", async () => {
  const s = await session();
  const first = s.launch();
  await vi.advanceTimersByTimeAsync(0);
  s.screens[0].component.handleInput("\x11");
  await first;
  expect(s.screens[0].closed).toBe(true);
  expect(boundary.processes[0].kill).toHaveBeenCalledOnce();
  const second = s.launch();
  await vi.advanceTimersByTimeAsync(0);
  expect(boundary.processes).toHaveLength(2);
  s.screens[1].component.handleInput("\x11");
  await second;
});
