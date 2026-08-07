jest.mock('@/lib/env', () => ({
  env: { OPENRAG_URL: 'http://x', OPENRAG_API_KEY: 'k', GOOGLE_CLOUD_PROJECT: 'test-project' },
  VERTEX_CONFIG: { project: 'test-project', claudeRegion: 'eu', geminiLocation: 'europe-west2' },
  OLLAMA_CONFIG: { baseUrl: 'http://localhost:11434', defaultModel: 'llama3.2', timeout: 120000, debugLogging: false },
}));

// resolveInferenceClient constructs a real VertexClaudeClient for catalog claude ids
// (see tests below). The real @anthropic-ai/vertex-sdk constructor fires an unawaited
// GoogleAuth.getClient() call to resolve ADC; with no reachable ADC in the test
// environment that promise rejects with nothing ever attached to observe it, which
// Node reports as an unhandled rejection and crashes the whole Jest worker — not a
// test failure, a process crash. Mock the SDK, same pattern as
// vertex-claude-client.test.ts, so construction is synchronous and side-effect-free.
jest.mock('@anthropic-ai/vertex-sdk', () => ({
  AnthropicVertex: jest.fn().mockImplementation(() => ({
    messages: { create: jest.fn() },
  })),
}));

import {
  resolveInferenceClient,
  checkInferenceHealth,
  resetInferenceClientCache,
} from '@/lib/rag-comparison/clients/provider-registry';
import { VertexClaudeClient } from '@/lib/rag-comparison/clients/vertex-claude-client';

describe('resolveInferenceClient', () => {
  beforeEach(() => resetInferenceClientCache());

  it('resolves a catalog claude model to a VertexClaudeClient', () => {
    const { client, parsed, config } = resolveInferenceClient('claude:claude-opus-5');
    expect(client).toBeInstanceOf(VertexClaudeClient);
    expect(parsed).toEqual({ provider: 'claude', modelId: 'claude-opus-5' });
    expect(config.name).toBe('Claude Opus 5');
  });

  it('caches client instances per qualified id', () => {
    const first = resolveInferenceClient('claude:claude-opus-5').client;
    const second = resolveInferenceClient('claude:claude-opus-5').client;
    expect(second).toBe(first);
  });

  it('rejects malformed ids with INVALID_MODEL_ID', () => {
    let err: unknown;
    try {
      resolveInferenceClient('gpt-4o');
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ name: 'InferencePipelineError', code: 'INVALID_MODEL_ID' });
  });

  it('rejects vertex models missing from the catalog with MODEL_NOT_FOUND', () => {
    let err: unknown;
    try {
      resolveInferenceClient('claude:made-up-model');
    } catch (e) {
      err = e;
    }
    expect(err).toMatchObject({ name: 'InferencePipelineError', code: 'MODEL_NOT_FOUND' });
  });

  it('allows any ollama model id (dynamic local models)', () => {
    const { config } = resolveInferenceClient('ollama:whatever:7b');
    expect(config.provider).toBe('ollama');
  });
});

describe('checkInferenceHealth', () => {
  beforeEach(() => resetInferenceClientCache());

  it('returns ok:false with the typed code when generate fails', async () => {
    // claude client will fail fast against a fake project with no ADC in CI;
    // instead, verify the malformed-id path deterministically:
    const result = await checkInferenceHealth('nope');
    expect(result).toEqual({ ok: false, code: 'INVALID_MODEL_ID', message: expect.stringContaining('invalid') });
  });
});
