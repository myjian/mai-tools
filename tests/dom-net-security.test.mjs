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
let domNetSecMod;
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

function compileModules(outDir) {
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
    'src/common/dom-net-security.ts',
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

  tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mai-tools-domnet-tests-'));
  compileModules(tmpOutDir);

  const require = createRequire(import.meta.url);
  domNetSecMod = require(path.join(tmpOutDir, 'common', 'dom-net-security.js'));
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

describe('DOM, image, CSS, and filename sanitization', () => {
  it('sanitizeImageDataUrl accepts base64 raster data URLs and rejects SVG/HTML/JS/external URLs', () => {
    assert.equal(
      domNetSecMod.sanitizeImageDataUrl('data:image/png;base64,iVBORw0KGgo='),
      'data:image/png;base64,iVBORw0KGgo=',
    );
    assert.equal(
      domNetSecMod.sanitizeImageDataUrl('data:image/jpeg;base64,/9j/4AAQ'),
      'data:image/jpeg;base64,/9j/4AAQ',
    );
    assert.equal(
      domNetSecMod.sanitizeImageDataUrl('data:image/gif;base64,R0lGODlh'),
      'data:image/gif;base64,R0lGODlh',
    );
    assert.equal(
      domNetSecMod.sanitizeImageDataUrl('data:image/webp;base64,UklGRg=='),
      'data:image/webp;base64,UklGRg==',
    );

    for (const badUrl of [
      'data:image/svg+xml;base64,PHN2Zy8+',
      'data:text/html;base64,PHNjcmlwdD4=',
      'javascript:alert(1)',
      'https://evil.example/a.png',
      'data:image/png;base64,AAAA")};background:url(https://evil.example/',
    ]) {
      assert.equal(domNetSecMod.sanitizeImageDataUrl(badUrl), null);
    }
  });

  it('sanitizeCssImageUrl allows https URLs, escapes CSS delimiters, and rejects dangerous schemes', () => {
    assert.equal(
      domNetSecMod.sanitizeCssImageUrl('https://maimaidx.jp/img.png'),
      'https://maimaidx.jp/img.png',
    );
    assert.equal(
      domNetSecMod.sanitizeCssImageUrl('https://maimaidx.jp/img"test(1).png'),
      'https://maimaidx.jp/img%22test%281%29.png',
    );

    for (const badUrl of [
      'javascript:alert(1)',
      'data:text/html,<script>alert(1)</script>',
      'https://maimaidx.jp/a.png\nbackground:red',
      'https://maimaidx.jp/a.png\r',
    ]) {
      assert.equal(domNetSecMod.sanitizeCssImageUrl(badUrl), null);
    }
  });

  it('sanitizeFilename strips invalid path characters and traversal sequences', () => {
    assert.equal(
      domNetSecMod.sanitizeFilename('..\\../evil<song>:name?"*|'),
      '-.-evil-song--name----',
    );
    assert.equal(domNetSecMod.sanitizeFilename('...'), 'photo');
    assert.equal(domNetSecMod.sanitizeFilename(''), 'photo');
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

  it('sanitizeChartRecords validates imported chart records', () => {
    assert.equal(domNetSecMod.sanitizeChartRecords({not: 'array'}), null);

    const validChart = {
      songName: 'Test Song',
      genre: 'maimai',
      difficulty: 3,
      level: 13.5,
      chartType: 1,
      achievement: 100.5,
      fcap: 'AP',
    };
    const charts = domNetSecMod.sanitizeChartRecords([
      validChart,
      {songName: 123, achievement: 100, difficulty: 3, chartType: 1},
      {songName: 'Bad Achv', achievement: 105, difficulty: 3, chartType: 1},
      {songName: 'Bad Diff', achievement: 100, difficulty: 99, chartType: 1},
    ]);
    assert.equal(charts.length, 1);
    assert.equal(charts[0].songName, 'Test Song');
  });
});

describe('Static DOM sink invariants', () => {
  it('src/scripts/*.ts does not use innerHTML', () => {
    const scriptsDir = path.join(repoRoot, 'src', 'scripts');
    for (const file of fs.readdirSync(scriptsDir)) {
      if (file.endsWith('.ts')) {
        const content = fs.readFileSync(path.join(scriptsDir, file), 'utf8');
        assert.equal(content.includes('.innerHTML'), false, `${file} still uses .innerHTML`);
      }
    }
  });
});
