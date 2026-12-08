import { exec } from 'node:child_process';
import fs from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { promisify } from 'node:util';
import type * as vscode from 'vscode';
import { CopilotRunRequest, CopilotRunResult, CopilotRunner, ProposedAction } from './bridgeServer.js';

const execAsync = promisify(exec);
const COMMAND_TIMEOUT_MS = 30_000;
const COMMAND_MAX_BUFFER = 1024 * 1024;

export interface ActionExecutor {
  runCommand(workspace: string, command: string): Promise<string>;
  applyFileEdit(workspace: string, filePath: string, content: string): Promise<string>;
}

export interface ChatModelLike {
  id: string;
  name: string;
  sendRequest(
    messages: unknown[],
    options?: Record<string, unknown>,
    token?: unknown,
  ): PromiseLike<{ text: AsyncIterable<string> }>;
}

export interface CancellationHandle {
  token: unknown;
  dispose(): void;
}

export interface VscodeLmHost {
  selectChatModels(selector: { vendor: string }): PromiseLike<ChatModelLike[]>;
  createUserMessage(content: string): unknown;
  createCancellationTokenSource(): CancellationHandle;
}

interface RawProposal {
  kind?: unknown;
  title?: unknown;
  command?: unknown;
  file_path?: unknown;
  filePath?: unknown;
  content?: unknown;
  risk_level?: unknown;
  riskLevel?: unknown;
}

interface StructuredPayload {
  reply?: unknown;
  proposals?: unknown;
}

function isInsideCanonicalRoot(canonicalRoot: string, targetPath: string): boolean {
  const rel = path.relative(canonicalRoot, targetPath);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

function isStrictlyInsideCanonicalRoot(canonicalRoot: string, targetPath: string): boolean {
  const rel = path.relative(canonicalRoot, targetPath);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

export function resolveWorkspaceTarget(workspace: string, targetPath: string): string | null {
  const cleanWorkspace = workspace.trim();
  const cleanTarget = targetPath.trim();
  if (!cleanWorkspace || !cleanTarget) {
    return null;
  }

  const resolvedWorkspace = path.resolve(cleanWorkspace);
  let canonicalRoot: string;
  let workspaceExistsOnDisk = true;
  try {
    canonicalRoot = fs.realpathSync(resolvedWorkspace);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === 'ENOENT') {
      workspaceExistsOnDisk = false;
      canonicalRoot = resolvedWorkspace;
    } else {
      return null;
    }
  }

  const candidate = path.resolve(canonicalRoot, cleanTarget);
  const lexicalRel = path.relative(canonicalRoot, candidate);
  if (!lexicalRel || lexicalRel.startsWith('..') || path.isAbsolute(lexicalRel)) {
    return null;
  }

  if (!workspaceExistsOnDisk) {
    return lexicalRel;
  }

  try {
    const stat = fs.lstatSync(candidate);
    let canonicalTarget: string;
    try {
      canonicalTarget = fs.realpathSync(candidate);
    } catch {
      return null;
    }
    if (!isStrictlyInsideCanonicalRoot(canonicalRoot, canonicalTarget)) {
      return null;
    }
    if (stat.isSymbolicLink() && !isStrictlyInsideCanonicalRoot(canonicalRoot, canonicalTarget)) {
      return null;
    }
    return path.relative(canonicalRoot, canonicalTarget);
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
      return null;
    }
  }

  let cursor = path.dirname(candidate);
  while (true) {
    try {
      fs.lstatSync(cursor);
      let canonicalAncestor: string;
      try {
        canonicalAncestor = fs.realpathSync(cursor);
      } catch {
        return null;
      }
      if (!isInsideCanonicalRoot(canonicalRoot, canonicalAncestor)) {
        return null;
      }
      return lexicalRel;
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        return null;
      }
      const parent = path.dirname(cursor);
      if (parent === cursor) {
        return null;
      }
      cursor = parent;
    }
  }
}

function normalizeRiskLevel(raw: unknown): 'low' | 'medium' | 'high' {
  if (typeof raw !== 'string') {
    return 'medium';
  }
  const lowered = raw.trim().toLowerCase();
  if (lowered === 'low' || lowered === 'medium' || lowered === 'high') {
    return lowered;
  }
  return 'medium';
}

function extractStructuredJson(rawText: string): StructuredPayload | null {
  const trimmed = rawText.trim();
  if (!trimmed) {
    return null;
  }

  const fencedMatch = /```(?:aipa-proposals|json)?\s*\n([\s\S]*?)```/i.exec(trimmed);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  if (!candidate.startsWith('{')) {
    return null;
  }

  try {
    const parsed = JSON.parse(candidate) as unknown;
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
      return null;
    }
    return parsed as StructuredPayload;
  } catch {
    return null;
  }
}

function buildProposedAction(
  raw: RawProposal,
  workspace: string,
  executor: ActionExecutor,
): ProposedAction | null {
  const kind = typeof raw.kind === 'string' ? raw.kind.trim().toLowerCase() : '';
  const riskLevel = normalizeRiskLevel(raw.risk_level ?? raw.riskLevel);

  if (kind === 'command') {
    const command = typeof raw.command === 'string' ? raw.command.trim() : '';
    if (!command) {
      return null;
    }
    const title =
      typeof raw.title === 'string' && raw.title.trim().length > 0
        ? raw.title.trim()
        : `Run command: ${command}`;
    return {
      kind: 'command',
      title,
      command,
      riskLevel,
      execute: () => executor.runCommand(workspace, command),
    };
  }

  if (kind === 'file_edit') {
    const rawPath =
      typeof raw.file_path === 'string'
        ? raw.file_path
        : typeof raw.filePath === 'string'
          ? raw.filePath
          : '';
    const content = typeof raw.content === 'string' ? raw.content : null;
    const safeRelPath = resolveWorkspaceTarget(workspace, rawPath);
    if (!safeRelPath || content === null) {
      return null;
    }
    const title =
      typeof raw.title === 'string' && raw.title.trim().length > 0
        ? raw.title.trim()
        : `Edit file: ${safeRelPath}`;
    return {
      kind: 'file_edit',
      title,
      command: safeRelPath,
      riskLevel,
      execute: () => executor.applyFileEdit(workspace, safeRelPath, content),
    };
  }

  return null;
}

export function parseStructuredCopilotResponse(
  rawText: string,
  workspace: string,
  executor: ActionExecutor,
): CopilotRunResult {
  const structured = extractStructuredJson(rawText);
  if (!structured) {
    return {
      reply: rawText.trim(),
      proposals: [],
    };
  }

  const reply =
    typeof structured.reply === 'string' && structured.reply.trim().length > 0
      ? structured.reply.trim()
      : rawText.trim();

  const rawProposals = Array.isArray(structured.proposals) ? structured.proposals : [];
  const proposals: ProposedAction[] = [];

  for (const item of rawProposals) {
    if (typeof item !== 'object' || item === null) {
      continue;
    }
    const action = buildProposedAction(item as RawProposal, workspace, executor);
    if (action) {
      proposals.push(action);
    }
  }

  return { reply, proposals };
}

export class NodeActionExecutor implements ActionExecutor {
  async runCommand(workspace: string, command: string): Promise<string> {
    const cwd = workspace.trim() || process.cwd();
    const { stdout, stderr } = await execAsync(command, {
      cwd,
      timeout: COMMAND_TIMEOUT_MS,
      maxBuffer: COMMAND_MAX_BUFFER,
    });
    const combined = [stdout.trim(), stderr.trim()].filter(Boolean).join('\n');
    return combined || `Command completed: ${command}`;
  }

  async applyFileEdit(workspace: string, filePath: string, content: string): Promise<string> {
    const safeRelPath = resolveWorkspaceTarget(workspace, filePath);
    if (!safeRelPath) {
      throw new Error(`Refusing file edit outside workspace: ${filePath}`);
    }
    const canonicalBase = fs.realpathSync(path.resolve(workspace.trim()));
    const absoluteTarget = path.resolve(canonicalBase, safeRelPath);
    if (!isStrictlyInsideCanonicalRoot(canonicalBase, absoluteTarget)) {
      throw new Error(`Refusing file edit outside workspace: ${filePath}`);
    }
    await mkdir(path.dirname(absoluteTarget), { recursive: true });
    await writeFile(absoluteTarget, content, 'utf8');
    return `Updated ${safeRelPath} (${Buffer.byteLength(content, 'utf8')} bytes)`;
  }
}

export class VscodeCopilotRunner implements CopilotRunner {
  constructor(
    private readonly host: VscodeLmHost,
    private readonly executor: ActionExecutor = new NodeActionExecutor(),
  ) {}

  async getModelName(): Promise<string> {
    const models = await this.host.selectChatModels({ vendor: 'copilot' });
    if (models.length === 0) {
      return 'unavailable';
    }
    return models[0].id || models[0].name || 'copilot';
  }

  async runPrompt(request: CopilotRunRequest): Promise<CopilotRunResult> {
    const models = await this.host.selectChatModels({ vendor: 'copilot' });
    if (models.length === 0) {
      throw new Error('No GitHub Copilot chat model available in VS Code');
    }

    const model = models[0];
    const instruction = [
      'You are responding through the AIPA local coding bridge.',
      `Workspace: ${request.workspace || '(unspecified)'}`,
      'If you propose terminal commands or file edits, do NOT assume they were executed.',
      'Return a JSON object with shape {"reply": string, "proposals": [{"kind": "command"|"file_edit", "title": string, "command"?: string, "file_path"?: string, "content"?: string, "risk_level": "low"|"medium"|"high"}]}.',
      'If no command or file edit is needed, respond with plain text or an empty proposals array.',
      `User prompt:\n${request.prompt}`,
    ].join('\n\n');

    const tokenSource = this.host.createCancellationTokenSource();
    try {
      const response = await model.sendRequest(
        [this.host.createUserMessage(instruction)],
        {},
        tokenSource.token,
      );

      let rawText = '';
      for await (const fragment of response.text) {
        rawText += fragment;
      }

      const parsed = parseStructuredCopilotResponse(rawText, request.workspace, this.executor);
      return {
        ...parsed,
        model: model.id || model.name || 'copilot',
      };
    } finally {
      tokenSource.dispose();
    }
  }
}

export function createVscodeLmHost(vscodeApi: typeof vscode): VscodeLmHost {
  return {
    selectChatModels: (selector) => vscodeApi.lm.selectChatModels(selector),
    createUserMessage: (content) => vscodeApi.LanguageModelChatMessage.User(content),
    createCancellationTokenSource: () => new vscodeApi.CancellationTokenSource(),
  };
}
