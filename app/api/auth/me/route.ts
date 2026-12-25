import { NextRequest } from 'next/server';
import { sessionUser } from '@/lib/auth';
import { publicUser } from '@/lib/api';

export async function GET(req: NextRequest) {
  const user = await sessionUser(req);
  if (!user) return Response.json({ user: null }, { status: 401 });
  return Response.json({ user: publicUser(user) });
}
