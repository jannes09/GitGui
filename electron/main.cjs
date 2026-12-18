'use strict';
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require('electron');
const { spawn } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const handlers = require('./handlers.cjs');
const updates = require('./updates.cjs');
const browsers = require('./browsers.cjs');
const { createRepoWatcher } = require('./watcher.cjs');
const { splashHtml } = require('./splash-page.cjs');
const { makeIsTrusted, samePath } = require('./trust.cjs');

const DEV_URL = process.env.VITE_DEV_SERVER_URL || '';
const APP_PAGE = path.join(__dirname, '..', 'dist', 'index.html');

// only the app's own page, never another local file (see trust.cjs)
const isTrusted = makeIsTrusted({ devUrl: DEV_URL, appPage: APP_PAGE });

// The splash: a small frameless window with a commit graph that draws itself, shown at once while the real
// window loads in the background. It stays at least MIN_SPLASH_MS so the animation can finish, then fades out.
const MIN_SPLASH_MS = 1800;
const t0 = Date.now();
const log = (what) => {
  if (process.env.GITGUI_SPLASH_LOG) console.log(`SPLASH ${what} +${Date.now() - t0}ms`);
};

function createSplash() {
  const splash = new BrowserWindow({
    width: 460,
    height: 320,
    frame: false,
    transparent: true,
    resizable: false,
    maximizable: false,
    minimizable: false,
    fullscreenable: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    hasShadow: false,
    show: false,
    center: true,
    title: 'GitGui',
    icon: path.join(__dirname, '..', 'build', 'icon.png'),
    webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
  });
  splash.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  splash.webContents.on('will-navigate', (e) => e.preventDefault());
  splash.once('ready-to-show', () => {
    log('shown');
    splash.show();
  });
  // the page has no scripts, so the version is written into it here rather than looked up by the page
  const html = splashHtml(fs.readFileSync(path.join(__dirname, 'splash.html'), 'utf8'), app.getVersion());
  splash.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html));
  return splash;
}

function createWindow() {
  // no splash for the headless smoke check, which has no screen to show it on
  const splash = process.env.GITGUI_SMOKE ? null : createSplash();
  let splashShownAt = Date.now();
  splash?.once('show', () => (splashShownAt = Date.now()));
  const closeSplash = () => {
    if (!splash || splash.isDestroyed()) return;
    splash.webContents.executeJavaScript("document.body.classList.add('bye')").catch(() => {});
    setTimeout(() => {
      if (!splash.isDestroyed()) splash.close();
      log('closed');
    }, 220);
  };

  const win = new BrowserWindow({
    width: 1500,
    height: 900,
    minWidth: 960,
    minHeight: 560,
    show: false, // shown once maximised, so the window never flashes at its normal size first
    backgroundColor: '#16181d',
    title: 'GitGui',
    icon: path.join(__dirname, '..', 'build', 'icon.png'), // window / taskbar icon (the exe gets its own from build/icon.ico)
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#12141a', symbolColor: '#cfd3dc', height: 36 },
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  // The window is always shown maximised (the width and height above are only what "restore down" returns to).
  // Not maximised here: on Windows maximize() also shows a hidden window, which put the empty app on screen
  // before the splash, so the splash appeared on top of an app that had already opened.
  let revealing = false;
  let revealed;
  const whenRevealed = new Promise((resolve) => (revealed = resolve));
  const reveal = () => {
    if (revealing) return;
    revealing = true;
    // keep the splash up long enough for its animation, however quickly the window got ready
    const wait = splash ? Math.max(0, MIN_SPLASH_MS - (Date.now() - splashShownAt)) : 0;
    setTimeout(() => {
      if (!win.isDestroyed()) {
        win.maximize(); // shows the window as well
        if (!win.isVisible()) win.show();
      }
      log('main shown');
      revealed();
      closeSplash();
      if (process.env.GITGUI_SPLASH_LOG) setTimeout(() => app.quit(), 700); // for the automated check of this sequence
    }, wait);
  };
  win.on('show', () => log('main window visible'));
  splash?.on('show', () => log('splash visible'));
  win.once('ready-to-show', reveal);
  setTimeout(reveal, 5000); // never leave the window hidden if the page is slow to paint
  win.on('closed', () => {
    if (splash && !splash.isDestroyed()) splash.close();
  });

  // Tell the page when one of its open repositories changes on disk, so it refreshes even while unfocused.
  // The page says which repositories are open (watch:set) whenever its tabs change.
  const contentsId = win.webContents.id;
  const watcher = createRepoWatcher(
    (root) => {
      if (!win.isDestroyed()) win.webContents.send('repo:changed', root);
    },
    {
      // what git ignores, so build output is not mistaken for a change (and a tracked folder called bin is not missed)
      loadIgnored: async (root) => {
        const r = await handlers.call('ignoredPaths', { repo: root });
        return r.ok ? r.data : null;
      },
    },
  );
  watchers.set(contentsId, watcher);
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) watcher.set([]); // a reload: the page asks again once loaded
  });
  win.on('closed', () => {
    watcher.close();
    watchers.delete(contentsId);
  });

  // Tell the page when the update folder changes, so a newer build is noticed while the app runs (update:watch).
  const updateWatcher = updates.createUpdateWatcher(() => {
    if (!win.isDestroyed()) win.webContents.send('update:changed');
  });
  updateWatchers.set(contentsId, updateWatcher);
  win.webContents.on('did-start-navigation', (details) => {
    if (details.isMainFrame && !details.isSameDocument) updateWatcher.stop(); // a reload: the page asks again
  });
  win.on('closed', () => {
    updateWatcher.stop();
    updateWatchers.delete(contentsId);
  });

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  // The page never navigates itself, so anything that tries (a dropped file, a link) is stopped, in any frame.
  win.webContents.on('will-frame-navigate', (e) => {
    if (!isTrusted(e.url)) e.preventDefault();
  });
  win.webContents.on('will-redirect', (e) => {
    if (!isTrusted(e.url)) e.preventDefault();
  });
  win.webContents.on('before-input-event', (_e, input) => {
    if (input.type === 'keyDown' && input.key === 'F12') win.webContents.toggleDevTools();
  });

  if (process.env.GITGUI_SMOKE) {
    // `npm run smoke`: prove the window loads and the preload bridge exists, then quit.
    win.webContents.on('did-finish-load', async () => {
      const bridge = await win.webContents.executeJavaScript('typeof window.gitApi?.call');
      const install = await win.webContents.executeJavaScript('typeof window.gitApi?.installUpdate');
      // the page is trusted by the main process, and a jump to another local file (as a dropped file would make) is stopped
      const trusted = await win.webContents.executeJavaScript('window.gitApi.watchRepos([])');
      const page = win.webContents.getURL();
      const other = JSON.stringify(require('node:url').pathToFileURL(path.join(__dirname, 'splash.html')).href);
      await win.webContents.executeJavaScript(`location.href = ${other}; 0`);
      await new Promise((r) => setTimeout(r, 400));
      const navBlocked = win.webContents.getURL() === page;
      await whenRevealed; // maximised when it is shown
      console.log(
        `SMOKE_RESULT bridge=${bridge} installUpdate=${install} trusted=${trusted} navBlocked=${navBlocked} maximized=${win.isMaximized()}`,
      );
      setTimeout(() => app.quit(), 500);
    });
    win.webContents.on('did-fail-load', (_e, code, desc) => {
      console.log(`SMOKE_RESULT load-failed ${code} ${desc}`);
      app.quit();
    });
  }

  if (DEV_URL) win.loadURL(DEV_URL);
  else win.loadFile(APP_PAGE);
}

const watchers = new Map(); // webContents id -> repository watcher of that window

ipcMain.handle('watch:set', (event, roots) => {
  if (!isTrusted(event.senderFrame ? event.senderFrame.url : '')) return false;
  const watcher = watchers.get(event.sender.id);
  if (!watcher) return false;
  watcher.set(Array.isArray(roots) ? roots.slice(0, 64) : []);
  return true;
});

const updateWatchers = new Map(); // webContents id -> update folder watcher of that window

// on: watch `folder` ('' for the default one); off: stop. Repeating it restarts a watch that died.
ipcMain.handle('update:watch', (event, on, folder) => {
  if (!isTrusted(event.senderFrame ? event.senderFrame.url : '')) return false;
  const w = updateWatchers.get(event.sender.id);
  if (!w) return false;
  if (!on) {
    w.stop();
    return true;
  }
  return w.set(typeof folder === 'string' ? folder : '');
});

ipcMain.handle('git:call', (event, method, args) => {
  if (!isTrusted(event.senderFrame ? event.senderFrame.url : '')) return { ok: false, error: 'Untrusted caller' };
  // methods that take a while (clone) report progress back to the window that asked
  const progress = (p) => {
    if (!event.sender.isDestroyed()) event.sender.send('git:progress', method, p);
  };
  return handlers.call(method, args, { progress });
});

// Opens a web page from the app (a pull request, Create PR) in the browser chosen for the repository's GitHub
// account, or Windows' default browser when none is chosen or it is not installed any more.
ipcMain.handle('link:open', async (event, url, username) => {
  if (!isTrusted(event.senderFrame ? event.senderFrame.url : '')) return false;
  const link = browsers.webLink(url);
  if (!link) return false;
  const id = handlers.accountBrowserId(username);
  if (id && (await browsers.openInBrowser(id, link))) return true;
  await shell.openExternal(link);
  return true;
});

ipcMain.handle('dialog:pickFolder', async (event, title) => {
  if (!isTrusted(event.senderFrame ? event.senderFrame.url : '')) return null;
  const win = BrowserWindow.fromWebContents(event.sender);
  const label = typeof title === 'string' && title.trim() ? title.trim().slice(0, 80) : 'Open repository';
  const res = await dialog.showOpenDialog(win, { properties: ['openDirectory'], title: label });
  return res.canceled ? null : res.filePaths[0];
});

/**
 * Starts the installer as an update (updates.INSTALLER_ARGS, so the taskbar pin and shortcuts are kept), on its own so
 * it outlives this app. Should Windows refuse to start it that way, it is opened as a double-click would, without the
 * arguments. Resolves to "" once it started, or else the reason.
 */
function startInstaller(file) {
  return new Promise((resolve) => {
    const child = spawn(file, updates.INSTALLER_ARGS, { detached: true, stdio: 'ignore' });
    child.once('spawn', () => {
      child.unref();
      resolve('');
    });
    child.once('error', () => resolve(shell.openPath(file)));
  });
}

// Install a newer build found in the update folder: confirm it is intact, ask the user (in a dialog of this process,
// naming the file), start its installer and close this window so the installer can replace the files. The portable
// exe and a source checkout have nothing to replace in place, so for them the installer is only shown in its folder.
ipcMain.handle('update:install', async (event, folder, version) => {
  if (!isTrusted(event.senderFrame ? event.senderFrame.url : '')) return { ok: false, error: 'Untrusted caller' };
  try {
    const found = await updates.verify({ folder, version });
    if (!app.isPackaged || process.env.PORTABLE_EXECUTABLE_FILE) {
      shell.showItemInFolder(found.installer);
      return { ok: true, data: { launched: false, installer: found.installer } };
    }
    const win = BrowserWindow.fromWebContents(event.sender);
    const prompt = updates.installPrompt({ ...found, usualFolder: updates.defaultFolder() });
    const { response } = win ? await dialog.showMessageBox(win, prompt) : await dialog.showMessageBox(prompt);
    if (response !== 0) return { ok: true, data: { launched: false, cancelled: true } };
    const failed = await startInstaller(found.installer);
    if (failed) return { ok: false, error: `The installer did not start: ${failed}` };
    setTimeout(() => app.quit(), 400);
    return { ok: true, data: { launched: true, installer: found.installer } };
  } catch (e) {
    return { ok: false, error: e && e.message ? e.message : String(e) };
  }
});

app.whenReady().then(() => {
  Menu.setApplicationMenu(null);
  createWindow();
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on('before-quit', () => {
  for (const w of watchers.values()) w.close();
  watchers.clear();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
