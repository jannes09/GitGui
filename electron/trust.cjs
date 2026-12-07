'use strict';
// Which pages may use the app's bridge (git, folders, installing updates) and which the window may navigate to.
// Only the app's own page: the dev server while developing, or the one dist/index.html it was built with. Any other
// local file is refused, so an HTML or SVG file dropped on the window (or a link to one) never gets the bridge.

const path = require('node:path');
const { fileURLToPath } = require('node:url');

/** The same file or folder, ignoring case on Windows and a trailing slash. */
function samePath(a, b) {
  const x = path.resolve(a);
  const y = path.resolve(b);
  return process.platform === 'win32' ? x.toLowerCase() === y.toLowerCase() : x === y;
}

/** `isTrusted(url)` for a window that loads `devUrl` (when set) or else the file `appPage`. */
function makeIsTrusted({ devUrl, appPage }) {
  let devOrigin = null;
  try {
    devOrigin = devUrl ? new URL(devUrl).origin : null;
  } catch {
    devOrigin = null;
  }
  return function isTrusted(url) {
    let u;
    try {
      u = new URL(String(url));
    } catch {
      return false;
    }
    if (devOrigin) return u.origin === devOrigin;
    if (u.protocol !== 'file:' || u.host) return false; // no file://server/share
    try {
      return samePath(fileURLToPath(u), appPage); // the search and #hash are not part of the path
    } catch {
      return false;
    }
  };
}

module.exports = { makeIsTrusted, samePath };
