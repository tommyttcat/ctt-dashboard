/* Runs on Benzinga Pro. Uses the page's own squawk panel: opens it and presses its Play / Pause button on Equity
   Squawk. The sound is handed to the chart tab (chart.js) and this page stays muted. Nothing here reads the login. */
(() => {   // wrapped: the add-on may put this into a tab a second time after an update
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const icon = () => document.querySelector('.TUTORIAL_MenuBar-Squawk');
  const players = () => [...(icon()?.parentElement?.querySelectorAll('audio') ?? [])];
  const live = a => !!a.srcObject && a.srcObject.active !== false && a.srcObject.getAudioTracks().some(t => t.readyState === 'live');
  let panel = '', panelAt = 0;       // Benzinga's own words ("Connected. Waiting for audio..."), read once a minute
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

  let turn = Promise.resolve();      // one at a time: a status look must never cut into a Play or Stop press
  const withPanel = fn => { const next = turn.then(() => usePanel(fn)); turn = next.catch(() => {}); return next; };
  async function usePanel(fn) {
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
    return { state: players().some(live) ? 'live' : 'stopped', detail, panel };
  }
  /* The chart plays it, so this page is muted (no doubled sound). Chrome only pulls a live sound in while some player
     in the page is running, and in a page that was never clicked it runs a muted VIDEO player but not a muted audio
     one (2 Dec 2026: the chart got pure silence). So a hidden muted video keeps the sound coming. */
  let pump = null;
  const hush = () => {
    for (const a of players()) a.muted = true;
    const stream = players().find(live)?.srcObject;
    if (!stream) return;
    if (!pump) { pump = document.createElement('video'); pump.muted = true; pump.playsInline = true; pump.style.cssText = 'position:fixed;width:1px;height:1px;opacity:0;pointer-events:none'; document.body.append(pump); }
    if (pump.srcObject !== stream) pump.srcObject = stream;
    if (pump.paused) pump.play().catch(e => { pumpError = String(e?.name || e); });
  };
  let pumpError = '';

  const gathered = p => new Promise(r => {
    if (p.iceGatheringState === 'complete') return r();
    p.addEventListener('icegatheringstatechange', () => p.iceGatheringState === 'complete' && r());
    setTimeout(r, 2000);
  });
  /* Chrome hides this computer's address behind a made-up .local name; since 23 Dec 2026 looking that name up failed (Chrome 159 or a
     VPN) and the two tabs never linked. Both are on this computer, so each address is also offered as 127.0.0.1. */
  const direct = sdp => sdp.replace(/^(a=candidate:.*? )[0-9a-f-]+\.local( .*)$/gm, (line, x, y) => `${line}\r\n${x}127.0.0.1${y}`.replace(/\r\r/g, '\r'));
  function drop() { clearTimeout(idle); idle = null; pc?.close(); pc = null; sender = null; pump?.remove(); pump = null; }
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
      if (p === pc && p.connectionState !== 'connected') idle = setTimeout(async () => { if (p !== pc) return; if (!chrome.runtime?.id) { drop(); return; } await press(false); chrome.runtime.sendMessage({ cmd: 'done' }).catch(() => {}); }, 120_000);
    };
    await p.setLocalDescription(await p.createOffer());
    await gathered(p);
    return p.localDescription.sdp;
  }
  /** Benzinga reconnected with a new track: swap it in, the chart keeps playing. */
  async function follow() {
    const t = players().find(live)?.srcObject.getAudioTracks()[0];
    if (!sender || !t) return;
    if (sender.track !== t) await sender.replaceTrack(t).catch(() => {});
    hush();
  }

  async function press(play) {
    if (!icon()) return state();
    detail = ''; panel = ''; panelAt = 0;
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

  /** For finding faults: what Benzinga's panel says and whether sound is going through here. No login data. */
  async function debug() {
    const energy = async () => { let e = null; if (pc) for (const x of (await pc.getStats()).values()) if (x.type === 'media-source') e = { level: x.audioLevel, total: x.totalAudioEnergy, secs: x.totalSamplesDuration }; return e; };
    const a = await energy(); await wait(3000); const b = await energy();
    const panel = await withPanel(async r => r?.status ?? 'no row');
    return { state: 'debug', panel, link: pc?.connectionState, a, b, hidden: document.hidden, active: navigator.userActivation?.hasBeenActive, pump: pump ? [pump.paused, pump.currentTime, pumpError] : null,
      players: players().map(x => ({ paused: x.paused, muted: x.muted, t: x.currentTime, tracks: x.srcObject?.getAudioTracks().map(t => `${t.readyState} muted:${t.muted} on:${t.enabled}`).join() })) };
  }
  async function handle({ cmd, sdp }) {
    if (cmd === 'play') return press(true);
    if (cmd === 'stop') return press(false);
    // Another chart tab has the sound: leave it there, or two open charts would keep taking it from each other.
    if (cmd === 'link') { if (pc?.connectionState === 'connected') return state(); const o = await offer(); return o ? { ...state(), offer: o } : state(); }
    if (cmd === 'answer') { if (pc?.signalingState === 'have-local-offer') await pc.setRemoteDescription({ type: 'answer', sdp: direct(sdp) }); return state(); }
    if (cmd === 'debug') return debug();
    if (cmd === 'status') {
      await follow();
      // Only while this tab is in the background, so the panel never opens in front of the owner.
      if (document.hidden && pc?.connectionState === 'connected' && Date.now() - panelAt > 60_000) { panelAt = Date.now(); withPanel(async r => { panel = r?.status || ''; }).catch(() => {}); }
    }
    return state();
  }
  chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
    handle(msg).then(reply, e => reply({ state: 'error', detail: String(e?.message || e).slice(0, 120) }));
    return true;
  });
})();
