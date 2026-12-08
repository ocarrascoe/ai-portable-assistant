import type React from 'react';
import type {
  AgentProvider,
  CapabilitiesResponse,
  AipaBrokerClient,
  SecurityProfile,
  TrackerProvider,
} from '../api/aipaClient';
import type { SavedProfile } from '../store/useProfileStore';
import type { AppTheme } from '../theme/themes';

export interface CustomExtensionRenderProps {
  theme: AppTheme;
  client: AipaBrokerClient;
  capabilities: CapabilitiesResponse;
  activeProfile: SavedProfile;
}

export interface CustomExtensionDefinition {
  id: string;
  title: string;
  subtitle?: string;
  enterpriseSafe: boolean;
  render: (props: CustomExtensionRenderProps) => React.ReactElement | null;
}

export const CUSTOM_MODULES: CustomExtensionDefinition[] = [];

export type RepoWorkflowMode = 'keep_fork_branch' | 'detach_own_repo' | 'skip';
export type VisibilityScope = 'public' | 'private' | 'ask';

export interface CustomizationIdea {
  id: string;
  label: string;
  enterpriseSafe: boolean;
  goalPrompt: string;
}

export const CUSTOMIZATION_IDEAS: readonly CustomizationIdea[] = [
  {
    id: 'ci-monitor',
    label: 'Monitor de CI y PRs',
    enterpriseSafe: true,
    goalPrompt:
      'Anade un modulo para revisar el estado de CI/CD y Pull Requests pendientes de mi equipo y mostrarlo en Modulos.',
  },
  {
    id: 'sprint-digest',
    label: 'Resumen diario de tareas',
    enterpriseSafe: true,
    goalPrompt:
      'Crea un resumen diario accionable con las tareas abiertas de mi tracker y botones para despacharlas directo al agente.',
  },
  {
    id: 'notes-inbox',
    label: 'Buzon de notas Markdown',
    enterpriseSafe: true,
    goalPrompt:
      'Implementa un modulo ligero para guardar notas por voz en un archivo Markdown del workspace permitido.',
  },
  {
    id: 'personal-home',
    label: 'Domotica / Metricas personales',
    enterpriseSafe: false,
    goalPrompt:
      'Quiero construir un modulo personal aislado para controlar mis dispositivos locales o panel de metricas personales.',
  },
];

export function resolveAvailableCustomizationIdeas(profile: SecurityProfile): CustomizationIdea[] {
  if (profile === 'enterprise_safe') {
    return CUSTOMIZATION_IDEAS.filter((idea) => idea.enterpriseSafe);
  }
  return [...CUSTOMIZATION_IDEAS];
}

export function resolveActiveCustomModules(
  capabilities: CapabilitiesResponse,
  modules: readonly CustomExtensionDefinition[] = CUSTOM_MODULES,
): CustomExtensionDefinition[] {
  const isEnterpriseSafe =
    capabilities.features.enterprise_safe || capabilities.profile === 'enterprise_safe';
  const enabledIds = new Set(capabilities.extensions ?? []);

  return modules.filter(
    (mod) => enabledIds.has(mod.id) && (!isEnterpriseSafe || mod.enterpriseSafe),
  );
}

export interface CustomizationPromptParams {
  assistantName?: string;
  profile: SecurityProfile;
  agentProvider: AgentProvider | string;
  trackerProvider: TrackerProvider | string;
  goal?: string;
  repoWorkflow?: RepoWorkflowMode;
  visibility?: VisibilityScope;
}

function formatAgentLabel(provider: string): string {
  const normalized = provider.trim().toLowerCase();
  if (normalized === 'copilot' || normalized === 'github-copilot') return 'GitHub Copilot';
  if (normalized === 'antigravity') return 'Antigravity';
  return provider || 'tu agente conectado';
}

function formatRepoWorkflowLine(mode: RepoWorkflowMode | undefined): string | null {
  if (mode === 'keep_fork_branch') {
    return 'Flujo Git elegido: mantener enlace con ai-portable-assistant mediante fork y rama propia (scripts/aipa-detach-repo.sh --mode fork-branch) para poder traer mejoras o compartir PRs.';
  }
  if (mode === 'detach_own_repo') {
    return 'Flujo Git elegido: desligar de la plantilla ai-portable-assistant hacia un repositorio propio independiente usando scripts/aipa-detach-repo.sh --mode detach --origin <URL_REPO>.';
  }
  return null;
}

function formatVisibilityLine(visibility: VisibilityScope | undefined): string {
  if (visibility === 'public') {
    return 'Visibilidad prevista: PUBLICO / compartible (cero datos personales, IPs privadas ni rutas locales; declara allowed_in_enterprise_safe() con rigor y deja listo para fork/PR).';
  }
  if (visibility === 'private') {
    return 'Visibilidad prevista: PRIVADO / repositorio propio (aislado en tu repo privado; guia al usuario para separar/subir a su repo privado con scripts/aipa-detach-repo.sh --mode detach sin exponer secretos).';
  }
  return 'Visibilidad pendiente de definir: pregunta en la entrevista inicial si este modulo sera PUBLICO (reutilizable / PR al proyecto base) o PRIVADO (integracion personal o de empresa en su propio repo) y guialo antes de subir cambios.';
}

export function buildCustomizationPrompt(params: CustomizationPromptParams): string {
  const assistantName = params.assistantName?.trim() || 'AIPA';
  const agentLabel = formatAgentLabel(params.agentProvider);
  const isEnterprise = params.profile === 'enterprise_safe';
  const profileRules = isEnterprise
    ? 'Perfil activo: enterprise_safe. Obligatorio: solo repositorios y APIs corporativos, respetar ALLOWED_WORKSPACES, notificaciones ciegas (Blind Push sin codigo ni rutas), transcripcion offline unicamente, prohibido conectar Notion o nubes personales.'
    : 'Perfil activo: personal. Puedes integrar herramientas personales compatibles, manteniendo todos los secretos exclusivamente en .env o Keychain y las rutas protegidas por token.';

  const goalLine = params.goal?.trim()
    ? `Objetivo inicial indicado por el usuario: ${params.goal.trim()}`
    : 'Objetivo inicial: pendiente de definir durante la entrevista breve.';

  const repoLine = formatRepoWorkflowLine(params.repoWorkflow);
  const visibilityLine = formatVisibilityLine(params.visibility);

  return [
    `Actua como arquitecto autonomo de AI Portable Assistant (AIPA), operando el asistente "${assistantName}" con ${agentLabel}.`,
    'Regla de cero configuracion manual post-onboarding: el usuario no debe tocar codigo ni ejecutar comandos manualmente despues de terminar el onboarding.',
    'Antes de proponer o editar archivos:',
    '1. Lee AGENTS.md y docs/BUILD_YOUR_ASSISTANT.md para seguir las reglas modulares, de visibilidad y de seguridad.',
    '2. Haz una entrevista breve al usuario (maximo 3 preguntas concretas): objetivo exacto, si el modulo sera PUBLICO o PRIVADO al subirlo, y alcance movil/backend.',
    `3. Respeta estrictamente las reglas del perfil activo. ${profileRules}`,
    `Contexto actual -> Asistente: ${assistantName} | Perfil: ${params.profile} | Agente: ${agentLabel} | Tracker: ${params.trackerProvider}.`,
    goalLine,
    visibilityLine,
    ...(repoLine ? [repoLine] : []),
    'Cuando el usuario confirme el alcance, ejecuta todo de principio a fin con TDD:',
    '- Backend Rust modular: crea un ExtensionModule en apps/broker-rs/src/extensions/ montado bajo /v1/ext/<id>/* detras de verify_token y declara allowed_in_enterprise_safe().',
    '- Movil modular: crea la vista en apps/mobile/src/extensions/ y registrala en apps/mobile/src/extensions/registry.ts (CUSTOM_MODULES) con su id correspondiente.',
    '- Guia Git Publico vs Privado: indica claramente si debe ir a fork/rama publica o repo privado (scripts/aipa-detach-repo.sh) sin hacer push sin confirmacion explicita.',
    '- Cierre completo: corre tests y linters, recompila/reinicia el broker si tocaste Rust y despliega al dispositivo si tocaste movil, sin emojis ni secretos hardcoded.',
  ].join('\n');
}
