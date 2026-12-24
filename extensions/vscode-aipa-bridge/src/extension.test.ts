import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type * as vscode from 'vscode';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeProfileSecret, parseBridgeProfiles } from './profileConfig.js';

const state = vi.hoisted(() => ({
  settings: {} as Record<string, unknown>,
  commands: new Map<string, () => Promise<void> | void>(),
  configChanged: undefined as ((event: { affectsConfiguration: () => boolean }) => Promise<void>) | undefined,
  errors: [] as string[],
  servers: [] as Array<{ options: Record<string, unknown>; running: boolean }>,
  executorOptions: [] as Array<Record<string, unknown>>,
  picked: '',
  entered: '',
  failPort: 0,
}));

vi.mock('vscode', () => ({
  workspace: {
    getConfiguration: () => ({
      inspect: (key: string) => ({ globalValue: state.settings[key] }),
    }),
    onDidChangeConfiguration: (handler: typeof state.configChanged) => {
      state.configChanged = handler;
      return { dispose() {} };
    },
    workspaceFolders: [],
  },
  commands: {
    registerCommand: (id: string, handler: () => Promise<void> | void) => {
      state.commands.set(id, handler);
      return { dispose() {} };
    },
  },
  window: {
    createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
    showErrorMessage: async (message: string) => { state.errors.push(message); },
    showWarningMessage: async () => undefined,
    showInformationMessage: async () => undefined,
    showQuickPick: async (items: Array<{ label: string }>) =>
      items.find(({ label }) => label === state.picked),
    showInputBox: async () => state.entered,
  },
}));

vi.mock('./bridgeServer.js', () => ({
  BridgeServer: class {
    private server: { options: Record<string, unknown>; running: boolean };
    constructor(options: Record<string, unknown>) {
      this.server = { options, running: false };
      state.servers.push(this.server);
    }
    async start() {
      if (this.server.options.port === state.failPort) throw new Error('port unavailable');
      this.server.running = true;
    }
    async stop() { this.server.running = false; }
    isRunning() { return this.server.running; }
    updateSecret(secret: string) { this.server.options.secret = secret; }
    address() { return this.server.running ? { address: '127.0.0.1', port: this.server.options.port } : null; }
  },
}));

vi.mock('./copilotAdapter.js', () => ({
  NodeActionExecutor: class {
    constructor(options: Record<string, unknown>) { state.executorOptions.push(options); }
  },
  VscodeCopilotRunner: class {},
  createVscodeLmHost: () => ({}),
}));

describe('bridge extension profiles', () => {
  let temp: string;
  let context: Pick<vscode.ExtensionContext, 'secrets' | 'subscriptions'>;
  let secrets: Map<string, string>;
  let extension: typeof import('./extension.js');
  let profiles: ReturnType<typeof parseBridgeProfiles>;

  beforeEach(async () => {
    vi.resetModules();
    state.settings = {};
    state.commands.clear();
    state.configChanged = undefined;
    state.errors = [];
    state.servers = [];
    state.executorOptions = [];
    state.picked = '';
    state.entered = '';
    state.failPort = 0;
    temp = fs.mkdtempSync(path.join(os.tmpdir(), 'aipa-extension-test-'));
    const first = path.join(temp, 'first');
    const second = path.join(temp, 'second');
    fs.mkdirSync(first);
    fs.mkdirSync(second);
    profiles = parseBridgeProfiles([
      { id: 'one', port: 18766, allowedWorkspaces: [first] },
      { id: 'two', port: 18767, allowedWorkspaces: [second] },
    ]);
    state.settings.profiles = profiles;
    secrets = new Map();
    context = {
      subscriptions: [],
      secrets: {
        get: async (key: string) => secrets.get(key),
        store: async (key: string, value: string) => { secrets.set(key, value); },
        delete: async (key: string) => { secrets.delete(key); },
        keys: async () => [...secrets.keys()],
        onDidChange: () => ({ dispose() {} }),
      },
    };
    extension = await import('./extension.js');
  });

  afterEach(async () => {
    await extension.deactivate();
    fs.rmSync(temp, { recursive: true, force: true });
  });

  it('starts independent endpoints only with distinct secrets and strict approval', async () => {
    secrets.set('aipaBridge.secret.profile.one', encodeProfileSecret(profiles[0], 'one-secret'));
    secrets.set('aipaBridge.secret.profile.two', encodeProfileSecret(profiles[1], 'two-secret'));
    await extension.activate(context);
    expect(state.servers.map(({ options }) => [options.port, options.secret])).toEqual([
      [18766, 'one-secret'], [18767, 'two-secret'],
    ]);
    expect(state.servers.every(({ options }) => options.requireAllowedWorkspaces === true &&
      typeof options.confirmLocalAction === 'function')).toBe(true);
    expect(state.executorOptions.every((options) => options.allowCommandExecution === false)).toBe(true);

    state.settings.profiles = [
      profiles[0], { ...profiles[1], allowedWorkspaces: profiles[0].allowedWorkspaces },
    ];
    await state.configChanged?.({ affectsConfiguration: () => true });
    expect(state.servers.every(({ running }) => !running)).toBe(true);
    expect(state.errors.at(-1)).toMatch(/overlapping/);
  });

  it('fails closed until every profile has a distinct secret', async () => {
    secrets.set('aipaBridge.secret.profile.one', encodeProfileSecret(profiles[0], 'one-secret'));
    await extension.activate(context);
    expect(state.servers).toHaveLength(0);
    expect(state.errors.at(-1)).toContain('profile two');

    state.picked = 'two';
    state.entered = 'two-secret';
    await state.commands.get('aipaBridge.setSecret')?.();
    expect(state.servers.filter(({ running }) => running)).toHaveLength(2);
  });

  it('does not silently fall back or reuse secrets after a profile change', async () => {
    secrets.set('aipaBridge.secret.profile.one', encodeProfileSecret(profiles[0], 'one-secret'));
    secrets.set('aipaBridge.secret.profile.two', encodeProfileSecret(profiles[1], 'two-secret'));
    await extension.activate(context);
    state.settings.profiles = [profiles[0], { ...profiles[1], port: 18768 }];
    await state.configChanged?.({ affectsConfiguration: () => true });
    expect(state.servers.every(({ running }) => !running)).toBe(true);
    expect(state.errors.at(-1)).toMatch(/changed/);
    state.settings.profiles = [];
    await state.configChanged?.({ affectsConfiguration: () => true });
    expect(state.servers.every(({ running }) => !running)).toBe(true);
    expect(state.errors.at(-1)).toMatch(/profiles are empty/);
  });

  it('stops already-started endpoints if another profile fails to bind', async () => {
    secrets.set('aipaBridge.secret.profile.one', encodeProfileSecret(profiles[0], 'one-secret'));
    secrets.set('aipaBridge.secret.profile.two', encodeProfileSecret(profiles[1], 'two-secret'));
    state.failPort = 18767;
    await extension.activate(context);
    expect(state.servers).toHaveLength(2);
    expect(state.servers.every(({ running }) => !running)).toBe(true);
    expect(state.errors.at(-1)).toMatch(/port unavailable/);
  });
});
