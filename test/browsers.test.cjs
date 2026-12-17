// Run with: npm test
// Finding the installed browsers and opening a link in one (electron/browsers.cjs).
const test = require('node:test');
const assert = require('node:assert/strict');
const { parseStartMenuInternet, webLink, listBrowsers, openInBrowser, BROWSER_ID_RE } = require('../electron/browsers.cjs');

// what `reg query HKLM\SOFTWARE\Clients\StartMenuInternet /s` prints (shortened)
const REG = [
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet',
  '    (Default)    REG_SZ    IEXPLORE.EXE',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome',
  '    (Default)    REG_SZ    Google Chrome',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\Capabilities',
  '    ApplicationName    REG_SZ    Google Chrome',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\DefaultIcon',
  '    (Default)    REG_SZ    C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe,0',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Google Chrome\\shell\\open\\command',
  '    (Default)    REG_SZ    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe"',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\IEXPLORE.EXE',
  '    (Default)    REG_SZ    Internet Explorer',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\IEXPLORE.EXE\\shell\\open\\command',
  '    (Default)    REG_SZ    C:\\Program Files\\Internet Explorer\\iexplore.exe',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Microsoft Edge',
  '    (Default)    REG_SZ    Microsoft Edge',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Microsoft Edge\\shell\\open\\command',
  '    (Default)    REG_SZ    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe"',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Firefox-308046B0AF4A39CB',
  '    (Standaard)    REG_SZ    Firefox',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\Firefox-308046B0AF4A39CB\\shell\\open\\command',
  '    (Standaard)    REG_EXPAND_SZ    %GITGUI_TEST_PF%\\Mozilla Firefox\\firefox.exe -osint -url "%1"',
  '',
  'HKEY_LOCAL_MACHINE\\SOFTWARE\\Clients\\StartMenuInternet\\NoCommand',
  '    (Default)    REG_SZ    A browser without a program',
  '',
].join('\r\n');

test('reads each browser: its name and the program that opens links', () => {
  process.env.GITGUI_TEST_PF = 'C:\\Program Files';
  try {
    const list = parseStartMenuInternet(REG);
    assert.deepEqual(list, [
      { id: 'Google Chrome', name: 'Google Chrome', exe: 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe' },
      { id: 'Microsoft Edge', name: 'Microsoft Edge', exe: 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe' },
      // a translated "(Default)", an unquoted path with arguments, and an environment variable in it
      { id: 'Firefox-308046B0AF4A39CB', name: 'Firefox', exe: 'C:\\Program Files\\Mozilla Firefox\\firefox.exe' },
    ]);
  } finally {
    delete process.env.GITGUI_TEST_PF;
  }
});

test('Internet Explorer and keys without a program are left out, and nothing at all gives nothing', () => {
  const ids = parseStartMenuInternet(REG).map((b) => b.id);
  assert.ok(!ids.includes('IEXPLORE.EXE'));
  assert.ok(!ids.includes('NoCommand'));
  assert.deepEqual(parseStartMenuInternet(''), []);
});

test('only http and https addresses are opened', () => {
  assert.equal(webLink('https://github.com/a/b/pull/1'), 'https://github.com/a/b/pull/1');
  assert.equal(webLink('http://example.com'), 'http://example.com/');
  for (const bad of ['file:///C:/Windows/notepad.exe', 'javascript:alert(1)', 'C:\\x.exe', '--flag', '', null]) {
    assert.equal(webLink(bad), null, String(bad));
  }
});

test('a browser id is a registry key name, never a path or a command line', () => {
  for (const ok of ['Google Chrome', 'Microsoft Edge', 'FIREFOX.EXE', 'Firefox-308046B0AF4A39CB', 'Brave (beta)']) assert.ok(BROWSER_ID_RE.test(ok), ok);
  for (const bad of ['C:\\x.exe', '"a"', 'a;b', 'a&b', '', 'x'.repeat(101)]) assert.ok(!BROWSER_ID_RE.test(bad), bad);
});

test('opening in a browser that is not installed reports false, so the default browser is used', async () => {
  assert.equal(await openInBrowser('No Such Browser 123', 'https://github.com/'), false);
  assert.equal(await openInBrowser('Google Chrome', 'file:///C:/Windows/notepad.exe'), false, 'not a web page: never started');
});

test('on Windows the installed browsers are found, each with a program that exists', { skip: process.platform !== 'win32' }, async () => {
  const list = await listBrowsers();
  assert.ok(Array.isArray(list));
  const fs = require('node:fs');
  for (const b of list) {
    assert.ok(BROWSER_ID_RE.test(b.id), b.id);
    assert.ok(fs.existsSync(b.exe), b.exe);
  }
  assert.equal(new Set(list.map((b) => b.id)).size, list.length, 'each browser once');
});
