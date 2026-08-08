import { aggregateByModel } from '@/lib/utils/model-aggregator';
import { QueryHistoryItem } from '@/types/tabs';

/**
 * Minimal history item with only the fields aggregateByModel reads from
 * directAResult. ragResult/directBResult are omitted (extractors guard on
 * `!result` and `!result.model`, so undefined is safely skipped).
 */
function historyItemWithDirectA(id: string, model: string, generationTime: number): QueryHistoryItem {
  return {
    id,
    query: 'q',
    timestamp: new Date(),
    ragResult: null,
    directAResult: {
      model,
      metrics: { generationTime, tokens: 100, cost: 0.01, contextWindowUsage: 5 },
    },
  };
}

describe('aggregateByModel', () => {
  it('keys the aggregation by the qualified model id, not its display name', () => {
    // Regression: the extractors used to key each usage by
    // formatModelDisplayName(result.model) instead of the qualified id
    // itself. Two usages of the same qualified id must aggregate into
    // exactly one entry, keyed by that qualified id.
    const history: QueryHistoryItem[] = [
      historyItemWithDirectA('1', 'claude:claude-opus-5', 1000),
      historyItemWithDirectA('2', 'claude:claude-opus-5', 2000),
    ];

    const result = aggregateByModel(history);
    const keys = Object.keys(result);

    expect(keys).toContain('claude:claude-opus-5');
    expect(keys).toHaveLength(1);
    expect(result['claude:claude-opus-5'].queryCount).toBe(2);
  });
});
