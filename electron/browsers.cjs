'use strict';
// The web browsers installed on this computer, as Windows lists them for its default-apps settings
// (Clients\StartMenuInternet), and opening a link in one of them. Each saved GitHub account can name one, so the pages
// GitGui opens for a repository (pull requests, Create PR) open in the browser where that account is signed in.

const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

// per user first, so a browser installed only for this user wins over the same one for everyone
const KEYS = [
  'HKCU\\SOFTWARE\\Clients\\StartMenuInternet',
  'HKLM\\SOFTWARE\\Clients\\StartMenuInternet',
  'HKLM\\SOFTWARE\\WOW6432Node\\Clients\\StartMenuInternet',
];
/** A browser's id: its key name there ("Google Chrome", "Microsoft Edge", "FIREFOX.EXE", "Firefox-308046B0AF4A39CB"). */
const BROWSER_ID_RE = /^[\w .()+-]{1,100}$/;
// Internet Explorer is still listed, but on current Windows it only hands the page to Edge
const SKIP = new Set(['iexplore.exe']);
const CACHE_MS = 60000;

/** The program a key's "shell\open\command" runs: the quoted path, or everything up to ".exe". */
function exeOf(command) {
  if (!command) return null;
  const expanded = command.replace(/%([^%]+)%/g, (all, name) => process.env[name] ?? all);
  const m = /^\s*"([^"]+\.exe)"/i.exec(expanded) || /^\s*([^"]+?\.exe)(?=\s|$)/i.exec(expanded);
  return m ? m[1] : null;
}

/**
 * Reads the output of `reg query <...>\StartMenuInternet /s`: each browser's key holds its display name as the key's
 * default value, and its "shell\open\command" key the program. The default value is shown as "(Default)", or its
 * translation, so any name in brackets counts. Returns { id, name, exe } for every browser with a program.
 */
function parseStartMenuInternet(text) {
  const found = new Map();
  let key = null;
  for (const line of String(text).split(/\r?\n/)) {
    if (/^HKEY_/.test(line)) {
      key = line.trim();
      continue;
    }
    const value = /^\s+\([^)]*\)\s+REG_(?:EXPAND_)?SZ\s+(.*)$/.exec(line);
    const k = key && /\\StartMenuInternet\\([^\\]+)(\\shell\\open\\command)?$/i.exec(key);
    if (!value || !k) continue;
    const entry = found.get(k[1]) ?? { name: '', command: '' };
    if (k[2]) entry.command = value[1].trim();
    else entry.name = value[1].trim();
    found.set(k[1], entry);
  }
  const out = [];
  for (const [id, { name, command }] of found) {
    const exe = exeOf(command);
    if (!exe || !BROWSER_ID_RE.test(id) || SKIP.has(path.basename(exe).toLowerCase())) continue;
    out.push({ id, name: name || id, exe });
  }
  return out;
}

function regQuery(key) {
  return new Promise((resolve) => {
    let out = '';
    const child = spawn('reg', ['query', key, '/s'], { windowsHide: true });
    const timer = setTimeout(() => child.kill(), 5000);
    child.stdout.on('data', (d) => (out += d));
    child.on('error', () => {
      clearTimeout(timer);
      resolve('');
    });
    child.on('close', () => {
      clearTimeout(timer);
      resolve(out); // a key that does not exist gives nothing on stdout
    });
  });
}

let cache = null;

/** The installed browsers, by name, each once. Empty on systems other than Windows. */
async function listBrowsers() {
  if (process.platform !== 'win32') return [];
  if (cache && Date.now() - cache.at < CACHE_MS) return cache.list;
  const texts = await Promise.all(KEYS.map(regQuery));
  const list = [];
  const seen = new Set();
  for (const b of texts.flatMap(parseStartMenuInternet)) {
    const exe = b.exe.toLowerCase();
    if (seen.has(b.id) || seen.has(exe) || !path.isAbsolute(b.exe) || !fs.existsSync(b.exe)) continue;
    seen.add(b.id);
    seen.add(exe);
    list.push(b);
  }
  list.sort((a, b) => a.name.localeCompare(b.name));
  cache = { at: Date.now(), list };
  return list;
}

/** Only web pages: http or https, as the normalised address. null for anything else. */
function webLink(url) {
  try {
    const u = new URL(String(url));
    return u.protocol === 'https:' || u.protocol === 'http:' ? u.href : null;
  } catch {
    return null;
  }
}

/**
 * Opens `url` in the installed browser `id`, on its own so it outlives the app. Resolves to false when that browser is
 * not installed (any more) or did not start, so the caller can use the default browser instead. The program comes from
 * the list above, never from the page, and the address is checked to be a web page.
 */
async function openInBrowser(id, url) {
  const link = webLink(url);
  if (!link || typeof id !== 'string') return false;
  const browser = (await listBrowsers()).find((b) => b.id === id);
  if (!browser) return false;
  return new Promise((resolve) => {
    const child = spawn(browser.exe, [link], { detached: true, stdio: 'ignore' });
    child.once('spawn', () => {
      child.unref();
      resolve(true);
    });
    child.once('error', () => resolve(false));
  });
}

module.exports = { listBrowsers, openInBrowser, parseStartMenuInternet, webLink, BROWSER_ID_RE };
