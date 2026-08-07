'use client';

import {
  CLAUDE_VERTEX_MODELS,
  GEMINI_VERTEX_MODELS,
  getInferencePricing,
  formatModelDisplayName,
} from '@/lib/constants/inference-models';

export interface InferenceModelSelectorProps {
  /** Qualified model id, e.g. 'claude:claude-opus-5' */
  value: string;
  onChange: (qualifiedId: string) => void;
  ollamaModels: string[];
  isOllamaAvailable: boolean;
  disabled?: boolean;
  ariaLabel?: string;
}

function priceSuffix(qualifiedId: string): string {
  const pricing = getInferencePricing(qualifiedId);
  if (!pricing || (pricing.input === 0 && pricing.output === 0)) return ' — free (local)';
  return ` — $${pricing.input}/$${pricing.output} per 1M`;
}

export default function InferenceModelSelector({
  value,
  onChange,
  ollamaModels,
  isOllamaAvailable,
  disabled = false,
  ariaLabel = 'Inference model',
}: InferenceModelSelectorProps) {
  return (
    <select
      value={value}
      onChange={(e) => onChange(e.target.value)}
      disabled={disabled}
      aria-label={ariaLabel}
      className="w-full px-3 py-2 bg-unkey-gray-850 border border-unkey-gray-700 text-white rounded-md
                 focus:ring-2 focus:ring-unkey-teal-500/20 focus:border-unkey-teal-500
                 disabled:bg-unkey-gray-800 disabled:text-unkey-gray-500 disabled:cursor-not-allowed
                 transition-all duration-200 appearance-none cursor-pointer"
    >
      <optgroup label="Claude (Vertex AI)">
        {Object.entries(CLAUDE_VERTEX_MODELS).map(([id]) => (
          <option key={`claude:${id}`} value={`claude:${id}`}>
            {formatModelDisplayName(`claude:${id}`)}
            {priceSuffix(`claude:${id}`)}
          </option>
        ))}
      </optgroup>
      <optgroup label="Gemini (Vertex AI)">
        {Object.entries(GEMINI_VERTEX_MODELS).map(([id]) => (
          <option key={`gemini:${id}`} value={`gemini:${id}`}>
            {formatModelDisplayName(`gemini:${id}`)}
            {priceSuffix(`gemini:${id}`)}
          </option>
        ))}
      </optgroup>
      {isOllamaAvailable && ollamaModels.length > 0 && (
        <optgroup label="Ollama (local)">
          {ollamaModels.map((name) => (
            <option key={`ollama:${name}`} value={`ollama:${name}`}>
              {formatModelDisplayName(`ollama:${name}`)} — free (local)
            </option>
          ))}
        </optgroup>
      )}
    </select>
  );
}
