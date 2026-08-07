/**
 * GlobalConfigBar Component
 *
 * Global configuration bar that displays model and filter selectors.
 * Positioned between the page header and tab navigation for easy access.
 */

'use client';

import { useState } from 'react';
import InferenceModelSelector from '@/components/ui/InferenceModelSelector';
import { FilterSelector } from '@/components/filters/FilterSelector';
import { FilterManagementModal } from '@/components/filters/FilterManagementModal';

interface OllamaModelInfo {
  name: string;
  displayName: string;
  supportsImages: boolean;
}

interface GlobalConfigBarProps {
  // Model A (drives the RAG pipeline and the Direct A pipeline)
  modelA: string;
  onModelAChange: (model: string) => void;

  // Model B (drives the Direct B pipeline)
  modelB: string;
  onModelBChange: (model: string) => void;

  // Shared Ollama detection state, feeds both selectors' Ollama group
  availableOllamaModels: OllamaModelInfo[];
  isOllamaAvailable: boolean;
}

export function GlobalConfigBar({
  modelA,
  onModelAChange,
  modelB,
  onModelBChange,
  availableOllamaModels,
  isOllamaAvailable,
}: GlobalConfigBarProps) {
  const [isFilterModalOpen, setIsFilterModalOpen] = useState(false);
  const [healthStatus, setHealthStatus] = useState<Record<string, string>>({});

  const handleManageFilters = () => {
    setIsFilterModalOpen(true);
  };

  const handleCloseFilterModal = () => {
    setIsFilterModalOpen(false);
  };

  async function testConnection(slot: 'A' | 'B', qualifiedId: string): Promise<void> {
    setHealthStatus((prev) => ({ ...prev, [slot]: 'testing…' }));
    try {
      const res = await fetch(`/api/inference/health?model=${encodeURIComponent(qualifiedId)}`);
      const body = await res.json();
      setHealthStatus((prev) => ({
        ...prev,
        [slot]: body.ok ? '✓ connected' : `✗ ${body.code}: ${body.message}`,
      }));
    } catch (error) {
      setHealthStatus((prev) => ({
        ...prev,
        [slot]: `✗ health check failed: ${error instanceof Error ? error.message : 'unknown error'}`,
      }));
    }
  }

  const ollamaModelNames = availableOllamaModels.map((m) => m.name);

  return (
    <>
      {/* Configuration Bar */}
      <div className="relative border-b border-unkey-gray-800 bg-unkey-gray-900/50 backdrop-blur-sm">
        <div className="max-w-[2400px] mx-auto px-4 sm:px-6 lg:px-8 py-6">
          <div className="space-y-4">
            {/* Section Title */}
            <div className="flex items-center gap-2">
              <svg className="w-5 h-5 text-unkey-teal" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M10.325 4.317c.426-1.756 2.924-1.756 3.35 0a1.724 1.724 0 002.573 1.066c1.543-.94 3.31.826 2.37 2.37a1.724 1.724 0 001.065 2.572c1.756.426 1.756 2.924 0 3.35a1.724 1.724 0 00-1.066 2.573c.94 1.543-.826 3.31-2.37 2.37a1.724 1.724 0 00-2.572 1.065c-.426 1.756-2.924 1.756-3.35 0a1.724 1.724 0 00-2.573-1.066c-1.543.94-3.31-.826-2.37-2.37a1.724 1.724 0 00-1.065-2.572c-1.756-.426-1.756-2.924 0-3.35a1.724 1.724 0 001.066-2.573c-.94-1.543.826-3.31 2.37-2.37.996.608 2.296.07 2.572-1.065z"
                />
                <path
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeWidth={2}
                  d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                />
              </svg>
              <h2 className="text-lg font-semibold text-white">Global Configuration</h2>
              </div>

              {/* Configuration Grid */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Model A Selector (RAG + Direct A) */}
                <div className="bg-unkey-gray-800/50 border border-unkey-gray-700 rounded-lg p-4">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-unkey-teal" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M13 10V3L4 14h7v7l9-11h-7z" />
                      </svg>
                      <label className="block text-sm font-medium text-unkey-gray-300">
                        Model A (RAG + Direct)
                      </label>
                    </div>
                    <InferenceModelSelector
                      value={modelA}
                      onChange={onModelAChange}
                      ollamaModels={ollamaModelNames}
                      isOllamaAvailable={isOllamaAvailable}
                      ariaLabel="Model A"
                    />
                    <div>
                      <button
                        type="button"
                        onClick={() => testConnection('A', modelA)}
                        className="text-xs text-unkey-teal-400 hover:underline mt-1"
                      >
                        Test connection
                      </button>
                      {healthStatus['A'] && <span className="text-xs ml-2">{healthStatus['A']}</span>}
                    </div>
                    <p className="text-xs text-unkey-gray-500">
                      Generates the RAG and Direct A columns
                    </p>
                  </div>
                </div>

                {/* Model B Selector (Direct B, comparison) */}
                <div className="bg-unkey-gray-800/50 border border-unkey-gray-700 rounded-lg p-4">
                  <div className="space-y-3">
                    <div className="flex items-center gap-2">
                      <svg className="w-4 h-4 text-unkey-teal" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M12 8c-1.657 0-3 .895-3 2s1.343 2 3 2 3 .895 3 2-1.343 2-3 2m0-8c1.11 0 2.08.402 2.599 1M12 8V7m0 1v8m0 0v1m0-1c-1.11 0-2.08-.402-2.599-1M21 12a9 9 0 11-18 0 9 9 0 0118 0z" />
                      </svg>
                      <label className="block text-sm font-medium text-unkey-gray-300">
                        Model B (comparison)
                      </label>
                    </div>
                    <InferenceModelSelector
                      value={modelB}
                      onChange={onModelBChange}
                      ollamaModels={ollamaModelNames}
                      isOllamaAvailable={isOllamaAvailable}
                      ariaLabel="Model B"
                    />
                    <div>
                      <button
                        type="button"
                        onClick={() => testConnection('B', modelB)}
                        className="text-xs text-unkey-teal-400 hover:underline mt-1"
                      >
                        Test connection
                      </button>
                      {healthStatus['B'] && <span className="text-xs ml-2">{healthStatus['B']}</span>}
                    </div>
                    <p className="text-xs text-unkey-gray-500">
                      Generates the Direct B column
                    </p>
                  </div>
                </div>

                {/* Knowledge Filter Selector */}
                <div className="bg-unkey-gray-800/50 border border-unkey-gray-700 rounded-lg p-4">
                  <FilterSelector
                    onManageFilters={handleManageFilters}
                  />
                </div>
              </div>

            {/* Info Text */}
            <div className="flex items-start gap-2 text-xs text-unkey-gray-500">
              <svg className="w-4 h-4 flex-shrink-0 mt-0.5" fill="currentColor" viewBox="0 0 20 20">
                <path
                  fillRule="evenodd"
                  d="M18 10a8 8 0 11-16 0 8 8 0 0116 0zm-7-4a1 1 0 11-2 0 1 1 0 012 0zM9 9a1 1 0 000 2v3a1 1 0 001 1h1a1 1 0 100-2v-3a1 1 0 00-1-1H9z"
                  clipRule="evenodd"
                />
              </svg>
              <p>
                Model A powers the RAG and Direct A columns; Model B powers Direct B.
                Costs use each model&apos;s published Vertex rates.
              </p>
            </div>
          </div>
        </div>
      </div>

      {/* Filter Management Modal */}
      <FilterManagementModal
        isOpen={isFilterModalOpen}
        onClose={handleCloseFilterModal}
      />
    </>
  );
}

// Made with Bob
