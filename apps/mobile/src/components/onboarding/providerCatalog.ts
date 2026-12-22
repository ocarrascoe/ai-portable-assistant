import type { AgentProvider } from '../../api/aipaClient';

export interface AgentProviderOption {
  id: AgentProvider;
  title: string;
  description: string;
  setupHint: string;
  setupCommand: string;
}

export const AGENT_PROVIDER_OPTIONS: AgentProviderOption[] = [
  {
    id: 'copilot',
    title: 'GitHub Copilot',
    description: 'Puente local seguro via AIPA Copilot Bridge en VS Code.',
    setupHint:
      'En el Mac/PC: guarda el secreto con "AIPA Bridge: Set Secret (Keychain)" y manten requireLocalConfirmation en true.',
    setupCommand: 'aipa-broker setup --agent copilot',
  },
  {
    id: 'antigravity',
    title: 'Antigravity',
    description: 'Sesiones locales del daemon Antigravity con conversacion ancla.',
    setupHint:
      'En el Mac/PC: abre Antigravity y ejecuta el comando para detectar daemon/hub_*.json y generar tu URI aipa://pair.',
    setupCommand: 'aipa-broker setup --agent antigravity',
  },
  {
    id: 'claude',
    title: 'Claude Code',
    description: 'Adaptador CLI local (claude -p) confinado al workspace permitido.',
    setupHint:
      'En el Mac/PC: autentica Claude Code CLI localmente (nunca exportes claves al movil).',
    setupCommand: 'aipa-broker setup --agent claude',
  },
  {
    id: 'codex',
    title: 'OpenAI Codex',
    description: 'Adaptador CLI local (codex exec) confinado al workspace permitido.',
    setupHint:
      'En el Mac/PC: autentica Codex CLI localmente (nunca exportes claves al movil).',
    setupCommand: 'aipa-broker setup --agent codex',
  },
  {
    id: 'custom',
    title: 'Otro (CLI propio)',
    description: 'Envoltorio CLI local configurado en el host mediante AIPA_CUSTOM_AGENT_BIN.',
    setupHint:
      'En el Mac/PC: apunta AIPA_CUSTOM_AGENT_BIN a un ejecutable propio confinado a allowed_workspaces.',
    setupCommand: 'aipa-broker setup --agent custom',
  },
];

export function getAgentProviderOption(id: AgentProvider): AgentProviderOption {
  return AGENT_PROVIDER_OPTIONS.find((item) => item.id === id) ?? AGENT_PROVIDER_OPTIONS[0];
}

export function buildPairingAssistantPrompt(params: {
  assistantName: string;
  agentProvider: AgentProvider;
  profile: 'enterprise_safe' | 'personal';
}): string {
  const cleanName = params.assistantName.trim() || 'AIPA';
  const option = getAgentProviderOption(params.agentProvider);
  return [
    `Configura y deja listo el broker local de AI Portable Assistant para "${cleanName}" (perfil ${params.profile}, proveedor ${option.title}).`,
    `1. Ejecuta "${option.setupCommand}" (o verifica que el broker ya este corriendo en 127.0.0.1:8765).`,
    `2. Configura HTTPS privado con "tailscale serve --bg http://127.0.0.1:8765" si Tailscale esta disponible.`,
    `3. Copia el URI de vinculacion al portapapeles con "cat ~/.aipa/pairing.uri | pbcopy" y confirmame cuando este listo (sin imprimir el token en el chat).`,
  ].join('\n');
}

export function buildRebrandCommand(assistantName: string): string {
  const cleanName = (assistantName.trim() || 'AIPA').replace(/"/g, '');
  return `AIPA_APP_NAME="${cleanName}" bash scripts/deploy_apple_devices.sh --profile free --configuration Release --devices iphone --clean`;
}
