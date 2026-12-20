import assert from 'node:assert/strict';
import fs from 'node:fs';
import {createRequire} from 'node:module';
import os from 'node:os';
import path from 'node:path';
import {after, before, describe, it} from 'node:test';
import {fileURLToPath} from 'node:url';
import ts from 'typescript';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, '..');

let tmpOutDir;
let utilMod;
let langMod;
let scriptHostMod;
let securityMod;
let netHelpersMod;
let fetchFriendScoreMod;
let cacheMod;
let songNameHelperMod;

function createMockStorage() {
  const store = new Map();
  return {
    getItem(key) {
      return store.has(key) ? store.get(key) : null;
    },
    setItem(key, value) {
      store.set(String(key), String(value));
    },
    removeItem(key) {
      store.delete(String(key));
    },
    clear() {
      store.clear();
    },
  };
}

function compileCommonModules(outDir) {
  const tsconfigPath = path.join(repoRoot, 'tsconfig.json');
  const configFile = ts.readConfigFile(tsconfigPath, ts.sys.readFile);
  if (configFile.error) {
    throw new Error(
      ts.formatDiagnosticsWithColorAndContext([configFile.error], ts.createCompilerHost({})),
    );
  }

  const parsedConfig = ts.parseJsonConfigFileContent(configFile.config, ts.sys, repoRoot, {
    outDir,
    rootDir: path.join(repoRoot, 'src'),
    incremental: false,
    noEmit: false,
    sourceMap: false,
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2016,
  });

  const rootNames = [
    'src/common/util.ts',
    'src/common/lang.ts',
    'src/common/script-host.ts',
    'src/common/security.ts',
    'src/common/net-helpers.ts',
    'src/common/fetch-friend-score.ts',
    'src/common/cache.ts',
    'src/common/song-name-helper.ts',
  ].map((relPath) => path.join(repoRoot, relPath));

  const program = ts.createProgram(rootNames, parsedConfig.options);
  const emitResult = program.emit();
  const diagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);
  if (diagnostics.length > 0) {
    const host = ts.createCompilerHost(parsedConfig.options);
    throw new Error(ts.formatDiagnosticsWithColorAndContext(diagnostics, host));
  }
}

before(() => {
  const mockStorage = createMockStorage();
  globalThis.window = {
    location: {
      origin: 'https://myjian.github.io',
      protocol: 'https:',
      pathname: '/mai-tools/',
      search: '',
    },
    localStorage: mockStorage,
    opener: null,
  };
  globalThis.location = globalThis.window.location;
  globalThis.document = {
    querySelectorAll: () => [],
  };
  Object.defineProperty(globalThis, 'navigator', {
    value: {language: 'en-US'},
    configurable: true,
  });

  tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mai-tools-sec-tests-'));
  compileCommonModules(tmpOutDir);

  const require = createRequire(import.meta.url);
  utilMod = require(path.join(tmpOutDir, 'common', 'util.js'));
  langMod = require(path.join(tmpOutDir, 'common', 'lang.js'));
  scriptHostMod = require(path.join(tmpOutDir, 'common', 'script-host.js'));
  securityMod = require(path.join(tmpOutDir, 'common', 'security.js'));
  netHelpersMod = require(path.join(tmpOutDir, 'common', 'net-helpers.js'));
  fetchFriendScoreMod = require(path.join(tmpOutDir, 'common', 'fetch-friend-score.js'));
  cacheMod = require(path.join(tmpOutDir, 'common', 'cache.js'));
  songNameHelperMod = require(path.join(tmpOutDir, 'common', 'song-name-helper.js'));
});

after(() => {
  if (tmpOutDir && fs.existsSync(tmpOutDir)) {
    fs.rmSync(tmpOutDir, {recursive: true, force: true});
  }
});

describe('Origin allowlist and postMessage helpers', () => {
  it('ALLOWED_ORIGINS only contains https://myjian.github.io and isAllowedOrigin rejects untrusted origins', () => {
    assert.deepEqual([...utilMod.ALLOWED_ORIGINS], ['https://myjian.github.io']);
    assert.equal(utilMod.isAllowedOrigin('https://myjian.github.io'), true);

    for (const badOrigin of [
      'https://cdpn.io',
      'http://localhost:8080',
      'https://myjian.github.io.evil.com',
      'http://myjian.github.io',
      'https://evil.example',
      '',
      '*',
    ]) {
      assert.equal(utilMod.isAllowedOrigin(badOrigin), false, `Expected ${badOrigin} to be rejected`);
    }

    const origNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      assert.equal(utilMod.isAllowedOrigin('http://localhost:8080'), true);
      assert.equal(utilMod.isAllowedOrigin('https://cdpn.io'), false);
    } finally {
      if (origNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = origNodeEnv;
      }
    }
  });

  it('getPostMessageFunc refuses wildcard, empty origins, and invalid target windows', () => {
    const sent = [];
    const targetWindow = {
      postMessage(data, origin) {
        sent.push({data, origin});
      },
    };

    utilMod.getPostMessageFunc(targetWindow, '*')('ready', 'en-US');
    utilMod.getPostMessageFunc(targetWindow, '')('ready', 'en-US');
    utilMod.getPostMessageFunc(null, 'https://myjian.github.io')('ready', 'en-US');
    utilMod.getPostMessageFunc({}, 'https://myjian.github.io')('ready', 'en-US');
    assert.equal(sent.length, 0);

    utilMod.getPostMessageFunc(targetWindow, 'https://myjian.github.io')('gameVersion', 26);
    assert.deepEqual(sent, [
      {
        data: {action: 'gameVersion', payload: 26},
        origin: 'https://myjian.github.io',
      },
    ]);
  });

  it('getTrustedMaimaiNetOrigin only accepts exact HTTPS maimai NET origins', () => {
    assert.equal(
      securityMod.getTrustedMaimaiNetOrigin('https://maimaidx.jp/maimai-mobile/home/'),
      'https://maimaidx.jp',
    );
    assert.equal(
      securityMod.getTrustedMaimaiNetOrigin('https://maimaidx-eng.com/maimai-mobile/friend/'),
      'https://maimaidx-eng.com',
    );

    for (const badReferrer of [
      'https://evil.example/maimai-mobile/',
      'http://maimaidx.jp/maimai-mobile/',
      'not-a-valid-url',
      '',
      null,
      undefined,
    ]) {
      assert.equal(securityMod.getTrustedMaimaiNetOrigin(badReferrer), null);
    }
  });

  it('postMessageToMaimaiOpener targets trusted origin or falls back to MAIMAI_NET_ORIGINS only', () => {
    const sent = [];
    const opener = {
      postMessage(data, origin) {
        sent.push({data, origin});
      },
    };

    securityMod.postMessageToMaimaiOpener(opener, 'https://evil.example', {action: 'ready'});
    assert.deepEqual(
      sent.map((m) => m.origin),
      ['https://maimaidx.jp', 'https://maimaidx-eng.com'],
    );
    assert.equal(sent.some((m) => m.origin === '*' || m.origin === 'https://evil.example'), false);

    sent.length = 0;
    securityMod.postMessageToMaimaiOpener(opener, 'https://maimaidx-eng.com', {action: 'ready'});
    assert.deepEqual(sent, [{data: {action: 'ready'}, origin: 'https://maimaidx-eng.com'}]);
  });

  it('isMessageFromMaimaiOpener requires matching opener, maimai origin, and object with string action', () => {
    const opener = {postMessage() {}};
    const otherWindow = {postMessage() {}};

    assert.equal(
      securityMod.isMessageFromMaimaiOpener(
        {origin: 'https://maimaidx.jp', source: opener, data: {action: 'setPlayerScore', payload: []}},
        opener,
      ),
      true,
    );

    for (const badEvt of [
      {origin: 'https://maimaidx.jp', source: opener, data: null},
      {origin: 'https://maimaidx.jp', source: opener, data: 'ready'},
      {origin: 'https://maimaidx.jp', source: opener, data: ['ready']},
      {origin: 'https://maimaidx.jp', source: opener, data: {action: 123}},
      {origin: 'https://maimaidx.jp', source: otherWindow, data: {action: 'ready'}},
      {origin: 'https://myjian.github.io', source: opener, data: {action: 'ready'}},
    ]) {
      assert.equal(securityMod.isMessageFromMaimaiOpener(badEvt, opener), false);
    }
  });

  it('isAllowedIncomingMessage enforces origin allowlist, non-self window source, and valid action object', () => {
    const currentWin = {postMessage() {}};
    const childWin = {postMessage() {}};

    assert.equal(
      securityMod.isAllowedIncomingMessage(
        {origin: 'https://myjian.github.io', source: childWin, data: {action: 'ready'}},
        currentWin,
      ),
      true,
    );

    for (const badEvt of [
      {origin: 'https://cdpn.io', source: childWin, data: {action: 'ready'}},
      {origin: 'http://localhost:8080', source: childWin, data: {action: 'ready'}},
      {origin: 'https://evil.example', source: childWin, data: {action: 'ready'}},
      {origin: 'https://myjian.github.io', source: currentWin, data: {action: 'ready'}},
      {origin: 'https://myjian.github.io', source: childWin, data: null},
      {origin: 'https://myjian.github.io', source: childWin, data: 'ready'},
    ]) {
      assert.equal(securityMod.isAllowedIncomingMessage(badEvt, currentWin), false);
    }
  });
});

describe('Language validation', () => {
  it('isSupportedLanguage accepts known languages and rejects untrusted strings', () => {
    assert.equal(langMod.isSupportedLanguage('en-US'), true);
    assert.equal(langMod.isSupportedLanguage('zh-TW'), true);
    assert.equal(langMod.isSupportedLanguage('ko-KR'), true);

    for (const badLang of ['__proto__', 'toString', 'fr-FR', null, 123]) {
      assert.equal(langMod.isSupportedLanguage(badLang), false);
    }
  });

  it('saveLanguage ignores unsupported language values', () => {
    globalThis.window.localStorage.clear();
    langMod.saveLanguage('fr-FR');
    assert.equal(globalThis.window.localStorage.getItem('MaiToolsLang'), null);

    langMod.saveLanguage('zh-TW');
    assert.equal(globalThis.window.localStorage.getItem('MaiToolsLang'), 'zh-TW');
  });
});

describe('DOM, image, CSS, and filename sanitization', () => {
  it('sanitizeImageDataUrl accepts base64 raster data URLs and rejects SVG/HTML/JS/external URLs', () => {
    assert.equal(
      securityMod.sanitizeImageDataUrl('data:image/png;base64,iVBORw0KGgo='),
      'data:image/png;base64,iVBORw0KGgo=',
    );
    assert.equal(
      securityMod.sanitizeImageDataUrl('data:image/jpeg;base64,/9j/4AAQ'),
      'data:image/jpeg;base64,/9j/4AAQ',
    );
    assert.equal(
      securityMod.sanitizeImageDataUrl('data:image/gif;base64,R0lGODlh'),
      'data:image/gif;base64,R0lGODlh',
    );
    assert.equal(
      securityMod.sanitizeImageDataUrl('data:image/webp;base64,UklGRg=='),
      'data:image/webp;base64,UklGRg==',
    );

    for (const badUrl of [
      'data:image/svg+xml;base64,PHN2Zy8+',
      'data:text/html;base64,PHNjcmlwdD4=',
      'javascript:alert(1)',
      'https://evil.example/a.png',
      'data:image/png;base64,AAAA")};background:url(https://evil.example/',
    ]) {
      assert.equal(securityMod.sanitizeImageDataUrl(badUrl), null);
    }
  });

  it('createSafeImageObjectUrl allows raster Blobs, retypes empty MIME to image/png, and rejects SVG/HTML/non-Blobs', () => {
    const pngBlob = new Blob([new Uint8Array([137, 80, 78, 71])], {type: 'image/png'});
    const pngUrl = securityMod.createSafeImageObjectUrl(pngBlob);
    assert.equal(typeof pngUrl, 'string');
    assert.equal(pngUrl.startsWith('blob:'), true);
    URL.revokeObjectURL(pngUrl);

    const origCreateObjectURL = URL.createObjectURL;
    let capturedBlob = null;
    URL.createObjectURL = (blob) => {
      capturedBlob = blob;
      return origCreateObjectURL(blob);
    };
    try {
      const emptyMimeBlob = new Blob(['rawbytes'], {type: ''});
      const retypedUrl = securityMod.createSafeImageObjectUrl(emptyMimeBlob);
      assert.equal(typeof retypedUrl, 'string');
      assert.equal(capturedBlob.type, 'image/png');
      URL.revokeObjectURL(retypedUrl);
    } finally {
      URL.createObjectURL = origCreateObjectURL;
    }

    assert.equal(securityMod.createSafeImageObjectUrl('not-a-blob'), null);
    assert.equal(
      securityMod.createSafeImageObjectUrl(new Blob(['<svg></svg>'], {type: 'image/svg+xml'})),
      null,
    );
    assert.equal(
      securityMod.createSafeImageObjectUrl(new Blob(['<script></script>'], {type: 'text/html'})),
      null,
    );
  });

  it('sanitizeCssImageUrl allows https URLs, escapes CSS delimiters, and rejects dangerous schemes', () => {
    assert.equal(
      securityMod.sanitizeCssImageUrl('https://maimaidx.jp/img.png'),
      'https://maimaidx.jp/img.png',
    );
    assert.equal(
      securityMod.sanitizeCssImageUrl('https://maimaidx.jp/img"test(1).png'),
      'https://maimaidx.jp/img%22test%281%29.png',
    );

    for (const badUrl of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://maimaidx.jp/a.png\nbackground:red',
      'https://maimaidx.jp/a.png\r',
    ]) {
      assert.equal(securityMod.sanitizeCssImageUrl(badUrl), null);
    }
  });

  it('sanitizeFilename strips invalid path characters and traversal sequences', () => {
    assert.equal(
      securityMod.sanitizeFilename('..\\../evil<song>:name?"*|'),
      '-.-evil-song--name----',
    );
    assert.equal(securityMod.sanitizeFilename('...'), 'photo');
    assert.equal(securityMod.sanitizeFilename(''), 'photo');
  });
});

describe('Bookmarklet and script host hardening', () => {
  it('sanitizeBookmarkletScriptUrl and buildBookmarkletHref enforce allowlist and safe single-quoted URL quoting', () => {
    const trustedScript = securityMod.sanitizeBookmarkletScriptUrl(
      'https://myjian.github.io/mai-tools/',
      '/scripts/all-in-one.js',
    );
    assert.equal(trustedScript, 'https://myjian.github.io/mai-tools/scripts/all-in-one.js');

    const fallbackScript = securityMod.sanitizeBookmarkletScriptUrl(
      'https://evil.example/payload";alert(1);//',
      '/scripts/all-in-one.js',
    );
    assert.equal(fallbackScript, 'https://myjian.github.io/mai-tools/scripts/all-in-one.js');

    assert.throws(() => securityMod.sanitizeBookmarkletScriptUrl('https://myjian.github.io/mai-tools', '//evil.example/x.js'));
    assert.throws(() => securityMod.sanitizeBookmarkletScriptUrl('https://myjian.github.io/mai-tools', '/scripts/../x.js'));

    const href = securityMod.buildBookmarkletHref(trustedScript);
    assert.equal(href.startsWith('javascript:'), true);
    assert.equal(href.includes('"'), false, 'Expected single-quoted bookmarklet without double quotes');
    assert.equal(href.includes("['https://maimaidx.jp','https://maimaidx-eng.com']"), true);
    assert.equal(href.includes('https://myjian.github.io/mai-tools/scripts/all-in-one.js?t='), true);

    const escaped = securityMod.buildBookmarkletHref(`https://myjian.github.io/a'b"c<d>e\\f\n`);
    assert.equal(escaped.includes('"'), false);
    assert.equal(escaped.includes("\\'"), true);
    assert.equal(escaped.includes('\\x22'), true);
    assert.equal(escaped.includes('\\x3C'), true);
    assert.equal(escaped.includes('\\x3E'), true);
    assert.equal(escaped.includes('\\\\'), true);
    assert.equal(escaped.includes('\\n'), true);
  });

  it('getScriptHost ignores untrusted or extension script sources and accepts allowlisted scripts', () => {
    const origDocument = globalThis.document;
    try {
      globalThis.document = {
        querySelectorAll: () => [
          {src: 'https://evil.example/scripts/all-in-one.js'},
          {src: 'chrome-extension://abc/all-in-one.js'},
        ],
      };
      assert.equal(
        scriptHostMod.getScriptHost('all-in-one'),
        'https://myjian.github.io/mai-tools',
      );

      globalThis.document = {
        querySelectorAll: () => [
          {src: 'https://myjian.github.io/mai-tools/scripts/all-in-one.js?t=123'},
        ],
      };
      assert.equal(
        scriptHostMod.getScriptHost('all-in-one'),
        'https://myjian.github.io/mai-tools',
      );
    } finally {
      globalThis.document = origDocument;
    }
  });

  it('getMaiToolsBaseUrl falls back on file:, null, or maimai NET origins', () => {
    const origLocation = globalThis.window.location;
    try {
      globalThis.window.location = {origin: 'null', protocol: 'file:', pathname: '/index.html'};
      assert.equal(scriptHostMod.getMaiToolsBaseUrl(), 'https://myjian.github.io/mai-tools');

      globalThis.window.location = {
        origin: 'https://maimaidx.jp',
        protocol: 'https:',
        pathname: '/maimai-mobile/',
      };
      assert.equal(scriptHostMod.getMaiToolsBaseUrl(), 'https://myjian.github.io/mai-tools');

      globalThis.window.location = {
        origin: 'https://myjian.github.io',
        protocol: 'https:',
        pathname: '/mai-tools/rating-calculator/',
      };
      assert.equal(scriptHostMod.getMaiToolsBaseUrl(), 'https://myjian.github.io/mai-tools');
    } finally {
      globalThis.window.location = origLocation;
    }
  });
});

describe('Network, cache, prototype safety, and payload sanitization', () => {
  it('fetchPage rejects non-relative or protocol-relative URLs', async () => {
    await assert.rejects(
      () => netHelpersMod.fetchPage('https://evil.example/maimai-mobile/'),
      /relative same-origin paths/,
    );
    await assert.rejects(
      () => netHelpersMod.fetchPage('//evil.example/maimai-mobile/'),
      /relative same-origin paths/,
    );
  });

  it('fetchFriendScores URL-encodes friendIdx', async () => {
    const origFetch = globalThis.fetch;
    const origDOMParser = globalThis.DOMParser;
    const fetchedUrls = [];
    globalThis.fetch = async (url) => {
      fetchedUrls.push(url);
      return {text: async () => '<html></html>'};
    };
    globalThis.DOMParser = class {
      parseFromString() {
        return {querySelectorAll: () => []};
      }
    };
    try {
      await fetchFriendScoreMod.fetchFriendScores('abc&scoreType=1#x', 3, {});
      assert.equal(fetchedUrls.length, 1);
      assert.equal(
        fetchedUrls[0].endsWith('&idx=abc%26scoreType%3D1%23x'),
        true,
        `Unexpected fetched URL: ${fetchedUrls[0]}`,
      );
    } finally {
      globalThis.fetch = origFetch;
      globalThis.DOMParser = origDOMParser;
    }
  });

  it('cached recovers from malformed JSON and removes corrupt entry', async () => {
    globalThis.window.localStorage.clear();
    globalThis.window.localStorage.setItem('brokenKey', '{not-valid-json');
    let missCalls = 0;
    const result = await cacheMod.cached(
      'brokenKey',
      10000,
      async () => 'expired',
      async () => {
        missCalls += 1;
        return 'fresh';
      },
    );
    assert.equal(result, 'fresh');
    assert.equal(missCalls, 1);
    const stored = JSON.parse(globalThis.window.localStorage.getItem('brokenKey'));
    assert.equal(stored.value, 'fresh');
  });

  it('getCachedSongGenre is immune to Object.prototype key collisions', () => {
    assert.equal(songNameHelperMod.getCachedSongGenre('toString'), undefined);
    assert.equal(songNameHelperMod.getCachedSongGenre('constructor'), undefined);
    assert.equal(songNameHelperMod.getCachedSongGenre('__proto__'), undefined);
  });

  it('sanitizeChartRecords, sanitizeFullChartRecords, and sanitizeBasicSongProps validate payloads', () => {
    assert.equal(securityMod.sanitizeChartRecords({not: 'array'}), null);
    assert.equal(securityMod.sanitizeFullChartRecords('bad'), null);
    assert.equal(securityMod.sanitizeBasicSongProps(42), null);

    const validChart = {
      songName: 'Test Song',
      genre: 'maimai',
      difficulty: 3,
      level: 13.5,
      chartType: 1,
      achievement: 100.5,
      fcap: 'AP',
    };
    const charts = securityMod.sanitizeChartRecords([
      validChart,
      {songName: 123, achievement: 100, difficulty: 3, chartType: 1},
      {songName: 'Bad Achv', achievement: 105, difficulty: 3, chartType: 1},
      {songName: 'Bad Diff', achievement: 100, difficulty: 99, chartType: 1},
    ]);
    assert.equal(charts.length, 1);
    assert.equal(charts[0].songName, 'Test Song');

    const fullCharts = securityMod.sanitizeFullChartRecords([
      {
        ...validChart,
        version: 26,
        sync: 'FSD+',
        dxscore: {max: 1000, player: 950, ratio: 0.95, star: 4},
      },
      null,
    ]);
    assert.equal(fullCharts.length, 1);
    assert.equal(fullCharts[0].sync, 'FSD+');
    assert.deepEqual(fullCharts[0].dxscore, {max: 1000, player: 950, ratio: 0.95, star: 4});

    const songs = securityMod.sanitizeBasicSongProps([
      {name: 'Link', dx: 0, genre: 'niconico'},
      {name: 'InvalidChartType', dx: 9},
    ]);
    assert.equal(songs.length, 1);
    assert.equal(songs[0].name, 'Link');
  });
});

describe('Static source and bundle security invariants', () => {
  it('public/chart-info/index.html does not embed inline javascript: bookmarklet href', () => {
    const html = fs.readFileSync(path.join(repoRoot, 'public', 'chart-info', 'index.html'), 'utf8');
    assert.equal(html.includes('href="javascript:'), false);
  });

  it('src/scripts/*.ts does not use innerHTML', () => {
    const scriptsDir = path.join(repoRoot, 'src', 'scripts');
    for (const file of fs.readdirSync(scriptsDir)) {
      if (file.endsWith('.ts')) {
        const content = fs.readFileSync(path.join(scriptsDir, file), 'utf8');
        assert.equal(content.includes('.innerHTML'), false, `${file} still uses .innerHTML`);
      }
    }
  });

  it('production bundle (when present) embeds official origin and excludes untrusted/dev origins', () => {
    const bundlePath = path.join(repoRoot, 'build', 'scripts', 'all-in-one.js');
    if (!fs.existsSync(bundlePath)) {
      return;
    }
    const bundle = fs.readFileSync(bundlePath, 'utf8');
    assert.equal(bundle.includes('https://myjian.github.io/mai-tools'), true);
    for (const forbidden of ['cdpn.io', 'localhost:8080']) {
      assert.equal(bundle.includes(forbidden), false, `Bundle still contains forbidden string: ${forbidden}`);
    }
  });
});
