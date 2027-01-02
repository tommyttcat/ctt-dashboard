'use client';

/* components/chart/squawkRelay.ts — squawk on the iPad: the Mac's TapeDeck tab sends the sound it is playing straight to the iPad's
 * over their own network (WebRTC). api/admin/squawk/relay only introduces them. No STUN / TURN: same Wi-Fi only. */

const URL_ = '/api/admin/squawk/relay';
const wait = (ms: number) => new Promise(r => setTimeout(r, ms));
/** All of this side's addresses, or what there is after 2 s. */
export function gathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve();
  return new Promise(res => { const t = setTimeout(res, 2000); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); res(); } }); });
}

/** Mac: while squawk plays, answer an iPad that asks. Returns the stop function; `onCount` hears how many are listening. */
export function serveSquawk(source: () => MediaStream | null, onCount: (n: number) => void): () => void {
  let on = true, timer: ReturnType<typeof setTimeout> | null = null, seen = '';
  const pcs = new Set<RTCPeerConnection>();
  const count = () => onCount([...pcs].filter(p => p.connectionState === 'connected').length);
  const answer = async (ask: { id: string; sdp: string }) => {
    const track = source()?.getAudioTracks().find(t => t.readyState === 'live');
    if (!track) return;
    const pc = new RTCPeerConnection();
    pcs.add(pc);
    pc.addTrack(track, new MediaStream([track]));
    pc.onconnectionstatechange = () => { if (['failed', 'closed', 'disconnected'].includes(pc.connectionState)) { pc.close(); pcs.delete(pc); } count(); };
    try {
      await pc.setRemoteDescription({ type: 'offer', sdp: ask.sdp });
      await pc.setLocalDescription(await pc.createAnswer());
      await gathered(pc);
      await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'mac', id: ask.id, sdp: pc.localDescription!.sdp }) });
    } catch { pc.close(); pcs.delete(pc); }
  };
  // Its own timer, not lib/poll: it must keep going when this tab is behind another one (a tab playing sound isn't slowed down).
  const look = async () => {
    const j = await fetch(`${URL_}?role=mac`, { cache: 'no-store' }).then(r => (r.ok ? r.json() : null)).catch(() => null);
    if (!on) return;
    if (j?.ask?.id && j.ask.id !== seen) { seen = j.ask.id; await answer(j.ask); }
    if (on) timer = setTimeout(look, 15_000);
  };
  look();
  return () => { on = false; if (timer) clearTimeout(timer); pcs.forEach(p => p.close()); pcs.clear(); onCount(0); };
}

export type PadState = 'off' | 'asking' | 'on' | 'no-answer' | 'lost' | 'error';
/** iPad: call it from a tap. Returns the stop function. */
export function hearSquawk(audio: HTMLAudioElement, onState: (s: PadState) => void): () => void {
  let on = true;
  const pc = new RTCPeerConnection(), stream = new MediaStream();
  audio.srcObject = stream;
  audio.play().catch(() => { /* starts with the sound: the tap already allowed it */ });
  pc.addTransceiver('audio', { direction: 'recvonly' });
  pc.ontrack = e => { stream.addTrack(e.track); audio.srcObject = stream; audio.play().catch(() => {}); };
  pc.onconnectionstatechange = () => {
    if (!on) return;
    if (pc.connectionState === 'connected') onState('on');
    else if (['failed', 'disconnected', 'closed'].includes(pc.connectionState)) onState('lost');
  };
  (async () => {
    onState('asking');
    await pc.setLocalDescription(await pc.createOffer());
    await gathered(pc);
    const r = await fetch(URL_, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role: 'pad', sdp: pc.localDescription!.sdp }) }).then(x => (x.ok ? x.json() : null));
    if (!r?.id) { if (on) onState('error'); return; }
    for (let i = 0; i < 27 && on; i++) {
      await wait(1500);
      const a = await fetch(`${URL_}?role=pad&id=${r.id}`, { cache: 'no-store' }).then(x => (x.ok ? x.json() : null)).catch(() => null);
      if (!on) return;
      if (a?.sdp) { await pc.setRemoteDescription({ type: 'answer', sdp: a.sdp }); setTimeout(() => { if (on && pc.connectionState !== 'connected') onState('lost'); }, 12_000); return; }
    }
    if (on) onState('no-answer');
  })().catch(() => { if (on) onState('error'); });
  return () => { on = false; pc.close(); audio.pause(); audio.srcObject = null; onState('off'); };
}
