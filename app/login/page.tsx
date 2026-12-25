import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { verifySessionToken } from '@/lib/auth';
import LoginForm from '@/components/LoginForm';

export const dynamic = 'force-dynamic';

export default async function LoginPage() {
  const c = await cookies();
  const userId = verifySessionToken(c.get('bm_session')?.value);
  if (userId) redirect('/overview');
  return <LoginForm />;
}
