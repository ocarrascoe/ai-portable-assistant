import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createAipaClient,
  isReactNativeRuntime,
  AipaApiError,
  type CapabilitiesResponse,
} from '../src/api/aipaClient';
import {
  buildCustomizationPrompt,
  CUSTOM_MODULES,
  resolveActiveCustomModules,
  resolveAvailableCustomizationIdeas,
  type CustomExtensionDefinition,
} from '../src/extensions/registry';
import {
  cancelRecorderCapture,
  startRecorderCapture,
  stopRecorderAndTranscribe,
  type ExpoAudioAdapter,
  type VoiceRecorderLike,
} from '../src/voice/useVoiceCapture';

describe('extension registry and customizer prompt', () => {
  const sampleModules: CustomExtensionDefinition[] = [
    {
      id: 'ci-monitor',
      title: 'Monitor CI',
      enterpriseSafe: true,
      render: () => null,
    },
    {
      id: 'home-automation',
      title: 'Domotica Personal',
      enterpriseSafe: false,
      render: () => null,
    },
  ];

  it('starts with an empty generic CUSTOM_MODULES template registry', () => {
    expect(CUSTOM_MODULES).toEqual([]);
  });

  it('blocks non-enterpriseSafe modules under enterprise_safe even if listed in capabilities.extensions', () => {
    const caps: CapabilitiesResponse = {
      profile: 'enterprise_safe',
      agent_provider: 'copilot',
      tracker_provider: 'jira',
      agent_connected: true,
      features: {
        voice: true,
        trackers: true,
        enterprise_safe: true,
      },
      extensions: ['ci-monitor', 'home-automation'],
      agents: [],
    };

    const active = resolveActiveCustomModules(caps, sampleModules);
    expect(active.map((m) => m.id)).toEqual(['ci-monitor']);
  });

  it('allows personal modules under personal profile when listed in capabilities.extensions', () => {
    const caps: CapabilitiesResponse = {
      profile: 'personal',
      agent_provider: 'antigravity',
      tracker_provider: 'notion',
      agent_connected: true,
      features: {
        voice: true,
        trackers: true,
        enterprise_safe: false,
      },
      extensions: ['ci-monitor', 'home-automation'],
      agents: [],
    };

    const active = resolveActiveCustomModules(caps, sampleModules);
    expect(active.map((m) => m.id)).toEqual(['ci-monitor', 'home-automation']);
  });

  it('excludes modules not present in capabilities.extensions', () => {
    const caps: CapabilitiesResponse = {
      profile: 'personal',
      agent_provider: 'antigravity',
      tracker_provider: 'none',
      agent_connected: true,
      features: {
        voice: true,
        trackers: false,
        enterprise_safe: false,
      },
      extensions: ['ci-monitor'],
      agents: [],
    };

    const active = resolveActiveCustomModules(caps, sampleModules);
    expect(active.map((m) => m.id)).toEqual(['ci-monitor']);
  });

  it('builds a Spanish architect customization prompt referencing docs and active profile', () => {
    const enterprisePrompt = buildCustomizationPrompt({
      assistantName: 'Nova',
      profile: 'enterprise_safe',
      agentProvider: 'copilot',
      trackerProvider: 'jira',
      goal: 'Agregar vista de pipelines',
      visibility: 'public',
    });

    expect(enterprisePrompt).toContain('Nova');
    expect(enterprisePrompt).toContain('AI Portable Assistant (AIPA)');
    expect(enterprisePrompt).toContain('PUBLICO');
    expect(enterprisePrompt).toContain('AGENTS.md');
    expect(enterprisePrompt).toContain('docs/BUILD_YOUR_ASSISTANT.md');
    expect(enterprisePrompt).toContain('GitHub Copilot');
    expect(enterprisePrompt).toContain('enterprise_safe');
    expect(enterprisePrompt).toContain('ExtensionModule');
    expect(enterprisePrompt).toContain('src/extensions/registry.ts');
    expect(enterprisePrompt).toContain('Agregar vista de pipelines');
    expect(enterprisePrompt.toLowerCase()).toContain('entrevista');

    const personalPrompt = buildCustomizationPrompt({
      profile: 'personal',
      agentProvider: 'antigravity',
      trackerProvider: 'notion',
      repoWorkflow: 'detach_own_repo',
      visibility: 'private',
    });
    expect(personalPrompt).toContain('PRIVADO');
    expect(personalPrompt).toContain('Antigravity');
    expect(personalPrompt).toContain('personal');
    expect(personalPrompt).toContain('aipa-detach-repo.sh --mode detach');

    const forkPrompt = buildCustomizationPrompt({
      profile: 'enterprise_safe',
      agentProvider: 'copilot',
      trackerProvider: 'jira',
      repoWorkflow: 'keep_fork_branch',
    });
    expect(forkPrompt).toContain('aipa-detach-repo.sh --mode fork-branch');
  });

  it('filters customization starter ideas strictly by security profile', () => {
    const enterpriseIdeas = resolveAvailableCustomizationIdeas('enterprise_safe');
    const personalIdeas = resolveAvailableCustomizationIdeas('personal');

    expect(enterpriseIdeas.every((i) => i.enterpriseSafe)).toBe(true);
    expect(personalIdeas.length).toBeGreaterThan(enterpriseIdeas.length);
  });
});

describe('aipaClient capabilities extensions and audio transcription', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('parses extensions from /v1/capabilities and defaults to empty array', async () => {
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            profile: 'enterprise_safe',
            agent_provider: 'copilot',
            tracker_provider: 'jira',
            agent_connected: true,
            features: { voice: true, trackers: true, enterprise_safe: true },
            extensions: ['ci-monitor'],
          }),
          { status: 200 },
        ),
      )
      .mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            profile: 'personal',
            agent_provider: 'antigravity',
            tracker_provider: 'none',
            agent_connected: false,
            features: { voice: true, trackers: false, enterprise_safe: false },
          }),
          { status: 200 },
        ),
      );

    vi.stubGlobal('fetch', fetchMock);
    const client = createAipaClient('https://work.local:8765', 'tok-123');

    const withExts = await client.getCapabilities();
    expect(withExts.extensions).toEqual(['ci-monitor']);

    const withoutExts = await client.getCapabilities();
    expect(withoutExts.extensions).toEqual([]);
  });

  it('uploads multipart FormData to /v1/audio/transcribe and returns text', async () => {
    let capturedUrl = '';
    let capturedInit: RequestInit | undefined;

    const fetchMock = vi.fn(async (input: string | URL, init?: RequestInit) => {
      capturedUrl = String(input);
      capturedInit = init;
      return new Response(
        JSON.stringify({
          text: 'Desplegar estado de pruebas',
          language: 'es',
          engine: 'whisper-cli',
          offline: true,
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createAipaClient('https://work.local:8765', 'secret-token');
    const transcript = await client.transcribeAudio('file:///var/mobile/voice.m4a', 'es');

    expect(transcript).toBe('Desplegar estado de pruebas');
    expect(capturedUrl).toBe('https://work.local:8765/v1/audio/transcribe');
    expect(capturedInit?.method).toBe('POST');
    expect((capturedInit?.headers as Record<string, string>)['X-Aipa-Token']).toBe('secret-token');
    expect(capturedInit?.body).toBeInstanceOf(FormData);

    const form = capturedInit?.body as FormData;
    expect(form.get('file')).toBeTruthy();
    expect(form.get('language')).toBe('es');
  });

  it('surfaces message and setup_hint on 503 whisper_unavailable', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () =>
        new Response(
          JSON.stringify({
            error: 'whisper_unavailable',
            message: "whisper model file not found at '/models/ggml-small.bin'",
            setup_hint: 'Run aipa-setup.sh --download-whisper-model',
          }),
          { status: 503 },
        ),
      ),
    );

    const client = createAipaClient('https://work.local:8765', 'secret-token');

    try {
      await client.transcribeAudio('file:///var/mobile/voice.m4a', 'es');
      expect.unreachable('Expected transcribeAudio to throw on 503');
    } catch (err) {
      expect(err).toBeInstanceOf(AipaApiError);
      const apiErr = err as AipaApiError;
      expect(apiErr.status).toBe(503);
      expect(apiErr.code).toBe('whisper_unavailable');
      expect(apiErr.setupHint).toBe('Run aipa-setup.sh --download-whisper-model');
      expect(apiErr.message).toContain('whisper model file not found');
      expect(apiErr.message).toContain('aipa-setup.sh --download-whisper-model');
    }
  });
});

describe('useVoiceCapture recorder lifecycle', () => {
  function createMockAdapter(granted: boolean): {
    adapter: ExpoAudioAdapter;
    recorder: VoiceRecorderLike;
    setAudioModeSpy: ReturnType<typeof vi.fn>;
  } {
    const recorder: VoiceRecorderLike = {
      uri: 'file:///tmp/captured.m4a',
      isRecording: false,
      prepareToRecordAsync: vi.fn(async () => {}),
      record: vi.fn(() => {
        recorder.isRecording = true;
      }),
      stop: vi.fn(async () => {
        recorder.isRecording = false;
      }),
    };
    const setAudioModeSpy = vi.fn(async () => {});
    const adapter: ExpoAudioAdapter = {
      useAudioRecorder: () => recorder,
      requestRecordingPermissionsAsync: vi.fn(async () => ({ granted })),
      setAudioModeAsync: setAudioModeSpy,
      highQualityPreset: {} as ExpoAudioAdapter['highQualityPreset'],
    };
    return { adapter, recorder, setAudioModeSpy };
  }

  it('rejects cleanly when microphone permission is denied', async () => {
    const { adapter, recorder } = createMockAdapter(false);
    await expect(startRecorderCapture(adapter, recorder)).rejects.toThrow(/Permiso de microfono/);
    expect(recorder.record).not.toHaveBeenCalled();
  });

  it('records, stops, resets audio mode, and transcribes via aipaClient', async () => {
    const { adapter, recorder, setAudioModeSpy } = createMockAdapter(true);
    const transcribeSpy = vi.fn(async () => 'Crear nueva rama');
    const mockClient = {
      transcribeAudio: transcribeSpy,
    } as unknown as ReturnType<typeof createAipaClient>;

    await startRecorderCapture(adapter, recorder);
    expect(setAudioModeSpy).toHaveBeenCalledWith({
      allowsRecording: true,
      playsInSilentMode: true,
    });
    expect(recorder.prepareToRecordAsync).toHaveBeenCalledTimes(1);
    expect(recorder.record).toHaveBeenCalledTimes(1);

    const text = await stopRecorderAndTranscribe(adapter, recorder, mockClient, 'es');
    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(setAudioModeSpy).toHaveBeenLastCalledWith({
      allowsRecording: false,
      playsInSilentMode: true,
    });
    expect(transcribeSpy).toHaveBeenCalledWith('file:///tmp/captured.m4a', 'es');
    expect(text).toBe('Crear nueva rama');
  });

  it('cancels recording without calling transcribeAudio', async () => {
    const { adapter, recorder, setAudioModeSpy } = createMockAdapter(true);
    await startRecorderCapture(adapter, recorder);
    await cancelRecorderCapture(adapter, recorder);

    expect(recorder.stop).toHaveBeenCalledTimes(1);
    expect(setAudioModeSpy).toHaveBeenLastCalledWith({
      allowsRecording: false,
      playsInSilentMode: true,
    });
  });

  it('uploads attachment using FormData and supports React Native Hermes runtime without navigator.product', async () => {
    let capturedBody: BodyInit | null | undefined;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string | URL | Request, init?: RequestInit) => {
        capturedBody = init?.body;
        return new Response(
          JSON.stringify({
            filename: 'att-1.heic',
            path: '/home/developer/.aipa/attachments/sess-1/att-1.heic',
            url: '/v1/agents/sessions/sess-1/attachments/att-1.heic',
            size_bytes: 4096,
            kind: 'image',
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }),
    );

    const client = createAipaClient('https://work.local:8765', 'secret-token');
    const saved = await client.uploadAttachment('sess-1', {
      uri: 'file:///var/mobile/capture.heic',
      name: 'capture.heic',
      mimeType: 'image/heic',
    });

    expect(isReactNativeRuntime()).toBe(false);
    expect(saved.filename).toBe('att-1.heic');
    expect(saved.size_bytes).toBe(4096);
    expect(capturedBody).toBeInstanceOf(FormData);
    expect((capturedBody as FormData).get('file')).toBeTruthy();

    // Simulate React Native Hermes + Expo 58 where global fetch rejects `{ uri }` FormData parts
    const appendedParts: unknown[] = [];
    let xhrSent = false;
    class FakeRnFormData {
      append(_name: string, value: unknown) {
        appendedParts.push(value);
      }
    }
    class FakeXhr {
      status = 201;
      responseText = JSON.stringify({
        filename: 'capture.jpg',
        path: '/home/developer/.aipa/attachments/sess-1/capture.jpg',
        url: '/v1/agents/sessions/sess-1/attachments/capture.jpg',
        size_bytes: 2048,
        kind: 'image',
      });
      headers: Record<string, string> = {};
      onload: (() => void) | null = null;
      onerror: (() => void) | null = null;
      open(_method: string, _url: string) {}
      setRequestHeader(k: string, v: string) {
        this.headers[k] = v;
      }
      send(_body: unknown) {
        xhrSent = true;
        this.onload?.();
      }
    }
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new Error('Unsupported FormDataPart implementation');
      }),
    );
    vi.stubGlobal('navigator', {});
    vi.stubGlobal('process', {});
    vi.stubGlobal('FormData', FakeRnFormData);
    vi.stubGlobal('XMLHttpRequest', FakeXhr);

    try {
      expect(isReactNativeRuntime()).toBe(true);
      const uploaded = await client.uploadAttachment('sess-1', {
        uri: 'file:///var/mobile/capture.jpg',
        name: 'capture.jpg',
        mimeType: 'image/jpeg',
      });
      expect(xhrSent).toBe(true);
      expect(uploaded.filename).toBe('capture.jpg');
      expect(appendedParts[0]).toEqual({
        uri: 'file:///var/mobile/capture.jpg',
        name: 'capture.jpg',
        type: 'image/jpeg',
      });
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
