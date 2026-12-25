import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  type ApiErrorPayload,
  getGeminiKeyInfo,
  getModelCandidates,
  runGeminiScan,
  runGeminiTts,
} from './lib/scanCore.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function sendJsonError(
  res: Response,
  payload: Omit<ApiErrorPayload, 'error'>
): void {
  const body: ApiErrorPayload = { error: true, ...payload };
  console.error('[api/triage error]', JSON.stringify(body));
  res.status(payload.status).json(body);
}

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '1mb' }));

// Ensure malformed JSON body errors return clean JSON instead of HTML
app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
  if (err && err.type === 'entity.parse.failed') {
    sendJsonError(res, {
      stage: 'request_parse',
      status: 400,
      message: 'Invalid JSON request body sent to /api/triage.',
      modelTried: null,
    });
    return;
  }
  if (err && err.type === 'entity.too.large') {
    sendJsonError(res, {
      stage: 'request_parse',
      status: 413,
      message: 'Request payload exceeds the 1 MB server limit.',
      modelTried: null,
    });
    return;
  }
  next(err);
});

app.get('/api/health', (_req: Request, res: Response) => {
  const { key, source } = getGeminiKeyInfo();
  res.json({
    ok: true,
    keyConfigured: key !== null,
    keySource: source,
    models: getModelCandidates(),
  });
});

async function handleScanRequest(req: Request, res: Response): Promise<void> {
  const result = await runGeminiScan(req.body);
  if (!result.ok) {
    console.error('[api/triage error]', JSON.stringify(result.error));
    res.status(result.error.status).json(result.error);
    return;
  }
  res.json(result.data);
}

app.post('/api/scan', handleScanRequest);
app.post('/api/triage', handleScanRequest);

async function handleTtsRequest(req: Request, res: Response): Promise<void> {
  const result = await runGeminiTts(req.body);
  if (!result.ok) {
    if (result.stage === 'tts_config' || result.stage === 'tts_validation') {
      sendJsonError(res, {
        stage: result.stage,
        status: result.status,
        message: result.error,
        modelTried: result.modelTried,
      });
      return;
    }
    res.status(result.status).json({
      error: result.error,
      status: result.status,
    });
    return;
  }
  res.json(result.data);
}

app.post('/api/tts', handleTtsRequest);

// Catch-all JSON 404 for unknown /api/* routes so they never return HTML
app.use('/api', (_req: Request, res: Response) => {
  sendJsonError(res, {
    stage: 'routing',
    status: 404,
    message: 'API route not found.',
    modelTried: null,
  });
});

// Catch-all JSON error handler for any unexpected API errors (never return HTML 500)
app.use('/api', (err: unknown, _req: Request, res: Response, _next: NextFunction) => {
  const message = err instanceof Error ? err.message : 'Unexpected server error.';
  sendJsonError(res, {
    stage: 'server_error',
    status: 500,
    message,
    modelTried: null,
  });
});

async function startServer() {
  const isProd = process.env.NODE_ENV === 'production';

  if (isProd) {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req: Request, res: Response) => {
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    const { source } = getGeminiKeyInfo();
    console.log(
      `SignalGuard server listening on http://localhost:${PORT} (keySource=${source ?? 'none'}, models=${getModelCandidates().join(',')})`
    );
  });
}

startServer().catch((err) => {
  console.error('Failed to start SignalGuard server:', err);
  process.exit(1);
});
