/* Finds the Benzinga Pro tab and passes the chart's command to it. Opens one, pinned, when you press play without it.
   Reads no cookies, no storage and no login: it can only play, stop, mute and set the volume. */
const BZ = 'https://pro.benzinga.com/*', DASH = 'https://pro.benzinga.com/dashboard';
const CTT = ['https://app.confluencetradingtools.com', 'https://ctt-dashboard.vercel.app'];
const wait = ms => new Promise(r => setTimeout(r, ms));
let opening = null;

async function bzTab() {
  const tabs = (await chrome.tabs.query({ url: BZ })).filter(t => !new URL(t.url).pathname.startsWith('/popout/'));
  return tabs.find(t => t.audible) || tabs.find(t => new URL(t.url).pathname.startsWith('/dashboard')) || tabs[0] || null;
}
const ask = (tab, msg) => chrome.tabs.sendMessage(tab.id, msg).catch(() => null);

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
  let tab = await bzTab();
  if (cmd === 'show') {
    tab ??= await chrome.tabs.create({ url: DASH, pinned: true });
    await chrome.tabs.update(tab.id, { active: true });
    await chrome.windows.update(tab.windowId, { focused: true });
    return { state: 'shown' };
  }
  if (opening && cmd === 'status') return { state: 'loading' };
  if (!tab && cmd !== 'play') return { state: 'no-tab' };
  if (cmd === 'play') {
    if (!tab) tab = await openTab();
    if (tab.discarded) { await chrome.tabs.reload(tab.id); await wait(4000); }
    await chrome.tabs.update(tab.id, { autoDiscardable: false });   // Chrome's memory saver must not put it to sleep
  }
  // A Benzinga tab that was open before the add-on was installed has no script in it yet.
  return (await ask(tab, { cmd, value })) || { state: 'reload-bz' };
}

chrome.runtime.onMessage.addListener((msg, sender, reply) => {
  if (!CTT.includes(sender.origin)) return;
  run(msg).then(reply, () => reply({ state: 'error' }));
  return true;
});
