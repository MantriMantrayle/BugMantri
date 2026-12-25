'use client';

import { useMemo, useState } from 'react';
import type { GraphData, GraphNode } from '@/lib/types';
import { severityColor } from '@/lib/helpers';

const LAYER_TITLES = ['Asset', 'Technique', 'Finding', 'Chain'];
const LAYER_X = [16, 238, 480, 738];
const NODE_W = 200;
const NODE_H = 40;

function truncate(s: string, n: number): string {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

function edgeColor(nodes: GraphNode[], toId: string, chain: boolean): string {
  if (chain) return '#f76b15';
  const node = nodes.find((n) => n.id === toId);
  if (node?.severity) return severityColor(node.severity);
  if (node?.status === 'running') return '#4c8dff';
  return '#2c2c36';
}

export function GraphView({ graph }: { graph: GraphData }) {
  const [hover, setHover] = useState<string | null>(null);
  const [selected, setSelected] = useState<GraphNode | null>(null);

  const layout = useMemo(() => {
    const pos = new Map<string, { x: number; y: number }>();
    const layers: GraphNode[][] = [[], [], [], []];
    for (const n of graph.nodes) layers[Math.min(3, Math.max(0, n.layer))].push(n);
    let maxRows = 0;
    layers.forEach((nodes) => {
      maxRows = Math.max(maxRows, nodes.length);
      nodes.sort((a, b) => (a.label || '').localeCompare(b.label || ''));
    });
    const gapY = 52;
    const height = Math.max(460, maxRows * gapY + 90);
    layers.forEach((nodes, layer) => {
      const total = nodes.length;
      const startY = (height - total * gapY) / 2 + 10;
      nodes.forEach((n, i) => {
        pos.set(n.id, { x: LAYER_X[layer], y: startY + i * gapY });
      });
    });
    return { pos, layers, width: LAYER_X[3] + NODE_W + 20, height };
  }, [graph]);

  if (graph.nodes.length === 0) {
    return (
      <div className="empty">
        <div style={{ color: 'var(--text-2)', fontWeight: 600 }}>Nothing to draw yet</div>
        <div style={{ marginTop: 4 }}>Run an audit — the graph fills as techniques produce findings and chains.</div>
      </div>
    );
  }

  return (
    <div>
      <div className="row wrap" style={{ gap: 16, padding: '10px 14px', borderBottom: '1px solid var(--border)' }}>
        {LAYER_TITLES.map((t, i) => (
          <span key={t} className="row small faint" style={{ gap: 6 }}>
            <span style={{ width: 7, height: 7, borderRadius: 2, background: ['#8b8b96', '#4c8dff', '#e2b53e', '#f76b15'][i] }} />
            {i + 1}. {t}
          </span>
        ))}
        <span className="row small faint" style={{ gap: 6, marginLeft: 'auto' }}>
          <span style={{ width: 18, height: 2, background: '#f76b15' }} /> correlation chain
        </span>
      </div>

      <div className="graph-wrap">
        <svg width={layout.width} height={layout.height} style={{ display: 'block', minWidth: '100%' }}>
          <defs>
            <marker id="arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 8 4 L 0 8 z" fill="#3a3a46" />
            </marker>
            <marker id="arrow-chain" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
              <path d="M 0 0 L 8 4 L 0 8 z" fill="#f76b15" />
            </marker>
          </defs>

          {graph.edges.map((e, i) => {
            const from = layout.pos.get(e.from);
            const to = layout.pos.get(e.to);
            if (!from || !to) return null;
            const x1 = from.x + NODE_W;
            const y1 = from.y + NODE_H / 2;
            const x2 = to.x;
            const y2 = to.y + NODE_H / 2;
            const dx = Math.max(40, (x2 - x1) / 2);
            const isChain = e.kind === 'chain';
            const active = hover === e.from || hover === e.to;
            return (
              <path
                key={i}
                d={`M ${x1} ${y1} C ${x1 + dx} ${y1}, ${x2 - dx} ${y2}, ${x2} ${y2}`}
                fill="none"
                stroke={edgeColor(graph.nodes, e.to, isChain)}
                strokeWidth={isChain ? 2.2 : 1.2}
                strokeOpacity={hover && !active ? 0.18 : isChain ? 0.9 : 0.65}
                strokeDasharray={e.label === 'tests' ? '3 4' : undefined}
                markerEnd={isChain ? 'url(#arrow-chain)' : 'url(#arrow)'}
              />
            );
          })}

          {graph.nodes.map((n) => {
            const p = layout.pos.get(n.id);
            if (!p) return null;
            const sevColor = n.severity ? severityColor(n.severity) : '#3a3a46';
            const stroke =
              n.kind === 'asset'
                ? '#8b8b96'
                : n.kind === 'technique'
                  ? n.status === 'running'
                    ? '#4c8dff'
                    : n.status === 'error'
                      ? '#e5484d'
                      : '#34343f'
                  : n.kind === 'chain'
                    ? '#f76b15'
                    : sevColor;
            const dim = hover !== null && hover !== n.id && !graph.edges.some((e) => (e.from === hover && e.to === n.id) || (e.to === hover && e.from === n.id));
            return (
              <g
                key={n.id}
                transform={`translate(${p.x}, ${p.y})`}
                style={{ cursor: 'pointer', opacity: dim ? 0.35 : 1 }}
                onMouseEnter={() => setHover(n.id)}
                onMouseLeave={() => setHover(null)}
                onClick={() => setSelected(n)}
              >
                <title>{`${n.kind}: ${n.label}${n.meta ? ` — ${n.meta}` : ''}`}</title>
                <rect
                  width={NODE_W}
                  height={NODE_H}
                  rx={9}
                  fill={n.kind === 'chain' ? 'rgba(247,107,21,0.1)' : '#111114'}
                  stroke={stroke}
                  strokeWidth={n.kind === 'chain' || n.kind === 'asset' ? 1.6 : 1.2}
                />
                {n.kind === 'finding' || n.kind === 'chain' ? (
                  <circle cx={14} cy={NODE_H / 2} r={4} fill={sevColor} />
                ) : (
                  <circle cx={14} cy={NODE_H / 2} r={3.5} fill={stroke} />
                )}
                <text x={26} y={17} fontSize="10.5" fill="#d6d6dd" fontWeight={600}>
                  {truncate(n.label, 27)}
                </text>
                <text x={26} y={30} fontSize="9" fill="#6c6c78">
                  {truncate(n.meta || n.kind, 32)}
                </text>
              </g>
            );
          })}
        </svg>
      </div>

      {selected && (
        <div className="card" style={{ marginTop: 12 }}>
          <div className="card-body row-between">
            <div>
              <div className="row" style={{ gap: 8 }}>
                <span className="badge">{selected.kind}</span>
                {selected.severity && <span className={`badge badge-${selected.severity}`}>{selected.severity}</span>}
                {selected.status && <span className="badge">{selected.status}</span>}
              </div>
              <div style={{ fontWeight: 650, marginTop: 8 }}>{selected.label}</div>
              <div className="faint small">{selected.meta}</div>
            </div>
            <button type="button" className="btn btn-sm" onClick={() => setSelected(null)}>
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
