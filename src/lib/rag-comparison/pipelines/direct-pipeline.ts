 /**
 * Full-Context Inference Pipeline
 *
 * Sends the entire document to the selected inference model (Claude, Gemini, or
 * Ollama via the provider registry). Provides full document context processing
 * without retrieval, with comprehensive metrics tracking and OWASP security
 * compliance.
 */

import { OllamaPipelineError } from '@/types/ollama';
import type { DirectConfig, DirectResult, DocumentMetadata } from '@/types/rag-comparison';
import { getDocument, appendToDocument } from '../processing/document-storage';
import { sanitizeInput, validateDocumentId, validateQuery, validateMetricsInput } from '../utils/pipeline-utils';
import { estimateTokens } from '@/lib/utils/token-estimator';
import { getOllamaModelConfig } from '@/lib/constants/ollama-models';
import { OLLAMA_CONFIG } from '@/lib/env';
import { resolveInferenceClient } from '../clients/provider-registry';
import { InferencePipelineError } from '../clients/inference-client';
import { calculateInferenceCost, getInferenceContextWindow } from '@/lib/constants/inference-models';
import {
  calculateTimingBreakdown,
  calculateTokenBreakdown,
  calculateCostBreakdown,
  calculateContextWindowBreakdown
} from '../metrics/metrics-calculator';
import { buildPrompt, SYSTEM_PROMPT } from './shared-prompt-builder';
import {
  ProcessingEventTracker,
  ProcessingEventType,
  ProcessingEvent,
  PipelineType
} from '@/types/processing-events';

/**
 * Result from document loading operation
 */
export interface LoadResult {
  /** Whether loading was successful */
  success: boolean;
  /** Document identifier */
  documentId: string;
  /** Total token count of the document */
  tokenCount: number;
  /** Time taken to load in milliseconds */
  loadTime: number;
  /** Whether document fits within context window */
  withinLimit: boolean;
  /** Warning messages about document size */
  warnings: string[];
  /** Error message if loading failed */
  error?: string;
}

/**
 * Context validation result
 */
export interface ContextCheck {
  /** Whether context fits within model's limit */
  withinLimit: boolean;
  /** Total tokens in context */
  totalTokens: number;
  /** Model's context window limit */
  contextWindow: number;
  /** Percentage of context window used */
  usage: number;
  /** Warning messages */
  warnings: string[];
}

/**
 * Validates document content
 *
 * @param content - Document content to validate
 * @throws {OllamaPipelineError} If content is invalid
 */
function validateContent(content: string): void {
  if (!content || typeof content !== 'string') {
    throw new OllamaPipelineError(
      'Document content is required',
      'INVALID_CONTENT',
      { content }
    );
  }

  const sanitized = sanitizeInput(content);
  if (sanitized.length === 0) {
    throw new OllamaPipelineError(
      'Document content cannot be empty after sanitization',
      'INVALID_CONTENT',
      { content }
    );
  }

  // Limit content length to prevent DoS (150MB)
  if (sanitized.length > 150 * 1024 * 1024) {
    throw new OllamaPipelineError(
      'Document content exceeds maximum size',
      'INVALID_CONTENT',
      { contentLength: sanitized.length, maxLength: 150 * 1024 * 1024 }
    );
  }
}

/**
 * Generates warning messages based on token count and context limit
 *
 * @param tokenCount - Number of tokens in document
 * @param contextLimit - Model's context window limit
 * @returns Array of warning messages
 */
function generateWarnings(tokenCount: number, contextLimit: number): string[] {
  const warnings: string[] = [];
  const percentage = (tokenCount / contextLimit) * 100;

  if (percentage > 90) {
    warnings.push(
      `⚠️ CRITICAL: Document uses ${percentage.toFixed(2)}% of context window (>90%). ` +
      `This leaves very little room for the query and response.`
    );
  } else if (percentage > 75) {
    warnings.push(
      `⚠️ WARNING: Document uses ${percentage.toFixed(2)}% of context window (>75%). ` +
      `Consider using a model with a larger context window.`
    );
  } else if (percentage > 50) {
    warnings.push(
      `⚠️ NOTICE: Document uses ${percentage.toFixed(2)}% of context window (>50%). ` +
      `Monitor token usage carefully.`
    );
  }

  return warnings;
}

/**
 * Builds the prompt for the full-context pipeline
 * @deprecated Use buildPrompt from shared-prompt-builder instead
 * @param content - Full document content
 * @param query - User query
 * @returns Complete prompt string
 */
export function buildOllamaPrompt(content: string, query: string): string {
  return buildPrompt(content, query);
}

/**
 * Checks if content fits within a context window limit (optimized version)
 *
 * This optimized version accepts pre-built prompt and pre-calculated token count
 * to avoid redundant prompt building and token estimation.
 *
 * @param _fullPrompt - Pre-built complete prompt string (unused, kept for API compatibility)
 * @param estimatedTokens - Pre-calculated token count
 * @param model - Qualified inference model id
 * @returns Context validation result
 */
export function checkContextLimitOptimized(
  _fullPrompt: string,
  estimatedTokens: number,
  model: string
): ContextCheck {
  const contextWindow = getInferenceContextWindow(model);

  const totalTokens = estimatedTokens;
  const usage = (totalTokens / contextWindow) * 100;
  const withinLimit = totalTokens <= contextWindow;

  const warnings = generateWarnings(totalTokens, contextWindow);

  return {
    withinLimit,
    totalTokens,
    contextWindow,
    usage,
    warnings
  };
}

/**
 * Checks if content fits within model's context window limit (legacy version)
 *
 * @deprecated Use checkContextLimitOptimized() instead for better performance
 * @param content - Document content
 * @param query - User query
 * @param model - Qualified inference model id
 * @returns Context validation result
 */
export function checkContextLimit(
  content: string,
  query: string,
  model: string
): ContextCheck {
  const fullPrompt = buildOllamaPrompt(content, query);
  const totalTokens = estimateTokens(fullPrompt);
  return checkContextLimitOptimized(fullPrompt, totalTokens, model);
}

/**
 * Calculates comprehensive metrics for full-context queries
 *
 * @param generationTime - Time taken for generation in milliseconds
 * @param inputTokens - Number of input tokens used
 * @param outputTokens - Number of output tokens generated
 * @param model - Qualified inference model id
 * @returns Metrics object with detailed breakdown
 */
export function calculateMetrics(
  generationTime: number,
  inputTokens: number,
  outputTokens: number,
  model: string
): {
  totalTime: number;
  generationTime: number;
  inputTokens: number;
  outputTokens: number;
  totalTokens: number;
  cost: number;
  contextWindowUsage: number;
} {
  // Validate inputs
  validateMetricsInput(
    {
      times: { generationTime },
      tokens: { inputTokens, outputTokens }
    },
    OllamaPipelineError
  );

  const contextWindow = getInferenceContextWindow(model);

  const totalTime = generationTime;
  const totalTokens = inputTokens + outputTokens;
  const cost = calculateInferenceCost(model, inputTokens, outputTokens);
  const contextWindowUsage = (inputTokens / contextWindow) * 100;

  return {
    totalTime,
    generationTime,
    inputTokens,
    outputTokens,
    totalTokens,
    cost,
    contextWindowUsage: Math.min(contextWindowUsage, 100)
  };
}

/**
 * Loads a document into memory for full-context pipeline processing
 *
 * @param content - Full document content
 * @param documentId - Unique identifier for the document
 * @param metadata - Document metadata
 * @param isMultiFile - Whether this is part of a multi-file upload
 * @param filename - Filename for separator in multi-file uploads
 * @returns Promise resolving to load result with timing and validation info
 */
export async function loadDocument(
  content: string,
  documentId: string,
  metadata: DocumentMetadata,
  isMultiFile: boolean = false,
  filename?: string
): Promise<LoadResult> {
  const startTime = performance.now();

  try {
    // Validate inputs
    validateDocumentId(documentId, OllamaPipelineError);
    validateContent(content);

    // Sanitize content but preserve formatting for accurate token counting
    const sanitizedContent = sanitizeInput(content);

    // Estimate tokens on the actual content WITHOUT normalization
    // Tiktoken counts based on actual text structure including whitespace
    const tokenCount = estimateTokens(sanitizedContent);

    console.log(`[Ollama Pipeline] Token count: ${tokenCount.toLocaleString()} tokens`);
    console.log(`[Ollama Pipeline] Content length: ${sanitizedContent.length.toLocaleString()} characters`);

    // Handle multi-file uploads
    if (isMultiFile) {
      const separator = filename
        ? `\n\n=== DOCUMENT: ${filename} ===\n\n`
        : '\n\n=== NEXT DOCUMENT ===\n\n';

      const existingDoc = getDocument(documentId);

      if (existingDoc) {
        appendToDocument(documentId, sanitizedContent, metadata, undefined, separator);
        console.log(`[Ollama] Appended ${filename || 'document'} to batch ${documentId}`);
      } else {
        const contentWithHeader = filename
          ? `=== DOCUMENT: ${filename} ===\n\n${sanitizedContent}`
          : sanitizedContent;
        appendToDocument(documentId, contentWithHeader, metadata);
        console.log(`[Ollama] Created batch ${documentId} with ${filename || 'document'}`);
      }

      // Get accumulated document and count tokens on actual content
      const accumulatedDoc = getDocument(documentId);
      const totalTokenCount = accumulatedDoc
        ? estimateTokens(accumulatedDoc.content)
        : tokenCount;

      // Use a default model for context window check
      const defaultModel = OLLAMA_CONFIG.defaultModel || 'llama3.2:3b';
      const modelConfig = getOllamaModelConfig(defaultModel);
      const referenceLimit = modelConfig?.contextWindow || 128000; // Default to 128K

      const withinLimit = totalTokenCount < referenceLimit * 0.9;
      const warnings = generateWarnings(totalTokenCount, referenceLimit);

      const endTime = performance.now();
      const loadTime = Math.round(endTime - startTime);

      return {
        success: true,
        documentId,
        tokenCount: totalTokenCount,
        loadTime,
        withinLimit,
        warnings
      };
    }

    // Single file upload
    const defaultModel = OLLAMA_CONFIG.defaultModel || 'llama3.2:3b';
    const modelConfig = getOllamaModelConfig(defaultModel);
    const referenceLimit = modelConfig?.contextWindow || 128000; // Default to 128K

    const withinLimit = tokenCount < referenceLimit * 0.9;
    const warnings = generateWarnings(tokenCount, referenceLimit);

    const endTime = performance.now();
    const loadTime = Math.round(endTime - startTime);

    return {
      success: true,
      documentId,
      tokenCount,
      loadTime,
      withinLimit,
      warnings
    };

  } catch (error) {
    const endTime = performance.now();
    const loadTime = Math.round(endTime - startTime);

    if (error instanceof OllamaPipelineError) {
      return {
        success: false,
        documentId,
        tokenCount: 0,
        loadTime,
        withinLimit: false,
        warnings: [],
        error: error.message
      };
    }

    return {
      success: false,
      documentId,
      tokenCount: 0,
      loadTime,
      withinLimit: false,
      warnings: [],
      error: error instanceof Error ? error.message : 'Unknown error during loading'
    };
  }
}

/**
 * Executes a full-context query against the selected inference provider (OPTIMIZED)
 *
 * Sends the entire document as context in a single prompt — no retrieval. Works
 * with any provider resolvable through the provider registry (Claude, Gemini, or
 * Ollama).
 *
 * Performance optimizations:
 * - Build prompt ONCE at the beginning
 * - Estimate tokens ONCE on the full prompt
 * - Pass pre-built prompt and tokens to optimized context check
 * - Reuse token estimates instead of recalculating
 *
 * @param documentId - Document identifier
 * @param content - Full document content
 * @param queryText - User query string
 * @param config - Direct configuration (qualified inference model id, temperature, maxTokens)
 * @param eventCallback - Optional callback for real-time processing event streaming
 * @param pipeline - Pipeline identifier used for event-tracking metadata
 * @returns Promise resolving to DirectResult with answer and metrics
 * @throws {InferencePipelineError} If validation fails, context exceeds the model's window, or generation fails
 */
export async function query(
  documentId: string,
  content: string,
  queryText: string,
  config: DirectConfig,
  eventCallback?: (event: ProcessingEvent) => void,
  pipeline: PipelineType = PipelineType.DIRECT_B
): Promise<DirectResult> {
  // Initialize event tracker with optional callback for real-time streaming
  const eventTracker = new ProcessingEventTracker(eventCallback, pipeline);

  try {
    // Track initialization
    const initEventId = eventTracker.startEvent(
      ProcessingEventType.INITIALIZATION,
      'Initialize direct pipeline',
      { documentId, model: config.model }
    );

    // Validate inputs
    const validationEventId = eventTracker.startEvent(
      ProcessingEventType.VALIDATION,
      'Validate inputs (documentId, content, query, config)'
    );

    validateDocumentId(documentId, OllamaPipelineError);
    validateContent(content);
    validateQuery(queryText, OllamaPipelineError);

    if (!config || typeof config !== 'object') {
      eventTracker.failEvent(validationEventId, 'Invalid direct pipeline configuration');
      throw new OllamaPipelineError(
        'Direct configuration is required',
        'INVALID_CONFIG',
        { config }
      );
    }

    eventTracker.completeEvent(validationEventId);
    eventTracker.completeEvent(initEventId);

    const sanitizedContent = sanitizeInput(content);
    const sanitizedQuery = sanitizeInput(queryText);

    console.log('=== Direct Pipeline Query Start ===');
    console.log('Document ID:', documentId);
    console.log('Model:', config.model);

    // Track prompt building
    const promptBuildEventId = eventTracker.startEvent(
      ProcessingEventType.PROMPT_BUILDING,
      'Build complete prompt with document and query'
    );

    const fullPrompt = buildPrompt(sanitizedContent, sanitizedQuery);

    eventTracker.completeEvent(promptBuildEventId, {
      promptLength: fullPrompt.length
    });

    // Track token estimation
    const tokenEstimationEventId = eventTracker.startEvent(
      ProcessingEventType.TOKEN_ESTIMATION,
      'Estimate token count for full prompt'
    );

    const estimatedTokens = estimateTokens(fullPrompt);

    eventTracker.completeEvent(tokenEstimationEventId, {
      estimatedTokens
    });

    // Track context check
    const contextCheckEventId = eventTracker.startEvent(
      ProcessingEventType.CONTEXT_CHECK,
      'Validate context fits within model limits',
      { model: config.model }
    );

    // Side-effect-free catalog lookup — deliberately NOT resolveInferenceClient here. On a
    // cache miss, resolving a claude:/gemini: model constructs the real Vertex SDK client,
    // which fires an internal unawaited auth promise as part of construction. If this check
    // then throws CONTEXT_LIMIT_EXCEEDED, generate() is never called, so that promise would
    // never be awaited/observed — and its eventual rejection (e.g. bad/expired ADC) crashes
    // the whole Node process with no handler to catch it. Client construction must not happen
    // until generate() is guaranteed in the same synchronous tick (see below).
    const contextCheck = checkContextLimitOptimized(fullPrompt, estimatedTokens, config.model);

    if (contextCheck.warnings.length > 0) {
      console.warn('[Direct Pipeline Query] Warnings:', contextCheck.warnings);
    }

    if (!contextCheck.withinLimit) {
      // Be strict about context limits to avoid silent failures further down the pipeline.
      eventTracker.failEvent(contextCheckEventId, 'Context exceeds model limit');

      const errorMessage = [
        `Context exceeds model's limit: ${contextCheck.totalTokens.toLocaleString()} tokens > ${contextCheck.contextWindow.toLocaleString()} tokens`,
        ``,
        `⚠️ Note: Ollama often fails silently when context limits are exceeded.`,
        ``,
        `Suggestions:`,
        `1. Use a model with larger context window (e.g., models with 128K+ context)`,
        `2. Split your document into smaller sections`,
        `3. Use the RAG approach instead, which handles large documents by chunking`,
        ``,
        `Current usage: ${contextCheck.usage.toFixed(1)}% of context window`
      ].join('\n');

      throw new InferencePipelineError(
        errorMessage,
        'CONTEXT_LIMIT_EXCEEDED',
        {
          totalTokens: contextCheck.totalTokens,
          contextWindow: contextCheck.contextWindow,
          usage: contextCheck.usage,
          model: config.model
        }
      );
    }

    // Warn if using >80% of context window (some models may struggle)
    if (contextCheck.usage > 80) {
      console.warn(`[Direct Pipeline Query] ⚠️ WARNING: Using ${contextCheck.usage.toFixed(1)}% of context window`);
      console.warn(`[Direct Pipeline Query] Model may produce degraded results at high context usage`);
      console.warn(`[Direct Pipeline Query] Consider using a model with larger context or the RAG approach`);
    }

    eventTracker.completeEvent(contextCheckEventId, {
      totalTokens: contextCheck.totalTokens,
      contextWindow: contextCheck.contextWindow,
      usage: contextCheck.usage
    });

    // Resolve the inference client immediately before generate() — construction (and its
    // unavoidable internal auth side effect on a cache miss) only happens once use in the
    // same synchronous tick is guaranteed. No intervening awaits between this line and the
    // awaited generate() call below.
    const { client: inferenceClient } = resolveInferenceClient(config.model);

    // Track API call
    const generationStartTime = performance.now();
    const apiCallEventId = eventTracker.startEvent(
      ProcessingEventType.API_CALL,
      `Call ${config.model} with full document context`,
      { model: config.model }
    );

    const generation = await inferenceClient
      .generate({
        prompt: fullPrompt,
        temperature: config.temperature,
        maxTokens: config.maxTokens,
      })
      .catch((error) => {
        // Fail the event before rethrowing so the SSE timeline doesn't freeze on STARTED —
        // the error itself is rethrown untouched, never wrapped.
        eventTracker.failEvent(apiCallEventId, error instanceof Error ? error.message : 'generation failed');
        throw error;
      });

    const generationTime = Math.round(performance.now() - generationStartTime);

    eventTracker.completeEvent(apiCallEventId, {
      generationTime,
      responseLength: generation.text.length
    });

    const answer = generation.text;
    const inputTokens = generation.inputTokens ?? estimatedTokens;
    const outputTokens = generation.outputTokens ?? estimateTokens(answer);

    // Calculate component tokens for breakdown
    const systemPromptTokens = estimateTokens(SYSTEM_PROMPT);
    const queryTokens = estimateTokens(sanitizedQuery);
    const documentTokens = inputTokens - systemPromptTokens - queryTokens;

    // Track metrics calculation
    const metricsCalcEventId = eventTracker.startEvent(
      ProcessingEventType.METRICS_CALCULATION,
      'Calculate performance metrics and breakdowns'
    );

    const metrics = calculateMetrics(
      generationTime,
      inputTokens,
      outputTokens,
      config.model
    );

    const timingBreakdown = calculateTimingBreakdown(undefined, generationTime);
    const tokenBreakdown = calculateTokenBreakdown(
      systemPromptTokens,
      queryTokens,
      documentTokens,
      outputTokens
    );
    const costBreakdown = calculateCostBreakdown(
      config.model,
      inputTokens,
      outputTokens,
      false
    );
    const contextWindowBreakdown = calculateContextWindowBreakdown(
      config.model,
      inputTokens + outputTokens
    );

    const breakdown = {
      timing: timingBreakdown,
      tokens: tokenBreakdown,
      cost: costBreakdown,
      contextWindow: contextWindowBreakdown,
      metadata: {
        model: config.model,
        timestamp: new Date(),
        notes: [
          'Full-context query sends the entire document without retrieval',
          'Token counts from the provider API when available, estimated otherwise'
        ]
      }
    };

    eventTracker.completeEvent(metricsCalcEventId, {
      cost: metrics.cost,
      totalTokens: metrics.totalTokens
    });

    return {
      answer,
      model: config.model,
      metrics: {
        generationTime: metrics.generationTime,
        tokens: metrics.totalTokens,
        cost: metrics.cost,
        contextWindowUsage: metrics.contextWindowUsage,
        breakdown
      },
      processingEvents: eventTracker.getEvents()
    };

  } catch (error) {
    // Provider/inference errors are already typed and carry their own error code — never
    // remap them onto a different error shape.
    if (error instanceof InferencePipelineError) {
      throw error;
    }

    throw new InferencePipelineError(
      'full-context query failed',
      'PROVIDER_ERROR',
      {
        documentId,
        error: error instanceof Error ? error.message : 'Unknown error'
      }
    );
  }
}

// Made with Bob
