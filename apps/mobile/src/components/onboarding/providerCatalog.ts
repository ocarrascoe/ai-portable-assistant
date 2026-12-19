import type { AgentProvider } from '../../api/aipaClient';

export interface AgentProviderOption {
  id: AgentProvider;
  title: string;
  description: string;
  setupHint: string;
}

export const AGENT_PROVIDER_OPTIONS: AgentProviderOption[] = [
  {
    id: 'copilot',
    title: 'GitHub Copilot',
    description: 'Puente local seguro via AIPA Copilot Bridge en VS Code.',
    setupHint:
      'En el Mac/PC: ejecuta "aipa-broker setup --agent copilot", guarda el secreto con "AIPA Bridge: Set Secret (Keychain)" y mantén requireLocalConfirmation en true.',
  },
  {
    id: 'antigravity',
    title: 'Antigravity',
    description: 'Sesiones locales del daemon Antigravity con conversacion ancla.',
    setupHint:
      'En el Mac/PC: abre Antigravity, ejecuta "aipa-broker setup --agent antigravity" (detecta daemon/hub_*.json), empareja con el codigo de un solo uso y abre la conversacion ancla.',
  },
  {
    id: 'claude',
    title: 'Claude Code',
    description: 'Adaptador CLI local (claude -p) confinado al workspace permitido.',
    setupHint:
      'En el Mac/PC: instala y autentica Claude Code CLI localmente (nunca exportes claves al movil) y configura AIPA_CLAUDE_BIN si no esta en PATH.',
  },
  {
    id: 'codex',
    title: 'OpenAI Codex',
    description: 'Adaptador CLI local (codex exec) confinado al workspace permitido.',
    setupHint:
      'En el Mac/PC: instala y autentica Codex CLI localmente (nunca exportes claves al movil) y configura AIPA_CODEX_BIN si no esta en PATH.',
  },
  {
    id: 'custom',
    title: 'Otro (CLI propio)',
    description: 'Envoltorio CLI local configurado en el host mediante AIPA_CUSTOM_AGENT_BIN.',
    setupHint:
      'En el Mac/PC: apunta AIPA_CUSTOM_AGENT_BIN a un binario ejecutable propio dentro del host. Todas las sesiones siguen confinadas a allowed_workspaces.',
  },
];

export function getAgentProviderOption(id: AgentProvider): AgentProviderOption {
  return AGENT_PROVIDER_OPTIONS.find((item) => item.id === id) ?? AGENT_PROVIDER_OPTIONS[0];
}
