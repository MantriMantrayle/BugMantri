import type { NextRequest } from 'next/server';
import { sessionUser } from './auth';
import type { User } from './types';

export type Guard = { user: User; response?: undefined } | { user?: undefined; response: Response };

export async function guard(req: NextRequest): Promise<Guard> {
  const user = await sessionUser(req);
  if (!user) {
    return { response: Response.json({ error: 'Not signed in' }, { status: 401 }) };
  }
  return { user };
}

export function publicUser(u: User) {
  return { id: u.id, email: u.email, name: u.name, createdAt: u.createdAt, role: u.role || 'user', status: u.status || 'active' };
}

export async function readJson<T>(req: NextRequest): Promise<T> {
  try {
    return (await req.json()) as T;
  } catch {
    return {} as T;
  }
}
