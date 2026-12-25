'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { ExternalLink, Search, BookOpen, Sparkles, FileText } from 'lucide-react';
import { RESOURCES, RESOURCE_CATEGORIES } from '@/lib/resources';

export default function ResourcesPage() {
  const [q, setQ] = useState('');
  const [cat, setCat] = useState<string>('All');

  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return RESOURCES.filter((r) => (cat === 'All' ? true : r.category === cat)).filter((r) => {
      if (!needle) return true;
      return (
        r.title.toLowerCase().includes(needle) ||
        r.description.toLowerCase().includes(needle) ||
        r.tags.some((t) => t.includes(needle)) ||
        r.category.toLowerCase().includes(needle)
      );
    });
  }, [q, cat]);

  const cats = ['All', ...RESOURCE_CATEGORIES];

  return (
    <>
      <div className="page-head">
        <div>
          <div className="page-title">Resources &amp; Labs</div>
          <div className="page-sub">
            A curated research library for bug bounty and internal pentesting: methodology guides, modern web/API attack classes, Active Directory tooling and labs,
            AI model gateways and practice targets. {RESOURCES.length} hand-picked, free resources.
          </div>
        </div>
        <div className="page-actions">
          <a href="/BugMantri-Manual.pdf" target="_blank" rel="noreferrer" className="btn">
            <FileText size={13} /> Platform manual (PDF)
          </a>
          <Link href="/arsenal" className="btn">
            <BookOpen size={13} /> Knowledge base
          </Link>
          <Link href="/hermes" className="btn btn-primary">
            <Sparkles size={13} /> Hermes target finder
          </Link>
        </div>
      </div>

      <div className="page-content col" style={{ gap: 14 }}>
        <div className="card">
          <div className="card-body col" style={{ gap: 10 }}>
            <div className="row wrap" style={{ gap: 8 }}>
              <div className="row" style={{ flex: 1, minWidth: 240, gap: 6 }}>
                <Search size={14} className="faint" />
                <input
                  className="input"
                  placeholder="Search resources (e.g. bloodhound, kerberos, ssrf, jwt, freemodel…)"
                  value={q}
                  onChange={(e) => setQ(e.target.value)}
                />
              </div>
              <span className="faint small">
                {filtered.length} of {RESOURCES.length} resources
              </span>
            </div>
            <div className="row wrap" style={{ gap: 6 }}>
              {cats.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`btn btn-sm ${cat === c ? 'btn-primary' : ''}`}
                  onClick={() => setCat(c)}
                >
                  {c}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="form-grid" style={{ gap: 12 }}>
          {filtered.map((r) => (
            <a
              key={r.id}
              href={r.url}
              target="_blank"
              rel="noreferrer"
              className="card"
              style={{ textDecoration: 'none', color: 'inherit', display: 'block' }}
            >
              <div className="card-body col" style={{ gap: 8 }}>
                <div className="row-between" style={{ gap: 8, alignItems: 'flex-start' }}>
                  <strong style={{ fontSize: 13.5, lineHeight: 1.35 }}>{r.title}</strong>
                  <ExternalLink size={13} style={{ flexShrink: 0, marginTop: 2 }} />
                </div>
                <span className="badge" style={{ alignSelf: 'flex-start' }}>
                  {r.category}
                </span>
                <div className="small" style={{ lineHeight: 1.55 }}>
                  {r.description}
                </div>
                <div className="row wrap" style={{ gap: 4 }}>
                  {r.tags.map((t) => (
                    <span key={t} className="faint small mono">
                      #{t}
                    </span>
                  ))}
                </div>
              </div>
            </a>
          ))}
        </div>

        {filtered.length === 0 && <div className="faint small">No resource matches “{q}”. Try another keyword or category.</div>}

        <div className="card">
          <div className="card-body col" style={{ gap: 6 }}>
            <strong style={{ fontSize: 12.5 }}>How BugMantri uses this knowledge</strong>
            <div className="small faint" style={{ lineHeight: 1.6 }}>
              The exploit agent and Hermes retrieve matching playbooks and skills from the knowledge base (Arsenal &amp; Knowledge) before planning commands. The
              Active Directory / internal playbook covers Kerberoasting, AS-REP roasting, ADCS (ESC1–ESC8), delegation, ACL abuse, NTLM relay, BloodHound pathing and
              DCSync; the advanced bug bounty playbook covers JWT, OAuth, GraphQL, race conditions, request smuggling, cache poisoning, subdomain takeover and LLM app
              security. Add the tools above as agent capabilities on your own infrastructure when you need authenticated or internal testing; BugMantri’s black-box
              engine tests the web surface within the scope you give it.
            </div>
          </div>
        </div>
      </div>
    </>
  );
}
