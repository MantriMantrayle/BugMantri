import { NextRequest } from 'next/server';
import * as store from '@/lib/store';
import { guard, readJson } from '@/lib/api';
import { checkDuplicate } from '@/lib/engine/duplicate';
import { reverifyFinding } from '@/lib/engine/reverify';
import { triageFindingAI, llmConfigured } from '@/lib/llm';
import { applyTriageAndPolicy } from '@/lib/engine/policy';
import { buildStandaloneProverContext, proveFindingsBatch, proofPatch } from '@/lib/engine/prover';
import { getSettings } from '@/lib/settings';
import { nowIso } from '@/lib/helpers';
import type { Audit, Finding } from '@/lib/types';
import { userOwns } from '@/lib/tenancy';

export const dynamic = 'force-dynamic';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const finding = (await store.all<Finding>('findings')).find((f) => f.id === id);
  const audit = finding ? (await store.all<Audit>('audits')).find((a) => a.id === finding.auditId) : undefined;
  if (!finding || !audit || !userOwns(g.user.id, audit)) return Response.json({ error: 'Finding not found' }, { status: 404 });
  return Response.json({ finding });
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const g = await guard(req);
  if (g.response) return g.response;
  const { id } = await params;
  const body = await readJson<{ action?: string; status?: string }>(req);
  const finding = (await store.all<Finding>('findings')).find((f) => f.id === id);
  if (!finding) return Response.json({ error: 'Finding not found' }, { status: 404 });
  const audit = (await store.all<Audit>('audits')).find((a) => a.id === finding.auditId);
  if (!audit || !userOwns(g.user.id, audit)) return Response.json({ error: 'Parent audit not found' }, { status: 404 });

  if (body.action === 'duplicate-check') {
    const dup = await checkDuplicate(finding, audit);
    const duplicateCheck: Finding['duplicateCheck'] = dup.status || (dup.local || dup.matches.length ? 'match' : dup.searched ? 'no-match' : 'searched');
    const tags = [...new Set([...(finding.tags || []), ...(duplicateCheck === 'match' ? ['possible-duplicate'] : [])])];
    const updated = await store.update<Finding>('findings', id, { duplicate: dup, duplicateCheck, tags });
    return Response.json({ finding: updated });
  }

  if (body.action === 'reverify') {
    const rev = await reverifyFinding(finding, audit);
    const updated = await store.update<Finding>('findings', id, { reverify: rev });
    return Response.json({ finding: updated });
  }

  if (body.action === 'triage') {
    if (!(await llmConfigured(g.user.id))) {
      return Response.json(
        { error: 'No LLM key configured. Add your DeepSeek/TokenRouter/OpenRouter key in Settings first.' },
        { status: 400 }
      );
    }
    const r = await triageFindingAI(finding, audit);
    if (!r) return Response.json({ error: 'The model did not return a usable response. Check the key/model in Settings.' }, { status: 502 });
    // Verifier gate (§6): false-positive → emit:false; needs-review → downgrade one band.
    const gated = applyTriageAndPolicy(finding, audit, r, nowIso);
    const patch = { ...gated.patch, status: finding.status === 'open' && gated.patch.emit !== false ? 'triaged' : gated.patch.status };
    const updated = await store.update<Finding>('findings', id, patch);
    return Response.json({ finding: updated });
  }

  if (body.action === 'prove-hypothesis') {
    const auditFindings = (await store.all<Finding>('findings')).filter((f) => f.auditId === finding.auditId);
    const target = auditFindings.find((f) => f.id === id) || finding;
    const runtime = await buildStandaloneProverContext(audit);
    try {
      const results = await proveFindingsBatch(runtime.ctx, auditFindings, { ids: [target.id] });
      for (const r of results) {
        await store.update<Finding>('findings', r.finding.id, proofPatch(r.finding));
      }
      const updated = (await store.all<Finding>('findings')).find((f) => f.id === id) || target;
      return Response.json({
        finding: updated,
        proofs: results.map((r) => ({ id: r.finding.id, title: r.finding.title, status: r.proof.status, note: r.proof.note })),
      });
    } finally {
      await runtime.close();
    }
  }

  if (body.action === 'status') {
    const allowed = ['open', 'triaged', 'false-positive', 'accepted', 'fixed'];
    if (!body.status || !allowed.includes(body.status)) {
      return Response.json({ error: 'Invalid status' }, { status: 400 });
    }
    const updated = await store.update<Finding>('findings', id, { status: body.status as Finding['status'] });
    return Response.json({ finding: updated });
  }

  return Response.json({ error: 'Unknown action' }, { status: 400 });
}
