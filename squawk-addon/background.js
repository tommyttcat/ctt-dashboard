/* Finds the Benzinga Pro tab and passes the chart's command to it. Opens one, pinned, when you press play without it.
   Reads no cookies, no storage and no login: it can only play, stop, mute and set the volume. */
const BZ = 'https://pro.benzinga.com/*', DASH = 'https://pro.benzinga.com/dashboard';
const CTT = ['https://app.confluencetradingtools.com', 'https://ctt-dashboard.vercel.app'];
const wait = ms => new Promise(r => setTimeout(r, ms));
let opening = null, chart = null;   // chart: the CTT tab that last asked for the Benzinga tab

const ask = (tab, msg) => chrome.tabs.sendMessage(tab.id, msg).catch(() => null);

/** Asks a Benzinga tab; one opened before the add-on was installed gets the script put in first, no reload needed. */
async function reach(tab, msg) {
  let r = await ask(tab, msg);
  if (r || tab.discarded || tab.status === 'loading') return r;
  await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['benzinga.js'] }).catch(() => null);
  r = await ask(tab, msg);
  return r;
}
/** The Benzinga tab to use, with its state. With several open: the one playing, then one ready to play, so squawk is
 *  never started in two tabs at once (Benzinga cuts one off when that happens). */
const RANK = { playing: 0, 'needs-click': 1, stopped: 2, 'sign-in': 3, loading: 4 };
async function bzTab() {
  const tabs = (await chrome.tabs.query({ url: BZ })).filter(t => !/^\/(popout|helpchat)\//.test(new URL(t.url).pathname));
  const all = await Promise.all(tabs.map(async tab => ({ tab, now: await reach(tab, { cmd: 'status' }) })));
  const rank = x => (x.now ? RANK[x.now.state] ?? 5 : 6);
  return all.sort((x, y) => rank(x) - rank(y))[0] || null;
}

/** Opens the tab once, however many presses arrive, and waits for Benzinga to be ready. */
async function openTab() {
  opening ??= (async () => {
    try {
      const tab = await chrome.tabs.create({ url: DASH, pinned: true, active: false });
      for (let i = 0; i < 40; i++) {
        await wait(500);
        const r = await ask(tab, { cmd: 'status' });
        if (r && r.state !== 'loading') return tab;
      }
      return tab;
    } finally { opening = null; }
  })();
  return opening;
}

async function run({ cmd, value }) {
  if (opening && cmd === 'status') return { state: 'loading' };
  const found = await bzTab();
  let tab = found?.tab;
  if (cmd === 'show') {
    tab ??= await chrome.tabs.create({ url: DASH, pinned: true });
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return { state: 'shown' };
  }
  if (!tab && cmd !== 'play') return { state: 'no-tab' };
  if (cmd === 'status') return found.now || { state: 'reload-bz' };
  if (cmd === 'play') {
    if (!tab) tab = await openTab();
    if (tab.discarded) { await chrome.tabs.reload(tab.id); await wait(6000); }
    await chrome.tabs.update(tab.id, { autoDiscardable: false });   // Chrome's memory saver must not put it to sleep
  }
  return (await reach(tab, { cmd, value })) || { state: 'reload-bz' };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (sender.origin === 'https://pro.benzinga.com' && msg.cmd === 'back') {   // sound is on: back to the chart
    if (chart) chrome.tabs.update(chart.id, { active: true }).then(() => chrome.windows.update(chart.windowId, { focused: true })).catch(() => {});
    return;
  }
  if (!CTT.includes(sender.origin)) return;
  if (msg.cmd === 'show' || msg.cmd === 'play') chart = sender.tab || chart;
  run(msg).then(reply, () => reply({ state: 'error' }));
  return true;
});
