/* Finds the Benzinga Pro tab and passes the chart's command to it. Opens one, pinned, when you press play without it.
   Reads no cookies, no storage and no login: it can only start and stop squawk and link its sound to the chart. */
const BZ = 'https://pro.benzinga.com/*', DASH = 'https://pro.benzinga.com/dashboard';
const CTT = ['https://app.confluencetradingtools.com', 'https://ctt-dashboard.vercel.app'];
const wait = ms => new Promise(r => setTimeout(r, ms));
let opening = null;

const ask = (tab, msg) => chrome.tabs.sendMessage(tab.id, msg).catch(() => null);

/** Asks a Benzinga tab; one opened before the add-on was installed gets the script put in first, no reload needed. */
async function reach(tab, msg) {
  let r = await ask(tab, msg);
  if (r || tab.discarded || tab.status === 'loading') return r;
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['benzinga.js'] }).catch(() => null);
  r = await ask(tab, msg);
  return r;
}
/** The Benzinga tab to use, with its state. With several open: the one connected, then one ready to play, so squawk is
 *  never started in two tabs at once (Benzinga cuts one off when that happens). */
const RANK = { live: 0, stopped: 1, 'sign-in': 2, loading: 3 };
async function bzTab() {
  const tabs = (await chrome.tabs.query({ url: BZ })).filter(t => !/^\/(popout|helpchat)\//.test(new URL(t.url).pathname));
  const all = await Promise.all(tabs.map(async tab => ({ tab, now: await reach(tab, { cmd: 'status' }) })));
  const rank = x => (x.now ? RANK[x.now.state] ?? 5 : 6);
  return all.sort((x, y) => rank(x) - rank(y))[0] || null;
}

/* The Benzinga tab this add-on opened (never one the owner opened): closed again when squawk stops. */
const mine = async () => (await chrome.storage.session.get('tab')).tab ?? null;
const setMine = id => chrome.storage.session.set({ tab: id });
async function closeMine() {
  const id = await mine();
  if (id == null) return;
  await setMine(null);
  await chrome.tabs.remove(id).catch(() => {});
}
async function ready(tab, tries) {
  for (let i = 0; i < tries; i++) {
    await wait(500);
    const r = await ask(tab, { cmd: 'status' });
    if (r && r.state !== 'loading') return true;
  }
  return false;
}
/** Opens Benzinga once, however many presses arrive: in a minimized window the owner never has to look at. If
 *  Benzinga's squawk button doesn't appear there, in a pinned background tab instead. */
async function openTab() {
  opening ??= (async () => {
    try {
      const w = await chrome.windows.create({ url: DASH, state: 'minimized' }).catch(() => null);
      let tab = w?.tabs?.[0];
      if (tab) { await setMine(tab.id); if (await ready(tab, 36)) return tab; await closeMine(); }
      tab = await chrome.tabs.create({ url: DASH, pinned: true, active: false });
      await setMine(tab.id);
      await ready(tab, 30);
      return tab;
    } finally { opening = null; }
  })();
  return opening;
}

async function run({ cmd, sdp }) {
  if (opening && cmd === 'status') return { state: 'loading' };
  const found = await bzTab();
  let tab = found?.tab;
  if (cmd === 'show') {
    tab ??= await chrome.tabs.create({ url: DASH, pinned: true });
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { state: 'normal', focused: true });
    return { state: 'shown' };
  }
  if (!tab && cmd !== 'play') return { state: 'no-tab' };
  if (cmd === 'status') return found.now || { state: 'reload-bz' };
  if (cmd === 'play') {
    if (!tab) tab = await openTab();
    if (tab.discarded) { await chrome.tabs.reload(tab.id); await wait(6000); }
    await chrome.tabs.update(tab.id, { autoDiscardable: false });   // Chrome's memory saver must not put it to sleep
  }
  const out = (await reach(tab, { cmd, sdp })) || { state: 'reload-bz' };
  if (cmd === 'stop' && tab.id === await mine()) await closeMine();
  return out;
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.origin === 'https://pro.benzinga.com') {   // the chart has been gone 2 minutes: squawk stopped, close up
    if (msg.cmd === 'done') mine().then(id => { if (id === sender.tab?.id) closeMine(); });
    return;
  }
  if (!CTT.includes(sender.origin)) return;
  if (msg.cmd === 'update') { reply({ state: 'reload' }); setTimeout(() => chrome.runtime.reload(), 200); return; }   // pick up new files
  run(msg).then(reply, () => reply({ state: 'error' }));
  return true;
});
