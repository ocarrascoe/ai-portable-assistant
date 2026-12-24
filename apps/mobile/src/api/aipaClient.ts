import { z } from 'zod';

export const SecurityProfileSchema = z.enum(['enterprise_safe', 'personal']);
export type SecurityProfile = z.infer<typeof SecurityProfileSchema>;

export const AgentProviderSchema = z.enum([
  'copilot',
  'antigravity',
  'claude',
  'codex',
  'custom',
]);
export type AgentProvider = z.infer<typeof AgentProviderSchema>;

export const TrackerProviderSchema = z.enum(['jira', 'notion', 'local_markdown', 'none']);
export type TrackerProvider = z.infer<typeof TrackerProviderSchema>;

export const HealthResponseSchema = z.object({
  status: z.string(),
});
export type HealthResponse = z.infer<typeof HealthResponseSchema>;

export const CapabilitiesFeaturesSchema = z.object({
  voice: z.boolean(),
  trackers: z.boolean(),
  enterprise_safe: z.boolean(),
});
export type CapabilitiesFeatures = z.infer<typeof CapabilitiesFeaturesSchema>;

export const AgentStatusSchema = z.object({
  id: z.string(),
  connected: z.boolean(),
  default: z.boolean().default(false),
});
export type AgentStatus = z.infer<typeof AgentStatusSchema>;

export const CapabilitiesResponseSchema = z.object({
  profile: SecurityProfileSchema,
  agent_provider: z.string(),
  tracker_provider: z.string(),
  agent_connected: z.boolean(),
  features: CapabilitiesFeaturesSchema,
  extensions: z.array(z.string()).default([]),
  // Every agent enabled on the broker (e.g. company Copilot + personal Antigravity).
  agents: z.array(AgentStatusSchema).default([]),
});
export const CapabilitiesSchema = CapabilitiesResponseSchema;
export type CapabilitiesResponse = z.infer<typeof CapabilitiesResponseSchema>;

export const OnboardingPairResponseSchema = z.object({
  paired: z.boolean(),
  device_id: z.string(),
  profile: SecurityProfileSchema,
  agent_provider: z.string(),
  tracker_provider: z.string(),
  agent_connected: z.boolean(),
  features: CapabilitiesFeaturesSchema,
  paired_at: z.string(),
});
export type OnboardingPairResponse = z.infer<typeof OnboardingPairResponseSchema>;

export const SessionStatusSchema = z.enum(['idle', 'running', 'waiting', 'error']);
export type SessionStatus = z.infer<typeof SessionStatusSchema>;

export const InteractionQuestionSchema = z.object({
  question: z.string(),
  options: z.array(z.string()).default([]),
  is_multi_select: z.boolean().default(false),
});
export type InteractionQuestion = z.infer<typeof InteractionQuestionSchema>;

export const PendingInteractionSchema = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  command: z.string().nullable().optional(),
  file_path: z.string().nullable().optional(),
  preview: z.string().nullable().optional(),
  risk_level: z.string(),
  questions: z.array(InteractionQuestionSchema).default([]),
  approval_nonce: z.string().nullable().optional(),
  approval_expires_at: z.string().nullable().optional(),
  action_sha256: z.string().nullable().optional(),
});
export type PendingInteraction = z.infer<typeof PendingInteractionSchema>;

export interface ApprovalProofPayload {
  device_id: string;
  nonce: string;
  signature: string;
}

export const AgentSessionSchema = z.object({
  id: z.string(),
  title: z.string(),
  workspace: z.string(),
  status: SessionStatusSchema,
  provider: z.string(),
  pending_interactions: z.array(PendingInteractionSchema).default([]),
  updated_at: z.string().default(''),
  is_subagent: z.boolean().default(false),
  parent_session_id: z.string().nullable().optional(),
  step_count: z.number().default(0),
  model: z.string().nullable().optional(),
  preview: z.string().nullable().optional(),
  pinned: z.boolean().optional().default(false),
  archived: z.boolean().optional().default(false),
});
export type AgentSession = z.infer<typeof AgentSessionSchema>;

export const SessionAnnotationsPatchResponseSchema = z.object({
  ok: z.boolean(),
  session_id: z.string(),
  title: z.string().nullable().optional(),
  pinned: z.boolean().nullable().optional(),
  archived: z.boolean().nullable().optional(),
});

export const ForkSessionResponseSchema = z.object({
  ok: z.boolean(),
  source_session_id: z.string(),
  new_session_id: z.string(),
});
export type ForkSessionResponse = z.infer<typeof ForkSessionResponseSchema>;

export const QuotaModelSchema = z.object({
  id: z.string(),
  name: z.string(),
  badge: z.string().default(''),
  remaining_percent: z.number(),
  reset_in_human: z.string().nullable().optional(),
  is_preferred: z.boolean().optional().default(false),
});
export type QuotaModelItem = z.infer<typeof QuotaModelSchema>;

export const QuotaResponseSchema = z.object({
  available: z.boolean().default(false),
  plan_name: z.string().default(''),
  models: z.array(QuotaModelSchema).default([]),
});
export type QuotaResponse = z.infer<typeof QuotaResponseSchema>;

export const SessionsListResponseSchema = z.object({
  sessions: z.array(AgentSessionSchema),
});

export const QuestionDataSchema = z.object({
  question: z.string(),
  options: z.array(z.string()).default([]),
  is_multi_select: z.boolean().optional().default(false),
  answered: z.boolean().optional(),
  selected_answer: z.string().nullable().optional(),
});
export type QuestionData = z.infer<typeof QuestionDataSchema>;

export const TranscriptMessageSchema = z.object({
  id: z.string(),
  role: z.string(),
  content: z.string(),
  timestamp: z.string(),
  step_type: z.string().nullable().optional(),
  question_data: QuestionDataSchema.nullable().optional(),
  image_url: z.string().nullable().optional(),
});
export type TranscriptMessage = z.infer<typeof TranscriptMessageSchema>;

export const TranscriptResponseSchema = z.object({
  session_id: z.string(),
  messages: z.array(TranscriptMessageSchema),
  total_count: z.number().optional().default(0),
  has_more: z.boolean().optional().default(false),
  is_running: z.boolean().optional().default(false),
  current_action: z.string().nullable().optional(),
});
export type TranscriptResponse = z.infer<typeof TranscriptResponseSchema>;

export const ArtifactSummarySchema = z.object({
  name: z.string(),
  title: z.string(),
  size_bytes: z.number().default(0),
  modified_at: z.string().default(''),
});
export type ArtifactSummary = z.infer<typeof ArtifactSummarySchema>;

export const ArtifactsListResponseSchema = z.object({
  session_id: z.string(),
  artifacts: z.array(ArtifactSummarySchema).default([]),
});

export const ArtifactDetailSchema = z.object({
  name: z.string(),
  title: z.string(),
  content: z.string(),
  size_bytes: z.number().default(0),
});
export type ArtifactDetail = z.infer<typeof ArtifactDetailSchema>;

export const SavedAttachmentSchema = z.object({
  filename: z.string(),
  path: z.string(),
  url: z.string(),
  size_bytes: z.number(),
  kind: z.string(),
});
export type SavedAttachment = z.infer<typeof SavedAttachmentSchema>;

export const SetModelResponseSchema = z.object({
  ok: z.boolean(),
  session_id: z.string(),
  model: z.string(),
});

export const SendMessageResponseSchema = AgentSessionSchema.extend({
  reply: z.string().nullable().optional(),
});
export type SendMessageResponse = z.infer<typeof SendMessageResponseSchema>;

export const RespondInteractionResponseSchema = AgentSessionSchema.extend({
  ok: z.boolean(),
  reply: z.string().nullable().optional(),
});
export type RespondInteractionResponse = z.infer<typeof RespondInteractionResponseSchema>;

export const StateStreamEventSchema = z.object({
  event_type: z.string(),
  session_id: z.string(),
  status: SessionStatusSchema,
  summary: z.string(),
  pending_count: z.number(),
  timestamp: z.string(),
});
export type StateStreamEvent = z.infer<typeof StateStreamEventSchema>;

export const NotificationHistoryEntrySchema = z.object({
  id: z.string(),
  conversation_id: z.string(),
  title: z.string(),
  workspace: z.string(),
  kind: z.string(),
  summary: z.string(),
  created_at: z.string(),
  read: z.boolean(),
});
export type NotificationHistoryEntry = z.infer<typeof NotificationHistoryEntrySchema>;

export const NotificationHistoryResponseSchema = z.object({
  items: z.array(NotificationHistoryEntrySchema).default([]),
  unread_count: z.number().default(0),
  total_count: z.number().default(0),
});
export type NotificationHistoryResponse = z.infer<typeof NotificationHistoryResponseSchema>;

export const PushStatusSnapshotSchema = z.object({
  token_count: z.number().default(0),
  tokens_preview: z.array(z.string()).default([]),
  ntfy_configured: z.boolean().default(false),
  last_error: z.string().nullable().optional(),
  last_ok_at: z.string().nullable().optional(),
});

export const DiagnosticsResponseSchema = z.object({
  status: z.string(),
  profile: z.string(),
  uptime_seconds: z.number().default(0),
  network: z.object({
    lan_ip: z.string().nullable().optional(),
    tailscale: z.object({
      installed: z.boolean().default(false),
      running: z.boolean().default(false),
      ip: z.string().nullable().optional(),
      dns_name: z.string().nullable().optional(),
      error: z.string().nullable().optional(),
    }),
  }),
  launchd: z.object({
    label: z.string(),
    installed: z.boolean().default(false),
    active: z.boolean().default(false),
    pid: z.number().nullable().optional(),
    state: z.string(),
  }),
  agent: z.object({
    provider: z.string(),
    connected: z.boolean().default(false),
  }),
  push: PushStatusSnapshotSchema,
});
export type DiagnosticsResponse = z.infer<typeof DiagnosticsResponseSchema>;

export const WorkspaceEntrySchema = z.object({
  name: z.string(),
  path: z.string(),
});
export type WorkspaceEntry = z.infer<typeof WorkspaceEntrySchema>;

export const WorkspacesListResponseSchema = z.object({
  workspaces: z.array(WorkspaceEntrySchema).default([]),
});

export const RegisterPushResponseSchema = z.object({
  status: z.string(),
  registered_tokens: z.number().default(0),
});

export const TestPushResponseSchema = z.object({
  status: z.string(),
  recipients: z.number().default(0),
});

export const OkStatusResponseSchema = z.object({
  status: z.string(),
});

export const TrackerItemSchema = z.object({
  id: z.string(),
  key: z.string(),
  summary: z.string(),
  status: z.string(),
  priority: z.string(),
  description: z.string().nullable().optional(),
  url: z.string().nullable().optional(),
  provider: z.string(),
});
export type TrackerItem = z.infer<typeof TrackerItemSchema>;

export const TrackerItemsResponseSchema = z.object({
  provider: z.string(),
  items: z.array(TrackerItemSchema),
});
export type TrackerItemsResponse = z.infer<typeof TrackerItemsResponseSchema>;

export const DispatchTrackerResponseSchema = z.object({
  item_id: z.string(),
  session: AgentSessionSchema,
  reply: z.string().nullable().optional(),
});
export type DispatchTrackerResponse = z.infer<typeof DispatchTrackerResponseSchema>;

export const TransitionTrackerResponseSchema = z.object({
  item: TrackerItemSchema,
});
export type TransitionTrackerResponse = z.infer<typeof TransitionTrackerResponseSchema>;

export const TranscribeResponseSchema = z.object({
  text: z.string(),
  language: z.string().optional(),
  engine: z.string().optional(),
  offline: z.boolean().optional(),
});
export type TranscribeResponse = z.infer<typeof TranscribeResponseSchema>;

export type AppTabId = 'agents' | 'trackers' | 'approvals' | 'personal' | 'audit';

export interface VisibleTabDescriptor {
  id: AppTabId;
  label: string;
  subtitle: string;
}

export function resolveVisibleTabs(capabilities: CapabilitiesResponse): VisibleTabDescriptor[] {
  const isEnterpriseSafe =
    capabilities.features.enterprise_safe || capabilities.profile === 'enterprise_safe';

  const tabs: VisibleTabDescriptor[] = [
    { id: 'agents', label: 'Agentes', subtitle: 'Sesiones y chat' },
  ];

  if (capabilities.features.trackers) {
    tabs.push({ id: 'trackers', label: 'Tareas', subtitle: 'Tracker activo' });
  }

  tabs.push({ id: 'approvals', label: 'Permisos', subtitle: 'Aprobaciones' });

  if (!isEnterpriseSafe) {
    tabs.push({ id: 'personal', label: 'Personal', subtitle: 'Notas y voz' });
  }

  tabs.push({ id: 'audit', label: 'Consola', subtitle: 'Estado y perfil' });

  return tabs;
}

export class AipaApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly setupHint?: string;

  constructor(message: string, status = 0, code = 'request_failed', setupHint?: string) {
    super(message);
    this.name = 'AipaApiError';
    this.status = status;
    this.code = code;
    this.setupHint = setupHint;
  }
}

export interface CreateSessionInput {
  workspace: string;
  title?: string;
  initial_prompt?: string;
  model?: string;
  /** Agent that owns the new chat; omitted means the broker's default agent. */
  agent?: string;
}

export interface QuestionAnswerPayload {
  question: string;
  selected_options?: string[];
  write_in?: string;
}

export interface RespondInteractionInput {
  interaction_id: string;
  approved: boolean;
  deny_reason?: string;
  responses?: QuestionAnswerPayload[];
  approval_proof?: ApprovalProofPayload;
}

export interface AttachmentUploadInput {
  uri: string;
  name: string;
  mimeType: string;
}

export interface DispatchTrackerInput {
  workspace?: string;
  session_id?: string;
  action?: 'tests' | 'rethink' | 'breakdown';
}

function normalizeBaseUrl(raw: string): string {
  return raw.trim().replace(/\/+$/, '');
}

export function isLoopbackHostname(hostname: string): boolean {
  const clean = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return clean === 'localhost' || clean === '127.0.0.1' || clean === '::1';
}

export function validateBrokerTransportUrl(
  raw: string,
): { ok: true; url: string } | { ok: false; error: string } {
  const normalized = normalizeBaseUrl(raw);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    return { ok: false, error: 'La URL del broker no tiene un formato valido.' };
  }
  if (parsed.protocol === 'https:') {
    return { ok: true, url: normalized };
  }
  if (parsed.protocol === 'http:' && isLoopbackHostname(parsed.hostname)) {
    return { ok: true, url: normalized };
  }
  return {
    ok: false,
    error:
      'Transporte inseguro bloqueado: usa https:// para conexiones remotas (http:// solo esta permitido para localhost / 127.0.0.1).',
  };
}

function parseJsonErrorBody(status: number, rawText: string): AipaApiError {
  try {
    const raw = JSON.parse(rawText) as {
      error?: unknown;
      message?: unknown;
      setup_hint?: unknown;
    };
    const code = typeof raw.error === 'string' ? raw.error : `http_${status}`;
    const baseMsg =
      typeof raw.message === 'string' && raw.message.trim().length > 0
        ? raw.message.trim()
        : `HTTP ${status}`;
    const setupHint =
      typeof raw.setup_hint === 'string' && raw.setup_hint.trim().length > 0
        ? raw.setup_hint.trim()
        : undefined;
    const message = setupHint ? `${baseMsg} (${setupHint})` : baseMsg;
    return new AipaApiError(message, status, code, setupHint);
  } catch {
    return new AipaApiError(`HTTP ${status}`, status, `http_${status}`);
  }
}

async function parseJsonError(response: Response): Promise<AipaApiError> {
  const status = response.status;
  try {
    return parseJsonErrorBody(status, await response.text());
  } catch {
    return new AipaApiError(`HTTP ${status}`, status, `http_${status}`);
  }
}

function uploadMultipartWithXhr(
  url: string,
  headers: Record<string, string>,
  formData: FormData,
): Promise<{ status: number; text: string }> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', url);
    Object.entries(headers).forEach(([key, value]) => {
      if (key.toLowerCase() !== 'content-type') {
        xhr.setRequestHeader(key, value);
      }
    });
    xhr.onload = () => {
      resolve({ status: xhr.status, text: xhr.responseText ?? '' });
    };
    xhr.onerror = () => {
      reject(new AipaApiError('Error de red subiendo archivo.', 0, 'network_error'));
    };
    xhr.ontimeout = () => {
      reject(new AipaApiError('Tiempo de espera agotado subiendo archivo.', 0, 'timeout'));
    };
    xhr.send(formData);
  });
}

const AUDIO_MIME_BY_EXT: Record<string, string> = {
  m4a: 'audio/m4a',
  mp4: 'audio/mp4',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  webm: 'audio/webm',
  caf: 'audio/x-caf',
  ogg: 'audio/ogg',
};

export function isReactNativeRuntime(): boolean {
  if (typeof navigator !== 'undefined' && navigator.product === 'ReactNative') {
    return true;
  }
  const hasNodeProcess = typeof process !== 'undefined' && Boolean(process.versions?.node);
  return !hasNodeProcess && typeof document === 'undefined';
}

function appendMultipartFile(
  formData: FormData,
  fieldName: string,
  uri: string,
  name: string,
  mimeType: string,
): void {
  if (isReactNativeRuntime()) {
    formData.append(fieldName, {
      uri,
      name,
      type: mimeType,
    } as unknown as Blob);
    return;
  }
  formData.append(fieldName, new Blob([uri], { type: mimeType }), name);
}

function buildAudioFormData(audioUri: string, language?: string): FormData {
  const trimmedUri = audioUri.trim();
  if (!trimmedUri) {
    throw new AipaApiError('La ruta del audio esta vacia.', 400, 'missing_audio_uri');
  }

  const rawSegment = trimmedUri.split('?')[0]?.split('/').pop() ?? '';
  const rawExt = rawSegment.includes('.') ? rawSegment.split('.').pop()?.toLowerCase() ?? '' : '';
  const ext = rawExt && rawExt in AUDIO_MIME_BY_EXT ? rawExt : 'm4a';
  const mimeType = AUDIO_MIME_BY_EXT[ext] ?? 'audio/m4a';
  const fileName = rawSegment && rawExt ? rawSegment : `recording.${ext}`;

  const formData = new FormData();
  appendMultipartFile(formData, 'file', trimmedUri, fileName, mimeType);

  const cleanLanguage = language?.trim();
  formData.append('language', cleanLanguage && cleanLanguage.length > 0 ? cleanLanguage : 'auto');
  return formData;
}

export interface AipaBrokerClient {
  readonly baseUrl: string;
  readonly authHeaders: Record<string, string>;
  checkHealth: () => Promise<HealthResponse>;
  getCapabilities: () => Promise<CapabilitiesResponse>;
  pairDevice: (
    deviceName?: string,
    devicePublicKey?: string,
    pairingCode?: string,
  ) => Promise<OnboardingPairResponse>;
  listSessions: () => Promise<AgentSession[]>;
  createSession: (input: CreateSessionInput) => Promise<AgentSession>;
  getTranscript: (sessionId: string, limit?: number, offset?: number) => Promise<TranscriptResponse>;
  sendMessage: (sessionId: string, message: string, model?: string) => Promise<SendMessageResponse>;
  setSessionModel: (sessionId: string, model: string) => Promise<void>;
  updateSessionAnnotations: (
    sessionId: string,
    patch: { title?: string; pinned?: boolean; archived?: boolean },
  ) => Promise<void>;
  forkSession: (sessionId: string, title?: string) => Promise<ForkSessionResponse>;
  getQuota: () => Promise<QuotaResponse>;
  listArtifacts: (sessionId: string) => Promise<ArtifactSummary[]>;
  readArtifact: (sessionId: string, name: string) => Promise<ArtifactDetail>;
  uploadAttachment: (sessionId: string, file: AttachmentUploadInput) => Promise<SavedAttachment>;
  stopSession: (sessionId: string) => Promise<AgentSession>;
  respondInteraction: (
    sessionId: string,
    input: RespondInteractionInput,
  ) => Promise<RespondInteractionResponse>;
  listTrackerItems: () => Promise<TrackerItemsResponse>;
  dispatchTrackerItem: (
    itemId: string,
    input?: DispatchTrackerInput,
  ) => Promise<DispatchTrackerResponse>;
  transitionTrackerItem: (itemId: string, status: string) => Promise<TransitionTrackerResponse>;
  transcribeAudio: (audioUri: string, language?: string) => Promise<string>;
  getNotificationHistory: (limit?: number) => Promise<NotificationHistoryResponse>;
  markNotificationsRead: (payload: { id?: string; conversation_id?: string }) => Promise<void>;
  registerPushToken: (token: string, deviceName?: string) => Promise<{ registered_tokens: number }>;
  sendTestPush: () => Promise<{ recipients: number }>;
  getHealthDiagnostics: () => Promise<DiagnosticsResponse>;
  listWorkspaces: (agent?: string) => Promise<WorkspaceEntry[]>;
  subscribeStateStream: (
    onEvent: (event: StateStreamEvent) => void,
    onError?: (err: Error) => void,
  ) => () => void;
}

export function createAipaClient(
  rawBaseUrl: string,
  token: string,
  deviceId = 'aipa-mobile',
): AipaBrokerClient {
  const baseUrl = normalizeBaseUrl(rawBaseUrl);
  const cleanToken = token.trim();
  const authHeaders: Record<string, string> = cleanToken ? { 'X-Aipa-Token': cleanToken } : {};

  async function requestJson<T>(
    path: string,
    schema: z.ZodType<T>,
    init?: RequestInit,
    includeAuth = true,
  ): Promise<T> {
    const transportCheck = validateBrokerTransportUrl(baseUrl);
    if (!transportCheck.ok) {
      throw new AipaApiError(transportCheck.error, 0, 'insecure_transport');
    }

    const headers: Record<string, string> = {
      Accept: 'application/json',
      'X-Device-Id': deviceId,
    };

    if (includeAuth && cleanToken) {
      headers['X-Aipa-Token'] = cleanToken;
    }

    if (init?.body && !(init.body instanceof FormData)) {
      headers['Content-Type'] = 'application/json';
    }

    const mergedHeaders: Record<string, string> = {
      ...headers,
      ...(init?.headers as Record<string, string> | undefined),
    };

    // Expo 58's global `fetch` (`expo/winter/fetch`) explicitly rejects RN `{ uri, name, type }`
    // FormData parts; native `XMLHttpRequest` handles React Native FormData parts directly from disk.
    if (
      init?.body instanceof FormData &&
      isReactNativeRuntime() &&
      typeof XMLHttpRequest !== 'undefined'
    ) {
      const xhrRes = await uploadMultipartWithXhr(`${baseUrl}${path}`, mergedHeaders, init.body);
      if (xhrRes.status < 200 || xhrRes.status >= 300) {
        throw parseJsonErrorBody(xhrRes.status, xhrRes.text);
      }
      const parsed: unknown = JSON.parse(xhrRes.text);
      return schema.parse(parsed);
    }

    const response = await fetch(`${baseUrl}${path}`, {
      ...init,
      headers: mergedHeaders,
    });

    if (!response.ok) {
      throw await parseJsonError(response);
    }

    const json = await response.json();
    return schema.parse(json);
  }

  return {
    baseUrl,
    authHeaders,
    checkHealth: () => requestJson('/health', HealthResponseSchema, { method: 'GET' }, false),

    getCapabilities: () =>
      requestJson('/v1/capabilities', CapabilitiesResponseSchema, { method: 'GET' }),

    pairDevice: (deviceName, devicePublicKey, pairingCode) =>
      requestJson('/v1/onboarding/pair', OnboardingPairResponseSchema, {
        method: 'POST',
        body: JSON.stringify({
          device_id: deviceId,
          device_name: deviceName ?? deviceId,
          ...(devicePublicKey ? { device_public_key: devicePublicKey } : {}),
          ...(pairingCode ? { pairing_code: pairingCode } : {}),
        }),
      }),

    listSessions: async () => {
      const payload = await requestJson('/v1/agents/sessions', SessionsListResponseSchema, {
        method: 'GET',
      });
      return payload.sessions;
    },

    createSession: (input) =>
      requestJson('/v1/agents/sessions', AgentSessionSchema, {
        method: 'POST',
        body: JSON.stringify(input),
      }),

    getTranscript: (sessionId, limit = 20, offset = 0) => {
      const encoded = encodeURIComponent(sessionId);
      return requestJson(
        `/v1/agents/sessions/${encoded}/transcript?limit=${limit}&offset=${offset}`,
        TranscriptResponseSchema,
        { method: 'GET' },
      );
    },

    sendMessage: (sessionId, message, model) => {
      const encoded = encodeURIComponent(sessionId);
      return requestJson(`/v1/agents/sessions/${encoded}/messages`, SendMessageResponseSchema, {
        method: 'POST',
        body: JSON.stringify(model ? { message, model } : { message }),
      });
    },

    setSessionModel: async (sessionId, model) => {
      const encoded = encodeURIComponent(sessionId);
      await requestJson(`/v1/agents/sessions/${encoded}/model`, SetModelResponseSchema, {
        method: 'POST',
        body: JSON.stringify({ model }),
      });
    },

    listArtifacts: async (sessionId) => {
      const encoded = encodeURIComponent(sessionId);
      const res = await requestJson(
        `/v1/agents/sessions/${encoded}/artifacts`,
        ArtifactsListResponseSchema,
        { method: 'GET' },
      );
      return res.artifacts;
    },

    readArtifact: (sessionId, name) => {
      const encId = encodeURIComponent(sessionId);
      const encName = encodeURIComponent(name);
      return requestJson(
        `/v1/agents/sessions/${encId}/artifacts/${encName}`,
        ArtifactDetailSchema,
        { method: 'GET' },
      );
    },

    uploadAttachment: (sessionId, file) => {
      const encoded = encodeURIComponent(sessionId);
      const formData = new FormData();
      appendMultipartFile(formData, 'file', file.uri, file.name, file.mimeType);
      return requestJson(`/v1/agents/sessions/${encoded}/attachments`, SavedAttachmentSchema, {
        method: 'POST',
        body: formData,
      });
    },

    stopSession: (sessionId) => {
      const encoded = encodeURIComponent(sessionId);
      return requestJson(`/v1/agents/sessions/${encoded}/stop`, AgentSessionSchema, {
        method: 'POST',
      });
    },

    respondInteraction: (sessionId, input) => {
      const encoded = encodeURIComponent(sessionId);
      return requestJson(
        `/v1/agents/sessions/${encoded}/interactions/respond`,
        RespondInteractionResponseSchema,
        {
          method: 'POST',
          body: JSON.stringify(input),
        },
      );
    },

    listTrackerItems: () =>
      requestJson('/v1/trackers/items', TrackerItemsResponseSchema, { method: 'GET' }),

    dispatchTrackerItem: (itemId, input = {}) => {
      const encoded = encodeURIComponent(itemId);
      return requestJson(`/v1/trackers/items/${encoded}/dispatch`, DispatchTrackerResponseSchema, {
        method: 'POST',
        body: JSON.stringify(input),
      });
    },

    transitionTrackerItem: (itemId, status) => {
      const encoded = encodeURIComponent(itemId);
      return requestJson(
        `/v1/trackers/items/${encoded}/transition`,
        TransitionTrackerResponseSchema,
        {
          method: 'POST',
          body: JSON.stringify({ status }),
        },
      );
    },

    transcribeAudio: async (audioUri, language) => {
      const formData = buildAudioFormData(audioUri, language);
      const parsed = await requestJson('/v1/audio/transcribe', TranscribeResponseSchema, {
        method: 'POST',
        body: formData,
      });
      return parsed.text;
    },

    getNotificationHistory: (limit = 40) =>
      requestJson(
        `/v1/notifications/history?limit=${limit}`,
        NotificationHistoryResponseSchema,
        { method: 'GET' },
      ),

    markNotificationsRead: async (payload) => {
      await requestJson('/v1/notifications/history/read', OkStatusResponseSchema, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
    },

    registerPushToken: (token, deviceName) =>
      requestJson('/v1/notifications/register', RegisterPushResponseSchema, {
        method: 'POST',
        body: JSON.stringify({ token, device_name: deviceName }),
      }),

    sendTestPush: () =>
      requestJson('/v1/notifications/test-push', TestPushResponseSchema, { method: 'POST' }),

    getHealthDiagnostics: () =>
      requestJson('/v1/health/diagnostics', DiagnosticsResponseSchema, { method: 'GET' }),

    updateSessionAnnotations: async (sessionId, patch) => {
      const encoded = encodeURIComponent(sessionId);
      await requestJson(
        `/v1/agents/sessions/${encoded}/annotations`,
        SessionAnnotationsPatchResponseSchema,
        {
          method: 'PATCH',
          body: JSON.stringify(patch),
        },
      );
    },

    forkSession: (sessionId, title) => {
      const encoded = encodeURIComponent(sessionId);
      return requestJson(`/v1/agents/sessions/${encoded}/fork`, ForkSessionResponseSchema, {
        method: 'POST',
        body: JSON.stringify(title ? { title } : {}),
      });
    },

    getQuota: () => requestJson('/v1/agents/quota', QuotaResponseSchema, { method: 'GET' }),

    listWorkspaces: async (agent) => {
      const query = agent ? `?agent=${encodeURIComponent(agent)}` : '';
      const res = await requestJson(`/v1/agents/workspaces${query}`, WorkspacesListResponseSchema, {
        method: 'GET',
      });
      return res.workspaces;
    },

    subscribeStateStream: (onEvent, onError) => {
      const transportCheck = validateBrokerTransportUrl(baseUrl);
      if (!transportCheck.ok) {
        onError?.(new AipaApiError(transportCheck.error, 0, 'insecure_transport'));
        return () => {};
      }
      let activeController: { current: AbortController | null } = { current: null };
      let activeXhr: XMLHttpRequest | null = null;
      let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
      let retryDelayMs = 1500;
      let cancelled = false;

      const handleEvent = (event: StateStreamEvent) => {
        retryDelayMs = 1500;
        onEvent(event);
      };

      const scheduleReconnect = (starter: () => void) => {
        if (cancelled || reconnectTimer !== null) return;
        const waitMs = retryDelayMs;
        retryDelayMs = Math.min(retryDelayMs * 2, 10_000);
        reconnectTimer = setTimeout(() => {
          reconnectTimer = null;
          if (!cancelled) starter();
        }, waitMs);
      };

      const startXhrStream = () => {
        if (cancelled || typeof XMLHttpRequest === 'undefined') {
          if (!cancelled && onError) {
            onError(new AipaApiError('SSE stream unsupported in this runtime', 0));
          }
          return;
        }

        const xhr = new XMLHttpRequest();
        activeXhr = xhr;
        let lastOffset = 0;
        let buffer = '';

        xhr.open('GET', `${baseUrl}/v1/state/stream`, true);
        xhr.setRequestHeader('Accept', 'text/event-stream');
        if (cleanToken) {
          xhr.setRequestHeader('X-Aipa-Token', cleanToken);
        }
        xhr.setRequestHeader('X-Device-Id', deviceId);

        const flushIncremental = () => {
          if (cancelled) return;
          const text = xhr.responseText ?? '';
          if (text.length <= lastOffset) return;
          const chunk = text.slice(lastOffset);
          lastOffset = text.length;
          buffer = consumeSseBuffer(buffer + chunk, handleEvent);
        };

        xhr.onprogress = flushIncremental;
        xhr.onreadystatechange = () => {
          if (cancelled) return;
          if (xhr.readyState === 3 || xhr.readyState === 4) {
            flushIncremental();
            if (xhr.readyState === 4) {
              if (xhr.status >= 400 && onError) {
                onError(new AipaApiError(`SSE stream failed (${xhr.status})`, xhr.status));
              }
              scheduleReconnect(startXhrStream);
            }
          }
        };
        xhr.onerror = () => {
          if (cancelled) return;
          if (onError) {
            onError(new AipaApiError('SSE connection error', xhr.status || 0));
          }
          scheduleReconnect(startXhrStream);
        };
        xhr.send();
      };

      const runFetchStream = async () => {
        const controller = new AbortController();
        activeController.current = controller;
        try {
          const response = await fetch(`${baseUrl}/v1/state/stream`, {
            method: 'GET',
            headers: {
              Accept: 'text/event-stream',
              'X-Aipa-Token': cleanToken,
              'X-Device-Id': deviceId,
            },
            signal: controller.signal,
          });

          if (!response.ok) {
            throw new AipaApiError(`SSE stream failed (${response.status})`, response.status);
          }

          const reader =
            response.body && typeof response.body.getReader === 'function'
              ? response.body.getReader()
              : null;

          if (!reader) {
            controller.abort();
            startXhrStream();
            return;
          }

          const decoder = new TextDecoder();
          let buffer = '';

          while (!cancelled && !controller.signal.aborted) {
            const { value, done } = await reader.read();
            if (done) break;
            buffer = consumeSseBuffer(buffer + decoder.decode(value, { stream: true }), handleEvent);
          }
          if (!cancelled && buffer.trim().length > 0) {
            consumeSseBuffer(`${buffer}\n\n`, handleEvent);
          }
          if (!cancelled) {
            scheduleReconnect(() => {
              void runFetchStream();
            });
          }
        } catch (err) {
          if (cancelled || controller.signal.aborted) return;
          if (onError) {
            onError(err instanceof Error ? err : new Error(String(err)));
          }
          scheduleReconnect(() => {
            void runFetchStream();
          });
        }
      };

      if (
        typeof XMLHttpRequest !== 'undefined' &&
        (isReactNativeRuntime() || typeof ReadableStream === 'undefined')
      ) {
        startXhrStream();
      } else {
        void runFetchStream();
      }

      return () => {
        cancelled = true;
        if (reconnectTimer !== null) {
          clearTimeout(reconnectTimer);
          reconnectTimer = null;
        }
        if (activeController.current) {
          activeController.current.abort();
          activeController.current = null;
        }
        if (activeXhr) {
          activeXhr.abort();
          activeXhr = null;
        }
      };
    },
  };
}

function consumeSseBuffer(rawBuffer: string, onEvent: (event: StateStreamEvent) => void): string {
  const normalized = rawBuffer.replace(/\r\n/g, '\n');
  const blocks = normalized.split('\n\n');
  const remainder = blocks.pop() ?? '';

  for (const block of blocks) {
    const dataLines = block
      .split('\n')
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trimStart());
    if (dataLines.length === 0) continue;

    const payloadText = dataLines.join('\n').trim();
    if (!payloadText) continue;

    try {
      const parsedJson: unknown = JSON.parse(payloadText);
      const parsedEvent = StateStreamEventSchema.safeParse(parsedJson);
      if (parsedEvent.success) {
        onEvent(parsedEvent.data);
      }
    } catch {
      // Ignore malformed JSON or heartbeat payloads without terminating the SSE stream.
    }
  }

  return remainder;
}
