import { NextRequest } from 'next/server';
import { guard, readJson } from '@/lib/api';
import { isAdmin } from '@/lib/auth';
import { getMailConfig, saveMailConfig, notifyTestEmail, type MailConfig } from '@/lib/notify';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

async function gate(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return { response: g.response };
  if (!isAdmin(g.user)) return { response: Response.json({ error: 'Admin access only' }, { status: 403 }) };
  return { g };
}

function isConfigured(c: MailConfig): boolean {
  return Boolean((c.resendApiKey && c.mailFrom) || (c.smtpUser && c.smtpPass));
}

export async function GET(req: NextRequest) {
  const g = await gate(req);
  if (g.response) return g.response;
  const config = await getMailConfig();
  return Response.json({ config, configured: isConfigured(config) });
}

export async function PUT(req: NextRequest) {
  const g = await gate(req);
  if (g.response) return g.response;
  const body = await readJson<Partial<MailConfig>>(req);
  const config = await saveMailConfig(body || {});
  return Response.json({ config, configured: isConfigured(config) });
}

export async function POST(req: NextRequest) {
  const g = await gate(req);
  if (g.response) return g.response;
  const body = await readJson<{ action?: string }>(req);
  if (body.action === 'test') {
    const r = await notifyTestEmail();
    return Response.json({ ok: r.ok, via: r.via, detail: r.detail || '' });
  }
  return Response.json({ error: 'Unknown action' }, { status: 400 });
}
