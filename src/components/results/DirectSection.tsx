'use client';

import { DirectResult } from '@/types/rag-comparison';
import { PipelineType } from '@/types/processing-events';
import { formatModelDisplayName } from '@/lib/constants/inference-models';
import { ExpandableText } from '../shared/ExpandableText';
import { MetricsBreakdownPanel } from './MetricsBreakdownPanel';
import { ProcessingTimeline } from '../processing/ProcessingTimeline';

interface DirectSectionProps {
  /** Column heading, e.g. "Direct · Model A" */
  title: string;
  /** Qualified model id powering this column, e.g. 'claude:claude-opus-5' */
  modelId: string;
  result: DirectResult | null;
  hideAnswer?: boolean;
  hideTimeline?: boolean;
}

/**
 * Generalized Direct (full-document-context) section for the Performance tab.
 *
 * A single component driven by whichever qualified model id the caller
 * passes in — used twice by PerformanceTab, once per Model A/B slot. Model
 * selection itself lives in the global config bar, not here.
 */
export function DirectSection({
  title,
  modelId,
  result,
  hideAnswer = false,
  hideTimeline = false,
}: DirectSectionProps) {
  const processingEvents = result?.processingEvents;

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className="bg-gradient-to-r from-blue/20 to-blue/10 rounded-unkey-lg p-6 border border-blue/30 h-[140px] flex flex-col justify-center shadow-unkey-card">
        <h2 className="text-2xl font-bold text-white mb-1">
          {title}
        </h2>
        <p className="text-sm text-unkey-gray-300 mb-2">
          {formatModelDisplayName(modelId)}
        </p>
        <p className="text-unkey-gray-200">
          Full document context – the entire document is sent directly to the model, without chunking or retrieval.
        </p>
      </div>

      {/* Processing Timeline */}
      {!hideTimeline && processingEvents && processingEvents.length > 0 && (
        <ProcessingTimeline
          pipeline={PipelineType.DIRECT_A}
          events={processingEvents}
        />
      )}

      {/* Results Section */}
      {result && (
        <section className="space-y-6">
          {/* Answer Display */}
          {!hideAnswer && (
            <div className="bg-unkey-gray-900 rounded-unkey-lg shadow-unkey-card p-6 border border-blue/30">
              <h3 className="text-xl font-bold text-white mb-4">Answer</h3>

              <div className="prose prose-sm max-w-none min-h-[180px]">
                <ExpandableText text={result.answer} characterLimit={400} />
              </div>
            </div>
          )}

          {/* Metrics Display */}
          <div className="bg-unkey-gray-900 rounded-unkey-lg shadow-unkey-card border border-unkey-gray-700 p-6">
            <h3 className="text-xl font-bold text-white mb-4">Performance Metrics</h3>

            {/* Model Information */}
            <div className="mb-6 pb-6 border-b border-unkey-gray-700">
              <h4 className="text-sm font-medium text-unkey-gray-400 mb-2">Model Configuration</h4>
              <div className="flex items-center gap-2">
                <span className="inline-flex items-center px-3 py-1 rounded-full text-sm font-medium bg-blue/20 text-blue border border-blue/30">
                  {formatModelDisplayName(modelId)}
                </span>
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Generation Time */}
              <div className="bg-blue/10 rounded-unkey-lg p-4 border border-blue/20">
                <h4 className="text-sm font-medium text-unkey-gray-400 mb-2">Generation Time</h4>
                <p className="text-2xl font-bold text-blue">
                  {result.metrics.generationTime.toFixed(0)}ms
                </p>
                <p className="text-xs text-unkey-gray-500 mt-1">
                  No retrieval step needed
                </p>
              </div>

              {/* Token Usage */}
              <div className="bg-blue/10 rounded-unkey-lg p-4 border border-blue/20">
                <h4 className="text-sm font-medium text-unkey-gray-400 mb-2">Tokens Used</h4>
                <p className="text-2xl font-bold text-blue">
                  {result.metrics.tokens.toLocaleString()}
                </p>
                <p className="text-xs text-unkey-gray-500 mt-1">
                  Full document in context
                </p>
              </div>

              {/* Cost */}
              <div className="bg-blue/10 rounded-unkey-lg p-4 border border-blue/20 md:col-span-2">
                <h4 className="text-sm font-medium text-unkey-gray-400 mb-2">Cost</h4>
                <p className="text-2xl font-bold text-blue">
                  ${result.metrics.cost.toFixed(4)}
                </p>
                <p className="text-xs text-unkey-gray-500 mt-1">
                  Single API call
                </p>
              </div>
            </div>
          </div>

          {/* Detailed Metrics Breakdown */}
          {result.metrics.breakdown && (
            <MetricsBreakdownPanel
              breakdown={result.metrics.breakdown}
              pipelineType="direct"
            />
          )}
        </section>
      )}
    </div>
  );
}

// Made with Bob
