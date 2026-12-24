import { z } from 'zod';
import { createStore, type StoreApi } from 'zustand/vanilla';
import { useStore } from 'zustand';
import {
  AgentProviderSchema,
  SecurityProfileSchema,
  TrackerProviderSchema,
  createAipaClient,
  validateBrokerTransportUrl,
  type AgentProvider,
  type CapabilitiesResponse,
  type SecurityProfile,
  type TrackerProvider,
} from '../api/aipaClient';
import { DEFAULT_THEME_ID, type ThemeId, type ThemePreference } from '../theme/themes';
import { type BatterySaverMode } from '../theme/batterySaverPolicy';

export const AipaPairingPayloadSchema = z.object({
  url: z.string().min(1),
  token: z.string().min(1),
  pairingCode: z.string().optional(),
  profile: SecurityProfileSchema,
  agentProvider: AgentProviderSchema,
  trackerProvider: TrackerProviderSchema,
});
export type AipaPairingPayload = z.infer<typeof AipaPairingPayloadSchema>;

export type ParsePairingUriResult =
  | { ok: true; data: AipaPairingPayload }
  | { ok: false; error: string };

export const TargetDeviceSchema = z.enum(['iphone', 'ipad', 'watch']);
export type TargetDevice = z.infer<typeof TargetDeviceSchema>;

export const DEFAULT_TARGET_DEVICES: TargetDevice[] = ['iphone', 'watch'];

export function resolveTargetDevices(profile?: SavedProfile | null): TargetDevice[] {
  const list = profile?.targetDevices;
  return list && list.length > 0 ? list : [...DEFAULT_TARGET_DEVICES];
}

export const SavedProfileSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  assistantName: z.string().optional(),
  targetDevices: z.array(TargetDeviceSchema).optional(),
  brokerUrl: z.string().min(1),
  token: z.string().min(1),
  profile: SecurityProfileSchema,
  agentProvider: AgentProviderSchema,
  trackerProvider: TrackerProviderSchema,
  anchorSessionId: z.string().nullable().optional(),
  pinnedSessionIds: z.array(z.string()).optional(),
  pairedAt: z.string(),
});
export type SavedProfile = z.infer<typeof SavedProfileSchema>;

export function resolveAssistantName(profile?: SavedProfile | null): string {
  const clean = profile?.assistantName?.trim();
  return clean && clean.length > 0 ? clean : 'AIPA';
}

export interface CandidateProfileInput {
  id?: string;
  label: string;
  assistantName?: string;
  targetDevices?: TargetDevice[];
  brokerUrl: string;
  token: string;
  pairingCode?: string;
  profile: SecurityProfile;
  agentProvider: AgentProvider;
  trackerProvider: TrackerProvider;
  anchorSessionId?: string | null;
}

export type ProfileVerificationOutcome =
  | { ok: true; profile: SavedProfile }
  | { ok: false; error: string };

export type ProfileVerifier = (
  candidate: CandidateProfileInput,
) => Promise<Partial<Pick<CapabilitiesResponse, 'profile' | 'agent_provider' | 'tracker_provider'>> | void>;

function normalizeAgentAlias(raw: string | null): AgentProvider | null {
  if (!raw) return null;
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'copilot' || cleaned === 'github-copilot') return 'copilot';
  if (cleaned === 'antigravity') return 'antigravity';
  if (cleaned === 'claude' || cleaned === 'claude-code' || cleaned === 'claude_code') return 'claude';
  if (cleaned === 'codex' || cleaned === 'openai-codex' || cleaned === 'openai_codex') return 'codex';
  if (cleaned === 'custom' || cleaned === 'other') return 'custom';
  return null;
}

function normalizeTrackerAlias(raw: string | null): TrackerProvider | null {
  if (!raw) return 'none';
  const cleaned = raw.trim().toLowerCase();
  if (cleaned === 'local' || cleaned === 'local_markdown') return 'local_markdown';
  if (cleaned === 'jira' || cleaned === 'notion' || cleaned === 'none') return cleaned;
  return null;
}

export function parseAipaPairingUri(rawUri: string): ParsePairingUriResult {
  const trimmed = rawUri.trim();
  if (!trimmed) {
    return { ok: false, error: 'El URI de vinculacion esta vacio.' };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: 'Formato de URI invalido.' };
  }

  if (parsed.protocol !== 'aipa:' || parsed.hostname !== 'pair') {
    return { ok: false, error: 'Esquema invalido: se esperaba aipa://pair.' };
  }

  const rawUrl = parsed.searchParams.get('url')?.trim() ?? '';
  const rawToken = parsed.searchParams.get('token')?.trim() ?? '';
  const rawPairingCode = parsed.searchParams.get('pair_code')?.trim() || undefined;
  const rawProfile = parsed.searchParams.get('profile')?.trim() ?? '';
  const rawAgent = parsed.searchParams.get('agent');
  const rawTracker = parsed.searchParams.get('tracker');

  if (!validateBrokerTransportUrl(rawUrl).ok) {
    return {
      ok: false,
      error:
        'La URL remota del broker debe usar https:// (http:// solo esta permitido para localhost / 127.0.0.1).',
    };
  }
  if (!rawToken) {
    return { ok: false, error: 'Falta el token de acceso en el URI.' };
  }

  const profileParsed = SecurityProfileSchema.safeParse(rawProfile);
  if (!profileParsed.success) {
    return { ok: false, error: 'Perfil de seguridad invalido (enterprise_safe o personal).' };
  }

  const agentProvider = normalizeAgentAlias(rawAgent);
  if (!agentProvider) {
    return { ok: false, error: 'Proveedor de agente no soportado.' };
  }

  const trackerProvider = normalizeTrackerAlias(rawTracker);
  if (!trackerProvider) {
    return { ok: false, error: 'Proveedor de tracker no soportado.' };
  }

  if (profileParsed.data === 'enterprise_safe' && trackerProvider === 'notion') {
    return {
      ok: false,
      error: 'Notion no esta permitido bajo el perfil enterprise_safe.',
    };
  }

  return {
    ok: true,
    data: {
      url: rawUrl.replace(/\/+$/, ''),
      token: rawToken,
      ...(rawPairingCode ? { pairingCode: rawPairingCode } : {}),
      profile: profileParsed.data,
      agentProvider,
      trackerProvider,
    },
  };
}

export interface ProfilePersistenceAdapter {
  load: () => Promise<{
    profiles: SavedProfile[];
    activeProfileId: string | null;
    themeId: ThemeId;
    themePreference?: ThemePreference;
    batterySaverMode?: BatterySaverMode;
    pinnedSessionIds?: string[];
  } | null>;
  save: (state: {
    profiles: SavedProfile[];
    activeProfileId: string | null;
    themeId: ThemeId;
    themePreference?: ThemePreference;
    batterySaverMode?: BatterySaverMode;
    pinnedSessionIds?: string[];
  }) => Promise<void>;
}

const memoryStorageAdapter: ProfilePersistenceAdapter = {
  load: async () => null,
  save: async () => {},
};

export async function defaultBrokerVerifier(
  candidate: CandidateProfileInput,
): Promise<Pick<CapabilitiesResponse, 'profile' | 'agent_provider' | 'tracker_provider'>> {
  const { getOrCreateDeviceApprovalIdentity } = await import('../services/approvalSigner');
  const scopeId = candidate.id?.trim();
  if (!scopeId) throw new Error('Se necesita un identificador de perfil para vincular el dispositivo.');
  const identity = await getOrCreateDeviceApprovalIdentity(scopeId);
  const client = createAipaClient(candidate.brokerUrl, candidate.token, identity.deviceId);
  await client.checkHealth();
  const pairRes = await client.pairDevice(
    identity.deviceId,
    identity.publicKeyB64,
    candidate.pairingCode,
  );
  return {
    profile: pairRes.profile,
    agent_provider: pairRes.agent_provider,
    tracker_provider: pairRes.tracker_provider,
  };
}

export interface ProfileStoreState {
  profiles: SavedProfile[];
  activeProfileId: string | null;
  profileEpoch: number;
  themeId: ThemeId;
  themePreference: ThemePreference;
  batterySaverMode: BatterySaverMode;
  pinnedSessionIds: string[];
  isAppActive: boolean;
  hasActiveAgents: boolean;
  hydrated: boolean;
  isVerifying: boolean;
  lastVerificationError: string | null;
  hydrate: () => Promise<void>;
  setThemeId: (themeId: ThemeId) => void;
  setThemePreference: (pref: ThemePreference) => void;
  setBatterySaverMode: (mode: BatterySaverMode) => void;
  setAppActive: (active: boolean) => void;
  setHasActiveAgents: (working: boolean) => void;
  setActiveProfile: (id: string) => void;
  setProfileAnchorSession: (profileId: string, sessionId: string | null) => void;
  setProfileAssistantName: (profileId: string, assistantName: string) => void;
  togglePinSession: (sessionId: string) => void;
  removeProfile: (id: string) => void;
  saveVerifiedProfile: (profile: SavedProfile) => void;
  verifyAndSaveCandidate: (
    candidate: CandidateProfileInput,
    verifier?: ProfileVerifier,
  ) => Promise<ProfileVerificationOutcome>;
  clearVerificationError: () => void;
}

function normalizedBrokerUrl(raw: string): string {
  return new URL(raw.trim()).toString().replace(/\/+$/, '');
}

function assertProfileSeparation(
  existing: SavedProfile[],
  candidate: Pick<SavedProfile, 'id' | 'brokerUrl' | 'token' | 'profile'>,
): void {
  const candidateUrl = normalizedBrokerUrl(candidate.brokerUrl);
  for (const profile of existing) {
    const sameUrl = normalizedBrokerUrl(profile.brokerUrl) === candidateUrl;
    const sameToken = profile.token === candidate.token;
    if (profile.id === candidate.id) {
      if (!sameUrl || !sameToken || profile.profile !== candidate.profile) {
        throw new Error('Esta conexion ha cambiado. Crea un perfil nuevo en vez de reutilizar su historial.');
      }
    } else if (sameUrl || sameToken) {
      throw new Error('Cada perfil necesita una URL de broker y credenciales independientes.');
    }
  }
}

export function createProfileStore(
  persistence: ProfilePersistenceAdapter = memoryStorageAdapter,
): StoreApi<ProfileStoreState> {
  return createStore<ProfileStoreState>((set, get) => {
    const persistSnapshot = () => {
      const {
        profiles,
        activeProfileId,
        themeId,
        themePreference,
        batterySaverMode,
        pinnedSessionIds,
      } = get();
      void persistence.save({
        profiles,
        activeProfileId,
        themeId,
        themePreference,
        batterySaverMode,
        pinnedSessionIds,
      });
    };

    return {
      profiles: [],
      activeProfileId: null,
      profileEpoch: 0,
      themeId: DEFAULT_THEME_ID,
      themePreference: DEFAULT_THEME_ID,
      batterySaverMode: 'auto',
      pinnedSessionIds: [],
      isAppActive: true,
      hasActiveAgents: false,
      hydrated: false,
      isVerifying: false,
      lastVerificationError: null,

      hydrate: async () => {
        const initialEpoch = get().profileEpoch;
        try {
          const loaded = await persistence.load();
          if (loaded && get().profileEpoch === initialEpoch) {
            const resolvedThemeId = loaded.themeId;
            set({
              profiles: loaded.profiles,
              activeProfileId: loaded.activeProfileId,
              profileEpoch: initialEpoch + 1,
              themeId: resolvedThemeId,
              themePreference: loaded.themePreference ?? resolvedThemeId,
              batterySaverMode: loaded.batterySaverMode ?? 'auto',
              pinnedSessionIds: loaded.profiles.find((profile) => profile.id === loaded.activeProfileId)?.pinnedSessionIds ?? [],
              hydrated: true,
            });
            return;
          }
        } catch {
          // Keep empty safe defaults if storage read fails.
        }
        set({ hydrated: true });
      },

      setThemeId: (themeId) => {
        set({ themeId, themePreference: themeId });
        persistSnapshot();
      },

      setThemePreference: (themePreference) => {
        if (themePreference === 'auto') {
          const hour = new Date().getHours();
          const autoThemeId: ThemeId =
            hour >= 7 && hour < 17
              ? 'invernadero'
              : hour >= 17 && hour < 21
                ? 'atardecer'
                : 'bosque';
          set({ themePreference: 'auto', themeId: autoThemeId });
        } else {
          set({ themePreference, themeId: themePreference });
        }
        persistSnapshot();
      },

      setBatterySaverMode: (batterySaverMode) => {
        set({ batterySaverMode });
        persistSnapshot();
      },

      setAppActive: (isAppActive) => set({ isAppActive }),

      setHasActiveAgents: (hasActiveAgents) => set({ hasActiveAgents }),

      setActiveProfile: (id) => {
        const profile = get().profiles.find((item) => item.id === id);
        if (!profile || get().activeProfileId === id) return;
        set({
          activeProfileId: id,
          profileEpoch: get().profileEpoch + 1,
          pinnedSessionIds: profile.pinnedSessionIds ?? [],
          lastVerificationError: null,
        });
        persistSnapshot();
      },

      setProfileAnchorSession: (profileId, sessionId) => {
        const nextProfiles = get().profiles.map((item) =>
          item.id === profileId ? { ...item, anchorSessionId: sessionId } : item,
        );
        set({ profiles: nextProfiles });
        persistSnapshot();
      },

      setProfileAssistantName: (profileId, assistantName) => {
        const clean = assistantName.trim() || 'AIPA';
        const nextProfiles = get().profiles.map((item) =>
          item.id === profileId ? { ...item, assistantName: clean } : item,
        );
        set({ profiles: nextProfiles });
        persistSnapshot();
      },

      togglePinSession: (sessionId) => {
        const activeId = get().activeProfileId;
        if (!get().profiles.some((profile) => profile.id === activeId)) return;
        const current = get().pinnedSessionIds;
        const exists = current.includes(sessionId);
        const nextPinned = exists
          ? current.filter((id) => id !== sessionId)
          : [sessionId, ...current];
        set({
          pinnedSessionIds: nextPinned,
          profiles: get().profiles.map((profile) =>
            profile.id === activeId ? { ...profile, pinnedSessionIds: nextPinned } : profile,
          ),
        });
        persistSnapshot();
      },

      removeProfile: (id) => {
        const nextProfiles = get().profiles.filter((item) => item.id !== id);
        const currentActive = get().activeProfileId;
        const nextActive =
          currentActive === id ? (nextProfiles[0]?.id ?? null) : currentActive;
        set({
          profiles: nextProfiles,
          activeProfileId: nextActive,
          profileEpoch: currentActive === id ? get().profileEpoch + 1 : get().profileEpoch,
          pinnedSessionIds: currentActive === id
            ? nextProfiles.find((profile) => profile.id === nextActive)?.pinnedSessionIds ?? []
            : get().pinnedSessionIds,
        });
        persistSnapshot();
        void import('../services/approvalSigner')
          .then(({ clearProfileApprovalIdentity }) => clearProfileApprovalIdentity(id))
          .catch(() => {});
      },

      saveVerifiedProfile: (profile) => {
        const validated = SavedProfileSchema.parse(profile);
        const existing = get().profiles;
        assertProfileSeparation(existing, validated);
        const idx = existing.findIndex((item) => item.id === validated.id);
        const previousPins = existing[idx]?.pinnedSessionIds;
        const nextProfile = previousPins && validated.pinnedSessionIds === undefined
          ? { ...validated, pinnedSessionIds: previousPins }
          : validated;
        const nextProfiles =
          idx >= 0
            ? existing.map((item, i) => (i === idx ? nextProfile : item))
            : [...existing, nextProfile];

        set({
          profiles: nextProfiles,
          activeProfileId: validated.id,
          profileEpoch: get().profileEpoch + 1,
          pinnedSessionIds: nextProfile.pinnedSessionIds ?? [],
          lastVerificationError: null,
        });
        persistSnapshot();
      },

      verifyAndSaveCandidate: async (candidate, verifier = defaultBrokerVerifier) => {
        const trimmedUrl = candidate.brokerUrl.trim().replace(/\/+$/, '');
        const trimmedToken = candidate.token.trim();

        const transportCheck = validateBrokerTransportUrl(trimmedUrl);
        if (!transportCheck.ok) {
          set({ lastVerificationError: transportCheck.error, isVerifying: false });
          return { ok: false, error: transportCheck.error };
        }
        if (!trimmedToken) {
          const error = 'El token de acceso es obligatorio.';
          set({ lastVerificationError: error, isVerifying: false });
          return { ok: false, error };
        }
        if (candidate.profile === 'enterprise_safe' && candidate.trackerProvider === 'notion') {
          const error = 'Notion no esta permitido bajo el perfil enterprise_safe.';
          set({ lastVerificationError: error, isVerifying: false });
          return { ok: false, error };
        }

        set({ isVerifying: true, lastVerificationError: null });
        const epoch = get().profileEpoch;
        try {
          const profileId = candidate.id?.trim() || (await import('expo-crypto')).randomUUID();
          const scopedCandidate = {
            ...candidate,
            id: profileId,
            brokerUrl: trimmedUrl,
            token: trimmedToken,
          };
          if (get().profileEpoch !== epoch) throw new Error('El perfil cambio durante la vinculacion.');
          assertProfileSeparation(get().profiles, {
            id: profileId, brokerUrl: trimmedUrl, token: trimmedToken, profile: candidate.profile,
          });
          const remoteInfo = await verifier({
            ...scopedCandidate,
          });
          if (get().profileEpoch !== epoch) throw new Error('El perfil cambio durante la vinculacion.');

          const resolvedProfile = remoteInfo?.profile ?? candidate.profile;
          const resolvedAgent =
            normalizeAgentAlias(remoteInfo?.agent_provider ?? null) ?? candidate.agentProvider;
          const resolvedTracker =
            normalizeTrackerAlias(remoteInfo?.tracker_provider ?? null) ??
            candidate.trackerProvider;

          const targetDevices =
            candidate.targetDevices && candidate.targetDevices.length > 0
              ? candidate.targetDevices
              : [...DEFAULT_TARGET_DEVICES];

          const verified: SavedProfile = {
            id: profileId,
            label: candidate.label.trim() || 'Mi Asistente',
            assistantName: candidate.assistantName?.trim() || 'AIPA',
            targetDevices,
            brokerUrl: trimmedUrl,
            token: trimmedToken,
            profile: resolvedProfile,
            agentProvider: resolvedAgent,
            trackerProvider: resolvedTracker,
            anchorSessionId: candidate.anchorSessionId ?? null,
            pairedAt: new Date().toISOString(),
          };

          get().saveVerifiedProfile(verified);
          set({ isVerifying: false, lastVerificationError: null });
          return { ok: true, profile: verified };
        } catch (err) {
          const message = err instanceof Error ? err.message : 'No se pudo conectar al broker.';
          set({ isVerifying: false, lastVerificationError: message });
          return { ok: false, error: message };
        }
      },

      clearVerificationError: () => set({ lastVerificationError: null }),
    };
  });
}

const SECURE_STORE_KEY = 'aipa_core_profiles_v1';

const secureStorePersistence: ProfilePersistenceAdapter = {
  load: async () => {
    try {
      const SecureStore = await import('expo-secure-store');
      const raw = await SecureStore.getItemAsync(SECURE_STORE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw) as {
        profiles?: unknown;
        activeProfileId?: unknown;
        themeId?: unknown;
        themePreference?: unknown;
        batterySaverMode?: unknown;
        pinnedSessionIds?: unknown;
      };
      const profilesResult = z.array(SavedProfileSchema).safeParse(parsed.profiles ?? []);
      if (!profilesResult.success) return null;
      const activeProfileId =
        typeof parsed.activeProfileId === 'string' ? parsed.activeProfileId : null;
      const themeId =
        parsed.themeId === 'bosque' ||
        parsed.themeId === 'invernadero' ||
        parsed.themeId === 'atardecer' ||
        parsed.themeId === 'cosmos'
          ? parsed.themeId
          : DEFAULT_THEME_ID;
      const themePreference =
        parsed.themePreference === 'auto' ||
        parsed.themePreference === 'bosque' ||
        parsed.themePreference === 'invernadero' ||
        parsed.themePreference === 'atardecer' ||
        parsed.themePreference === 'cosmos'
          ? parsed.themePreference
          : themeId;
      const batterySaverMode =
        parsed.batterySaverMode === 'auto' ||
        parsed.batterySaverMode === 'always' ||
        parsed.batterySaverMode === 'off'
          ? parsed.batterySaverMode
          : 'auto';
      const pinnedResult = z.array(z.string()).safeParse(parsed.pinnedSessionIds ?? []);
      return {
        profiles: profilesResult.data,
        activeProfileId,
        themeId,
        themePreference,
        batterySaverMode,
        pinnedSessionIds: pinnedResult.success ? pinnedResult.data : [],
      };
    } catch {
      return null;
    }
  },
  save: async (snapshot) => {
    try {
      const SecureStore = await import('expo-secure-store');
      await SecureStore.setItemAsync(SECURE_STORE_KEY, JSON.stringify(snapshot), {
        keychainAccessible: SecureStore.AFTER_FIRST_UNLOCK_THIS_DEVICE_ONLY,
      });
    } catch {
      // Ignore persistence write error in non-native environments.
    }
  },
};

export const profileStore = createProfileStore(secureStorePersistence);

export function useProfileStore<T>(selector: (state: ProfileStoreState) => T): T {
  return useStore(profileStore, selector);
}
