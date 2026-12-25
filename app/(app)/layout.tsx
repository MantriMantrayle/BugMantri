import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { ADMIN_EMAIL, verifySessionToken } from '@/lib/auth';
import * as store from '@/lib/store';
import type { User } from '@/lib/types';
import Shell from '@/components/Shell';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const c = await cookies();
  const token = c.get('bm_session')?.value;
  const userId = verifySessionToken(token);
  if (!userId) redirect('/login');
  const users = await store.all<User>('users');
  const user = users.find((u) => u.id === userId);
  if (!user) redirect('/login');
  const role = user.role === 'admin' || user.email === ADMIN_EMAIL ? 'admin' : 'user';
  return (
    <Shell user={{ name: user.name, email: user.email, role }}>
      {children}
    </Shell>
  );
}
