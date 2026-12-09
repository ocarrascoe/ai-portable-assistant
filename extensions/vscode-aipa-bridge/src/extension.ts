import * as vscode from 'vscode';
import { BridgeServer } from './bridgeServer.js';
import { NodeActionExecutor, VscodeCopilotRunner, createVscodeLmHost } from './copilotAdapter.js';

let activeServer: BridgeServer | null = null;
let outputChannel: vscode.OutputChannel | null = null;
let extensionSecrets: vscode.SecretStorage | null = null;

const SECRET_STORAGE_KEY = 'aipaBridge.secret';

interface BridgeConfig {
  port: number;
  secret: string;
  usedLegacyPlaintextSecret: boolean;
  autoStart: boolean;
  allowedWorkspaces: string[];
  allowedCommands: string[];
  allowCommandExecution: boolean;
  requireLocalConfirmation: boolean;
}

function readGlobalSetting<T>(
  cfg: vscode.WorkspaceConfiguration,
  key: string,
  fallback: T,
): T {
  const inspected = cfg.inspect<T>(key);
  // Strictly read User/Application scope only so untrusted repository `.vscode/settings.json`
  // can NEVER enable remote commands, disable local confirmation, or alter allowlists.
  return inspected?.globalValue !== undefined ? inspected.globalValue : fallback;
}

async function readBridgeConfig(): Promise<BridgeConfig> {
  const cfg = vscode.workspace.getConfiguration('aipaBridge');
  const rawPort = readGlobalSetting<number>(cfg, 'port', 8766);
  const port = Number.isInteger(rawPort) && rawPort >= 1024 && rawPort <= 65535 ? rawPort : 8766;
  const storedSecret = ((await extensionSecrets?.get(SECRET_STORAGE_KEY)) ?? '').trim();
  const envSecret = (process.env.AIPA_COPILOT_BRIDGE_SECRET ?? '').trim();
  const legacySettingSecret = readGlobalSetting<string>(cfg, 'secret', '').trim();
  const secret = storedSecret || envSecret || legacySettingSecret;
  const usedLegacyPlaintextSecret = !storedSecret && !envSecret && legacySettingSecret.length > 0;
  const autoStart = readGlobalSetting<boolean>(cfg, 'autoStart', true);
  const configuredWorkspaces = readGlobalSetting<string[]>(cfg, 'allowedWorkspaces', [])
    .map((entry) => entry.trim())
    .filter(Boolean);
  const openFolderWorkspaces = (vscode.workspace.workspaceFolders ?? []).map(
    (folder) => folder.uri.fsPath,
  );
  const allowedWorkspaces =
    configuredWorkspaces.length > 0 ? configuredWorkspaces : openFolderWorkspaces;
  const allowedCommands = readGlobalSetting<string[]>(cfg, 'allowedCommands', [])
    .map((entry) => entry.trim())
    .filter(Boolean);
  const allowCommandExecution = readGlobalSetting<boolean>(cfg, 'allowCommandExecution', false);
  const requireLocalConfirmation = readGlobalSetting<boolean>(
    cfg,
    'requireLocalConfirmation',
    true,
  );

  return {
    port,
    secret,
    usedLegacyPlaintextSecret,
    autoStart,
    allowedWorkspaces,
    allowedCommands,
    allowCommandExecution,
    requireLocalConfirmation,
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

  const config = await readBridgeConfig();
  if (!config.secret) {
    logLine(
      'Cannot start AIPA Copilot Bridge: set secret via "AIPA Bridge: Set Secret (Keychain)" or AIPA_COPILOT_BRIDGE_SECRET.',
    );
    void vscode.window.showWarningMessage(
      'AIPA Copilot Bridge requires a bridge secret in VS Code SecretStorage or AIPA_COPILOT_BRIDGE_SECRET.',
    );
    return;
  }
  if (config.usedLegacyPlaintextSecret) {
    logLine(
      'Warning: aipaBridge.secret is configured in plaintext settings.json. Run "AIPA Bridge: Set Secret (Keychain)" to migrate to SecretStorage.',
    );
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
    confirmLocalAction: config.requireLocalConfirmation
      ? async (interaction, workspace) => {
          const detail =
            interaction.command || interaction.file_path || interaction.title;
          const choice = await vscode.window.showWarningMessage(
            `AIPA remote approval request (${interaction.kind}, risk=${interaction.risk_level}) in ${workspace}: ${detail}`,
            { modal: true },
            'Approve',
          );
          return choice === 'Approve';
        }
      : undefined,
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
  extensionSecrets = context.secrets;
  outputChannel = vscode.window.createOutputChannel('AIPA Copilot Bridge');
  context.subscriptions.push(outputChannel);

  context.subscriptions.push(
    vscode.commands.registerCommand('aipaBridge.setSecret', async () => {
      const value = await vscode.window.showInputBox({
        prompt: 'Enter the AIPA Copilot Bridge secret (stored securely in OS Keychain)',
        password: true,
        ignoreFocusOut: true,
      });
      if (!value || !value.trim()) {
        return;
      }
      await context.secrets.store(SECRET_STORAGE_KEY, value.trim());
      logLine('Bridge secret stored in VS Code SecretStorage.');
      if (activeServer?.isRunning()) {
        activeServer.updateSecret(value.trim());
      } else {
        await startBridge();
      }
    }),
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
        const updated = await readBridgeConfig();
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

  const initialConfig = await readBridgeConfig();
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
