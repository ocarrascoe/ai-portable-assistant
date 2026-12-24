import * as vscode from 'vscode';
import { BridgeServer } from './bridgeServer.js';
import { NodeActionExecutor, VscodeCopilotRunner, createVscodeLmHost } from './copilotAdapter.js';
import { decodeProfileSecret, encodeProfileSecret, parseBridgeProfiles, requireDistinctProfileSecrets } from './profileConfig.js';

const activeServers = new Map<string, BridgeServer>();
let outputChannel: vscode.OutputChannel | null = null;
let extensionSecrets: vscode.SecretStorage | null = null;
let lifecycle: Promise<void> = Promise.resolve();

const SECRET_STORAGE_KEY = 'aipaBridge.secret';

interface BridgeConfig {
  id: string;
  port: number;
  secret: string;
  usedLegacyPlaintextSecret: boolean;
  allowedWorkspaces: string[];
  allowedCommands: string[];
  allowCommandExecution: boolean;
  requireLocalConfirmation: boolean;
}

function serializeLifecycle(action: () => Promise<void>): Promise<void> {
  const result = lifecycle.then(action);
  lifecycle = result.catch(() => {});
  return result;
}

function profileSecretKey(id: string): string {
  return `${SECRET_STORAGE_KEY}.profile.${id}`;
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
    id: 'default',
    port,
    secret,
    usedLegacyPlaintextSecret,
    allowedWorkspaces,
    allowedCommands,
    allowCommandExecution,
    requireLocalConfirmation,
  };
}

function readProfileDefinitions() {
  const cfg = vscode.workspace.getConfiguration('aipaBridge');
  const configured = cfg.inspect<unknown>('profiles')?.globalValue;
  if (configured === undefined) return null;
  const profiles = parseBridgeProfiles(configured);
  if (profiles.length === 0) {
    throw new Error('Configured bridge profiles are empty; remove the setting to use the legacy bridge.');
  }
  return profiles;
}

async function readBridgeConfigs(): Promise<BridgeConfig[]> {
  const profiles = readProfileDefinitions();
  if (profiles === null) return [await readBridgeConfig()];
  const storage = extensionSecrets;
  if (!storage) throw new Error('VS Code SecretStorage is unavailable.');
  const secrets = await Promise.all(profiles.map(async (profile) =>
    decodeProfileSecret(profile, await storage.get(profileSecretKey(profile.id))),
  ));
  requireDistinctProfileSecrets(secrets);
  return profiles.map((profile, index) => ({
    ...profile,
    secret: secrets[index],
    usedLegacyPlaintextSecret: false,
    allowedCommands: [],
    allowCommandExecution: false,
    requireLocalConfirmation: true,
  }));
}

function logLine(message: string): void {
  outputChannel?.appendLine(`[${new Date().toISOString()}] ${message}`);
}

async function startBridge(): Promise<void> {
  if (activeServers.size > 0) {
    logLine('AIPA Copilot Bridge is already running.');
    return;
  }

  const configs = await readBridgeConfigs();
  try {
    for (const config of configs) {
      const server = await startOneBridge(config);
      activeServers.set(config.id, server);
    }
  } catch (error) {
    await stopBridge();
    throw error;
  }
}

async function startOneBridge(config: BridgeConfig): Promise<BridgeServer> {
  if (!config.secret) {
    logLine(
      'Cannot start AIPA Copilot Bridge: set secret via "AIPA Bridge: Set Secret (Keychain)" or AIPA_COPILOT_BRIDGE_SECRET.',
    );
    void vscode.window.showWarningMessage(
      'AIPA Copilot Bridge requires a bridge secret in VS Code SecretStorage or AIPA_COPILOT_BRIDGE_SECRET.',
    );
    throw new Error('Bridge secret is missing.');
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
    throw new Error('Bridge allowed workspaces are missing.');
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
            `AIPA bridge ${config.id}: remote approval request (${interaction.kind}, risk=${interaction.risk_level}) in ${workspace}: ${detail}`,
            { modal: true },
            'Approve',
          );
          return choice === 'Approve';
        }
      : undefined,
    logger: (message) => logLine(`[${config.id}] ${message}`),
  });

  await server.start();
  return server;
}

async function stopBridge(): Promise<void> {
  const servers = [...activeServers.values()];
  activeServers.clear();
  const outcomes = await Promise.allSettled(servers.map((server) => server.stop()));
  const failed = outcomes.find((outcome): outcome is PromiseRejectedResult => outcome.status === 'rejected');
  if (failed) throw failed.reason;
  logLine('AIPA Copilot Bridge stopped.');
}

export async function activate(context: Pick<vscode.ExtensionContext, 'secrets' | 'subscriptions'>): Promise<void> {
  extensionSecrets = context.secrets;
  outputChannel = vscode.window.createOutputChannel('AIPA Copilot Bridge');
  context.subscriptions.push(outputChannel);

  context.subscriptions.push(
    vscode.commands.registerCommand('aipaBridge.setSecret', async () => {
      let saved = false;
      try {
        const profiles = readProfileDefinitions();
        const selected = profiles !== null
          ? await vscode.window.showQuickPick(
            profiles.map(({ id, port }) => ({ label: id, description: `127.0.0.1:${port}` })),
            { placeHolder: 'Select the bridge profile for this secret' },
          )
          : undefined;
        if (profiles !== null && !selected) return;
        const value = await vscode.window.showInputBox({
          prompt: `Enter the ${selected?.label ?? 'default'} bridge secret (stored in VS Code SecretStorage)`,
          password: true,
          ignoreFocusOut: true,
        });
        if (!value || !value.trim()) return;
        await serializeLifecycle(async () => {
          const currentProfiles = readProfileDefinitions();
          if (selected ? !currentProfiles?.some(({ id }) => id === selected.label) : currentProfiles !== null) {
            throw new Error('Bridge profiles changed; select the profile again.');
          }
          const currentProfile = currentProfiles?.find(({ id }) => id === selected?.label);
          await context.secrets.store(
            currentProfile ? profileSecretKey(currentProfile.id) : SECRET_STORAGE_KEY,
            currentProfile ? encodeProfileSecret(currentProfile, value.trim()) : value.trim(),
          );
          saved = true;
          const legacyServer = currentProfiles === null ? activeServers.get('default') : undefined;
          if (legacyServer?.isRunning()) {
            legacyServer.updateSecret(value.trim());
          } else {
            await stopBridge();
            await startBridge();
          }
        });
        logLine('Bridge secret stored in VS Code SecretStorage.');
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        const detail = saved ? `Secret saved, but bridges could not start: ${message}` : message;
        logLine(`Failed to configure bridge secret: ${detail}`);
        void vscode.window.showErrorMessage(`AIPA Copilot Bridge: ${detail}`);
      }
    }),
    vscode.commands.registerCommand('aipaBridge.start', async () => {
      try {
        await serializeLifecycle(startBridge);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logLine(`Failed to start bridge: ${message}`);
        void vscode.window.showErrorMessage(`AIPA Copilot Bridge failed to start: ${message}`);
      }
    }),
    vscode.commands.registerCommand('aipaBridge.stop', async () => {
      try {
        await serializeLifecycle(stopBridge);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logLine(`Failed to stop bridge: ${message}`);
        void vscode.window.showErrorMessage(`AIPA Copilot Bridge failed to stop: ${message}`);
      }
    }),
    vscode.commands.registerCommand('aipaBridge.status', () => {
      const running = [...activeServers.entries()].map(([id, server]) => {
        const addr = server.address();
        return addr ? `${id}: http://${addr.address}:${addr.port}` : `${id}: stopped`;
      });
      const statusText = running.length > 0 ? running.join('\n') : 'AIPA Copilot Bridge is stopped';
      void vscode.window.showInformationMessage(statusText);
    }),
    vscode.workspace.onDidChangeConfiguration(async (event) => {
      if (!event.affectsConfiguration('aipaBridge')) {
        return;
      }
      try {
        await serializeLifecycle(async () => {
          await stopBridge();
          const cfg = vscode.workspace.getConfiguration('aipaBridge');
          if (readGlobalSetting<boolean>(cfg, 'autoStart', true)) await startBridge();
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        logLine(`Failed to reload bridge configuration: ${message}`);
        void vscode.window.showErrorMessage(
          `AIPA Copilot Bridge failed to reload configuration: ${message}`,
        );
      }
    }),
  );

  try {
    const cfg = vscode.workspace.getConfiguration('aipaBridge');
    if (readGlobalSetting<boolean>(cfg, 'autoStart', true)) {
      const profiles = readProfileDefinitions();
      const legacy = profiles === null ? await readBridgeConfig() : null;
      if (profiles !== null || legacy?.secret) {
        await serializeLifecycle(startBridge);
      } else {
        logLine('Auto-start skipped: no bridge secret configured.');
      }
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    logLine(`Auto-start failed: ${message}`);
    void vscode.window.showErrorMessage(`AIPA Copilot Bridge failed to start: ${message}`);
  }
}

export async function deactivate(): Promise<void> {
  await serializeLifecycle(stopBridge);
}
