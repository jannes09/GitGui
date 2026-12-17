'use strict';
// Looking for a newer build of the app in a local folder (the one electron-builder writes the installer to),
// and checking that installer before it is run. Nothing here touches the network.
//
// The folder is expected to hold what `npm run dist:installer` produces: `latest.yml` (written by electron-builder)
// and the `GitGui-Setup-<version>.exe` it names. A newer build is one whose version number is higher than the
// running app's, so bump "version" in package.json before building a release.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { samePath } = require('./trust.cjs');

const VERSION_RE = /^\d+\.\d+\.\d+$/;
const INSTALLER_RE = /^GitGui-Setup-(\d+\.\d+\.\d+)\.exe$/;
const SHA512_RE = /^[A-Za-z0-9+/]{86}==$/;
const READ_TIMEOUT_MS = 5000;

function currentVersion() {
  return require('../package.json').version;
}

/** Written into the app by `npm run dist` / `dist:installer` (scripts/build-info.cjs); missing when running from source. */
function buildInfo() {
  try {
    return require('./build-info.json') || {};
  } catch {
    return {};
  }
}

/** Where to look when the user has not chosen a folder: the release folder this build was made in. */
function defaultFolder() {
  if (process.env.GITGUI_UPDATE_DIR) return process.env.GITGUI_UPDATE_DIR;
  const baked = buildInfo().releaseDir;
  if (typeof baked === 'string' && baked) return baked;
  const checkout = path.join(__dirname, '..', 'release'); // running from a source checkout
  return fs.existsSync(checkout) ? checkout : null;
}

function chooseFolder(folder) {
  return typeof folder === 'string' && folder.trim() ? folder.trim() : defaultFolder();
}

/** Positive when a is newer than b, negative when older, 0 when the same. Both are "major.minor.patch". */
function compareVersions(a, b) {
  const x = String(a).split('.').map(Number);
  const y = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const d = (x[i] || 0) - (y[i] || 0);
    if (d !== 0) return d;
  }
  return 0;
}

/** The top-level `key: value` lines of latest.yml (all this needs from it); quotes around a value are dropped. */
function parseLatest(text) {
  const top = {};
  for (const line of String(text).split(/\r?\n/)) {
    const m = /^([A-Za-z0-9]+):[ \t]*(.*?)\s*$/.exec(line);
    if (m) top[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2');
  }
  return top;
}

function withTimeout(promise, ms) {
  let timer;
  const limit = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('The update folder did not answer in time.')), ms);
  });
  return Promise.race([promise, limit]).finally(() => clearTimeout(timer));
}

/** Reads and checks latest.yml and the installer it names. Throws a message fit for the user. */
async function readInfo(folder) {
  if (!path.isAbsolute(folder)) throw new Error('The update folder must be a full path such as C:\\Builds\\release.');
  const ymlPath = path.join(folder, 'latest.yml');
  let text;
  try {
    text = await fs.promises.readFile(ymlPath, 'utf8');
  } catch (e) {
    // a missing folder or drive, a folder without the file, or something else (permissions, a share that is down)
    const folderThere = await fs.promises.stat(folder).then((s) => s.isDirectory(), () => false);
    if (!folderThere) throw new Error(`The folder ${folder} does not exist or cannot be reached.`);
    if (e.code === 'ENOENT') throw new Error(`There is no latest.yml in ${folder}. Build the installer first (npm run dist:installer).`);
    throw new Error(`Cannot read ${ymlPath}: ${e.message}`);
  }
  const y = parseLatest(text);
  if (!VERSION_RE.test(y.version || '')) throw new Error('latest.yml does not contain a valid version.');
  const named = INSTALLER_RE.exec(y.path || '');
  if (!named || named[1] !== y.version) throw new Error('latest.yml does not point to a GitGui-Setup-<version>.exe installer.');
  if (!SHA512_RE.test(y.sha512 || '')) throw new Error('latest.yml does not contain a valid checksum.');
  const installer = path.join(folder, y.path);
  let stat;
  try {
    stat = await fs.promises.stat(installer);
  } catch {
    throw new Error(`latest.yml lists ${y.path}, but it is not in ${folder}.`);
  }
  if (!stat.isFile()) throw new Error(`${y.path} in ${folder} is not a file.`);
  const released = new Date(y.releaseDate || '');
  return {
    version: y.version,
    installer,
    sha512: y.sha512,
    size: stat.size,
    releaseDate: Number.isNaN(released.getTime()) ? null : released.toISOString(),
  };
}

/** Is there a newer version in the folder? Problems come back in `error` rather than being thrown. */
async function check({ folder } = {}) {
  const current = currentVersion();
  const where = chooseFolder(folder);
  const result = { current, folder: where, latest: null, available: false, size: null, releaseDate: null, error: null };
  if (!where) return { ...result, error: 'No update folder is set.' };
  try {
    const info = await withTimeout(readInfo(where), READ_TIMEOUT_MS);
    return { ...result, latest: info.version, available: compareVersions(info.version, current) > 0, size: info.size, releaseDate: info.releaseDate };
  } catch (e) {
    return { ...result, error: e.message };
  }
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha512');
    fs.createReadStream(file)
      .on('error', reject)
      .on('data', (chunk) => hash.update(chunk))
      .on('end', () => resolve(hash.digest('base64')));
  });
}

/**
 * Everything to confirm before the installer is run: it is still newer than this app, it is the version the user was
 * told about, and its checksum matches latest.yml (so a half-written or damaged file is never started).
 */
async function verify({ folder, version } = {}) {
  const where = chooseFolder(folder);
  if (!where) throw new Error('No update folder is set.');
  const info = await withTimeout(readInfo(where), READ_TIMEOUT_MS);
  if (compareVersions(info.version, currentVersion()) <= 0) throw new Error('There is no newer version in the update folder.');
  if (version && version !== info.version) throw new Error(`The folder now holds version ${info.version}, not ${version}. Check again.`);
  const sum = await hashFile(info.installer);
  if (sum !== info.sha512) {
    throw new Error(`${path.basename(info.installer)} does not match the checksum in latest.yml. It may still be being built, or it is damaged.`);
  }
  return { version: info.version, installer: info.installer };
}

/**
 * The question asked before an installer is run, in a dialog of the main process that the page cannot answer by
 * itself. It names the exact file, and warns (with Cancel as the default) when it is not in the usual update folder,
 * since the page chooses the folder and the checksum only proves the file matches the latest.yml beside it.
 */
function installPrompt({ version, installer, usualFolder }) {
  const usual = !!usualFolder && samePath(path.dirname(installer), usualFolder);
  return {
    type: usual ? 'question' : 'warning',
    title: 'Install update',
    message: `Install GitGui ${version}?`,
    detail: [
      `This runs ${installer}`,
      usual
        ? null
        : `It is not in the usual update folder${usualFolder ? ` (${usualFolder})` : ''}. Install only if you put it there yourself.`,
      'GitGui closes so the installer can replace it.',
    ]
      .filter(Boolean)
      .join('\n\n'),
    buttons: ['Install', 'Cancel'],
    defaultId: usual ? 0 : 1,
    cancelId: 1,
    noLink: true,
  };
}

/**
 * What the installer is started with when the app updates itself. `--updated` is how electron-builder's installer
 * knows it is replacing an installed copy rather than being run by hand: it keeps the shortcuts (so a taskbar pin
 * survives; without it the old version's uninstaller unpins GitGui, because the installation folder can be changed),
 * skips the folder page and installs over the same folder. electron-updater starts it the same way.
 */
const INSTALLER_ARGS = ['--updated'];

/**
 * Watches the update folder while the app runs, so a new build is noticed seconds after `npm run dist:installer`
 * finishes rather than only at the next start. `onChange` is called once things go quiet after latest.yml or an
 * installer in the folder is written (electron-builder writes latest.yml last, so the check then sees the new build).
 * `set(folder)` points it at a folder ('' for the default one) and is cheap to repeat: a folder that is missing, or
 * that went away and stopped the watch, is tried again on the next call. `stop()` ends it until the next `set`.
 */
function createUpdateWatcher(onChange, { debounceMs = 1500 } = {}) {
  let watcher = null;
  let watched = null;
  let timer = null;
  const stop = () => {
    clearTimeout(timer);
    timer = null;
    if (watcher) watcher.close();
    watcher = null;
    watched = null;
  };
  return {
    set(folder) {
      const where = chooseFolder(folder);
      if (watcher && where && samePath(where, watched)) return true;
      stop();
      if (!where) return false;
      try {
        const w = fs.watch(where, { persistent: false }, (_type, name) => {
          if (name && !/^latest\.yml$/i.test(name) && !INSTALLER_RE.test(name)) return; // blockmaps, unpacked builds
          clearTimeout(timer);
          timer = setTimeout(onChange, debounceMs);
        });
        w.on('error', () => {
          if (watcher === w) stop(); // folder deleted or replaced: the next set() watches it again
        });
        watcher = w;
        watched = where;
        return true;
      } catch {
        return false; // no such folder (yet)
      }
    },
    stop,
  };
}

module.exports = { check, verify, compareVersions, parseLatest, defaultFolder, installPrompt, createUpdateWatcher, INSTALLER_ARGS };
