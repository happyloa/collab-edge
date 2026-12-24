import { z } from 'zod';
import { AppError, assert, isUsageLimit, USAGE_LIMIT_MESSAGE } from './errors';
import { LIMITS } from './limits';
export async function body<T>(
  request: Request,
  schema: z.ZodType<T>,
): Promise<T> {
  assert(
    request.headers.get('content-type')?.includes('application/json'),
    415,
    'Expected JSON',
  );
  const reader = request.body?.getReader();
  assert(reader, 400, 'Missing request body');
  const chunks: Uint8Array[] = [];
  let length = 0;
  while (true) {
    const result = await reader.read();
    if (result.done) break;
    length += result.value.length;
    if (length > LIMITS.requestBytes) {
      await reader.cancel();
      throw new AppError(413, 'Request too large');
    }
    chunks.push(result.value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.length;
  }
  try {
    return schema.parse(JSON.parse(new TextDecoder().decode(bytes)));
  } catch {
    throw new AppError(400, 'Invalid request payload');
  }
}
/**
 * Error classes do not survive Durable Object RPC, so rooms return refusals as
 * data and routes turn them back into the errors `route()` understands.
 */
export function unwrapResult<T>(
  result:
    | { ok: true; value: T }
    | { ok: false; status: number; message: string; code: string },
): T {
  if (!result.ok)
    throw new AppError(result.status, result.message, result.code);
  return result.value;
}
export function route(fn: (request: Request) => Promise<Response>) {
  return async (request: Request) => {
    let response: Response;
    try {
      if (!['GET', 'HEAD'].includes(request.method)) {
        assert(
          request.headers.get('origin') === new URL(request.url).origin,
          403,
          'Invalid request origin',
        );
      }
      response = await fn(request);
    } catch (error) {
      if (isUsageLimit(error)) {
        response = Response.json(
          {
            error: USAGE_LIMIT_MESSAGE,
            code: 'USAGE_LIMIT',
          },
          { status: 429 },
        );
      } else if (error instanceof AppError) {
        response = Response.json(
          { error: error.message, code: error.code },
          {
            status: error.status,
            headers:
              error.status === 429 && /^Too many/i.test(error.message)
                ? { 'Retry-After': '60' }
                : undefined,
          },
        );
      } else if (error instanceof z.ZodError) {
        response = Response.json(
          { error: 'Invalid request payload', code: 'INVALID_REQUEST' },
          { status: 400 },
        );
      } else {
        console.error(
          JSON.stringify({
            event: 'request_failed',
            path: new URL(request.url).pathname,
            error: error instanceof Error ? error.name : 'Unknown error',
          }),
        );
        response = Response.json(
          {
            error: 'Request failed. Please try again.',
            code: 'INTERNAL_ERROR',
          },
          { status: 500 },
        );
      }
    }
    const headers = new Headers(response.headers);
    headers.set('Cache-Control', 'no-store');
    headers.set('X-Content-Type-Options', 'nosniff');
    return new Response(response.body, {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
