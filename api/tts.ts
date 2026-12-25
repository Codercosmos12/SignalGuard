import { MAX_BODY_BYTES, runGeminiTts } from '../lib/scanCore.js';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

function jsonResponse(payload: unknown, status: number): Response {
  return new Response(JSON.stringify(payload), {
    status,
    headers: JSON_HEADERS,
  });
}

export async function POST(request: Request): Promise<Response> {
  try {
    const contentLengthHeader = request.headers.get('content-length');
    if (contentLengthHeader) {
      const contentLength = Number(contentLengthHeader);
      if (Number.isFinite(contentLength) && contentLength > MAX_BODY_BYTES) {
        return jsonResponse(
          {
            error: 'Request payload exceeds the 1 MB server limit.',
            status: 413,
          },
          413
        );
      }
    }

    const rawText = await request.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return jsonResponse(
        {
          error: 'Request payload exceeds the 1 MB server limit.',
          status: 413,
        },
        413
      );
    }

    if (rawText.trim().length === 0) {
      return jsonResponse(
        {
          error: 'Request body must be valid JSON containing a text string.',
          status: 400,
        },
        400
      );
    }

    let parsedBody: unknown;
    try {
      parsedBody = JSON.parse(rawText);
    } catch {
      return jsonResponse(
        {
          error: 'Invalid JSON request body sent to /api/tts.',
          status: 400,
        },
        400
      );
    }

    const result = await runGeminiTts(parsedBody);
    if (!result.ok) {
      return jsonResponse(
        {
          error: result.error,
          status: result.status,
        },
        result.status
      );
    }

    return jsonResponse(result.data, result.status);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    console.error('[api/tts unexpected error]', message);
    return jsonResponse(
      {
        error: 'Voice narration unavailable — using browser speech fallback.',
        status: 500,
      },
      500
    );
  }
}
