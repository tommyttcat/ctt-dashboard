/* Runs on Benzinga Pro. Uses the page's own squawk panel: opens it, presses its Play / Pause button on Equity Squawk,
   and sets mute / volume on its audio players. Nothing here reads the login. */
(() => {   // wrapped: the add-on may put this into a tab a second time after an update
const wait = ms => new Promise(r => setTimeout(r, ms));
const icon = () => document.querySelector('.TUTORIAL_MenuBar-Squawk');
const players = () => [...(icon()?.parentElement?.querySelectorAll('audio') ?? [])];
const live = a => !!a.srcObject && a.srcObject.active !== false;
let want = null;      // the volume set from the chart, put back after the panel redraws
let detail = '';      // the panel's own words, for problems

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
    for (let n = 0; n < 5 && !panelOpen(); n++) await wait(100);
    if (!panelOpen()) i.click();
    for (let n = 0; n < 20 && !panelOpen(); n++) await wait(100);
  }
  const out = await fn(row());
  if (!was) {
    icon()?.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }));
    for (const t of ['mousedown', 'mouseup', 'click']) document.body.dispatchEvent(new MouseEvent(t, { bubbles: true }));
  }
  if (want != null) for (const a of players()) a.volume = want;
  return out;
}

function state() {
  if (!icon()) return { state: /^\/(login|register|reset)/.test(location.pathname) ? 'sign-in' : 'loading' };
  const all = players(), on = all.filter(live), a = on[0] || all[0];
  return {
    state: !on.length ? 'stopped' : on.every(x => x.paused) ? 'needs-click' : 'playing',
    muted: a ? a.muted : false, volume: a ? Math.round(a.volume * 100) : 50, detail,
  };
}

async function press(play) {
  if (!icon()) return state();
  detail = '';
  await withPanel(async r => {
    if (!r) { detail = 'Could not find Equity Squawk on the Benzinga page'; return; }
    if (r.locked) { detail = 'Benzinga shows Equity Squawk as locked'; return; }
    const stopped = /^stopped|^$/i.test(r.status);
    if (stopped === play) (r.button.firstElementChild || r.button).click();
    if (!play) return;
    for (let n = 0; n < 30 && !players().some(live); n++) await wait(200);   // up to 6 s to connect
    for (const a of players().filter(live)) if (a.paused) await a.play().catch(() => {});
    const now = row()?.status || '';
    if (!players().some(live)) detail = now || 'Not connected yet';
  });
  if (!play) for (const a of players()) if (live(a) && a.srcObject.getTracks?.().every(t => t.readyState === 'ended')) a.srcObject = null;
  return play ? state() : { ...state(), state: 'stopped' };
}

/* Chrome keeps a page silent until it has been clicked once, and does not start the sound by itself afterwards. So a
   button covers the page while squawk is connected but silent; one click on it starts the sound and goes back to the
   chart. Any other click on the page starts the sound too. */
let cover = null;
async function wake(e) {
  if (e && !e.isTrusted) return;
  const quiet = players().filter(a => live(a) && a.paused);
  if (!quiet.length) return;
  const fromCover = !!(e && cover && e.composedPath().includes(cover));
  await Promise.all(quiet.map(a => a.play().catch(() => {})));
  if (quiet.some(a => a.paused)) return;
  hideCover();
  if (fromCover) chrome.runtime.sendMessage({ cmd: 'back' }).catch(() => {});
}
for (const t of ['click', 'keydown']) document.addEventListener(t, wake, true);
function hideCover() { cover?.remove(); cover = null; }
function showCover() {
  if (cover) return;
  cover = document.createElement('div');
  cover.style.cssText = 'position:fixed;inset:0;z-index:2147483647;display:grid;place-items:center;background:rgba(7,11,20,.72)';
  const b = document.createElement('button');
  b.textContent = 'Click to turn on squawk sound';
  b.style.cssText = 'font:600 20px system-ui;color:#fff;background:#2f66c8;border:0;border-radius:12px;padding:18px 28px;cursor:pointer';
  cover.append(b);
  document.body.append(cover);
}

async function handle({ cmd, value }) {
  const out = await act({ cmd, value });
  if (out.state === 'needs-click') showCover(); else hideCover();
  return out;
}
async function act({ cmd, value }) {
  if (cmd === 'play') return press(true);
  if (cmd === 'stop') return press(false);
  if (cmd === 'mute' || cmd === 'unmute') for (const a of players()) a.muted = cmd === 'mute';
  if (cmd === 'volume' && Number.isFinite(value)) { want = Math.min(1, Math.max(0, value / 100)); for (const a of players()) a.volume = want; }
  return state();
}

chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  handle(msg).then(reply, e => reply({ state: 'error', detail: String(e?.message || e).slice(0, 120) }));
  return true;
});
})();
