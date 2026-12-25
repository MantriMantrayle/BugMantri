import * as store from '@/lib/store';

export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json({ ok: true, name: 'BugMantri', storage: store.storageMode(), time: new Date().toISOString() });
}
