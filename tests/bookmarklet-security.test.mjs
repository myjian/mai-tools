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
let scriptHostMod;
let bookmarkletSecMod;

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
    'src/common/script-host.ts',
    'src/common/bookmarklet-security.ts',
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
  globalThis.window = {
    location: {
      origin: 'https://myjian.github.io',
      protocol: 'https:',
      pathname: '/mai-tools/',
      search: '',
    },
  };
  globalThis.location = globalThis.window.location;
  globalThis.document = {
    querySelectorAll: () => [],
  };

  tmpOutDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mai-tools-bm-tests-'));
  compileModules(tmpOutDir);

  const require = createRequire(import.meta.url);
  scriptHostMod = require(path.join(tmpOutDir, 'common', 'script-host.js'));
  bookmarkletSecMod = require(path.join(tmpOutDir, 'common', 'bookmarklet-security.js'));
});

after(() => {
  if (tmpOutDir && fs.existsSync(tmpOutDir)) {
    fs.rmSync(tmpOutDir, {recursive: true, force: true});
  }
});

describe('Bookmarklet and script host hardening', () => {
  it('isAllowedScriptOrigin allows official origin and dev-gates localhost:8080', () => {
    assert.equal(scriptHostMod.isAllowedScriptOrigin('https://myjian.github.io'), true);

    for (const badOrigin of [
      'https://cdpn.io',
      'http://localhost:8080',
      'https://myjian.github.io.evil.com',
      'http://myjian.github.io',
      'https://evil.example',
      '',
      '*',
    ]) {
      assert.equal(
        scriptHostMod.isAllowedScriptOrigin(badOrigin),
        false,
        `Expected ${badOrigin} to be rejected`,
      );
    }

    const origNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = 'development';
    try {
      assert.equal(scriptHostMod.isAllowedScriptOrigin('http://localhost:8080'), true);
      assert.equal(scriptHostMod.isAllowedScriptOrigin('https://cdpn.io'), false);
    } finally {
      if (origNodeEnv === undefined) {
        delete process.env.NODE_ENV;
      } else {
        process.env.NODE_ENV = origNodeEnv;
      }
    }
  });

  it('sanitizeBookmarkletScriptUrl and buildBookmarkletHref enforce allowlist and safe single-quoted URL quoting', () => {
    const trustedScript = bookmarkletSecMod.sanitizeBookmarkletScriptUrl(
      'https://myjian.github.io/mai-tools/',
      '/scripts/all-in-one.js',
    );
    assert.equal(trustedScript, 'https://myjian.github.io/mai-tools/scripts/all-in-one.js');

    const fallbackScript = bookmarkletSecMod.sanitizeBookmarkletScriptUrl(
      'https://evil.example/payload";alert(1);//',
      '/scripts/all-in-one.js',
    );
    assert.equal(fallbackScript, 'https://myjian.github.io/mai-tools/scripts/all-in-one.js');

    assert.throws(() =>
      bookmarkletSecMod.sanitizeBookmarkletScriptUrl(
        'https://myjian.github.io/mai-tools',
        '//evil.example/x.js',
      ),
    );
    assert.throws(() =>
      bookmarkletSecMod.sanitizeBookmarkletScriptUrl(
        'https://myjian.github.io/mai-tools',
        '/scripts/../x.js',
      ),
    );

    const href = bookmarkletSecMod.buildBookmarkletHref(trustedScript);
    assert.equal(href.startsWith('javascript:'), true);
    assert.equal(
      href.includes('"'),
      false,
      'Expected single-quoted bookmarklet without double quotes',
    );
    assert.equal(href.includes("['https://maimaidx.jp','https://maimaidx-eng.com']"), true);
    assert.equal(href.includes('https://myjian.github.io/mai-tools/scripts/all-in-one.js?t='), true);

    const escaped = bookmarkletSecMod.buildBookmarkletHref(`https://myjian.github.io/a'b"c<d>e\\f\n`);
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

describe('Static bookmarklet invariants', () => {
  it('public/chart-info/index.html does not embed inline javascript: bookmarklet href', () => {
    const html = fs.readFileSync(path.join(repoRoot, 'public', 'chart-info', 'index.html'), 'utf8');
    assert.equal(html.includes('href="javascript:'), false);
  });
});
