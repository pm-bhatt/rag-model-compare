import { NextRequest, NextResponse } from 'next/server';
import { QUALIFIED_MODEL_ID_REGEX } from '@/lib/constants/inference-models';
import { checkInferenceHealth } from '@/lib/rag-comparison/clients/provider-registry';

export const maxDuration = 30;

/** GET /api/inference/health?model=claude:claude-opus-5 — 1-token probe of the provider. */
export async function GET(request: NextRequest): Promise<NextResponse> {
  const model = request.nextUrl.searchParams.get('model');
  if (!model || !QUALIFIED_MODEL_ID_REGEX.test(model)) {
    return NextResponse.json(
      { ok: false, code: 'INVALID_MODEL_ID', message: 'query param "model" must be provider:modelId' },
      { status: 400 }
    );
  }
  const result = await checkInferenceHealth(model);
  return NextResponse.json(result, { status: 200 });
}
