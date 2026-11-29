/*
 * Samooh Vaani - store
 * Saves the meeting record in the browser's local storage. A save only counts
 * when the record can be read back, so the engine can stop if storage fails.
 */
(function (root) {
  'use strict';
  const KEY = 'samooh-vaani:v1';

  function available() {
    try {
      root.localStorage.setItem(KEY + ':probe', '1');
      root.localStorage.removeItem(KEY + ':probe');
      return true;
    } catch (e) { return false; }
  }

  function save(state) {
    try {
      const text = JSON.stringify(state);
      root.localStorage.setItem(KEY, text);
      return root.localStorage.getItem(KEY) === text;
    } catch (e) { return false; }
  }

  function load() {
    try {
      const text = root.localStorage.getItem(KEY);
      if (!text) return null;
      const state = JSON.parse(text);
      return state && state.version === 1 ? state : null;
    } catch (e) { return null; }
  }

  function clear() {
    try { root.localStorage.removeItem(KEY); } catch (e) { /* nothing to clear */ }
  }

  // Download the full record as a file, so it does not live on one phone only.
  function exportFile(state) {
    const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'samooh-vaani-' + state.meetingId + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  root.SVStore = { available, save, load, clear, exportFile };
})(window);
