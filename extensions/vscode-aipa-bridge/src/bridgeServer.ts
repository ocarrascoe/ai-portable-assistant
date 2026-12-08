import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import fs from 'node:fs';
import http, { IncomingMessage, Server, ServerResponse } from 'node:http';
import { AddressInfo } from 'node:net';
import path from 'node:path';

export type SessionStatus = 'idle' | 'running' | 'waiting' | 'error';

export interface PendingInteraction {
  id: string;
  kind: string;
  title: string;
  command?: string;
  file_path?: string;
  preview?: string;
  risk_level: string;
}

export interface BridgeSession {
  id: string;
  title: string;
  workspace: string;
  status: SessionStatus;
  pending_interactions: PendingInteraction[];
  updated_at: string;
}

export interface ProposedAction {
  id?: string;
  kind: 'command' | 'file_edit' | string;
  title: string;
  command?: string;
  file_path?: string;
  preview?: string;
  riskLevel?: 'low' | 'medium' | 'high' | string;
  execute: () => Promise<string | void>;
}

export interface CopilotRunRequest {
  sessionId: string;
  workspace: string;
  prompt: string;
}

export interface CopilotRunResult {
  reply: string;
  model?: string;
  proposals: ProposedAction[];
}

export interface CopilotRunner {
  getModelName(): Promise<string>;
  runPrompt(request: CopilotRunRequest): Promise<CopilotRunResult>;
}

export interface BridgeServerOptions {
  port: number;
  secret: string;
  runner: CopilotRunner;
  allowedWorkspaces?: string[];
  requireAllowedWorkspaces?: boolean;
  confirmLocalAction?: (interaction: PendingInteraction, workspace: string) => Promise<boolean>;
  logger?: (message: string) => void;
}

interface QueuedInteraction {
  meta: PendingInteraction;
  execute: () => Promise<string | void>;
}

interface InternalSession {
  id: string;
  title: string;
  workspace: string;
  status: SessionStatus;
  pending: Map<string, QueuedInteraction>;
  updatedAt: string;
}

const LOOPBACK_HOST = '127.0.0.1';
const MAX_BODY_BYTES = 1024 * 1024;
const MAX_SESSIONS = 200;

function isAuthorizedSecret(expected: string, provided: string | string[] | undefined): boolean {
  if (!expected || typeof provided !== 'string' || provided.length === 0) {
    return false;
  }
  const expectedDigest = createHash('sha256').update(expected).digest();
  const providedDigest = createHash('sha256').update(provided).digest();
  return timingSafeEqual(expectedDigest, providedDigest);
}

class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    message: string,
  ) {
    super(message);
  }
}

async function readJsonBody(req: IncomingMessage): Promise<Record<string, unknown>> {
  const chunks: Buffer[] = [];
  let totalBytes = 0;

  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    totalBytes += buf.length;
    if (totalBytes > MAX_BODY_BYTES) {
      throw new HttpError(413, 'Request payload too large');
    }
    chunks.push(buf);
  }

  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) {
    throw new HttpError(400, 'Request body is required');
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new HttpError(400, 'Malformed JSON request body');
  }

  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
    throw new HttpError(400, 'JSON request body must be an object');
  }
  return parsed as Record<string, unknown>;
}

function sendJson(res: ServerResponse, statusCode: number, payload: unknown): void {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function toBridgeSession(session: InternalSession): BridgeSession {
  return {
    id: session.id,
    title: session.title,
    workspace: session.workspace,
    status: session.status,
    pending_interactions: Array.from(session.pending.values()).map((entry) => entry.meta),
    updated_at: session.updatedAt,
  };
}

export class BridgeServer {
  private readonly port: number;
  private secret: string;
  private readonly runner: CopilotRunner;
  private readonly allowedWorkspaces: string[];
  private readonly requireAllowedWorkspaces: boolean;
  private readonly confirmLocalAction?: (
    interaction: PendingInteraction,
    workspace: string,
  ) => Promise<boolean>;
  private readonly logger: (message: string) => void;
  private readonly sessions = new Map<string, InternalSession>();
  private server: Server | null = null;

  constructor(options: BridgeServerOptions) {
    this.port = options.port;
    this.secret = options.secret;
    this.runner = options.runner;
    this.allowedWorkspaces = (options.allowedWorkspaces ?? [])
      .map((entry) => entry.trim())
      .filter(Boolean);
    this.requireAllowedWorkspaces = options.requireAllowedWorkspaces ?? false;
    this.confirmLocalAction = options.confirmLocalAction;
    this.logger = options.logger ?? (() => undefined);
  }

  private assertWorkspacePermitted(workspace: string): void {
    if (this.allowedWorkspaces.length === 0) {
      if (this.requireAllowedWorkspaces) {
        throw new HttpError(403, 'No allowedWorkspaces configured on bridge server');
      }
      return;
    }
    const clean = workspace.trim();
    if (!clean) {
      throw new HttpError(403, 'Workspace is required when allowedWorkspaces is configured');
    }
    let canonicalTarget: string;
    try {
      canonicalTarget = fs.realpathSync(path.resolve(clean));
    } catch {
      throw new HttpError(403, `Workspace is outside allowedWorkspaces: ${clean}`);
    }
    const allowed = this.allowedWorkspaces.some((root) => {
      try {
        const canonicalRoot = fs.realpathSync(path.resolve(root));
        const rel = path.relative(canonicalRoot, canonicalTarget);
        return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
      } catch {
        return false;
      }
    });
    if (!allowed) {
      throw new HttpError(403, `Workspace is outside allowedWorkspaces: ${clean}`);
    }
  }

  updateSecret(nextSecret: string): void {
    this.secret = nextSecret;
  }

  isRunning(): boolean {
    return this.server !== null && this.server.listening;
  }

  address(): AddressInfo | null {
    if (!this.server) {
      return null;
    }
    const addr = this.server.address();
    if (!addr || typeof addr === 'string') {
      return null;
    }
    return addr;
  }

  async start(): Promise<AddressInfo> {
    if (!this.secret || this.secret.trim().length === 0) {
      throw new Error('Bridge secret must be non-empty before starting server');
    }
    if (this.server && this.server.listening) {
      const existing = this.address();
      if (existing) {
        return existing;
      }
    }

    const server = http.createServer((req, res) => {
      void this.handleRequest(req, res);
    });
    this.server = server;

    await new Promise<void>((resolve, reject) => {
      const onError = (err: Error) => {
        server.removeListener('listening', onListening);
        this.server = null;
        reject(err);
      };
      const onListening = () => {
        server.removeListener('error', onError);
        resolve();
      };

      server.once('error', onError);
      server.once('listening', onListening);
      server.listen(this.port, LOOPBACK_HOST);
    });

    const bound = this.address();
    if (!bound || bound.address !== LOOPBACK_HOST) {
      await this.stop();
      throw new Error('Bridge server failed to bind strictly to 127.0.0.1');
    }

    this.logger(`AIPA Copilot Bridge listening on http://${bound.address}:${bound.port}`);
    return bound;
  }

  async stop(): Promise<void> {
    const server = this.server;
    this.server = null;
    if (!server) {
      return;
    }

    await new Promise<void>((resolve, reject) => {
      server.close((err) => {
        if (err) {
          reject(err);
          return;
        }
        resolve();
      });
    });
  }

  private async handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      if (req.headers.origin) {
        sendJson(res, 403, { error: 'forbidden', message: 'Cross-origin browser requests are forbidden' });
        return;
      }

      const providedSecret = req.headers['x-bridge-secret'];
      if (!isAuthorizedSecret(this.secret, providedSecret)) {
        sendJson(res, 401, { error: 'unauthorized', message: 'Invalid or missing X-Bridge-Secret' });
        return;
      }

      const method = (req.method ?? 'GET').toUpperCase();
      const urlPath = (req.url ?? '/').split('?')[0];

      if (method === 'GET' && urlPath === '/bridge/health') {
        const model = await this.runner.getModelName();
        sendJson(res, 200, { ok: true, model });
        return;
      }

      if (method === 'GET' && urlPath === '/bridge/sessions') {
        const sessions = Array.from(this.sessions.values())
          .map(toBridgeSession)
          .sort((a, b) => b.updated_at.localeCompare(a.updated_at));
        sendJson(res, 200, { sessions });
        return;
      }

      if (method === 'POST' && urlPath === '/bridge/prompt') {
        await this.handlePrompt(req, res);
        return;
      }

      if (method === 'POST' && urlPath === '/bridge/interactions/respond') {
        await this.handleRespondInteraction(req, res);
        return;
      }

      if (method === 'POST' && urlPath === '/bridge/sessions/stop') {
        await this.handleStopSession(req, res);
        return;
      }

      sendJson(res, 404, { error: 'not_found', message: `Route ${method} ${urlPath} not found` });
    } catch (err) {
      if (err instanceof HttpError) {
        sendJson(res, err.statusCode, { error: 'request_error', message: err.message });
        return;
      }
      const message = err instanceof Error ? err.message : 'Internal bridge error';
      this.logger(`Bridge request error: ${message}`);
      sendJson(res, 500, { error: 'internal_error', message });
    }
  }

  private async handlePrompt(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
    const workspace = typeof body.workspace === 'string' ? body.workspace.trim() : '';
    const prompt = typeof body.prompt === 'string' ? body.prompt.trim() : '';

    if (!sessionId || !prompt) {
      throw new HttpError(400, 'session_id and prompt must be non-empty strings');
    }

    const effectiveWorkspace = workspace || this.sessions.get(sessionId)?.workspace || '';
    this.assertWorkspacePermitted(effectiveWorkspace);
    const untrustedSource =
      body.untrusted_source === true || prompt.includes('<untrusted_issue_data');

    let session = this.sessions.get(sessionId);
    if (session) {
      if (session.status === 'waiting' || session.pending.size > 0) {
        throw new HttpError(400, 'Session has pending interactions awaiting approval');
      }
      if (session.status === 'running') {
        throw new HttpError(409, 'Session is already processing a prompt');
      }
    } else {
      session = {
        id: sessionId,
        title: prompt.slice(0, 60),
        workspace,
        status: 'idle',
        pending: new Map(),
        updatedAt: new Date().toISOString(),
      };
      if (this.sessions.size >= MAX_SESSIONS) {
        const oldestIdle = Array.from(this.sessions.entries()).find(
          ([, entry]) => entry.status !== 'waiting' && entry.status !== 'running',
        );
        const evictKey = oldestIdle?.[0] ?? this.sessions.keys().next().value;
        if (evictKey) {
          this.sessions.delete(evictKey);
        }
      }
      this.sessions.set(sessionId, session);
    }

    if (workspace) {
      session.workspace = workspace;
    }
    session.status = 'running';
    session.updatedAt = new Date().toISOString();

    let result: CopilotRunResult;
    try {
      result = await this.runner.runPrompt({
        sessionId,
        workspace: session.workspace,
        prompt,
      });
    } catch (err) {
      session.status = 'error';
      session.updatedAt = new Date().toISOString();
      throw err;
    }

    const pendingInteractions: PendingInteraction[] = [];
    for (const proposal of result.proposals) {
      const id = proposal.id?.trim() || `int-${randomUUID()}`;
      const riskLevel = untrustedSource ? 'high' : proposal.riskLevel ?? 'medium';
      const meta: PendingInteraction = {
        id,
        kind: proposal.kind,
        title: proposal.title,
        command: proposal.command,
        ...(proposal.file_path ? { file_path: proposal.file_path } : {}),
        ...(proposal.preview ? { preview: proposal.preview } : {}),
        risk_level: riskLevel,
      };
      session.pending.set(id, {
        meta,
        execute: proposal.execute,
      });
      pendingInteractions.push(meta);
    }

    session.status = pendingInteractions.length > 0 ? 'waiting' : 'idle';
    session.updatedAt = new Date().toISOString();

    sendJson(res, 200, {
      status: session.status,
      reply: result.reply,
      pending_interactions: pendingInteractions,
    });
  }

  private async handleRespondInteraction(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
    const interactionId = typeof body.interaction_id === 'string' ? body.interaction_id.trim() : '';
    const approved = typeof body.approved === 'boolean' ? body.approved : null;
    const denyReason = typeof body.deny_reason === 'string' ? body.deny_reason.trim() : '';

    if (!sessionId || !interactionId || approved === null) {
      throw new HttpError(400, 'session_id, interaction_id, and boolean approved are required');
    }

    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new HttpError(404, `Session not found: ${sessionId}`);
    }

    const queued = session.pending.get(interactionId);
    if (!queued) {
      throw new HttpError(404, `Interaction not found: ${interactionId}`);
    }

    session.pending.delete(interactionId);

    let ok = true;
    let reply = '';
    let executionFailed = false;

    if (approved) {
      this.assertWorkspacePermitted(session.workspace);
      if (this.confirmLocalAction) {
        const locallyApproved = await this.confirmLocalAction(queued.meta, session.workspace);
        if (!locallyApproved) {
          ok = false;
          reply = `Denied locally in VS Code: ${queued.meta.title}`;
          if (session.pending.size > 0) {
            session.status = 'waiting';
          } else {
            session.status = 'idle';
          }
          session.updatedAt = new Date().toISOString();
          sendJson(res, 200, { ok, status: session.status, reply });
          return;
        }
      }
      try {
        const output = await queued.execute();
        reply =
          typeof output === 'string' && output.trim().length > 0
            ? output.trim()
            : `Approved and executed: ${queued.meta.title}`;
      } catch (err) {
        ok = false;
        executionFailed = true;
        const message = err instanceof Error ? err.message : 'Execution failed';
        reply = `Execution failed for ${queued.meta.title}: ${message}`;
      }
    } else {
      reply = denyReason
        ? `Denied ${queued.meta.title}: ${denyReason}`
        : `Denied ${queued.meta.title}`;
    }

    if (session.pending.size > 0) {
      session.status = 'waiting';
    } else {
      session.status = executionFailed ? 'error' : 'idle';
    }
    session.updatedAt = new Date().toISOString();

    sendJson(res, 200, {
      ok,
      status: session.status,
      reply,
    });
  }

  private async handleStopSession(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const body = await readJsonBody(req);
    const sessionId = typeof body.session_id === 'string' ? body.session_id.trim() : '';
    if (!sessionId) {
      throw new HttpError(400, 'session_id must be a non-empty string');
    }

    const session = this.sessions.get(sessionId);
    if (!session) {
      throw new HttpError(404, `Session not found: ${sessionId}`);
    }

    session.pending.clear();
    session.status = 'idle';
    session.updatedAt = new Date().toISOString();

    sendJson(res, 200, {
      ok: true,
      status: session.status,
    });
  }
}
