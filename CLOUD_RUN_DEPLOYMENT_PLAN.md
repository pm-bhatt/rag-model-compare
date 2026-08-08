# Cloud Run Deployment Plan

> Hosted, multi-tenant version of RAG Model Compare where users sign in with Google, provide their GCP project, and compare Vertex AI models — all without local setup.

---

## 1. Current Architecture Summary

| Layer | Current State | Hosting Impact |
|-------|--------------|----------------|
| **Framework** | Next.js 16 (App Router, Turbopack) | Cloud Run supports Node.js containers natively |
| **Auth** | ADC (`gcloud auth application-default login`) | Must replace with per-user OAuth2 flow |
| **Vertex Clients** | `VertexClaudeClient` / `VertexGeminiClient` use ADC implicitly | Must accept user OAuth2 tokens as credentials |
| **Document Storage** | In-memory `Map` via `globalThis.__documentStore` | Lost on container restart — must persist |
| **Client Cache** | Module-level `Map<string, InferenceClient>` | Must become per-user scoped |
| **Ollama** | Local HTTP calls to `localhost:11434` | Unavailable in Cloud Run — disable in hosted mode |
| **Streaming** | SSE via `ReadableStream` in API routes | Works on Cloud Run (HTTP/1.1 chunked), but watch timeout |
| **Config** | Env vars: `GOOGLE_CLOUD_PROJECT`, `CLAUDE_VERTEX_REGION`, `GEMINI_VERTEX_LOCATION` | Must become per-user settings stored in DB |

---

## 2. Target Architecture

```
┌─────────────────────────────────────────────────────────┐
│                    Cloud Run Service                     │
│                                                          │
│  ┌──────────┐   ┌──────────────┐   ┌────────────────┐  │
│  │  Next.js  │   │  API Routes  │   │  Auth Middleware│  │
│  │  Frontend │──▶│  (SSE/REST)  │──▶│  (OAuth2)     │  │
│  └──────────┘   └──────┬───────┘   └────────────────┘  │
│                        │                                 │
│              ┌─────────┼─────────┐                       │
│              ▼         ▼         ▼                       │
│  ┌──────────────┐ ┌────────┐ ┌──────────────┐          │
│  │ User Config  │ │ Vertex │ │   Firestore   │          │
│  │  Service     │ │Clients │ │  (sessions,   │          │
│  │              │ │(per-   │ │   documents,  │          │
│  │              │ │ user)  │ │   filters)    │          │
│  └──────────────┘ └────────┘ └──────────────┘          │
└─────────────────────────────────────────────────────────┘
         │                    │
         ▼                    ▼
   ┌───────────┐      ┌──────────────┐
   │  Google   │      │  Vertex AI   │
   │  OAuth2   │      │  (Claude /   │
   │           │      │   Gemini)    │
   └───────────┘      └──────────────┘
```

---

## 3. Implementation Phases

### Phase 1: Authentication & User Sessions (2–3 days)

**Goal**: Users sign in with Google; each request carries an authenticated identity.

#### 1.1 Add NextAuth.js (Auth.js v5)

```
npm install next-auth@beta @auth/core
```

Configure Google OAuth2 provider with these scopes:
- `openid`
- `profile`
- `email`
- `https://www.googleapis.com/auth/cloud-platform` (Vertex AI access)

**Files to create:**
- `src/lib/auth/config.ts` — NextAuth configuration
- `src/app/api/auth/[...nextauth]/route.ts` — Auth route handler
- `src/lib/auth/session.ts` — Server-side session helper

**Files to modify:**
- `src/app/layout.tsx` — Wrap with `SessionProvider`
- `src/app/page.tsx` — Gate content behind auth check

#### 1.2 Auth Middleware

Create `src/middleware.ts` to protect all routes except `/api/auth/*` and the landing page.

#### 1.3 Token Refresh

Store the OAuth2 `refresh_token` in Firestore keyed by user ID. Implement a refresh handler that renews `access_token` before each Vertex API call (tokens expire in ~60 min).

**Key design decision**: The `access_token` is short-lived. We store only the `refresh_token` server-side and mint fresh access tokens on demand. The access token is **never** sent to the browser.

---

### Phase 2: Per-User GCP Configuration (1–2 days)

**Goal**: Each user configures their own GCP project ID and region preferences.

#### 2.1 Firestore Collection: `userConfigs`

```
userConfigs/{userId}
├── gcpProjectId: string
├── claudeRegion: string        (default: "eu")
├── geminiLocation: string      (default: "europe-west2")
├── createdAt: timestamp
└── updatedAt: timestamp
```

#### 2.2 Config UI

Add a new **Settings** panel (or extend `GlobalConfigBar`) that appears after login:
- GCP Project ID input (with validation — check project exists via Cloud Resource Manager API)
- Claude region dropdown
- Gemini location dropdown
- "Test Connection" button (calls `/api/inference/health` with user's credentials)

**Files to create:**
- `src/components/config/UserGcpConfig.tsx` — Settings panel
- `src/app/api/user/config/route.ts` — GET/PUT user config
- `src/lib/services/user-config-service.ts` — Firestore CRUD

#### 2.3 Remove Hardcoded Env Config

Modify `src/lib/env.ts`:
- `GOOGLE_CLOUD_PROJECT` becomes optional (fallback for local dev only)
- `VERTEX_CONFIG` is resolved per-request from the user's Firestore config, not from env vars

---

### Phase 3: Per-User Inference Clients (2–3 days)

**Goal**: Vertex SDK clients use the authenticated user's OAuth2 token, not ADC.

#### 3.1 Modify `VertexClaudeClient`

The `@anthropic-ai/vertex-sdk` `AnthropicVertex` constructor accepts a `getAccessToken` callback or a static token. We pass a function that returns the user's current access token:

```typescript
// vertex-claude-client.ts
export class VertexClaudeClient implements InferenceClient {
  constructor(cfg: VertexClaudeConfig & { accessToken: string }) {
    this.client = new AnthropicVertex({
      projectId: cfg.projectId,
      region: cfg.region,
      // The SDK uses this as a bearer token for Vertex API calls
      apiKey: cfg.accessToken,  // or use getAccessToken callback
    });
  }
}
```

> **Investigation needed**: Verify whether `AnthropicVertex` accepts an access token directly or requires a `GoogleAuth` instance. If the latter, construct a `GoogleAuth` with the user's token and pass it.

#### 3.2 Modify `VertexGeminiClient`

The `@google/genai` `GoogleGenAI` constructor in Vertex mode accepts `project` and `location`. For auth, it uses ADC by default. We need to pass a custom `auth` option:

```typescript
// vertex-gemini-client.ts
export class VertexGeminiClient implements InferenceClient {
  constructor(cfg: VertexGeminiConfig & { accessToken: string }) {
    this.ai = new GoogleGenAI({
      vertexai: true,
      project: cfg.project,
      location: cfg.location,
      googleAuthOptions: {
        // Pass user's access token
        credentials: { access_token: cfg.accessToken },
      },
    });
  }
}
```

> **Investigation needed**: Confirm `googleAuthOptions` is the correct parameter name in `@google/genai`. May need to use a `GoogleAuth` instance instead.

#### 3.3 Modify Provider Registry

`resolveInferenceClient` currently takes only a `qualifiedId`. It must now also accept a `UserContext`:

```typescript
// provider-registry.ts
export interface UserContext {
  userId: string;
  accessToken: string;
  gcpProjectId: string;
  claudeRegion: string;
  geminiLocation: string;
}

export function resolveInferenceClient(
  qualifiedId: string,
  userCtx: UserContext
): { client: InferenceClient; parsed: QualifiedModel; config: InferenceModelConfig }
```

Remove the module-level `clientCache` — clients are now per-user and per-request (or cache with a short TTL keyed by `userId + qualifiedId`).

#### 3.4 Thread User Context Through API Routes

Every API route that calls inference must:
1. Get the session via `getServerSession()`
2. Fetch/refresh the user's access token
3. Load the user's GCP config from Firestore
4. Pass `UserContext` to `resolveInferenceClient`

**Routes to modify:**
- `src/app/api/rag-comparison/query/route.ts`
- `src/app/api/inference/health/route.ts`
- `src/app/api/rag-comparison/upload-stream/route.ts` (if it uses inference)

---

### Phase 4: Persistent Document Storage (1–2 days)

**Goal**: Replace in-memory `Map` with Firestore so documents survive container restarts and scaling.

#### 4.1 Firestore Collection: `documents`

```
documents/{documentId}
├── userId: string
├── content: string             (full text)
├── metadata: {
│     filename: string,
│     size: number,
│     mimeType: string,
│     uploadedAt: timestamp,
│     chunkCount: number,
│     totalTokens: number,
│     strategy: string
│   }
├── filterId: string?
├── createdAt: timestamp
└── expiresAt: timestamp        (TTL — auto-delete after 24h)
```

#### 4.2 Firestore Security Rules

- Users can only read/write their own documents (`userId == request.auth.uid`)
- Documents auto-expire after 24 hours (TTL index)

#### 4.3 Modify `document-storage.ts`

Replace the `globalThis.__documentStore` Map with Firestore calls:
- `storeDocument()` → `firestore.collection('documents').doc(id).set(...)`
- `getDocument()` → `firestore.collection('documents').doc(id).get()`
- `deleteDocument()` → `firestore.collection('documents').doc(id).delete()`

Add `userId` scoping to all queries.

#### 4.4 Large Document Handling

Firestore has a 1MB document limit. For large documents:
- Store content in **Cloud Storage** (GCS) as a blob
- Store a GCS reference URL in Firestore
- Fetch content on demand during query execution

---

### Phase 5: Filter Persistence (0.5 day)

#### 5.1 Firestore Collection: `filters`

```
filters/{filterId}
├── userId: string
├── name: string
├── description: string
├── rules: object
├── createdAt: timestamp
└── updatedAt: timestamp
```

Modify filter API routes (`/api/filters/*`) to scope by `userId`.

---

### Phase 6: Cloud Run Deployment Config (1 day)

#### 6.1 Dockerfile

```dockerfile
FROM node:20-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production
COPY --from=builder /app/.next/standalone ./
COPY --from=builder /app/.next/static ./.next/static
COPY --from=builder /app/public ./public
EXPOSE 3000
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"
CMD ["node", "server.js"]
```

> Requires `output: 'standalone'` in `next.config.js`.

#### 6.2 next.config.js Changes

```javascript
const nextConfig = {
  output: 'standalone',       // Required for Cloud Run Docker deploy
  reactStrictMode: true,
  // ... existing config
};
```

#### 6.3 Cloud Run Service Config

```yaml
# cloudbuild.yaml or deploy command
apiVersion: serving.knative.dev/v1
kind: Service
metadata:
  name: rag-model-compare
spec:
  template:
    metadata:
      annotations:
        autoscaling.knative.dev/maxScale: "10"
        autoscaling.knative.dev/minScale: "0"
    spec:
      containers:
        - image: gcr.io/<PROJECT_ID>/rag-model-compare
          ports:
            - containerPort: 3000
          env:
            - name: NEXTAUTH_URL
              value: "https://rag-model-compare-<hash>.a.run.app"
            - name: NEXTAUTH_SECRET
              valueFrom:
                secretKeyRef:
                  name: nextauth-secret
                  key: latest
            - name: GOOGLE_OAUTH_CLIENT_ID
              valueFrom:
                secretKeyRef:
                  name: google-oauth-client-id
                  key: latest
            - name: GOOGLE_OAUTH_CLIENT_SECRET
              valueFrom:
                secretKeyRef:
                  name: google-oauth-client-secret
                  key: latest
            - name: FIRESTORE_PROJECT_ID
              value: "<GCP_PROJECT_ID>"
          resources:
            limits:
              cpu: "2"
              memory: "1Gi"
            requests:
              cpu: "1"
              memory: "512Mi"
          startupProbe:
            httpGet:
              path: /
            initialDelaySeconds: 5
            periodSeconds: 5
            failureThreshold: 10
          timeoutSeconds: 300    # 5 min for long SSE streams
```

#### 6.4 GCP Services to Enable

```bash
gcloud services enable \
  run.googleapis.com \
  firestore.googleapis.com \
  secretmanager.googleapis.com \
  artifactregistry.googleapis.com \
  aiplatform.googleapis.com \
  cloudbuild.googleapis.com
```

#### 6.5 IAM Roles for Cloud Run Service Account

The Cloud Run service account needs:
- `roles/datastore.user` — Firestore read/write
- `roles/secretmanager.secretAccessor` — Read OAuth secrets
- `roles/storage.objectUser` — GCS for large documents (Phase 4)

> **Note**: The service account does NOT need Vertex AI roles — users authenticate with their own credentials.

#### 6.6 Deploy Command

```bash
# Build and push to Artifact Registry
gcloud builds submit --tag gcr.io/<PROJECT_ID>/rag-model-compare

# Deploy to Cloud Run
gcloud run deploy rag-model-compare \
  --image gcr.io/<PROJECT_ID>/rag-model-compare \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars NEXTAUTH_URL=https://rag-model-compare-<hash>.a.run.app \
  --set-secrets NEXTAUTH_SECRET=nextauth-secret:latest \
  --set-secrets GOOGLE_OAUTH_CLIENT_ID=google-oauth-client-id:latest \
  --set-secrets GOOGLE_OAUTH_CLIENT_SECRET=google-oauth-client-secret:latest \
  --timeout=300 \
  --memory=1Gi \
  --cpu=2 \
  --max-instances=10
```

---

### Phase 7: Ollama Handling (0.5 day)

Ollama requires a local server — not available in Cloud Run.

**Strategy**: Detect hosted mode via env var `HOSTED_MODE=true` and:
- Hide the Ollama group in `InferenceModelSelector`
- Skip Ollama health check on mount
- Return a clear error if someone sends `ollama:*` model ID

```typescript
// env.ts
export const HOSTED_MODE = process.env.HOSTED_MODE === 'true';
```

---

## 4. Security Considerations

### 4.1 OAuth2 Token Handling

| Token | Where Stored | Lifetime | Access |
|-------|-------------|----------|--------|
| `access_token` | In-memory only (per-request) | ~60 min | Server-side only, never sent to browser |
| `refresh_token` | Firestore (encrypted at rest) | Until revoked | Server-side only |
| NextAuth session cookie | Browser (httpOnly, secure) | 30 days | Browser ↔ server |

### 4.2 Firestore Security

- All collections scoped by `userId`
- TTL on documents (24h auto-expiry)
- No sensitive data in Firestore beyond what the user uploaded

### 4.3 Rate Limiting

- Per-user rate limit on API routes (e.g., 10 queries/minute)
- Prevents abuse of Vertex AI quotas under a single user's project
- Implement via middleware or Cloud Armor

### 4.4 Input Validation

- Already strong in current codebase (Zod schemas, sanitization)
- Add `userId` validation on all Firestore writes

---

## 5. Cost Estimate (Cloud Run)

| Resource | Free Tier | Expected Cost (100 users) |
|----------|-----------|--------------------------|
| Cloud Run requests | 2M req/month free | ~$0 (within free tier) |
| Cloud Run compute | 360K GB-seconds free | ~$5–15/month |
| Firestore reads | 50K/day free | ~$0–5/month |
| Firestore writes | 20K/day free | ~$0–5/month |
| Firestore storage | 1 GB free | ~$0–2/month |
| Secret Manager | 6 secrets free | ~$0 |
| **Vertex AI (Claude/Gemini)** | — | **Paid by each user's GCP project** |

> **Key advantage**: Users pay for their own Vertex AI usage. The hosting cost is minimal.

---

## 6. File Change Summary

### New Files

| File | Purpose |
|------|---------|
| `src/lib/auth/config.ts` | NextAuth configuration |
| `src/lib/auth/session.ts` | Server-side session helper |
| `src/app/api/auth/[...nextauth]/route.ts` | Auth route handler |
| `src/middleware.ts` | Route protection |
| `src/lib/services/user-config-service.ts` | User GCP config CRUD |
| `src/lib/services/token-service.ts` | OAuth2 token refresh |
| `src/lib/services/firestore.ts` | Firestore client singleton |
| `src/app/api/user/config/route.ts` | User config API |
| `src/components/config/UserGcpConfig.tsx` | GCP settings UI |
| `src/components/auth/LoginButton.tsx` | Login/logout UI |
| `src/components/auth/AuthGuard.tsx` | Client-side auth gate |
| `Dockerfile` | Container build |
| `cloudbuild.yaml` | CI/CD pipeline (optional) |
| `.gcloudignore` | Exclude files from deploy |

### Modified Files

| File | Change |
|------|--------|
| `src/lib/env.ts` | Add `HOSTED_MODE`, make Vertex config optional |
| `src/lib/rag-comparison/clients/vertex-claude-client.ts` | Accept `accessToken` param |
| `src/lib/rag-comparison/clients/vertex-gemini-client.ts` | Accept `accessToken` param |
| `src/lib/rag-comparison/clients/provider-registry.ts` | Accept `UserContext`, remove global cache |
| `src/lib/rag-comparison/processing/document-storage.ts` | Replace Map with Firestore |
| `src/app/api/rag-comparison/query/route.ts` | Thread `UserContext` through |
| `src/app/api/inference/health/route.ts` | Thread `UserContext` through |
| `src/app/api/rag-comparison/upload-stream/route.ts` | Thread `UserContext`, scope by userId |
| `src/app/api/filters/*/route.ts` | Scope by userId |
| `src/app/layout.tsx` | Add `SessionProvider` |
| `src/app/page.tsx` | Add auth gate + settings panel |
| `src/components/config/GlobalConfigBar.tsx` | Hide Ollama in hosted mode |
| `src/components/ui/InferenceModelSelector.tsx` | Hide Ollama group in hosted mode |
| `next.config.js` | Add `output: 'standalone'` |
| `package.json` | Add `next-auth`, `firebase-admin` |

---

## 7. Implementation Order

```
Phase 1 ──▶ Phase 2 ──▶ Phase 3 ──▶ Phase 4 ──▶ Phase 5 ──▶ Phase 6 ──▶ Phase 7
(Auth)      (Config)    (Clients)   (Storage)   (Filters)   (Deploy)    (Ollama)
2-3 days    1-2 days    2-3 days    1-2 days    0.5 day     1 day       0.5 day
```

**Total estimated effort: 8–12 days**

Each phase is independently testable:
- Phase 1: Login works, session visible
- Phase 2: Config saved/loaded from Firestore
- Phase 3: Query works with user's GCP project
- Phase 4: Documents persist across restarts
- Phase 5: Filters persist per user
- Phase 6: Deployed and accessible via URL
- Phase 7: Ollama hidden gracefully

---

## 8. Local Development Parity

The app must still work locally without Cloud Run:

| Mode | Auth | Storage | Vertex Auth |
|------|------|---------|-------------|
| **Local dev** (`HOSTED_MODE=false`) | Disabled (mock session) | In-memory (current) | ADC (`gcloud auth application-default login`) |
| **Hosted** (`HOSTED_MODE=true`) | NextAuth + Google OAuth2 | Firestore | Per-user OAuth2 token |

Use `HOSTED_MODE` env var to branch between these two modes. Default is `false` for backward compatibility.

---

## 9. Risks & Mitigations

| Risk | Impact | Mitigation |
|------|--------|------------|
| Vertex SDK doesn't accept raw access tokens | Phase 3 blocked | Investigate SDK source; may need `GoogleAuth` wrapper or direct REST calls |
| Firestore 1MB doc limit | Large documents fail | GCS blob storage for content > 500KB |
| SSE timeout on Cloud Run | Long queries cut off | Set `timeoutSeconds: 300`; chunk long responses |
| OAuth2 token expiry mid-query | Query fails mid-stream | Refresh token before each pipeline call |
| Cold start latency | Slow first request | Set `minScale: 1` to keep 1 instance warm |
| Per-user Vertex quota limits | Users hit their own quotas | Show clear error messages with quota guidance |

---

## 10. Success Criteria

- [ ] User can sign in with Google account
- [ ] User can enter their GCP project ID and region preferences
- [ ] User can upload documents (persisted across container restarts)
- [ ] User can run RAG + Direct A/B queries using their own Vertex AI credentials
- [ ] Ollama option hidden in hosted mode
- [ ] Deployed to Cloud Run with HTTPS endpoint
- [ ] Local dev mode still works without auth or Firestore
- [ ] Each user's data is isolated (no cross-user access)
- [ ] Documents auto-expire after 24 hours
