import {
  parseQualifiedModelId,
  getInferenceModelConfig,
  getInferenceContextWindow,
  getEffectiveInferencePricing,
  calculateInferenceCost,
  formatModelDisplayName,
  QUALIFIED_MODEL_ID_REGEX,
  DEFAULT_MODEL_A,
  DEFAULT_MODEL_B,
} from '@/lib/constants/inference-models';

describe('parseQualifiedModelId', () => {
  it('parses claude ids', () => {
    expect(parseQualifiedModelId('claude:claude-opus-5')).toEqual({
      provider: 'claude',
      modelId: 'claude-opus-5',
    });
  });

  it('parses ollama ids containing colons', () => {
    expect(parseQualifiedModelId('ollama:gpt-oss:20b')).toEqual({
      provider: 'ollama',
      modelId: 'gpt-oss:20b',
    });
  });

  it.each(['gpt-4o', 'openai:gpt-4o', 'claude:', ':claude-opus-5', ''])(
    'rejects %p',
    (bad) => {
      expect(() => parseQualifiedModelId(bad)).toThrow(/invalid qualified model id/);
    }
  );
});

describe('catalog', () => {
  it('resolves the default models', () => {
    expect(getInferenceModelConfig(DEFAULT_MODEL_A)?.provider).toBe('claude');
    expect(getInferenceModelConfig(DEFAULT_MODEL_B)?.provider).toBe('gemini');
    expect(QUALIFIED_MODEL_ID_REGEX.test(DEFAULT_MODEL_A)).toBe(true);
    expect(QUALIFIED_MODEL_ID_REGEX.test(DEFAULT_MODEL_B)).toBe(true);
  });

  it('returns context windows and a 128000 default for unknown ollama models', () => {
    expect(getInferenceContextWindow('claude:claude-opus-5')).toBe(1000000);
    expect(getInferenceContextWindow('ollama:some-unknown-model')).toBe(128000);
  });
});

describe('cost calculation', () => {
  it('is zero for ollama', () => {
    expect(calculateInferenceCost('ollama:gpt-oss:20b', 1_000_000, 100_000)).toBe(0);
  });

  it('prices claude-opus-5 at $5/$25 per 1M', () => {
    expect(calculateInferenceCost('claude:claude-opus-5', 1_000_000, 1_000_000)).toBeCloseTo(30.0, 6);
  });

  it('applies the gemini long-context tier above 200k input tokens', () => {
    const below = getEffectiveInferencePricing('gemini:gemini-3.1-pro', 100_000);
    const above = getEffectiveInferencePricing('gemini:gemini-3.1-pro', 300_000);
    expect(below.isLongContext).toBe(false);
    expect(above.isLongContext).toBe(true);
    expect(above.pricing?.input).toBe(4.0);
    // cost: 300k input @$4 + 1k output @$18 (long-context tier)
    expect(calculateInferenceCost('gemini:gemini-3.1-pro', 300_000, 1_000)).toBeCloseTo(
      (300_000 / 1_000_000) * 4.0 + (1_000 / 1_000_000) * 18.0,
      6
    );
  });

  it('returns 0 for unknown vertex models rather than guessing', () => {
    expect(calculateInferenceCost('claude:not-a-model', 1000, 1000)).toBe(0);
  });
});

describe('formatModelDisplayName', () => {
  it('uses catalog names', () => {
    expect(formatModelDisplayName('claude:claude-opus-5')).toBe('Claude Opus 5');
  });
  it('falls back to stripping the provider prefix', () => {
    expect(formatModelDisplayName('ollama:gpt-oss:20b')).toBe('gpt-oss:20b');
  });
});
