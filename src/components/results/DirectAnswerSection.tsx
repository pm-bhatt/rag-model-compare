'use client';

import { DirectResult } from '@/types/rag-comparison';
import { ProcessingEvent, PipelineType } from '@/types/processing-events';
import { formatModelDisplayName } from '@/lib/constants/inference-models';
import { ExpandableText } from '../shared/ExpandableText';
import { ProcessingTimeline } from '../processing/ProcessingTimeline';
import { Spinner } from '../ui/Spinner';

interface DirectAnswerSectionProps {
  /** Column heading, e.g. "Direct · Model A" */
  title: string;
  /** Qualified model id powering this column, e.g. 'claude:claude-opus-5' */
  modelId: string;
  result: DirectResult | null;
  isQuerying: boolean;
  error?: string | null;
  processingEvents?: ProcessingEvent[];
  pipeline: PipelineType;
}

/**
 * Accent classes keyed by pipeline slot, matching ProcessingTimeline's own
 * color coding so a Direct A and Direct B column stay visually distinct.
 */
function getAccentClasses(pipeline: PipelineType): { header: string; spinner: string } {
  if (pipeline === PipelineType.DIRECT_B) {
    return { header: 'from-purple-500/20 to-purple-600/10 border-purple-500/30', spinner: 'text-purple-400' };
  }
  return { header: 'from-blue-500/20 to-blue-600/10 border-blue-500/30', spinner: 'text-blue-400' };
}

/**
 * Generalized Direct section for the Query tab — shows answer and timeline
 * for either the Direct A or Direct B full-document-context column.
 */
export function DirectAnswerSection({
  title,
  modelId,
  result,
  isQuerying,
  error,
  processingEvents,
  pipeline,
}: DirectAnswerSectionProps) {
  const accent = getAccentClasses(pipeline);

  return (
    <div className="space-y-6">
      {/* Section Header */}
      <div className={`bg-gradient-to-r ${accent.header} rounded-unkey-lg p-6 border h-[140px] flex flex-col justify-center shadow-unkey-card`}>
        <h2 className="text-2xl font-bold text-white mb-1">
          {title}
        </h2>
        <p className="text-sm text-unkey-gray-300 mb-2">
          {formatModelDisplayName(modelId)}
        </p>
        <p className="text-unkey-gray-200">
          Full document context — the entire document is sent to the model.
        </p>
      </div>

      {/* Processing Timeline */}
      {processingEvents && processingEvents.length > 0 && (
        <ProcessingTimeline
          pipeline={pipeline}
          events={processingEvents}
        />
      )}

      {/* Error Display */}
      {error && (
        <div className="bg-red-500/10 border border-red-500/30 rounded-unkey-lg p-6">
          <div className="flex items-start gap-3">
            <svg
              className="w-6 h-6 text-red-400 flex-shrink-0 mt-0.5"
              fill="currentColor"
              viewBox="0 0 20 20"
            >
              <path
                fillRule="evenodd"
                d="M10 18a8 8 0 100-16 8 8 0 000 16zM8.707 7.293a1 1 0 00-1.414 1.414L8.586 10l-1.293 1.293a1 1 0 101.414 1.414L10 11.414l1.293 1.293a1 1 0 001.414-1.414L11.414 10l1.293-1.293a1 1 0 00-1.414-1.414L10 8.586 8.707 7.293z"
                clipRule="evenodd"
              />
            </svg>
            <div>
              <h3 className="text-lg font-semibold text-red-400 mb-2">Error</h3>
              <p className="text-red-300">{error}</p>
            </div>
          </div>
        </div>
      )}

      {/* Loading State */}
      {isQuerying && !result && !error && (
        <div className="bg-unkey-gray-900 rounded-unkey-lg p-8 border border-unkey-gray-700">
          <div className="flex items-center justify-center gap-3">
            <Spinner size="lg" className={accent.spinner} />
            <span className="text-unkey-gray-300">Processing Direct query with {formatModelDisplayName(modelId)}...</span>
          </div>
        </div>
      )}

      {/* Answer Display */}
      {result && (
        <div className="bg-unkey-gray-900 rounded-unkey-lg p-6 border border-unkey-gray-700 space-y-4">
          <div className="flex items-center justify-between mb-4">
            <h3 className="text-lg font-semibold text-white">Answer</h3>
            {/* Quick Metrics */}
            <div className="flex gap-4 text-sm text-unkey-gray-400">
              <span>
                ⚡ {(result.metrics.generationTime / 1000).toFixed(2)}s
              </span>
              <span>
                🎯 {result.metrics.tokens.toLocaleString()} tokens
              </span>
              <span>
                {result.metrics.cost === 0 ? '💰 Free (local)' : `💰 $${result.metrics.cost.toFixed(4)}`}
              </span>
            </div>
          </div>

          <ExpandableText text={result.answer} characterLimit={500} />

          {/* Model Info */}
          <div className="mt-4 pt-4 border-t border-unkey-gray-700">
            <div className="flex items-center gap-2 text-sm text-unkey-gray-400">
              <span>Model:</span>
              <span className="text-white font-semibold">
                {formatModelDisplayName(modelId)}
              </span>
              <span className="ml-4">Context Window Usage:</span>
              <span className="text-white font-semibold">
                {result.metrics.contextWindowUsage.toFixed(1)}%
              </span>
            </div>
          </div>

        </div>
      )}
    </div>
  );
}

// Made with Bob
