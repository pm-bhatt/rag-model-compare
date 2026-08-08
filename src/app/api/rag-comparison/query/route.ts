/**
 * Query Execution API Route
 *
 * Handles query execution against uploaded documents using the RAG pipeline
 * and two independently configurable Direct (full-context) pipelines via
 * Server-Sent Events streaming.
 */

import { NextRequest, NextResponse } from 'next/server';

/**
 * Maximum duration for this API route in seconds
 * Set to 120 seconds (2 minutes) to accommodate LLM response generation
 * which can take longer for complex queries or large documents
 */
export const maxDuration = 120;
import { z } from 'zod';
import { getDocument, debugStorage } from '@/lib/rag-comparison/processing/document-storage';
import {
  query as ragQuery
} from '@/lib/rag-comparison/pipelines/rag-pipeline';
import {
  query as directQuery
} from '@/lib/rag-comparison/pipelines/direct-pipeline';
import { DEFAULT_MODEL_A, DEFAULT_MODEL_B, QUALIFIED_MODEL_ID_REGEX } from '@/lib/constants/inference-models';
import type {
  RAGConfig,
  DirectConfig
} from '@/types/rag-comparison';
import { PipelineType } from '@/types/processing-events';

/**
 * Request validation schema using Zod
 */
const QueryRequestSchema = z.object({
  documentId: z.string()
    .min(1, 'Document ID is required')
    .max(255, 'Document ID too long')
    .regex(/^[a-zA-Z0-9-_]+$/, 'Document ID contains invalid characters'),

  query: z.string()
    .min(1, 'Query is required')
    .max(10000, 'Query exceeds maximum length'),

  // Optional processed content from frontend (for batch uploads)
  processedContent: z.string()
    .optional(),

  // Knowledge filter ID for RAG queries (optional - if not provided, RAG will query all documents)
  filterId: z.string()
    .optional(),

  // Qualified inference model id for the RAG pipeline and the Direct A pipeline
  modelA: z.string()
    .regex(QUALIFIED_MODEL_ID_REGEX, 'modelA must be provider:modelId')
    .optional()
    .default(DEFAULT_MODEL_A),

  // Qualified inference model id for the Direct B pipeline
  modelB: z.string()
    .regex(QUALIFIED_MODEL_ID_REGEX, 'modelB must be provider:modelId')
    .optional()
    .default(DEFAULT_MODEL_B),

  temperature: z.number()
    .min(0, 'Temperature must be between 0 and 1')
    .max(1, 'Temperature must be between 0 and 1')
    .optional()
    .default(0.7),

  maxTokens: z.number()
    .min(1, 'Max tokens must be positive')
    .max(8192, 'Max tokens cannot exceed 8192')
    .optional()
    .default(4096),

  topK: z.number()
    .min(1, 'Top K must be at least 1')
    .max(20, 'Top K cannot exceed 20')
    .optional()
    .default(5),
});


/**
 * Sanitizes input strings to prevent injection attacks
 *
 * @param input - String to sanitize
 * @returns Sanitized string
 */
function sanitizeInput(input: string): string {
  if (!input || typeof input !== 'string') {
    return '';
  }

  return input
    .replace(/\0/g, '')
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, '')
    .trim();
}

/**
 * POST /api/rag-comparison/query
 *
 * Executes a query against an uploaded document using the RAG pipeline and
 * two independently configurable Direct (full-context) pipelines.
 *
 * Request Body:
 * ```json
 * {
 *   "documentId": "doc-123",
 *   "query": "What is the main topic?",
 *   "modelA": "claude:claude-opus-5",
 *   "modelB": "gemini:gemini-3.1-pro",
 *   "temperature": 0.7,
 *   "maxTokens": 4096,
 *   "topK": 5
 * }
 * ```
 *
 * Response: Server-Sent Events stream with rag/directA/directB result frames
 */
export async function POST(request: NextRequest): Promise<Response> {
  console.log('\n╔════════════════════════════════════════╗');
  console.log('║     QUERY API ROUTE - START (STREAMING)║');
  console.log('╚════════════════════════════════════════╝');
  console.log('Timestamp:', new Date().toISOString());

  try {
    // Parse and validate request body
    const body = await request.json();

    let validatedData;
    try {
      validatedData = QueryRequestSchema.parse(body);
      // Redacted request log: never log document/query text (processedContent
      // can be an entire uploaded document) — lengths and model/filter ids only.
      console.log('Query request:', JSON.stringify({
        documentId: body.documentId,
        queryLength: body.query?.length,
        processedContentLength: body.processedContent?.length,
        modelA: body.modelA,
        modelB: body.modelB,
        filterId: body.filterId
      }));
    } catch (error) {
      console.error('Validation error:', error);
      if (error instanceof z.ZodError) {
        const errorMessages = error.issues.map(e => `${e.path.join('.')}: ${e.message}`).join(', ');
        return NextResponse.json(
          {
            success: false,
            error: `Validation error: ${errorMessages}`
          },
          { status: 400 }
        );
      }

      return NextResponse.json(
        {
          success: false,
          error: 'Invalid request body'
        },
        { status: 400 }
      );
    }

    const {
      documentId,
      query,
      filterId: requestFilterId,
      modelA,
      modelB,
      temperature,
      maxTokens,
      topK
    } = validatedData;

    // Sanitize inputs
    const sanitizedDocumentId = sanitizeInput(documentId);
    const sanitizedQuery = sanitizeInput(query);
    const sanitizedModelA = sanitizeInput(modelA);
    const sanitizedModelB = sanitizeInput(modelB);
    const sanitizedFilterId = requestFilterId ? sanitizeInput(requestFilterId) : undefined;

    console.log('Sanitized inputs:', {
      documentId: sanitizedDocumentId,
      query: sanitizedQuery.substring(0, 100) + '...',
      filterId: sanitizedFilterId,
      modelA: sanitizedModelA,
      modelB: sanitizedModelB,
      temperature,
      maxTokens,
      topK
    });

    // Use processedContent from frontend if provided, otherwise retrieve from storage
    let documentContent: string | undefined;
    // Use the filterId from the request if provided, otherwise try to get from storage
    let filterId: string | undefined = sanitizedFilterId;
    const storedDoc = getDocument(sanitizedDocumentId); // Always try to get from storage for metadata/filterId

    if (body.processedContent && body.processedContent.trim().length > 0) {
      console.log('✅ Using processed content from frontend (batch upload)');
      documentContent = body.processedContent;

      // Enhanced logging for multi-file uploads
      console.log('[Direct Query Debug] Content source: Frontend');
      console.log('[Direct Query Debug] Content length:', documentContent?.length || 0);
      console.log('[Direct Query Debug] Content preview (first 500 chars):',
        documentContent?.substring(0, 500) || '');

      // Count document separators to verify all files are included
      const separatorPattern = /=== DOCUMENT:/g;
      const separatorMatches = documentContent?.match(separatorPattern);
      const documentCount = separatorMatches ? separatorMatches.length : 0;
      console.log('[Direct Query Debug] Number of documents in content:', documentCount);

      if (documentCount > 1 && documentContent) {
        console.log('[Direct Query Debug] ✅ Multi-file content detected with', documentCount, 'documents');
        // Log each document header found
        const headerPattern = /=== DOCUMENT: ([^\n]+) ===/g;
        const headers = [...documentContent.matchAll(headerPattern)];
        console.log('[Direct Query Debug] Document files included:');
        headers.forEach((match, idx) => {
          console.log(`  ${idx + 1}. ${match[1]}`);
        });
      } else if (documentCount === 1) {
        console.log('[Direct Query Debug] ℹ️  Single document detected');
      } else {
        console.log('[Direct Query Debug] ⚠️  No document separators found - may be single file or legacy format');
      }

      // If no filterId in request, try to get from storage
      if (!filterId && storedDoc) {
        filterId = storedDoc.filterId;
        console.log('[Direct Query Debug] Retrieved filterId from storage:', filterId);
      }
    } else {
      // Fallback to storage retrieval (legacy behavior)
      console.log('Retrieving document from storage...');
      console.log('[DEBUG] Storage state before retrieval:');
      debugStorage();
      console.log('[DEBUG] Looking for document ID:', sanitizedDocumentId);

      if (!storedDoc) {
        console.warn('⚠️  Document not found in storage:', sanitizedDocumentId);
        console.log('This may affect Direct pipeline, but RAG can still work if document was indexed.');
      } else {
        console.log('✅ Document found in storage:', {
          filename: storedDoc.metadata.filename,
          hasFilterId: !!storedDoc.filterId,
          filterId: storedDoc.filterId,
          chunkCount: storedDoc.metadata.chunkCount,
          contentLength: storedDoc.content.length
        });

        documentContent = storedDoc.content;
        // If no filterId in request, use the one from storage
        if (!filterId) {
          filterId = storedDoc.filterId;
        }

        // Enhanced logging for multi-file uploads
        console.log('[Direct Query Debug] Content source: Storage');
        console.log('[Direct Query Debug] Content length:', documentContent.length);
        console.log('[Direct Query Debug] Content preview (first 500 chars):',
          documentContent.substring(0, 500));

        // Count document separators to verify all files are included
        const separatorPattern = /=== DOCUMENT:/g;
        const separatorMatches = documentContent.match(separatorPattern);
        const documentCount = separatorMatches ? separatorMatches.length : 0;
        console.log('[Direct Query Debug] Number of documents in accumulated content:', documentCount);

        if (documentCount > 1) {
          console.log('[Direct Query Debug] ✅ Multi-file content detected with', documentCount, 'documents');
        } else if (documentCount === 1) {
          console.log('[Direct Query Debug] ℹ️  Single document detected');
        } else {
          console.log('[Direct Query Debug] ⚠️  No document separators found - may be single file or legacy format');
        }
      }
    }

    // Build RAG configuration (Model A powers the RAG pipeline's generation step)
    const ragConfig: RAGConfig = { model: sanitizedModelA, topK, temperature };
    console.log('RAG config:', JSON.stringify(ragConfig, null, 2));
    console.log('Filter ID for RAG query:', filterId || 'none (will query all documents)');

    // Build Direct A / Direct B configurations (independently selectable models)
    const directAConfig: DirectConfig = { model: sanitizedModelA, temperature, maxTokens };
    const directBConfig: DirectConfig = { model: sanitizedModelB, temperature, maxTokens };
    console.log('Direct A config:', JSON.stringify(directAConfig, null, 2));
    console.log('Direct B config:', JSON.stringify(directBConfig, null, 2));

    // Create a streaming response using Server-Sent Events
    const encoder = new TextEncoder();
    const stream = new ReadableStream({
      async start(controller) {
        console.log('\n========================================');
        console.log('⚡ EXECUTING PIPELINES INDEPENDENTLY');
        console.log('========================================\n');

        // Track start times for cumulative time calculation
        const pipelineStartTimes = {
          [PipelineType.RAG]: Date.now(),
          [PipelineType.DIRECT_A]: Date.now(),
          [PipelineType.DIRECT_B]: Date.now()
        };

        // Helper function to create event callback for real-time streaming
        const createEventCallback = (pipeline: PipelineType) => {
          return (event: any) => {
            const cumulativeTime = Date.now() - pipelineStartTimes[pipeline];
            const eventData = JSON.stringify({
              type: 'processing_event',
              pipeline,
              event,
              cumulativeTime
            });
            controller.enqueue(encoder.encode(`data: ${eventData}\n\n`));
          };
        };

        // Execute all three pipelines independently with real-time event callbacks
        // RAG pipeline
        const ragPromise = ragQuery(
          sanitizedDocumentId,
          sanitizedQuery,
          ragConfig,
          filterId, // Use the resolved filterId
          createEventCallback(PipelineType.RAG)
        );

        ragPromise
          .then((ragResult) => {
            console.log('🔵 RAG pipeline completed successfully');

            // Stream the final result
            const data = JSON.stringify({
              type: 'rag',
              success: true,
              data: ragResult
            });
            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
          })
          .catch((error) => {
            console.error('🔵 RAG pipeline failed:', error);
            const data = JSON.stringify({
              type: 'rag',
              success: false,
              error: error instanceof Error ? error.message : 'RAG pipeline failed',
              code: (error as { code?: string }).code
            });
            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
          });

        // Direct A pipeline (full document context, Model A)
        const directAPromise = documentContent
          ? directQuery(
              sanitizedDocumentId,
              documentContent,
              sanitizedQuery,
              directAConfig,
              createEventCallback(PipelineType.DIRECT_A),
              PipelineType.DIRECT_A
            )
          : Promise.reject(new Error('Document content not available for Direct A pipeline'));

        directAPromise
          .then((directAResult) => {
            console.log('🟢 Direct A pipeline completed successfully');
            console.log('Direct A pipeline answer length:', directAResult.answer?.length || 0);

            // Stream the final result
            const data = JSON.stringify({
              type: 'directA',
              success: true,
              data: directAResult
            });
            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
          })
          .catch((error) => {
            console.error('🟢 Direct A pipeline failed:', error);
            const data = JSON.stringify({
              type: 'directA',
              success: false,
              error: error instanceof Error ? error.message : 'Direct A pipeline failed',
              code: (error as { code?: string }).code
            });
            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
          });

        // Direct B pipeline (full document context, Model B)
        const directBPromise = documentContent
          ? directQuery(
              sanitizedDocumentId,
              documentContent,
              sanitizedQuery,
              directBConfig,
              createEventCallback(PipelineType.DIRECT_B),
              PipelineType.DIRECT_B
            )
          : Promise.reject(new Error('Document content not available for Direct B pipeline'));

        directBPromise
          .then((directBResult) => {
            console.log('🟣 Direct B pipeline completed successfully');
            console.log('Direct B pipeline answer length:', directBResult.answer?.length || 0);

            // Stream the final result
            const data = JSON.stringify({
              type: 'directB',
              success: true,
              data: directBResult
            });
            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
          })
          .catch((error) => {
            console.error('🟣 Direct B pipeline failed:', error);
            const data = JSON.stringify({
              type: 'directB',
              success: false,
              error: error instanceof Error ? error.message : 'Direct B pipeline failed',
              code: (error as { code?: string }).code
            });
            controller.enqueue(encoder.encode(`data: ${data}\n\n`));
          });

        // Wait for all three to complete (or fail) before closing the stream
        // Reuse the same promises to avoid duplicate execution
        await Promise.allSettled([
          ragPromise.catch(() => {}),
          directAPromise.catch(() => {}),
          directBPromise.catch(() => {})
        ]);

        console.log('\n========================================');
        console.log('⚡ ALL PIPELINES COMPLETE');
        console.log('========================================');
        console.log('╔════════════════════════════════════════╗');
        console.log('║     QUERY API ROUTE - END              ║');
        console.log('╚════════════════════════════════════════╝\n');

        // Send completion event
        controller.enqueue(encoder.encode('data: {"type":"complete"}\n\n'));
        controller.close();
      }
    });

    return new Response(stream, {
      headers: {
        'Content-Type': 'text/event-stream',
        'Cache-Control': 'no-cache',
        'Connection': 'keep-alive',
      },
    });

  } catch (error) {
    console.error('Query execution error:', error);

    // Handle JSON parsing errors
    if (error instanceof SyntaxError) {
      return NextResponse.json(
        {
          success: false,
          error: 'Invalid JSON in request body'
        },
        { status: 400 }
      );
    }

    return NextResponse.json(
      {
        success: false,
        error: error instanceof Error ? error.message : 'Internal server error'
      },
      { status: 500 }
    );
  }
}

/**
 * GET /api/rag-comparison/query
 *
 * Returns information about the query endpoint.
 */
export async function GET(): Promise<NextResponse> {
  return NextResponse.json(
    {
      endpoint: '/api/rag-comparison/query',
      method: 'POST',
      description: 'Execute queries against uploaded documents using the RAG pipeline and two independently configurable Direct (full-context) pipelines',
      parameters: {
        documentId: {
          type: 'string',
          required: true,
          description: 'ID of the uploaded document to query',
          validation: 'Alphanumeric with hyphens and underscores, max 255 characters'
        },
        query: {
          type: 'string',
          required: true,
          description: 'Question to ask about the document',
          validation: 'Non-empty string, max 10,000 characters'
        },
        modelA: {
          type: 'string',
          required: false,
          default: DEFAULT_MODEL_A,
          description: 'Qualified inference model id used by the RAG pipeline and the Direct A pipeline',
          validation: 'provider:modelId, provider one of claude|gemini|ollama'
        },
        modelB: {
          type: 'string',
          required: false,
          default: DEFAULT_MODEL_B,
          description: 'Qualified inference model id used by the Direct B pipeline',
          validation: 'provider:modelId, provider one of claude|gemini|ollama'
        },
        temperature: {
          type: 'number',
          required: false,
          default: 0.7,
          description: 'Temperature for generation (0-1)',
          validation: 'Number between 0 and 1'
        },
        maxTokens: {
          type: 'number',
          required: false,
          default: 4096,
          description: 'Maximum tokens to generate',
          validation: 'Positive integer, max 8192'
        },
        topK: {
          type: 'number',
          required: false,
          default: 5,
          description: 'Number of chunks to retrieve for RAG',
          validation: 'Integer between 1 and 20'
        }
      },
      response: {
        success: 'boolean',
        data: {
          rag: 'RAGResult with answer, sources, and metrics',
          directA: 'DirectResult with answer and metrics (Model A)',
          directB: 'DirectResult with answer and metrics (Model B)'
        },
        error: 'Error message if request fails'
      },
      example: {
        request: {
          documentId: 'doc-123',
          query: 'What is the main topic of this document?',
          modelA: DEFAULT_MODEL_A,
          modelB: DEFAULT_MODEL_B,
          temperature: 0.7,
          maxTokens: 4096,
          topK: 5
        }
      }
    },
    { status: 200 }
  );
}

// Made with Bob
