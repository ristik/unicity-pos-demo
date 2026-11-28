import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { text } from 'node:stream/consumers';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';

const exec = promisify(execFile);
const runner = fileURLToPath(new URL('./browser-smoke.mjs', import.meta.url));
const chainId = 731131;
const genesisHash = `0x${'a'.repeat(64)}`;
const otherHash = `0x${'b'.repeat(64)}`;

test('browser smoke refuses unpinned fixtures and mislabeled engines before funding', async (t) => {
  async function rejectRun(t, failure, { withFixture = true, releaseChainId = chainId, wrongDigest = false,
    rpcChainId = chainId, rpcGenesis = genesisHash, requestedBrowsers = [] } = {}) {
    const dir = await mkdtemp(join(tmpdir(), 'demo-smoke-test-'));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const release = JSON.stringify({ package: { chainId: releaseChainId, genesisHash } });
    const requests = [];
    const server = createServer(async (req, res) => {
      requests.push(req.url);
      if (req.url === '/release/nb2-release.json') return res.end(release);
      if (req.url !== '/rpc') return res.writeHead(404).end();
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      const { id, method, params } = JSON.parse(Buffer.concat(chunks));
      if (method === 'eth_getBlockByNumber') assert.deepEqual(params, ['0x0', false]);
      const result = method === 'eth_chainId' ? `0x${rpcChainId.toString(16)}` : { hash: rpcGenesis };
      res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    t.after(() => new Promise((resolve) => server.close(resolve)));

    const pins = join(dir, 'pins.json');
    const releaseSha256 = wrongDigest ? '0'.repeat(64) : createHash('sha256').update(release).digest('hex');
    await writeFile(pins, JSON.stringify({ chainId, genesisHash, releaseSha256 }));
    const fund = join(dir, 'fund');
    await writeFile(fund, '#!/bin/sh\ntouch "$SMOKE_TEST_FUNDED"\n', { mode: 0o700 });
    const output = join(dir, 'evidence');
    const funded = join(dir, 'funded');
    const module = join(dir, 'playwright.mjs');
    await writeFile(module, `
      function launch(name) {
        return {
          browserType: () => ({ name: () => name }),
          newPage: async () => ({ evaluate: async () => 'Mozilla/5.0 Firefox/159.0', close: async () => {} }),
          newContext: async () => { throw new Error('opened a wallet before validating both browsers'); },
          close: async () => {},
        };
      }
      export const firefox = { launch: async () => launch('firefox') };
      export const chromium = { launch: async () => launch('chromium') };
    `);

    const env = { ...process.env, SMOKE_FIXTURE: withFixture ? pins : '', FUND_WALLET: fund,
      SMOKE_TEST_FUNDED: funded, PLAYWRIGHT_MODULE: pathToFileURL(module).href, PLAYWRIGHT_WS: '' };
    await assert.rejects(exec(process.execPath, [runner, `http://127.0.0.1:${server.address().port}/demo/`, output, ...requestedBrowsers],
      { env, timeout: 10_000 }), { code: 1, stderr: failure });
    await assert.rejects(access(output), { code: 'ENOENT' });
    await assert.rejects(access(funded), { code: 'ENOENT' });
    assert(!requests.includes('/demo/'));
  }

  await t.test('requires independent fixture pins', (t) => rejectRun(t, /SMOKE_FIXTURE=<pins.json>/, { withFixture: false }));
  await t.test('rejects a different release digest', (t) => rejectRun(t, /served release digest differs/, { wrongDigest: true }));
  await t.test('rejects a release for a different chain', (t) => rejectRun(t, /release chain ID differs/, { releaseChainId: 1 }));
  await t.test('rejects a different RPC chain ID', (t) => rejectRun(t, /RPC chain ID differs/, { rpcChainId: 1 }));
  await t.test('rejects a different RPC genesis on the same chain ID', (t) => rejectRun(t, /RPC genesis differs/, { rpcGenesis: otherHash }));
  await t.test('detects Firefox mislabeled as Chromium after Firefox passed', (t) => rejectRun(t, /did not start the requested chromium engine/,
    { requestedBrowsers: ['firefox', 'chromium'] }));
});

test('browser smoke refuses Deposit if the RPC genesis changes after funding', async (t) => {
  const dir = await mkdtemp(join(tmpdir(), 'demo-smoke-test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const release = JSON.stringify({ package: { chainId, genesisHash } });
  const releaseSha256 = createHash('sha256').update(release).digest('hex');
  const address = `0x${'1'.repeat(40)}`;
  const tx = `0x${'2'.repeat(64)}`;
  const browserReadsAfterReceipt = [];
  let receiptSent = false;
  const server = createServer(async (req, res) => {
    if (req.url === '/release/nb2-release.json') return res.end(release);
    if (req.url !== '/rpc') return res.writeHead(404).end();
    const { id, method, params } = JSON.parse(await text(req));
    if (receiptSent && req.headers['x-test-browser'] === '1') browserReadsAfterReceipt.push({ method, params });
    let result;
    switch (method) {
      case 'eth_chainId': result = `0x${chainId.toString(16)}`; break;
      case 'eth_getBlockByNumber': result = { hash: receiptSent ? otherHash : genesisHash }; break;
      case 'eth_getTransactionReceipt':
        assert.deepEqual(params, [tx]);
        result = { status: '0x1', transactionHash: tx, to: address };
        receiptSent = true;
        break;
      default: return res.writeHead(400).end();
    }
    res.end(JSON.stringify({ jsonrpc: '2.0', id, result }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));

  const pins = join(dir, 'pins.json');
  const fund = join(dir, 'fund');
  const module = join(dir, 'playwright.mjs');
  const output = join(dir, 'evidence');
  await writeFile(pins, JSON.stringify({ chainId, genesisHash, releaseSha256 }));
  await writeFile(fund, `#!/bin/sh\nprintf '%s\\n' '${tx}'\n`, { mode: 0o700 });
  await writeFile(module, `
    import { runInNewContext } from 'node:vm';
    const locator = {
      filter: () => locator, locator: () => locator, first: () => locator,
      getAttribute: async () => ${JSON.stringify(address)},
      inputValue: async () => '{"feeBudget":"1","archives":[]}',
    };
    const noop = async () => {};
    const page = {
      on: noop, setDefaultTimeout: noop, goto: noop, waitForFunction: noop, screenshot: noop,
      getByRole: () => locator,
      locator: (selector) => {
        if (selector.startsWith('[data-step=')) throw new Error('wallet step accessed after the genesis change');
        return locator;
      },
      waitForResponse: async (matcher) => typeof matcher === 'string' ? {
        ok: () => true, status: () => 200, body: async () => Buffer.from(${JSON.stringify(release)}),
      } : {},
      evaluate: (fn, arg) => runInNewContext('(' + fn + ')(arg)', {
        arg, AbortSignal,
        fetch: (url, options) => fetch(url, { ...options, headers: { ...options.headers, 'x-test-browser': '1' } }),
      }),
    };
    export const firefox = { launch: async () => ({
      browserType: () => ({ name: () => 'firefox' }), version: () => '159.0', close: noop,
      newPage: async () => ({ evaluate: async () => 'Mozilla/5.0 Firefox/159.0', close: noop }),
      newContext: async () => ({ route: noop, addInitScript: noop, newPage: async () => page, close: noop }),
    }) };
  `);

  const env = { ...process.env, SMOKE_FIXTURE: pins, FUND_WALLET: fund,
    PLAYWRIGHT_MODULE: pathToFileURL(module).href, PLAYWRIGHT_WS: '' };
  await assert.rejects(exec(process.execPath, [runner, `http://127.0.0.1:${server.address().port}/demo/`, output, 'firefox'],
    { env, timeout: 10_000 }), { code: 1, stderr: /RPC genesis differs from SMOKE_FIXTURE/ });
  const result = JSON.parse(await readFile(join(output, 'firefox', 'result.json'), 'utf8'));
  assert.equal(result.stages.fund.detail, tx);
  assert.deepEqual(browserReadsAfterReceipt, [
    { method: 'eth_chainId', params: [] },
    { method: 'eth_getBlockByNumber', params: ['0x0', false] },
  ]);
});
