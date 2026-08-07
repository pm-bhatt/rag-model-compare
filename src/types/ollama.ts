/**
 * Ollama-specific type definitions
 */

export class OllamaPipelineError extends Error {
  constructor(
    message: string,
    public code: string,
    public details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'OllamaPipelineError';
  }
}

// Made with Bob
