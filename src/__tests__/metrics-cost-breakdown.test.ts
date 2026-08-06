import { calculateCostBreakdown } from '@/lib/rag-comparison/metrics/metrics-calculator';

/**
 * Regression test: calculateCostBreakdown must apply the same long-context
 * pricing tiers as calculateInferenceCost. Before the fix, it looked up flat
 * (non-tier-aware) pricing, so a >=200k-input Gemini query was under-costed
 * in the user-facing breakdown even though calculateInferenceCost priced it
 * correctly elsewhere.
 */
describe('calculateCostBreakdown long-context pricing', () => {
  it('uses base-tier rates below the 200k-input threshold', () => {
    const breakdown = calculateCostBreakdown('gemini:gemini-3.1-pro', 100_000, 1_000);

    // base tier: $2/1M input, $12/1M output
    expect(breakdown.inputCost).toBeCloseTo((100_000 / 1_000_000) * 2.0, 6);
    expect(breakdown.outputCost).toBeCloseTo((1_000 / 1_000_000) * 12.0, 6);
    expect(breakdown.totalCost).toBeCloseTo(breakdown.inputCost + breakdown.outputCost, 6);
  });

  it('uses long-context tier rates at/above the 200k-input threshold', () => {
    const breakdown = calculateCostBreakdown('gemini:gemini-3.1-pro', 300_000, 1_000);

    // long-context tier: $4/1M input, $18/1M output
    expect(breakdown.inputCost).toBeCloseTo((300_000 / 1_000_000) * 4.0, 6);
    expect(breakdown.outputCost).toBeCloseTo((1_000 / 1_000_000) * 18.0, 6);
    expect(breakdown.totalCost).toBeCloseTo(breakdown.inputCost + breakdown.outputCost, 6);
  });
});
