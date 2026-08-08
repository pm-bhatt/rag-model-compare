# 0001: Adopt official Vertex AI SDKs behind a consumer-defined `InferenceClient` interface

**Status:** Accepted
**Date:** 2026-08-06

## Context

The tool's purpose is to compare RAG retrieval against full-document ("Direct") context strategies on production-grade models, not only local Ollama models. That requires calling two additional hosted providers — Claude and Gemini — both reachable through Vertex AI on the same GCP project, under a hard constraint: **ADC-only authentication** (`gcloud auth application-default login`), no per-provider API keys to provision or rotate.

The existing pipelines (`rag-pipeline.ts`, `direct-pipeline.ts`) and the model-selector UI needed a way to call "whichever model the user picked" without hard-coding provider branches throughout the codebase, and the health-check endpoint (`GET /api/inference/health`) needed a uniform way to probe any provider with a 1-token request.

## Decision

Adopt three npm dependencies:

- **`@anthropic-ai/vertex-sdk`** (`^0.19.0`) — `AnthropicVertex` client for Claude on Vertex AI. Handles ADC token acquisition internally; construction only needs `projectId` and `region`.
- **`@google/genai`** (`^2.16.0`) — `GoogleGenAI` client in `vertexai: true` mode for Gemini on Vertex AI. Same ADC model; construction needs `project` and `location`.
- **`@anthropic-ai/sdk`** — not used to make requests (the vertex-sdk does that); used for its exported error classes (`Anthropic.APIError`, `AuthenticationError`, `PermissionDeniedError`, `NotFoundError`, `RateLimitError`, `APIConnectionError`) so Vertex-routed Claude errors can be classified by type instead of by parsing HTTP status codes and response bodies by hand.

All three sit behind one consumer-defined interface, `InferenceClient` (`src/lib/rag-comparison/clients/inference-client.ts`):

```typescript
export interface InferenceClient {
  generate(req: InferenceRequest): Promise<InferenceResponse>;
}
```

Three implementations satisfy it — `VertexClaudeClient`, `VertexGeminiClient`, `OllamaInferenceAdapter` — each mapping its provider's errors onto a shared `InferencePipelineError` with a typed `InferenceErrorCode` (`AUTH_ERROR`, `MODEL_NOT_FOUND`, `RATE_LIMITED`, `TIMEOUT`, `PROVIDER_ERROR`, ...). `provider-registry.ts`'s `resolveInferenceClient`/`checkInferenceHealth` are the only code that imports provider SDKs directly; pipelines, routes, and the health endpoint depend only on `InferenceClient`.

## Consequences

- **Three third-party SDK dependencies to track** for version bumps and vulnerabilities, where there were zero before this feature (two active-use SDKs plus `@anthropic-ai/sdk` for its error-class exports only).
- **Typed error classification and default retry behavior are inherited from the SDKs.** Error mapping narrows on `instanceof Anthropic.AuthenticationError` / `PermissionDeniedError` / `NotFoundError` / `RateLimitError` / `APIConnectionError` / `APIError` rather than hand-parsing status codes, and both SDKs apply their own default retry-on-transient-error behavior before an error ever reaches this codebase's error mapping.
- **Providers are swappable behind one interface.** Adding a fourth Vertex-hosted provider, or replacing the local-inference runtime, means writing one new class that implements `InferenceClient` — no pipeline, route, or UI code changes.
- **ADC becomes a hard runtime dependency for Claude and Gemini.** `GOOGLE_CLOUD_PROJECT` must be set and `gcloud auth application-default login` must have run, or every Claude/Gemini call fails at request time with a typed `AUTH_ERROR` or `MISSING_CONFIG` — loud and attributable, not a silent empty response.
- **Two independent upgrade cadences to watch.** `@google/genai` is a comparatively young, fast-moving package; `@anthropic-ai/vertex-sdk` tracks the more stable first-party Anthropic SDK release cycle. A breaking change in either can land without the other moving.

## Alternatives rejected

- **Raw Vertex REST API** (calling `aiplatform.googleapis.com` endpoints directly over HTTP). Rejected: this pushes ADC token acquisition/refresh, retry/backoff on 429/5xx, and per-model-family request/response schema handling into this codebase — all of which the official SDKs already implement and test. Hand-rolling that auth and retry logic is exactly the kind of infrastructure code this project has no reason to own.
- **LiteLLM gateway** (or an equivalent unified-LLM-proxy service). Rejected on two grounds: it is an extra service to deploy and operate for what is fundamentally a comparison tool, and it degrades token/cost fidelity — this tool's core value is trustworthy per-model token counts and costs (see the `documents/llm-decision-tracker/2026-08-06-same-model-comparison.md` decision on removing the pricing-model dropdown for the same reason), and a proxy layer normalizes or re-estimates usage rather than passing through each provider's own reported token counts unchanged.
