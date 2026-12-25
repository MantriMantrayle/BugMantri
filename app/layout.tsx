import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'BugMantri — Autonomous security audits',
  description:
    'BugMantri is an autonomous security auditor: it maps the scope, runs recon, tests CORS, XSS, SQLi, expozures and more, chains findings together and reports exploits with evidence.',
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
