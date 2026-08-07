import { buildRagPrompt, RAG_SYSTEM_PROMPT } from '@/lib/rag-comparison/pipelines/shared-prompt-builder';

describe('buildRagPrompt', () => {
  const chunks = [
    { filename: 'bot-kb.json', text: 'refunds take 5 days', score: 0.91 },
    { filename: 'bot-kb.json', text: 'support hours 9-5', score: 0.72 },
  ];

  it('includes the system prompt, every chunk with source attribution, and the query', () => {
    const prompt = buildRagPrompt(chunks, 'How long do refunds take?');
    expect(prompt).toContain(RAG_SYSTEM_PROMPT);
    expect(prompt).toContain('[Source 1: bot-kb.json (relevance 0.91)]');
    expect(prompt).toContain('refunds take 5 days');
    expect(prompt).toContain('[Source 2: bot-kb.json (relevance 0.72)]');
    expect(prompt).toContain('User Question: How long do refunds take?');
    expect(prompt).toContain('=== RETRIEVED CONTEXT START ===');
    expect(prompt).toContain('=== RETRIEVED CONTEXT END ===');
  });

  it('sanitizes control characters from chunk text and query', () => {
    const prompt = buildRagPrompt([{ filename: 'f', text: 'a\x00b', score: 0.5 }], 'q\x07uery');
    expect(prompt).not.toContain('\x00');
    expect(prompt).not.toContain('\x07');
  });
});
