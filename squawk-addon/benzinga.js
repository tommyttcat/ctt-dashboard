/* Runs on Benzinga Pro. Uses the page's own squawk panel: opens it and presses its Play / Pause button on Equity
   Squawk. The sound is handed to the chart tab (chart.js) and this page stays muted. Nothing here reads the login. */
(() => {   // wrapped: the add-on may put this into a tab a second time after an update
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const icon = () => document.querySelector('.TUTORIAL_MenuBar-Squawk');
  const players = () => [...(icon()?.parentElement?.querySelectorAll('audio') ?? [])];
  const live = a => !!a.srcObject && a.srcObject.active !== false && a.srcObject.getAudioTracks().some(t => t.readyState === 'live');
  let detail = '', pc = null, sender = null, idle = null;
  for (const b of document.querySelectorAll('button')) if (b.textContent === 'Click to turn on squawk sound') b.parentElement.remove();   // left by version 1.2

  /** The Equity Squawk row of the panel, or null when the panel is closed. */
  function row() {
    const heads = [...document.querySelectorAll('div')].filter(d => /^equity squawk\b/i.test(d.textContent.trim()) && d.textContent.length < 90);
    for (const h of heads.reverse()) {                // innermost first
      let box = h;
      for (let i = 0; i < 6 && box; i++, box = box.parentElement) {
        const mute = [...box.querySelectorAll('div')].find(d => !d.children.length && /^(un)?mute$/i.test(d.textContent.trim()));
        if (!mute) continue;
        const button = mute.previousElementSibling;
        if (!button) return null;
        return { button, locked: button.querySelectorAll('svg').length > 1, status: (box.nextElementSibling?.textContent || '').replace(/^\s*status:\s*/i, '').trim() };
      }
    }
    return null;
  }
  const panelOpen = () => { const r = row(); return !!r && r.button.getClientRects().length > 0; };

  async function withPanel(fn) {
    const was = panelOpen();
    if (!was) {
      const i = icon();
      for (const t of ['pointerover', 'mouseover']) i.dispatchEvent(new MouseEvent(t, { bubbles: true }));
      for (let n = 0; n < 4 && !panelOpen(); n++) await wait(100);
      if (!panelOpen()) i.click();
      for (let n = 0; n < 20 && !panelOpen(); n++) await wait(100);
    }
    const out = await fn(row());
    if (!was) {
      icon()?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
      for (const t of ['mousedown', 'mouseup', 'click']) document.body.dispatchEvent(new MouseEvent(t, { bubbles: true }));
    }
    return out;
  }

  function state() {
    if (!icon()) return { state: /^\/(login|register|reset)/.test(location.pathname) ? 'sign-in' : 'loading' };
    return { state: players().some(live) ? 'live' : 'stopped', detail };
  }
  /* The chart plays it, so this page is muted (no doubled sound). Muted players may run without a click. */
  const hush = () => { for (const a of players()) { a.muted = true; if (a.srcObject && a.paused) a.play().catch(() => {}); } };

  const gathered = p => new Promise(r => {
    if (p.iceGatheringState === 'complete') return r();
    p.addEventListener('icegatheringstatechange', () => p.iceGatheringState === 'complete' && r());
    setTimeout(r, 2000);
  });
  function drop() { clearTimeout(idle); idle = null; pc?.close(); pc = null; sender = null; }
  /** Offers this page's squawk track to the chart tab. */
  async function offer() {
    const a = players().find(live);
    if (!a) return null;
    drop(); hush();
    const p = pc = new RTCPeerConnection();
    sender = p.addTrack(a.srcObject.getAudioTracks()[0], a.srcObject);
    p.onconnectionstatechange = () => {
      clearTimeout(idle);
      // No chart listening for 2 minutes (closed or reloaded): hang up on Benzinga too.
      if (p === pc && p.connectionState !== 'connected') idle = setTimeout(() => { if (p === pc) press(false); }, 120_000);
    };
    await p.setLocalDescription(await p.createOffer());
    await gathered(p);
    return p.localDescription.sdp;
  }
  /** Benzinga reconnected with a new track: swap it in, the chart keeps playing. */
  async function follow() {
    const t = players().find(live)?.srcObject.getAudioTracks()[0];
    if (sender && t && sender.track !== t) { await sender.replaceTrack(t).catch(() => {}); hush(); }
  }

  async function press(play) {
    if (!icon()) return state();
    detail = '';
    await withPanel(async r => {
      if (!r) { detail = 'Could not find Equity Squawk on the Benzinga page'; return; }
      if (r.locked) { detail = 'Benzinga shows Equity Squawk as locked'; return; }
      if (play && players().some(live)) return;        // already connected
      if (/^stopped|^$/i.test(r.status) === play) (r.button.firstElementChild || r.button).click();
      if (!play) return;
      for (let n = 0; n < 50 && !players().some(live); n++) await wait(200);   // up to 10 s to connect
      if (!players().some(live)) detail = row()?.status || 'Not connected yet';
    });
    if (!play) { drop(); for (const a of players()) a.muted = false; return { state: 'stopped' }; }
    const sdp = await offer();
    return sdp ? { ...state(), offer: sdp } : state();
  }

  async function handle({ cmd, sdp }) {
    if (cmd === 'play') return press(true);
    if (cmd === 'stop') return press(false);
    if (cmd === 'link') { const o = await offer(); return o ? { ...state(), offer: o } : state(); }
    if (cmd === 'answer') { if (pc?.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp }); return state(); }
    if (cmd === 'status') await follow();
    return state();
  }
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    handle(msg).then(reply, e => reply({ state: 'error', detail: String(e?.message || e).slice(0, 120) }));
    return true;
  });
})();
