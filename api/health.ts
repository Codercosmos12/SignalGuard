import { getGeminiKeyInfo } from '../lib/scanCore.js';

const JSON_HEADERS = {
  'Content-Type': 'application/json; charset=utf-8',
  'Cache-Control': 'no-store',
};

export async function GET(): Promise<Response> {
  try {
    const { key } = getGeminiKeyInfo();
    return new Response(
      JSON.stringify({
        ok: true,
        keyConfigured: key !== null,
      }),
      { status: 200, headers: JSON_HEADERS }
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Unexpected server error.';
    console.error('[api/health error]', message);
    return new Response(
      JSON.stringify({
        ok: false,
        keyConfigured: false,
        error: 'Health check failed.',
      }),
      { status: 500, headers: JSON_HEADERS }
    );
  }
}
