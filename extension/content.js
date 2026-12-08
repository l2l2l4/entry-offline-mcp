// Runs on Entry workspace pages only. It just nudges the extension every few seconds so it stays awake and
// finds the MCP server within seconds of the AI asking for it. It reads and changes nothing on the page.
'use strict';
(function () {
  const tick = () => {
    try {
      chrome.runtime.sendMessage({ type: 'tick' }).catch(() => {});
    } catch (e) {
      clearInterval(timer); // the extension was reloaded or removed
    }
  };
  const timer = setInterval(tick, 3000);
  tick();
})();
