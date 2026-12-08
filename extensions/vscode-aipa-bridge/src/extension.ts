import * as vscode from 'vscode';
import { BridgeServer } from './bridgeServer.js';
import { NodeActionExecutor, VscodeCopilotRunner, createVscodeLmHost } from './copilotAdapter.js';

let activeServer: BridgeServer | null = null;
let outputChannel: vscode.OutputChannel | null = null;

interface BridgeConfig {
  port: number;
  secret: string;
  autoStart: boolean;
  allowedWorkspaces: string[];
  allowedCommands: string[];
  allowCommandExecution: boolean;
}

function readBridgeConfig(): BridgeConfig {
  const cfg = vscode.workspace.getConfiguration('aipaBridge');
  const rawPort = cfg.get<number>('port', 8766);
  const port = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 8766;
  const configuredSecret = cfg.get<string>('secret', '').trim();
  const envSecret = (process.env.AIPA_COPILOT_BRIDGE_SECRET ?? '').trim();
  const autoStart = cfg.get<boolean>('autoStart', true);
  const configuredWorkspaces = cfg
    .get<string[]>('allowedWorkspaces', [])
    .map((entry) => entry.trim())
    .filter(Boolean);
  const openFolderWorkspaces = (vscode.workspace.workspaceFolders ?? []).map(
    (folder) => folder.uri.fsPath,
  );
  const allowedWorkspaces =
    configuredWorkspaces.length > 0 ? configuredWorkspaces : openFolderWorkspaces;
  const allowedCommands = cfg
    .get<string[]>('allowedCommands', [])
    .map((entry) => entry.trim())
    .filter(Boolean);
  const allowCommandExecution = cfg.get<boolean>('allowCommandExecution', true);

  return {
    port,
    secret: configuredSecret || envSecret,
    autoStart,
    allowedWorkspaces,
    allowedCommands,
    allowCommandExecution,
  };
}

function logLine(message: string): void {
  outputChannel?.appendLine(`[${new Date().toISOString()}] ${message}`);
}

async function startBridge(): Promise<void> {
  if (activeServer?.isRunning()) {
    const addr = activeServer.address();
    if (addr) {
      logLine(`Bridge already running on http://${addr.address}:${addr.port}`);
    }
    return;
  }

  const config = readBridgeConfig();
  if (!config.secret) {
    logLine(
      'Cannot start AIPA Copilot Bridge: configure aipaBridge.secret or AIPA_COPILOT_BRIDGE_SECRET.',
    );
    void vscode.window.showWarningMessage(
      'AIPA Copilot Bridge requires aipaBridge.secret to be configured before starting.',
    );
    return;
  }

  if (config.allowedWorkspaces.length === 0) {
    logLine(
      'Cannot start AIPA Copilot Bridge: open a workspace folder or configure aipaBridge.allowedWorkspaces.',
    );
    void vscode.window.showWarningMessage(
      'AIPA Copilot Bridge requires an open workspace folder or aipaBridge.allowedWorkspaces before starting.',
    );
    return;
  }

  const executor = new NodeActionExecutor({
    allowedWorkspaces: config.allowedWorkspaces,
    allowedCommands: config.allowedCommands,
    allowCommandExecution: config.allowCommandExecution,
  });
  const runner = new VscodeCopilotRunner(createVscodeLmHost(vscode), executor);
  const server = new BridgeServer({
    port: config.port,
    secret: config.secret,
    runner,
    allowedWorkspaces: config.allowedWorkspaces,
    requireAllowedWorkspaces: true,
    logger: logLine,
  });

  await server.start();
  activeServer = server;
}

async function stopBridge(): Promise<void> {
  if (!activeServer) {
    return;
  }
  const server = activeServer;
  activeServer = null;
  await server.stop();
  logLine('AIPA Copilot Bridge stopped.');
}

export async function activate(context: vscode.ExtensionContext): Promise<void> {
  outputChannel = vscode.window.createOutputChannel('AIPA Copilot Bridge');
  context.subscriptions.push(outputChannel);

  context.subscriptions.push(
    vscode.commands.registerCommand('aipaBridge.start', async () => {
      try {
        await startBridge();
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logLine(`Failed to start bridge: ${message}`);
        void vscode.window.showErrorMessage(`AIPA Copilot Bridge failed to start: ${message}`);
      }
    }),
    vscode.commands.registerCommand('aipaBridge.stop', async () => {
      await stopBridge();
    }),
    vscode.commands.registerCommand('aipaBridge.status', () => {
      const addr = activeServer?.address();
      const statusText = addr
        ? `AIPA Copilot Bridge running on http://${addr.address}:${addr.port}`
        : 'AIPA Copilot Bridge is stopped';
      void vscode.window.showInformationMessage(statusText);
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (!event.affectsConfiguration('aipaBridge')) {
        return;
      }
      try {
        if (activeServer?.isRunning()) {
          await stopBridge();
        }
        const updated = readBridgeConfig();
        if (updated.autoStart && updated.secret) {
          await startBridge();
        }
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logLine(`Failed to reload bridge configuration: ${message}`);
        void vscode.window.showErrorMessage(
          `AIPA Copilot Bridge failed to reload configuration: ${message}`,
        );
      }
    }),
  );

  const initialConfig = readBridgeConfig();
  if (initialConfig.autoStart && initialConfig.secret) {
    try {
      await startBridge();
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logLine(`Auto-start failed: ${message}`);
    }
  } else if (!initialConfig.secret) {
    logLine('Auto-start skipped: no bridge secret configured.');
  }
}

export async function deactivate(): Promise<void> {
  await stopBridge();
}
