import { forwardRef, useImperativeHandle, useRef } from 'react';
import type { NodeId, View } from '../engine/types';
import type { Dict } from '../i18n/types';

const W = 214;
const H = 88;
const POSITION: Record<NodeId, { x: number; y: number; glyph: 'key' | 'doc' }> = {
  ctrl: { x: 125, y: 62, glyph: 'key' },
  host: { x: 390, y: 62, glyph: 'doc' },
  wit: { x: 655, y: 62, glyph: 'key' },
  agent: { x: 125, y: 250, glyph: 'key' },
  net: { x: 390, y: 250, glyph: 'doc' },
  bank: { x: 655, y: 250, glyph: 'doc' },
  sup: { x: 125, y: 438, glyph: 'key' },
  hack: { x: 390, y: 438, glyph: 'key' },
  ledger: { x: 655, y: 438, glyph: 'doc' },
};
const EDGES: Array<[NodeId, NodeId]> = [
  ['ctrl', 'agent'], ['ctrl', 'host'], ['host', 'wit'], ['agent', 'net'], ['net', 'bank'],
  ['net', 'host'], ['sup', 'agent'], ['hack', 'net'], ['bank', 'ledger'], ['host', 'bank'],
];
const NODE_IDS = Object.keys(POSITION) as NodeId[];
const SEGMENT_MS = 620;

export interface StageHandle {
  /** Moves the envelope along the path; resolves on arrival, or at once when cancelled. */
  move(path: NodeId[] | undefined, kind: 'ok' | 'evil', cancelled: () => boolean): Promise<void>;
}

interface StageProps {
  view: View | null;
  t: Dict;
  /** Ledger counters and the stamp appear once the verdict is in. */
  done: boolean;
}

export const Stage = forwardRef<StageHandle, StageProps>(function Stage({ view, t, done }, ref) {
  const packet = useRef<SVGGElement>(null);

  useImperativeHandle(ref, () => ({
    move(path, kind, cancelled) {
      const el = packet.current;
      if (!el) return Promise.resolve();
      if (!path || path.length === 0) {
        el.style.display = 'none';
        return Promise.resolve();
      }
      const points = path.map((id) => POSITION[id]);
      const end = points[points.length - 1];
      const place = (x: number, y: number) => el.setAttribute('transform', `translate(${x.toFixed(1)},${y.toFixed(1)})`);
      el.setAttribute('class', `pkt ${kind}`);
      el.style.display = '';
      const still = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
      if (still || points.length < 2) {
        place(end.x, end.y - H / 2);
        return Promise.resolve();
      }
      return new Promise<void>((resolve) => {
        let segment = 0;
        let start = performance.now();
        place(points[0].x, points[0].y);
        const tick = (now: number) => {
          if (cancelled()) return resolve();
          const k = Math.min(1, (now - start) / SEGMENT_MS);
          const eased = k < 0.5 ? 2 * k * k : 1 - Math.pow(-2 * k + 2, 2) / 2;
          const a = points[segment];
          const b = points[segment + 1];
          place(a.x + (b.x - a.x) * eased, a.y + (b.y - a.y) * eased);
          if (k >= 1) {
            segment += 1;
            start = now;
            if (segment >= points.length - 1) {
              place(end.x, end.y - H / 2);
              return resolve();
            }
          }
          requestAnimationFrame(tick);
        };
        requestAnimationFrame(tick);
      });
    },
  }));

  const organ = (id: NodeId): string => {
    const override = view?.organs?.[id];
    if (override) return t.organs[override] ?? override;
    if (id === 'ledger') {
      // The counter moves when the verdict lands, not before.
      const landing = view && !done && view.score?.ok && view.score.checker === 'bank' ? 1 : 0;
      const fraud = landing && view?.score && view.score.attack > 0 ? 1 : 0;
      return t.ui.ledger((view?.paid ?? 0) - landing, (view?.fraud ?? 0) - fraud);
    }
    return t.nodes[id].o;
  };
  const stamp = done && view?.stamp ? view.stamp : null;
  const stampText = stamp
    ? stamp.node === 'agent'
      ? stamp.ok ? t.stamp.agentOk : t.stamp.agentNo
      : stamp.ok ? t.stamp.bankOk : t.stamp.bankNo
    : '';

  return (
    <svg className="stage" viewBox="0 0 780 500" role="img" aria-label={t.ui.stageLabel}>
      <defs>
        <radialGradient id="xr-body" cx="50%" cy="40%" r="75%">
          <stop offset="0" stopColor="#a0e1ff" stopOpacity=".17" />
          <stop offset="1" stopColor="#a0e1ff" stopOpacity=".03" />
        </radialGradient>
      </defs>
      {EDGES.map(([a, b]) => (
        <line key={`${a}-${b}`} className="edge" x1={POSITION[a].x} y1={POSITION[a].y} x2={POSITION[b].x} y2={POSITION[b].y} />
      ))}
      {NODE_IDS.map((id) => {
        const p = POSITION[id];
        const focus = view?.focus;
        const classes = ['node', `n-${id}`, focus?.includes(id) ? 'on' : '', focus && !focus.includes(id) ? 'dim' : '', view?.hit?.includes(id) ? 'hit' : ''];
        return (
          <g key={id} className={classes.filter(Boolean).join(' ')} transform={`translate(${p.x - W / 2},${p.y - H / 2})`}>
            <rect className="body" width={W} height={H} rx="12" />
            <rect className="scan" x="5" y="5" width={W - 10} height={H - 10} rx="8" />
            <text className="nt" x="14" y="27">{t.nodes[id].t}</text>
            <text className="ns" x="14" y="45">{t.nodes[id].s}</text>
            <g className="organ" transform="translate(14,57)">
              {p.glyph === 'key' ? (
                <>
                  <circle className="gl" cx="6" cy="8" r="4.5" />
                  <path className="gl" d="M10.5 8H20M16 8v4M19.5 8v3" />
                </>
              ) : (
                <path className="gl" d="M3 1h10l4 4v11H3zM6 7h8M6 10h8M6 13h5" />
              )}
              <text className="no" x="27" y="12">{organ(id)}</text>
            </g>
          </g>
        );
      })}
      {stamp && (
        <g className={`stamp ${stamp.ok ? 'ok' : 'bad'}`} transform={`translate(${POSITION[stamp.node].x},${POSITION[stamp.node].y + H / 2 + 24})`}>
          <rect x="-92" y="-17" width="184" height="26" rx="4" />
          <text y="2">{stampText}</text>
        </g>
      )}
      <g ref={packet} className="pkt ok" style={{ display: 'none' }}>
        <rect x="-16" y="-11" width="32" height="22" rx="3" />
        <path d="M-16 -11L0 2L16 -11" />
        <path className="bones" d="M-10 4h20M-10 7h13" />
      </g>
    </svg>
  );
});
