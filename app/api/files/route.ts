import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard } from '@/lib/api';
import { isAdmin } from '@/lib/auth';
import { userOwns } from '@/lib/tenancy';
import { FILE_CATEGORIES, MAX_FILE_BYTES, sanitizeFilename } from '@/lib/files';
import { nowIso, uid } from '@/lib/helpers';
import { logActivity } from '@/lib/activity';
import type { Audit, UserFile } from '@/lib/types';

export const dynamic = 'force-dynamic';
export const runtime = 'nodejs';

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  const auditId = req.nextUrl.searchParams.get('auditId') || '';
  const admin = isAdmin(g.user);
  const files = (await store.all<UserFile>('files'))
    .filter((f) => (admin ? true : f.userId === g.user.id))
    .filter((f) => (auditId ? f.auditId === auditId : true))
    .sort((a, b) => String(b.uploadedAt).localeCompare(String(a.uploadedAt)));
  return Response.json({ files, categories: FILE_CATEGORIES, maxBytes: MAX_FILE_BYTES, admin });
}

export async function POST(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return Response.json({ error: 'Send a multipart form with a "file" field' }, { status: 400 });
  }
  const raw = form.get('file');
  if (!raw || typeof raw === 'string') {
    return Response.json({ error: 'No file uploaded — choose a file to attach' }, { status: 400 });
  }
  const file = raw as File;
  if (file.size === 0) return Response.json({ error: 'The file is empty' }, { status: 400 });
  if (file.size > MAX_FILE_BYTES) {
    return Response.json({ error: `File is too large — the limit is ${Math.round(MAX_FILE_BYTES / (1024 * 1024))} MB` }, { status: 413 });
  }
  const categoryRaw = String(form.get('category') || 'Other');
  const category = FILE_CATEGORIES.includes(categoryRaw) ? categoryRaw : 'Other';
  const label = String(form.get('label') || '').trim().slice(0, 160) || undefined;
  const note = String(form.get('note') || '').trim().slice(0, 1000) || undefined;
  const auditIdRaw = String(form.get('auditId') || '').trim();
  let auditId: string | undefined;
  if (auditIdRaw) {
    const audit = (await store.all<Audit>('audits')).find((a) => a.id === auditIdRaw);
    if (!audit || (!userOwns(g.user.id, audit) && !isAdmin(g.user))) {
      return Response.json({ error: 'Linked audit not found' }, { status: 400 });
    }
    auditId = auditIdRaw;
  }
  const buffer = Buffer.from(await file.arrayBuffer());
  const id = uid();
  const meta: UserFile = {
    id,
    userId: g.user.id,
    ownerEmail: g.user.email,
    ownerName: g.user.name,
    auditId,
    category,
    label,
    note,
    name: sanitizeFilename(file.name || 'file'),
    mime: file.type || 'application/octet-stream',
    size: file.size,
    uploadedAt: nowIso(),
  };
  await store.insert('file_blobs', { id, base64: buffer.toString('base64') });
  await store.insert('files', meta);
  void logActivity({
    userId: g.user.id,
    email: g.user.email,
    name: g.user.name,
    type: 'upload',
    path: '/documents',
    meta: { fileId: id, name: meta.name, category: meta.category, size: meta.size, auditId: meta.auditId },
    req,
  });
  return Response.json({ file: meta }, { status: 201 });
}
