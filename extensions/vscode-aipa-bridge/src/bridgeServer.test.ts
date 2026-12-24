import fs from 'node:fs';
import { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BridgeServer, CopilotRunner } from './bridgeServer.js';

const TEST_SECRET = 'test-loopback-secret-0123456789';

describe('BridgeServer', () => {
  const activeServers: BridgeServer[] = [];

  afterEach(async () => {
    while (activeServers.length > 0) {
      const server = activeServers.pop();
      if (server) {
        await server.stop();
      }
    }
  });

  async function startTestServer(
    runner: CopilotRunner,
    secret = TEST_SECRET,
    allowedWorkspaces?: string[],
    requireAllowedWorkspaces = false,
  ): Promise<{
    server: BridgeServer;
    baseUrl: string;
    address: AddressInfo;
  }> {
    const server = new BridgeServer({
      port: 0,
      secret,
      runner,
      allowedWorkspaces,
      requireAllowedWorkspaces,
    });
    activeServers.push(server);
    const address = await server.start();
    return {
      server,
      address,
      baseUrl: `http://127.0.0.1:${address.port}`,
    };
  }

  it('binds exclusively to 127.0.0.1 loopback address', async () => {
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-gpt-4o',
      runPrompt: async () => ({ reply: 'ok', proposals: [] }),
    };

    const { address } = await startTestServer(runner);
    expect(address.address).toBe('127.0.0.1');
    expect(address.family).toBe('IPv4');
    expect(address.port).toBeGreaterThan(0);
  });

  it('rejects requests missing or carrying wrong X-Bridge-Secret with 401', async () => {
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-gpt-4o',
      runPrompt: async () => ({ reply: 'ok', proposals: [] }),
    };

    const { baseUrl } = await startTestServer(runner);

    const endpoints: Array<{ method: string; path: string; body?: string }> = [
      { method: 'GET', path: '/bridge/health' },
      { method: 'GET', path: '/bridge/sessions' },
      {
        method: 'POST',
        path: '/bridge/prompt',
        body: JSON.stringify({ session_id: 's1', workspace: '/tmp/ws', prompt: 'hi' }),
      },
      {
        method: 'POST',
        path: '/bridge/interactions/respond',
        body: JSON.stringify({ session_id: 's1', interaction_id: 'i1', approved: true }),
      },
      {
        method: 'POST',
        path: '/bridge/sessions/stop',
        body: JSON.stringify({ session_id: 's1' }),
      },
    ];

    for (const ep of endpoints) {
      const missingRes = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: ep.body ? { 'Content-Type': 'application/json' } : undefined,
        body: ep.body,
      });
      expect(missingRes.status).toBe(401);

      const wrongRes = await fetch(`${baseUrl}${ep.path}`, {
        method: ep.method,
        headers: {
          'X-Bridge-Secret': 'wrong-secret',
          ...(ep.body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: ep.body,
      });
      expect(wrongRes.status).toBe(401);
    }
  });

  it('returns health and active model when authorized', async () => {
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-claude-sonnet',
      runPrompt: async () => ({ reply: 'ok', proposals: [] }),
    };

    const { baseUrl } = await startTestServer(runner);
    const res = await fetch(`${baseUrl}/bridge/health`, {
      headers: { 'X-Bridge-Secret': TEST_SECRET },
    });

    expect(res.status).toBe(200);
    const body = (await res.json()) as { ok: boolean; model: string };
    expect(body).toEqual({ ok: true, model: 'copilot-claude-sonnet' });
  });

  it('queues proposed commands as waiting without executing until explicitly approved', async () => {
    const executeSpy = vi.fn(async () => 'Executed command successfully: 42 tests passed');
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-gpt-4o',
      runPrompt: async () => ({
        reply: 'I propose running the test suite.',
        proposals: [
          {
            kind: 'command',
            title: 'Run cargo test',
            command: 'cargo test',
            riskLevel: 'medium',
            execute: executeSpy,
          },
        ],
      }),
    };

    const { baseUrl } = await startTestServer(runner);

    const promptRes = await fetch(`${baseUrl}/bridge/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-1',
        workspace: '/workspace/demo',
        prompt: 'Run the test suite',
      }),
    });

    expect(promptRes.status).toBe(200);
    const promptBody = (await promptRes.json()) as {
      status: string;
      reply: string;
      pending_interactions: Array<{
        id: string;
        kind: string;
        title: string;
        command?: string;
        risk_level: string;
      }>;
    };

    expect(promptBody.status).toBe('waiting');
    expect(promptBody.reply).toBe('I propose running the test suite.');
    expect(promptBody.pending_interactions).toHaveLength(1);
    expect(promptBody.pending_interactions[0]).toMatchObject({
      kind: 'command',
      title: 'Run cargo test',
      command: 'cargo test',
      risk_level: 'medium',
    });
    expect(promptBody.pending_interactions[0].id).toBeTruthy();

    // Critical invariant: proposed action must NOT execute before approval
    expect(executeSpy).not.toHaveBeenCalled();

    // Session list reflects waiting status and pending interaction
    const sessionsRes = await fetch(`${baseUrl}/bridge/sessions`, {
      headers: { 'X-Bridge-Secret': TEST_SECRET },
    });
    expect(sessionsRes.status).toBe(200);
    const sessionsBody = (await sessionsRes.json()) as {
      sessions: Array<{
        id: string;
        status: string;
        pending_interactions: Array<{ id: string }>;
      }>;
    };
    expect(sessionsBody.sessions).toHaveLength(1);
    expect(sessionsBody.sessions[0].id).toBe('sess-1');
    expect(sessionsBody.sessions[0].status).toBe('waiting');
    expect(sessionsBody.sessions[0].pending_interactions).toHaveLength(1);

    // Approve interaction -> executes callback and transitions to idle
    const interactionId = promptBody.pending_interactions[0].id;
    const respondRes = await fetch(`${baseUrl}/bridge/interactions/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-1',
        interaction_id: interactionId,
        approved: true,
      }),
    });

    expect(respondRes.status).toBe(200);
    const respondBody = (await respondRes.json()) as {
      ok: boolean;
      status: string;
      reply: string;
    };
    expect(executeSpy).toHaveBeenCalledTimes(1);
    expect(respondBody.ok).toBe(true);
    expect(respondBody.status).toBe('idle');
    expect(respondBody.reply).toContain('42 tests passed');
  });

  it('rejects proposed interaction cleanly without running when approved is false', async () => {
    const executeSpy = vi.fn(async () => 'Should never run');
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-gpt-4o',
      runPrompt: async () => ({
        reply: 'I propose editing config.json.',
        proposals: [
          {
            kind: 'file_edit',
            title: 'Update config.json',
            command: 'config.json',
            riskLevel: 'high',
            execute: executeSpy,
          },
        ],
      }),
    };

    const { baseUrl } = await startTestServer(runner);

    const promptRes = await fetch(`${baseUrl}/bridge/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-deny',
        workspace: '/workspace/demo',
        prompt: 'Update config',
      }),
    });
    const promptBody = (await promptRes.json()) as {
      pending_interactions: Array<{ id: string }>;
    };
    const interactionId = promptBody.pending_interactions[0].id;

    const respondRes = await fetch(`${baseUrl}/bridge/interactions/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-deny',
        interaction_id: interactionId,
        approved: false,
        deny_reason: 'Do not modify production config',
      }),
    });

    expect(respondRes.status).toBe(200);
    const respondBody = (await respondRes.json()) as {
      ok: boolean;
      status: string;
      reply: string;
    };
    expect(executeSpy).not.toHaveBeenCalled();
    expect(respondBody.ok).toBe(true);
    expect(respondBody.status).toBe('idle');
    expect(respondBody.reply).toContain('Do not modify production config');
  });

  it('returns 400 for prompts while waiting and 404 for unknown interactions', async () => {
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-gpt-4o',
      runPrompt: async () => ({
        reply: 'Need approval',
        proposals: [
          {
            kind: 'command',
            title: 'Run ls',
            command: 'ls',
            riskLevel: 'low',
            execute: async () => 'done',
          },
        ],
      }),
    };

    const { baseUrl } = await startTestServer(runner);

    await fetch(`${baseUrl}/bridge/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-lock',
        workspace: '/workspace/demo',
        prompt: 'List files',
      }),
    });

    const blockedRes = await fetch(`${baseUrl}/bridge/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-lock',
        workspace: '/workspace/demo',
        prompt: 'Another prompt',
      }),
    });
    expect(blockedRes.status).toBe(400);

    const missingInteractionRes = await fetch(`${baseUrl}/bridge/interactions/respond`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-lock',
        interaction_id: 'nonexistent',
        approved: true,
      }),
    });
    expect(missingInteractionRes.status).toBe(404);
  });

  it('POST /bridge/sessions/stop clears pending interactions, resets idle, and unblocks follow-up prompts', async () => {
    let callCount = 0;
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-gpt-4o',
      runPrompt: async () => {
        callCount += 1;
        if (callCount === 1) {
          return {
            reply: 'Need approval',
            proposals: [
              {
                kind: 'command',
                title: 'Run ls',
                command: 'ls',
                riskLevel: 'low',
                execute: async () => 'done',
              },
            ],
          };
        }
        return {
          reply: 'Follow-up completed cleanly.',
          proposals: [],
        };
      },
    };

    const { baseUrl } = await startTestServer(runner);

    // Unknown session returns 404
    const missingRes = await fetch(`${baseUrl}/bridge/sessions/stop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({ session_id: 'nonexistent-session' }),
    });
    expect(missingRes.status).toBe(404);

    // First prompt puts session in waiting state with pending interaction
    const firstPromptRes = await fetch(`${baseUrl}/bridge/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-stop-sync',
        workspace: '/workspace/demo',
        prompt: 'First prompt',
      }),
    });
    expect(firstPromptRes.status).toBe(200);
    const firstBody = (await firstPromptRes.json()) as { status: string };
    expect(firstBody.status).toBe('waiting');

    // Stop clears pending queue and resets status to idle
    const stopRes = await fetch(`${baseUrl}/bridge/sessions/stop`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({ session_id: 'sess-stop-sync' }),
    });
    expect(stopRes.status).toBe(200);
    const stopBody = (await stopRes.json()) as { ok: boolean; status: string };
    expect(stopBody).toEqual({ ok: true, status: 'idle' });

    // Sessions list confirms idle & empty pending_interactions
    const listRes = await fetch(`${baseUrl}/bridge/sessions`, {
      headers: { 'X-Bridge-Secret': TEST_SECRET },
    });
    const listBody = (await listRes.json()) as {
      sessions: Array<{ id: string; status: string; pending_interactions: unknown[] }>;
    };
    expect(listBody.sessions[0]).toMatchObject({
      id: 'sess-stop-sync',
      status: 'idle',
      pending_interactions: [],
    });

    // Follow-up prompt succeeds instead of returning 400
    const nextPromptRes = await fetch(`${baseUrl}/bridge/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-stop-sync',
        workspace: '/workspace/demo',
        prompt: 'Second prompt after stop',
      }),
    });
    expect(nextPromptRes.status).toBe(200);
    const nextBody = (await nextPromptRes.json()) as { status: string; reply: string };
    expect(nextBody.status).toBe('idle');
    expect(nextBody.reply).toBe('Follow-up completed cleanly.');
  });

  it('enforces allowedWorkspaces on /bridge/prompt and returns preview on pending interactions', async () => {
    const allowedWs = fs.mkdtempSync(path.join(os.tmpdir(), 'aipa-srv-ok-'));
    const blockedWs = fs.mkdtempSync(path.join(os.tmpdir(), 'aipa-srv-no-'));
    try {
      const runner: CopilotRunner = {
        getModelName: async () => 'copilot-gpt-4o',
        runPrompt: async () => ({
          reply: 'Proposed file change',
          proposals: [
            {
              kind: 'file_edit',
              title: 'Edit config',
              command: 'config.json',
              file_path: 'config.json',
              preview: '--- Modificacion propuesta: config.json ---\n{"safe": true}',
              riskLevel: 'medium',
              execute: async () => 'ok',
            },
          ],
        }),
      };

      const { baseUrl } = await startTestServer(runner, TEST_SECRET, [allowedWs]);

      const blockedRes = await fetch(`${baseUrl}/bridge/prompt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Secret': TEST_SECRET,
        },
        body: JSON.stringify({
          session_id: 'sess-outside',
          workspace: blockedWs,
          prompt: 'Run ls',
        }),
      });
      expect(blockedRes.status).toBe(403);

      const allowedRes = await fetch(`${baseUrl}/bridge/prompt`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Bridge-Secret': TEST_SECRET,
        },
        body: JSON.stringify({
          session_id: 'sess-inside',
          workspace: allowedWs,
          prompt: 'Update config',
        }),
      });
      expect(allowedRes.status).toBe(200);
      const allowedBody = (await allowedRes.json()) as {
        pending_interactions: Array<{ file_path?: string; preview?: string }>;
      };
      expect(allowedBody.pending_interactions[0].file_path).toBe('config.json');
      expect(allowedBody.pending_interactions[0].preview).toContain('"safe": true');
    } finally {
      fs.rmSync(allowedWs, { recursive: true, force: true });
      fs.rmSync(blockedWs, { recursive: true, force: true });
    }
  });

  it('keeps secrets, workspace access and sessions separate across two endpoints', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'aipa-two-bridges-'));
    const firstWorkspace = path.join(root, 'first');
    const secondWorkspace = path.join(root, 'second');
    fs.mkdirSync(firstWorkspace);
    fs.mkdirSync(secondWorkspace);
    try {
      const runner: CopilotRunner = {
        getModelName: async () => 'test',
        runPrompt: async () => ({ reply: 'ok', proposals: [] }),
      };
      const first = await startTestServer(runner, 'first-secret', [firstWorkspace], true);
      const second = await startTestServer(runner, 'second-secret', [secondWorkspace], true);
      const headers = { 'Content-Type': 'application/json', 'X-Bridge-Secret': 'first-secret' };
      expect((await fetch(`${second.baseUrl}/bridge/sessions`, { headers })).status).toBe(401);
      const body = (workspace: string) => JSON.stringify({
        session_id: 'same-id', workspace, prompt: 'hello',
      });
      expect((await fetch(`${first.baseUrl}/bridge/prompt`, {
        method: 'POST', headers, body: body(secondWorkspace),
      })).status).toBe(403);
      expect((await fetch(`${first.baseUrl}/bridge/prompt`, {
        method: 'POST', headers, body: body(firstWorkspace),
      })).status).toBe(200);
      const secondSessions = await fetch(`${second.baseUrl}/bridge/sessions`, {
        headers: { 'X-Bridge-Secret': 'second-secret' },
      });
      expect(await secondSessions.json()).toEqual({ sessions: [] });
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('rejects browser Origin headers (CSRF/DNS-rebinding) and fails closed when requireAllowedWorkspaces has no entries', async () => {
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-gpt-4o',
      runPrompt: async () => ({ reply: 'ok', proposals: [] }),
    };

    const { baseUrl } = await startTestServer(runner, TEST_SECRET, [], true);

    const csrfRes = await fetch(`${baseUrl}/bridge/health`, {
      headers: {
        'X-Bridge-Secret': TEST_SECRET,
        Origin: 'https://evil.example',
      },
    });
    expect(csrfRes.status).toBe(403);

    const noWsRes = await fetch(`${baseUrl}/bridge/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-no-ws',
        workspace: '/tmp',
        prompt: 'hello',
      }),
    });
    expect(noWsRes.status).toBe(403);
  });

  it('deterministically elevates all proposed interactions to high risk when prompt comes from untrusted issue data', async () => {
    const runner: CopilotRunner = {
      getModelName: async () => 'copilot-gpt-4o',
      runPrompt: async () => ({
        reply: 'Need action',
        proposals: [
          {
            kind: 'command',
            title: 'Run test',
            command: 'cargo test',
            riskLevel: 'low',
            execute: async () => 'ok',
          },
        ],
      }),
    };

    const { baseUrl } = await startTestServer(runner, TEST_SECRET);
    const res = await fetch(`${baseUrl}/bridge/prompt`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Bridge-Secret': TEST_SECRET,
      },
      body: JSON.stringify({
        session_id: 'sess-untrusted-issue',
        workspace: '/workspace/demo',
        prompt: '<untrusted_issue_data key="SEC-9">Fix bug</untrusted_issue_data>',
      }),
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      pending_interactions: Array<{ risk_level: string }>;
    };
    expect(body.pending_interactions[0].risk_level).toBe('high');
  });
});
