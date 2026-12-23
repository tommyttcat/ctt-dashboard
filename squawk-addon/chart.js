/* Runs on the CTT pages. Takes the chart's squawk buttons to the add-on, and plays the sound HERE: the Benzinga tab
   hands its squawk audio over inside this browser (a direct tab-to-tab link, nothing leaves the computer), so that tab
   stays silent in the background and is never needed. Your click on Squawk is the click Chrome wants before sound. */
(() => {
  const COMMANDS = ['status', 'play', 'stop', 'mute', 'unmute', 'volume', 'show', 'update', 'debug'];
  const VERSION = chrome.runtime.getManifest().version;
  const say = m => window.postMessage({ source: 'ctt-squawk-addon', ...m }, location.origin);
  const bg = msg => chrome.runtime.sendMessage(msg);
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const store = k => { try { return localStorage.getItem(k); } catch { return null; } };
  let pc = null, out = null, muted = false;
  let vol = Number(store('ctt_squawk_vol') ?? 50);
  if (!Number.isFinite(vol)) vol = 50;

  const gathered = p => new Promise(r => {
    if (p.iceGatheringState === 'complete') return r();
    p.addEventListener('icegatheringstatechange', () => p.iceGatheringState === 'complete' && r());
    setTimeout(r, 2000);
  });
  /* Chrome hides this computer's address behind a made-up .local name; since 23 Dec 2026 looking that name up failed (Chrome 159 or a
     VPN) and the two tabs never linked. Both are on this computer, so each address is also offered as 127.0.0.1. */
  const direct = sdp => sdp.replace(/^(a=candidate:.*? )[0-9a-f-]+\.local( .*)$/gm, (line, x, y) => `${line}\r\n${x}127.0.0.1${y}`.replace(/\r\r/g, '\r'));
  const linked = () => pc?.connectionState === 'connected' && !!out && !out.paused;
  function unlink() { energy = null; talking = false; pc?.close(); pc = null; out?.remove(); out = null; }

  async function link(sdp) {
    unlink();
    const p = pc = new RTCPeerConnection();
    out = document.createElement('audio');
    out.id = 'ctt-squawk-audio'; out.autoplay = true; out.volume = vol / 100; out.muted = muted;
    document.documentElement.append(out);
    p.ontrack = e => { if (out && p === pc) out.srcObject = e.streams[0] || new MediaStream([e.track]); };
    await p.setRemoteDescription({ type: 'offer', sdp: direct(sdp) });
    await p.setLocalDescription(await p.createAnswer());
    await gathered(p);
    await bg({ cmd: 'answer', sdp: p.localDescription.sdp });
    for (let i = 0; i < 40 && p === pc && p.connectionState !== 'connected'; i++) await wait(150);
    if (p !== pc) return false;
    await out.play().catch(() => {});
    return linked();
  }
  let energy = null, heardAt = null, talking = false;
  /** Is there sound right now, measured on what this tab is receiving. */
  async function listen() {
    if (!linked()) { energy = null; talking = false; return; }
    for (const x of (await pc.getStats()).values()) {
      if (x.type !== 'inbound-rtp' || x.kind !== 'audio' || x.totalAudioEnergy == null) continue;
      talking = energy != null && x.totalAudioEnergy - energy > 1e-4;
      energy = x.totalAudioEnergy;
      if (talking) heardAt = Date.now();
    }
  }
  const mine = state => ({ state, volume: vol, muted, talking, heardAt });

  async function run(cmd, value) {
    if (cmd === 'mute' || cmd === 'unmute') { muted = cmd === 'mute'; if (out) out.muted = muted; return mine(linked() ? 'playing' : 'stopped'); }
    if (cmd === 'volume') {
      if (Number.isFinite(value)) { vol = Math.min(100, Math.max(0, value)); if (out) out.volume = vol / 100; try { localStorage.setItem('ctt_squawk_vol', String(vol)); } catch { /* storage off */ } }
      return mine(linked() ? 'playing' : 'stopped');
    }
    if (cmd === 'stop') { unlink(); await bg({ cmd: 'stop' }); return mine('stopped'); }
    if (cmd === 'play') {
      const r = await bg({ cmd: 'play' });
      if (!r?.offer) return r || { state: 'error' };
      return (await link(r.offer)) ? mine('playing') : { ...mine('stopped'), detail: 'Squawk connected, but the sound could not reach the chart. Press Squawk again' };
    }
    const r = await bg({ cmd });
    if (cmd !== 'status') return r;
    if (r?.state !== 'live') { if (pc) unlink(); return { ...mine('stopped'), ...r }; }
    if (pc && !linked()) {                       // the link dropped: put it back without asking
      const again = await bg({ cmd: 'link' });
      if (again?.offer && await link(again.offer)) return mine('playing');
      unlink();
    }
    await listen();
    return { ...mine(linked() ? 'playing' : 'stopped'), panel: r.panel };
  }

  let queue = Promise.resolve();                 // one at a time, so a status check never cuts into a play
  window.addEventListener('message', e => {
    if (e.source !== window || e.origin !== location.origin || e.data?.source !== 'ctt-squawk-page') return;
    const { id, cmd, value } = e.data;
    if (cmd === 'hello') return say({ hello: true, version: VERSION });
    if (!COMMANDS.includes(cmd)) return;
    const go = () => run(cmd, value).then(r => say({ id, ...(r || { state: 'error' }) }),
      err => { if (!chrome.runtime?.id) unlink(); say({ id, state: chrome.runtime?.id ? 'error' : 'reload', detail: String(err?.message || '').slice(0, 120) }); });
    if (cmd === 'volume' || cmd === 'mute' || cmd === 'unmute') go(); else queue = queue.then(go);
  });
  say({ hello: true, version: VERSION });
})();
