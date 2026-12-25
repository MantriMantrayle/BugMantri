import { NextRequest } from 'next/server';
import { guard } from '@/lib/api';
import { parseProxyList } from '@/lib/engine/proxy';

export const dynamic = 'force-dynamic';

const SOURCES = [
  'https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/all/data.txt',
  'https://raw.githubusercontent.com/TheSpeedX/PROXY-List/master/http.txt',
  'https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt',
];

export async function GET(req: NextRequest) {
  const g = await guard(req);
  if (g.response) return g.response;
  for (const url of SOURCES) {
    try {
      const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; BugMantri/1.0)' }, signal: AbortSignal.timeout(15_000) });
      if (!res.ok) continue;
      const text = await res.text();
      const all = parseProxyList(text);
      // Prefer http/socks5 entries; keep a mix, cap the list so the textarea stays manageable
      const httpish = all.filter((p) => /^(http|socks5h?):\/\//i.test(p));
      const picked = [...new Set([...httpish.slice(0, 80), ...all.slice(0, 20)])].slice(0, 100);
      if (picked.length > 0) {
        return Response.json({ source: url, proxies: picked, total: all.length, note: 'Free public proxies are unreliable — use “Test proxies” and keep the ones that respond.' });
      }
    } catch {
      /* try next source */
    }
  }
  return Response.json({ source: null, proxies: [], total: 0, note: 'No free proxy list source was reachable right now.' });
}
