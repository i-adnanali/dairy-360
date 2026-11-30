import 'dotenv/config';
// Must be imported before any agent logic so the tracer provider is registered
// before the first span is created.
import './instrumentation';
import { shutdownTracing } from './instrumentation';
import { randomUUID } from 'node:crypto';
import { EventType } from '@ag-ui/core';
import type { BaseEvent, RunAgentInput } from '@ag-ui/core';
import { EventEncoder } from '@ag-ui/encoder';
import cors from 'cors';
import express from 'express';
import type { AgentRunForwardedProps } from '@dairy/shared';
import { db, farmEventsBetween, isSeeded } from './db';
import { runAgentStream } from './agent/stream';
import { farmRouter } from './farm/routes';
import { farmMonitorRouter } from './farm/monitorRoutes';
import { registryRouter } from './registry/routes';

const app = express();
const PORT = Number(process.env.PORT) || 6400;
// This computer only, unless HOST says otherwise. The app has no login, so
// listening on every interface would let anyone on the farm network read and
// write the registry, payroll included.
const HOST = process.env.HOST || '127.0.0.1';

// Browser requests only from pages served on this computer. The Angular dev
// server proxies /api and needs no CORS at all; this keeps another website open
// in the same browser from reading or writing the registry.
const LOCAL_ORIGIN = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/;
app.use(cors({ origin: (origin, done) => done(null, !origin || LOCAL_ORIGIN.test(origin)) }));
app.use('/api/registry/health/attachments', express.json({ limit: '14mb' }));
app.use(express.json({ limit: '2mb' }));

const SEED_HINT =
  'The database has not been seeded yet. Run `npm run seed -w server` first.';

// Camera event ingestion (Cycle 4; see docs/records/FARM_EVENTS.md). Deliberately not
// behind the isSeeded() guard: farm_events lives outside the dairy seed
// lifecycle, so ingestion works against an unseeded database.
app.use('/api/webhooks', farmRouter);
app.use('/api/farm', farmMonitorRouter(farmEventsBetween));

// Animal registry (see docs/records/REGISTRY.md). Also outside the isSeeded() guard:
// the registry has nothing to do with the demo seed, and an unseeded database
// is the normal state for a machine that only enters herd records.
//
// registryRouter is a FACTORY taking a handle, unlike farmRouter -- that is
// what lets the development harness serve the same routes over an :memory:
// fixture herd without a synthetic row ever reaching dairy.db.
app.use('/api/registry', registryRouter(db));

app.get('/api/health', (_req, res) => {
  if (!isSeeded()) {
    return res.status(503).json({ status: 'unseeded', message: SEED_HINT });
  }
  const hasKey = !!process.env.ANTHROPIC_API_KEY;
  res.json({ status: 'ok', seeded: true, anthropicKey: hasKey });
});

// AG-UI streaming endpoint: the sole agent transport.
app.post('/api/agent/run', async (req, res) => {
  const input = (req.body ?? {}) as Partial<RunAgentInput> & {
    forwardedProps?: AgentRunForwardedProps;
  };
  const threadId = input.threadId || randomUUID();
  const runId = input.runId || randomUUID();

  const encoder = new EventEncoder({ accept: req.headers.accept });
  res.status(200);
  res.setHeader('Content-Type', encoder.getContentType());
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  (res as { flushHeaders?: () => void }).flushHeaders?.();

  const emit = (event: BaseEvent) => res.write(encoder.encode(event));

  if (!isSeeded() || !process.env.ANTHROPIC_API_KEY) {
    emit({ type: EventType.RUN_STARTED, threadId, runId } as BaseEvent);
    emit({
      type: EventType.RUN_ERROR,
      message: !isSeeded()
        ? SEED_HINT
        : 'ANTHROPIC_API_KEY is not set. Copy .env.example to .env and add your key.',
      code: 'unavailable',
    } as BaseEvent);
    return res.end();
  }

  const fp = (input.forwardedProps ?? {}) as AgentRunForwardedProps;
  const messages = Array.isArray(fp.messages) ? fp.messages : [];
  const approvals = Array.isArray(fp.approvals) ? fp.approvals : [];

  try {
    await runAgentStream({
      threadId,
      runId,
      messages: messages as never,
      approvals,
      emit,
    });
  } catch (err: unknown) {
    const message = err instanceof Error ? err.message : 'Unknown error';
    console.error('[agent/run] error:', err);
    emit({ type: EventType.RUN_ERROR, message, code: 'agent_error' } as BaseEvent);
  } finally {
    res.end();
  }
});

const server = app.listen(PORT, HOST, () => {
  console.log(`dairy-360 server listening on http://${HOST}:${PORT}`);
  if (!isSeeded()) console.warn(`[warn] ${SEED_HINT}`);
});

// Flush buffered Langfuse spans before exit so short-lived dev runs don't drop
// the last traces on Ctrl-C / container stop.
let shuttingDown = false;
async function gracefulShutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[shutdown] ${signal} received, flushing traces...`);
  server.close();
  await shutdownTracing();
  process.exit(0);
}

process.on('SIGTERM', () => void gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => void gracefulShutdown('SIGINT'));
