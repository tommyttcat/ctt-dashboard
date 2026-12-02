/* Runs on the CTT pages. Passes squawk commands from the chart to the add-on, and the answers back. */
const COMMANDS = ['status', 'play', 'stop', 'mute', 'unmute', 'volume', 'show'];
const say = m => window.postMessage({ source: 'ctt-squawk-addon', ...m }, location.origin);

window.addEventListener('message', e => {
  if (e.source !== window || e.origin !== location.origin || e.data?.source !== 'ctt-squawk-page') return;
  const { id, cmd, value } = e.data;
  if (cmd === 'hello') return say({ hello: true });
  if (!COMMANDS.includes(cmd)) return;
  try {
    chrome.runtime.sendMessage({ cmd, value: typeof value === 'number' ? value : undefined })
      .then(r => say({ id, ...(r || { state: 'error' }) })).catch(() => say({ id, state: 'error' }));
  } catch { say({ id, state: 'reload' }); }   // the add-on was updated: this page needs a reload
});
say({ hello: true });
