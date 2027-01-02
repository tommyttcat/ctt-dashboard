'use client';

/* components/chart/Gappers.tsx — the Trading Desk's Gappers (lib/gappers): up on one side, down on the other, each with its reason. Tap a ticker for its chart. */
import React from 'react';
import type { GapRow, Gappers as Data } from '@/lib/gappers';

const pct = (n: number) => `${n >= 0 ? '+' : ''}${n.toFixed(1)}%`, tone = (n: number) => (n >= 0 ? 'text-[var(--up)]' : 'text-[var(--down)]');
const shares = (v: number) => (v >= 1e9 ? `${(v / 1e9).toFixed(2)}B` : v >= 1e6 ? `${(v / 1e6).toFixed(1)}M` : `${Math.round(v / 1e3)}K`);

function Side({ title, rows, pre, onPick }: { title: string; rows: GapRow[]; pre: boolean; onPick: (s: string) => void }) {
  const th = 'py-2 text-right text-[12px] font-normal text-[var(--muted)]';
  return (
    <div className="min-w-0 rounded-xl border border-[var(--line)] bg-[var(--panel)] px-3 sm:px-4">
      <table className="w-full table-fixed text-[13px] tabular-nums">
        <thead><tr><th className="py-2 text-left text-[13px] font-semibold text-[var(--text)]">{title}</th><th className={th} title={pre ? 'Premarket price against yesterday’s close' : 'Today’s open against yesterday’s close'}>Gap</th>
          {!pre && <th className={th} title="Change from yesterday’s close now">Now</th>}<th className={th} title="Shares traded so far">VOL</th>{!pre && <th className={th} title="Against usual for this time of day">RVOL</th>}</tr></thead>
        {rows.map(r => (
          <tbody key={r.t} data-gap={r.t} className="border-t border-[var(--line)]">
            <tr className="text-right text-[var(--text)]">
              <td className="pt-1.5 text-left"><button type="button" onClick={() => onPick(r.t)} title={`Open the ${r.t} chart`} className="py-1 font-semibold hover:text-[var(--accent)]">{r.t}</button></td>
              <td className={`pt-1.5 font-semibold ${tone(r.gap)}`}>{pct(r.gap)}</td>
              {!pre && <td className={`pt-1.5 ${tone(r.pct)}`}>{pct(r.pct)}</td>}
              <td className="pt-1.5">{shares(r.vol)}</td>{!pre && <td className={`pt-1.5 ${r.rvol != null && r.rvol >= 2 ? 'font-semibold text-[var(--up)]' : ''}`}>{r.rvol != null ? `${r.rvol.toFixed(1)}x` : '—'}</td>}
            </tr>
            <tr><td colSpan={pre ? 3 : 5} className="truncate pb-2 text-left text-[12px] text-[var(--muted)]" title={r.why ?? undefined}>
              {r.filled && <span className="text-[var(--warn)]">Gap filled. </span>}{r.why ? (r.url ? <a href={r.url} target="_blank" rel="noreferrer" className="hover:text-[var(--accent)] hover:underline">{r.why}</a> : r.why) : 'No news found'}
            </td></tr>
          </tbody>))}
      </table>
      {!rows.length && <p className="border-t border-[var(--line)] py-2.5 text-[13px] text-[var(--muted)]">None right now.</p>}
    </div>
  );
}

export default function Gappers({ g, onPick }: { g: Data | null | undefined; onPick: (s: string) => void }) {
  const at = g && new Date(g.at).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
  return (
    <section className="mt-6" data-gappers>
      <h3 className="text-[15px] font-semibold text-[var(--text)]">Gappers</h3>
      <p className="mb-3 text-[12px] text-[var(--muted)]">{g ? `${g.pre ? 'Premarket, 4% or more from yesterday’s close' : 'Opened 4% or more from the prior close'}, $3 and up, no funds. As of ${at} ET.` : 'The first list comes before the next market open.'}</p>
      {g && <div className="grid items-start gap-3 md:grid-cols-2"><Side title="Up" rows={g.up} pre={g.pre} onPick={onPick} /><Side title="Down" rows={g.down} pre={g.pre} onPick={onPick} /></div>}
    </section>
  );
}
