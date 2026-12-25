import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { isAdmin } from '@/lib/auth';
import type { UserFile } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const file = (await store.all<UserFile>('files')).find((f) => f.id === id);
  if (!file || (!isAdmin(g.user) && file.userId !== g.user.id)) {
    return Response.json({ error: 'File not found' }, { status: 404 });
  }
  const blob = (await store.all<{ id: string; base64: string }>('file_blobs')).find((b) => b.id === id);
  if (!blob) return Response.json({ error: 'File content missing' }, { status: 404 });
  const buf = Buffer.from(blob.base64, 'base64');
  const download = req.nextUrl.searchParams.get('download') === '1';
  const disposition = download ? 'attachment' : 'inline';
  return new Response(new Uint8Array(buf), {
    headers: {
      'Content-Type': file.mime || 'application/octet-stream',
      'Content-Length': String(buf.length),
      'Content-Disposition': `${disposition}; filename="${encodeURIComponent(file.name)}"`,
      'Cache-Control': 'private, max-age=300',
      'X-Content-Type-Options': 'nosniff',
      // Uploaded HTML/SVG must not run scripts with our origin's privileges
      'Content-Security-Policy': "sandbox; default-src 'none'; img-src 'self' data:; style-src 'unsafe-inline'",
    },
  });
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const file = (await store.all<UserFile>('files')).find((f) => f.id === id);
  if (!file || (!isAdmin(g.user) && file.userId !== g.user.id)) {
    return Response.json({ error: 'File not found' }, { status: 404 });
  }
  await store.remove('files', id);
  await store.remove('file_blobs', id);
  return Response.json({ ok: true });
}
