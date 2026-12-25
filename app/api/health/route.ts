export const dynamic = 'force-dynamic';

export async function GET() {
  return Response.json({ ok: true, name: 'BugMantri', time: new Date().toISOString() });
}
