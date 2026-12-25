import { NextRequest } from 'next/server';
import { guard } from '@/lib/api';
import { bus } from '@/lib/engine/runner';
import * as store from '@/lib/store';
import { userOwns } from '@/lib/tenancy';
import type { Audit } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

interface RunnerEvent {
  type: 'log' | 'finding' | 'audit' | 'done';
  entry?: unknown;
  finding?: unknown;
  audit?: unknown;
  status?: string;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const audit = (await store.all<Audit>('audits')).find((a) => a.id === id);
  if (!audit || !userOwns(g.user.id, audit)) return Response.json({ error: 'Audit not found' }, { status: 404 });
  const snapshotLogs = await store.readLogs(id, 250);
  const encoder = new TextEncoder();

  const stream = new ReadableStream({
    start(controller) {
      let closed = false;
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`));
        } catch {
          closed = true;
        }
      };

      send('snapshot', { logs: snapshotLogs });

      const onEvent = (payload: RunnerEvent) => {
        if (payload.type === 'log') send('log', payload.entry);
        else if (payload.type === 'finding') send('finding', payload.finding);
        else if (payload.type === 'audit') send('audit', payload.audit);
        else if (payload.type === 'done') send('done', payload);
      };
      bus().on(`audit:${id}`, onEvent);

      const ping = setInterval(() => {
        if (closed) return;
        try {
          controller.enqueue(encoder.encode(': ping\n\n'));
        } catch {
          closed = true;
        }
      }, 15_000);

      req.signal.addEventListener('abort', () => {
        closed = true;
        clearInterval(ping);
        bus().off(`audit:${id}`, onEvent);
        try {
          controller.close();
        } catch {
          /* ignore */
        }
      });
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    },
  });
}
