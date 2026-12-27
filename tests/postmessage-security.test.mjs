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
let postmessageSecMod;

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
    'src/common/util.ts',
    'src/common/lang.ts',
    'src/common/postmessage-security.ts',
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

  tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mai-tools-pm-tests-'));
  compileModules(tmpOutDir);

  const require = createRequire(import.meta.url);
  utilMod = require(path.join(tmpOutDir, 'common', 'util.js'));
  langMod = require(path.join(tmpOutDir, 'common', 'lang.js'));
  postmessageSecMod = require(path.join(tmpOutDir, 'common', 'postmessage-security.js'));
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
      postmessageSecMod.getTrustedMaimaiNetOrigin('https://maimaidx.jp/maimai-mobile/home/'),
      'https://maimaidx.jp',
    );
    assert.equal(
      postmessageSecMod.getTrustedMaimaiNetOrigin('https://maimaidx-eng.com/maimai-mobile/friend/'),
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
      assert.equal(postmessageSecMod.getTrustedMaimaiNetOrigin(badReferrer), null);
    }
  });

  it('postMessageToMaimaiOpener targets trusted origin or falls back to MAIMAI_NET_ORIGINS only', () => {
    const sent = [];
    const opener = {
      postMessage(data, origin) {
        sent.push({data, origin});
      },
    };

    postmessageSecMod.postMessageToMaimaiOpener(opener, 'https://evil.example', {action: 'ready'});
    assert.deepEqual(
      sent.map((m) => m.origin),
      ['https://maimaidx.jp', 'https://maimaidx-eng.com'],
    );
    assert.equal(sent.some((m) => m.origin === '*' || m.origin === 'https://evil.example'), false);

    sent.length = 0;
    postmessageSecMod.postMessageToMaimaiOpener(opener, 'https://maimaidx-eng.com', {
      action: 'ready',
    });
    assert.deepEqual(sent, [{data: {action: 'ready'}, origin: 'https://maimaidx-eng.com'}]);
  });

  it('isMessageFromMaimaiOpener requires matching opener, maimai origin, and object with string action', () => {
    const opener = {postMessage() {}};
    const otherWindow = {postMessage() {}};

    assert.equal(
      postmessageSecMod.isMessageFromMaimaiOpener(
        {
          origin: 'https://maimaidx.jp',
          source: opener,
          data: {action: 'setPlayerScore', payload: []},
        },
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
      assert.equal(postmessageSecMod.isMessageFromMaimaiOpener(badEvt, opener), false);
    }
  });

  it('isAllowedIncomingMessage enforces origin allowlist, non-self window source, and valid action object', () => {
    const currentWin = {postMessage() {}};
    const childWin = {postMessage() {}};

    assert.equal(
      postmessageSecMod.isAllowedIncomingMessage(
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
      assert.equal(postmessageSecMod.isAllowedIncomingMessage(badEvt, currentWin), false);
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

describe('postMessage payload sanitization', () => {
  it('sanitizeChartRecords, sanitizeFullChartRecords, and sanitizeBasicSongProps validate payloads', () => {
    assert.equal(postmessageSecMod.sanitizeChartRecords({not: 'array'}), null);
    assert.equal(postmessageSecMod.sanitizeFullChartRecords('bad'), null);
    assert.equal(postmessageSecMod.sanitizeBasicSongProps(42), null);

    const validChart = {
      songName: 'Test Song',
      genre: 'maimai',
      difficulty: 3,
      level: 13.5,
      chartType: 1,
      achievement: 100.5,
      fcap: 'AP',
    };
    const charts = postmessageSecMod.sanitizeChartRecords([
      validChart,
      {songName: 123, achievement: 100, difficulty: 3, chartType: 1},
      {songName: 'Bad Achv', achievement: 105, difficulty: 3, chartType: 1},
      {songName: 'Bad Diff', achievement: 100, difficulty: 99, chartType: 1},
    ]);
    assert.equal(charts.length, 1);
    assert.equal(charts[0].songName, 'Test Song');

    const fullCharts = postmessageSecMod.sanitizeFullChartRecords([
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

    const songs = postmessageSecMod.sanitizeBasicSongProps([
      {name: 'Link', dx: 0, genre: 'niconico'},
      {name: 'InvalidChartType', dx: 9},
    ]);
    assert.equal(songs.length, 1);
    assert.equal(songs[0].name, 'Link');
  });
});

describe('Production bundle origin invariants', () => {
  it('production bundle (when present) embeds official origin and excludes untrusted/dev origins', () => {
    const bundlePath = path.join(repoRoot, 'build', 'scripts', 'all-in-one.js');
    if (!fs.existsSync(bundlePath)) {
      return;
    }
    const bundle = fs.readFileSync(bundlePath, 'utf8');
    assert.equal(bundle.includes('https://myjian.github.io'), true);
    for (const forbidden of ['cdpn.io', 'localhost:8080']) {
      assert.equal(
        bundle.includes(forbidden),
        false,
        `Bundle still contains forbidden string: ${forbidden}`,
      );
    }
  });
});
