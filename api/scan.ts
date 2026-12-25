import { MAX_BODY_BYTES, runGeminiScan } from '../lib/scanCore.js';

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
            error: true,
            stage: 'request_parse',
            status: 413,
            message: 'Request payload exceeds the 1 MB server limit.',
            modelTried: null,
          },
          413
        );
      }
    }

    const rawText = await request.text();
    if (Buffer.byteLength(rawText, 'utf8') > MAX_BODY_BYTES) {
      return jsonResponse(
        {
          error: true,
          stage: 'request_parse',
          status: 413,
          message: 'Request payload exceeds the 1 MB server limit.',
          modelTried: null,
        },
        413
      );
    }

    if (rawText.trim().length === 0) {
      return jsonResponse(
        {
          error: true,
          stage: 'request_parse',
          status: 400,
          message: 'Request body must be valid JSON containing a rawInput string.',
          modelTried: null,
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
          error: true,
          stage: 'request_parse',
          status: 400,
          message: 'Invalid JSON request body sent to /api/scan.',
          modelTried: null,
        },
        400
      );
    }

    const result = await runGeminiScan(parsedBody);
    if (!result.ok) {
      console.error('[api/scan error]', JSON.stringify(result.error));
      return jsonResponse(result.error, result.error.status);
    }

    return jsonResponse(result.data, result.status);
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    console.error('[api/scan unexpected error]', message);
    return jsonResponse(
      {
        error: true,
        stage: 'server_error',
        status: 500,
        message: 'Unexpected error while scanning content.',
        modelTried: null,
      },
      500
    );
  }
}
