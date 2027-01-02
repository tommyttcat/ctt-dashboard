'use client';

/* components/chart/BaxtorRemote.tsx — the iPad as Baxtor's remote (owner, 2 Jan 2027: "the ipad controls the interaction but we work off the mac desktop").
 * No charts and no market data: a microphone, a Talk button and a few shortcuts. Everything appears and is spoken on the Mac. It sends the Mac only the
 * commands in padMic's PadAsk; none can trade. Needs Baxtor on in TapeDeck on the Mac, same Wi-Fi, and this page on screen (iPadOS stops a hidden page's mic). */
import BaxtorLogo from './BaxtorLogo';
import React, { useEffect, useRef, useState } from 'react';
import { sendPadMic, type MacSays, type PadAsk, type PadMicState } from './padMic';

const VARS = { '--bg': '#070b14', '--panel': '#0a101c', '--raise': '#111a2b', '--line2': 'rgba(255,255,255,0.10)', '--text': '#e7eaf3', '--muted': '#8a94a8', '--accent': '#8b7cf6', '--down': '#f0566a', '--warn': '#f5b94a', '--up': '#3ddc97' } as React.CSSProperties;
const PHASE = { off: 'Say “Baxtor” or tap Talk', ready: 'Say “Baxtor” or tap Talk', connecting: 'Connecting…', listening: 'Listening…', thinking: 'Looking…', speaking: 'Speaking on your Mac', open: 'Go ahead…' } as const;
const NEED = 'Open the Baxtor app on your Mac. Both must be on the same Wi-Fi, with any VPN off.';

export default function BaxtorRemote() {
  const [link, setLink] = useState<PadMicState>('off'), [mac, setMac] = useState<MacSays | null>(null), on = useRef<ReturnType<typeof sendPadMic> | null>(null);
  useEffect(() => () => on.current?.stop(), []);
  const connect = () => { on.current?.stop(); setMac(null); on.current = sendPadMic(s => { setLink(s); if (s !== 'on') setMac(null); }, setMac); };
  const ask = (a: PadAsk) => on.current?.tell(a);
  const phase = mac?.phase ?? 'off', busy = phase !== 'off' && phase !== 'ready', live = link === 'on';
  const big = 'h-44 w-44 rounded-full text-[24px] font-semibold text-white transition-colors', small = 'min-h-12 rounded-xl border border-[var(--line2)] bg-[var(--panel)] px-5 text-[16px] active:bg-[var(--raise)]';
  return (
    <main style={VARS} className="fixed inset-0 flex select-none flex-col items-center overflow-y-auto bg-[var(--bg)] px-6 py-8 font-sans text-[var(--text)] antialiased">
      <h1 className="flex items-center gap-2 text-[22px] font-semibold"><BaxtorLogo size={36} />Baxtor</h1>
      <p role="status" className="mt-1 text-[16px] text-[var(--muted)]">{live ? PHASE[phase] : link === 'asking' ? 'Finding your Mac…' : 'Not connected'}</p>
      <div className="my-auto flex w-full max-w-[640px] flex-col items-center py-6">
        {live
          ? <button type="button" onClick={() => ask(busy ? { do: 'stop' } : { do: 'talk' })} className={big} style={{ background: busy ? 'var(--down)' : 'var(--accent)' }}>{busy ? 'Stop' : 'Talk'}</button>
          : <button type="button" disabled={link === 'asking'} onClick={connect} className={`${big} disabled:opacity-60`} style={{ background: 'var(--accent)' }}>{link === 'asking' ? 'Connecting' : 'Connect'}</button>}
        {!live && <p className="mt-6 max-w-[460px] text-center text-[16px] leading-[1.5] text-[var(--muted)]">{link === 'blocked' ? <span className="text-[var(--warn)]">The microphone is off. Allow it for this site in Safari, then tap Connect.</span> : link === 'no-answer' ? <><span className="text-[var(--warn)]">Your Mac did not answer.</span> {NEED}</> : NEED}</p>}
        {live && <div aria-live="polite" className="mt-6 min-h-24 w-full text-center text-[18px] leading-[1.5]">
          {mac?.heard && <p className="text-[var(--muted)]">{mac.heard}</p>}
          {mac?.said && <p className="mt-1">{mac.said}</p>}
          {mac?.error && <p className="mt-1 text-[var(--warn)]">{mac.error}</p>}
        </div>}
      </div>
      {live && <>
        <div className="flex max-w-[640px] flex-wrap justify-center gap-3">
          {(mac?.routines ?? []).slice(0, 6).map(r => <button type="button" key={r} disabled={busy && phase !== 'open'} onClick={() => ask({ do: 'routine', name: r })} className={`${small} disabled:opacity-50`}>{r[0].toUpperCase() + r.slice(1)}</button>)}
        </div>
        <div className="mt-3 flex max-w-[640px] flex-wrap justify-center gap-3">
          {([['chart', 'Chart'], ['news', 'News'], ['desk', 'Trading Desk']] as const).map(([p, n]) => <button type="button" key={p} aria-pressed={mac?.page === p} onClick={() => ask({ do: 'page', page: p })} className={small} style={mac?.page === p ? { borderColor: 'var(--accent)' } : undefined}>{n}</button>)}
          {mac?.board && <button type="button" onClick={() => ask({ do: 'clear' })} className={small}>Clear board</button>}
        </div>
        <button type="button" onClick={() => on.current?.stop()} className="mt-5 min-h-11 px-4 text-[15px] text-[var(--muted)]">Disconnect</button>
      </>}
    </main>
  );
}
