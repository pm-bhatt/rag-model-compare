import { envSchema } from '@/types';

describe('envSchema', () => {
  const valid = {
    OPENRAG_URL: 'http://localhost:3000',
    OPENRAG_API_KEY: 'k',
    GOOGLE_CLOUD_PROJECT: 'my-project',
  };

  it('accepts a complete environment', () => {
    expect(envSchema.parse(valid)).toEqual(valid);
  });

  it('rejects a missing GOOGLE_CLOUD_PROJECT', () => {
    const { GOOGLE_CLOUD_PROJECT: _omit, ...rest } = valid;
    expect(() => envSchema.parse(rest)).toThrow();
  });

  it('rejects an empty GOOGLE_CLOUD_PROJECT', () => {
    expect(() => envSchema.parse({ ...valid, GOOGLE_CLOUD_PROJECT: '' })).toThrow();
  });
});
