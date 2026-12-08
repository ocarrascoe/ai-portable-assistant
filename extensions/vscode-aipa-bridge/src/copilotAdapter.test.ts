import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ActionExecutor,
  NodeActionExecutor,
  VscodeCopilotRunner,
  VscodeLmHost,
  parseStructuredCopilotResponse,
  resolveWorkspaceTarget,
} from './copilotAdapter.js';

describe('parseStructuredCopilotResponse', () => {
  it('parses fenced JSON command and file_edit proposals without executing them', async () => {
    const executor: ActionExecutor = {
      runCommand: vi.fn(async () => 'tests passed'),
      applyFileEdit: vi.fn(async () => 'updated file'),
    };

    const raw = [
      'Here is my plan.',
      '```json',
      JSON.stringify({
        reply: 'Proposed test run and config update.',
        proposals: [
          {
            kind: 'command',
            title: 'Run vitest',
            command: 'npx vitest run',
            risk_level: 'low',
          },
          {
            kind: 'file_edit',
            title: 'Update README.md',
            file_path: 'README.md',
            content: '# Updated\n',
            risk_level: 'medium',
          },
        ],
      }),
      '```',
    ].join('\n');

    const parsed = parseStructuredCopilotResponse(raw, '/workspace/project', executor);
    expect(parsed.reply).toBe('Proposed test run and config update.');
    expect(parsed.proposals).toHaveLength(2);
    expect(parsed.proposals[0]).toMatchObject({
      kind: 'command',
      title: 'Run vitest',
      command: 'npx vitest run',
      riskLevel: 'low',
    });
    expect(parsed.proposals[1]).toMatchObject({
      kind: 'file_edit',
      title: 'Update README.md',
      command: 'README.md',
      riskLevel: 'medium',
    });

    expect(executor.runCommand).not.toHaveBeenCalled();
    expect(executor.applyFileEdit).not.toHaveBeenCalled();

    const cmdOut = await parsed.proposals[0].execute();
    expect(cmdOut).toBe('tests passed');
    expect(executor.runCommand).toHaveBeenCalledWith('/workspace/project', 'npx vitest run');

    const editOut = await parsed.proposals[1].execute();
    expect(editOut).toBe('updated file');
    expect(executor.applyFileEdit).toHaveBeenCalledWith(
      '/workspace/project',
      'README.md',
      '# Updated\n',
    );
  });

  it('rejects file_edit proposals attempting path traversal outside workspace', () => {
    const executor: ActionExecutor = {
      runCommand: vi.fn(async () => ''),
      applyFileEdit: vi.fn(async () => ''),
    };

    const raw = JSON.stringify({
      reply: 'Attempting edit',
      proposals: [
        {
          kind: 'file_edit',
          title: 'Escape workspace',
          file_path: '../../etc/passwd',
          content: 'bad',
          risk_level: 'high',
        },
      ],
    });

    const parsed = parseStructuredCopilotResponse(raw, '/workspace/project', executor);
    expect(parsed.proposals).toHaveLength(0);
  });

  it('falls back to plain reply when response is unstructured text', () => {
    const executor: ActionExecutor = {
      runCommand: vi.fn(async () => ''),
      applyFileEdit: vi.fn(async () => ''),
    };

    const parsed = parseStructuredCopilotResponse(
      'No commands needed. Everything looks clean.',
      '/workspace/project',
      executor,
    );
    expect(parsed.reply).toBe('No commands needed. Everything looks clean.');
    expect(parsed.proposals).toEqual([]);
  });
});

describe('VscodeCopilotRunner', () => {
  it('queries copilot vendor models and streams response chunks', async () => {
    const disposeSpy = vi.fn();
    const sendRequestSpy = vi.fn(async () => ({
      text: (async function* () {
        yield '{"reply":"Done",';
        yield '"proposals":[{"kind":"command","title":"Check status","command":"git status","risk_level":"low"}]}';
      })(),
    }));

    const host: VscodeLmHost = {
      selectChatModels: vi.fn(async () => [
        {
          id: 'copilot-gpt-4o',
          name: 'GPT-4o',
          sendRequest: sendRequestSpy,
        },
      ]),
      createUserMessage: (content: string) => ({ role: 'user', content }),
      createCancellationTokenSource: () => ({
        token: { isCancellationRequested: false },
        dispose: disposeSpy,
      }),
    };

    const executor: ActionExecutor = {
      runCommand: vi.fn(async () => 'clean'),
      applyFileEdit: vi.fn(async () => 'ok'),
    };

    const runner = new VscodeCopilotRunner(host, executor);
    expect(await runner.getModelName()).toBe('copilot-gpt-4o');

    const result = await runner.runPrompt({
      sessionId: 'sess-1',
      workspace: '/workspace/app',
      prompt: 'Check git status',
    });

    expect(host.selectChatModels).toHaveBeenCalledWith({ vendor: 'copilot' });
    expect(sendRequestSpy).toHaveBeenCalledTimes(1);
    expect(disposeSpy).toHaveBeenCalledTimes(1);
    expect(result.reply).toBe('Done');
    expect(result.proposals).toHaveLength(1);
    expect(executor.runCommand).not.toHaveBeenCalled();
  });
});

describe('resolveWorkspaceTarget and NodeActionExecutor symlink escape prevention', () => {
  const tempDirs: string[] = [];

  afterEach(() => {
    while (tempDirs.length > 0) {
      const dir = tempDirs.pop();
      if (dir) {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    }
  });

  it('rejects symlink files, symlinked parent dirs, and dangling symlinks pointing outside workspace', async () => {
    const workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'aipa-ws-'));
    const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'aipa-outside-'));
    tempDirs.push(workspace, outside);

    const outsideSecret = path.join(outside, 'secret.txt');
    fs.writeFileSync(outsideSecret, 'original-secret', 'utf8');

    const escapeFileLink = path.join(workspace, 'leak.txt');
    fs.symlinkSync(outsideSecret, escapeFileLink);

    const escapeDirLink = path.join(workspace, 'escape-dir');
    fs.symlinkSync(outside, escapeDirLink);

    const danglingLink = path.join(workspace, 'dangling.txt');
    fs.symlinkSync(path.join(outside, 'missing.txt'), danglingLink);

    expect(resolveWorkspaceTarget(workspace, 'leak.txt')).toBeNull();
    expect(resolveWorkspaceTarget(workspace, 'escape-dir/secret.txt')).toBeNull();
    expect(resolveWorkspaceTarget(workspace, 'escape-dir/nested/new.txt')).toBeNull();
    expect(resolveWorkspaceTarget(workspace, 'dangling.txt')).toBeNull();

    const executor = new NodeActionExecutor();
    await expect(executor.applyFileEdit(workspace, 'leak.txt', 'pwned')).rejects.toThrow();
    await expect(
      executor.applyFileEdit(workspace, 'escape-dir/new.txt', 'pwned'),
    ).rejects.toThrow();
    await expect(executor.applyFileEdit(workspace, 'dangling.txt', 'pwned')).rejects.toThrow();

    expect(fs.readFileSync(outsideSecret, 'utf8')).toBe('original-secret');
    expect(fs.existsSync(path.join(outside, 'new.txt'))).toBe(false);
    expect(fs.existsSync(path.join(outside, 'missing.txt'))).toBe(false);

    // Valid nested file inside real workspace directory succeeds
    const validRel = resolveWorkspaceTarget(workspace, 'src/ok.txt');
    expect(validRel).toBe(path.join('src', 'ok.txt'));
    const msg = await executor.applyFileEdit(workspace, 'src/ok.txt', 'hello');
    expect(msg).toContain('Updated');
    expect(fs.readFileSync(path.join(workspace, 'src', 'ok.txt'), 'utf8')).toBe('hello');
  });
});
