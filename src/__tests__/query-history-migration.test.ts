import { migrateHistoryItem } from '@/hooks/useQueryHistory';

describe('migrateHistoryItem', () => {
  it('passes through current-shape items', () => {
    const item = { id: '1', query: 'q', timestamp: '2026-08-01', ragResult: { a: 1 }, directAResult: { b: 2 }, directBResult: { c: 3 } };
    expect(migrateHistoryItem(item)).toMatchObject({ directAResult: { b: 2 }, directBResult: { c: 3 } });
  });

  it('migrates v2 items (hybridResult/directResult) to directA/directB', () => {
    const item = { id: '1', query: 'q', timestamp: '2026-08-01', ragResult: null, hybridResult: { h: 1 }, directResult: { d: 2 } };
    const out = migrateHistoryItem(item);
    expect(out.directAResult).toEqual({ h: 1 });
    expect(out.directBResult).toEqual({ d: 2 });
    expect(out).not.toHaveProperty('hybridResult');
  });

  it('migrates v1 items (ollamaResult, pre-hybrid) through both hops', () => {
    const item = { id: '1', query: 'q', timestamp: '2026-08-01', ragResult: null, directResult: { openragFull: 1 }, ollamaResult: { local: 2 } };
    const out = migrateHistoryItem(item);
    // v1: directResult was the OpenRAG-full-context ("hybrid") result, ollamaResult was local
    expect(out.directAResult).toEqual({ openragFull: 1 });
    expect(out.directBResult).toEqual({ local: 2 });
  });
});
