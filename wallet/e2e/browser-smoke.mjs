// Uses a real execution/aggregator generation, the built demo, and Playwright 1.65.1.
// See wallet/README.md for the private-generation setup and funding hook.
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';

const [url, output, ...selection] = process.argv.slice(2);
const fund = process.env.FUND_WALLET;
const fixturePath = process.env.SMOKE_FIXTURE;
assert(url && output && fund && fixturePath, 'SMOKE_FIXTURE=<pins.json> FUND_WALLET=<executable> node e2e/browser-smoke.mjs <loopback /demo/ URL> <new evidence dir> [firefox|chromium ...]');

function loopbackUrl(value, protocols) {
  const target = new URL(value);
  assert(protocols.includes(target.protocol) && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname)
    && !target.username && !target.password, 'use a loopback URL without credentials');
  return target;
}

const base = loopbackUrl(url, ['http:', 'https:']);
assert(base.pathname === '/demo/', 'use the private loopback demo at /demo/');
const releaseUrl = new URL('/release/nb2-release.json', base).href;
const endpoint = process.env.PLAYWRIGHT_WS && loopbackUrl(process.env.PLAYWRIGHT_WS, ['ws:', 'wss:']).href;
const engineAgents = { firefox: /\bFirefox\/\d/, chromium: /\b(?:HeadlessChrome|Chrome)\/\d/ };
const names = selection.length ? selection : Object.keys(engineAgents);
assert(names.every((name) => Object.hasOwn(engineAgents, name)) && new Set(names).size === names.length, 'choose firefox, chromium or both once');

const hash = /^0x[0-9a-f]{64}$/i;
const { chainId, genesisHash, releaseSha256, rpcPath = '/rpc' } = JSON.parse(await readFile(fixturePath, 'utf8'));
assert(Number.isSafeInteger(chainId) && chainId > 0, 'SMOKE_FIXTURE chainId must be a positive safe integer');
assert(typeof genesisHash === 'string' && hash.test(genesisHash), 'SMOKE_FIXTURE genesisHash must be a 32-byte 0x-prefixed hex hash');
assert(typeof releaseSha256 === 'string' && /^[0-9a-f]{64}$/i.test(releaseSha256), 'SMOKE_FIXTURE releaseSha256 must be a SHA-256 hex digest');
assert(rpcPath === '/rpc' || rpcPath === `/rpc/${chainId}`, 'SMOKE_FIXTURE rpcPath must match its chain ID');
const rpcUrl = new URL(rpcPath, base).href;
const fixture = { chainId, genesisHash: genesisHash.toLowerCase(), releaseSha256: releaseSha256.toLowerCase() };

process.umask(0o077);

const runCommand = promisify(execFile);
const actionTimeout = 180_000;

async function checkedFetch(url, options) {
  const response = await fetch(url, { ...options, cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) });
  assert(response.ok, `${new URL(url).pathname}: HTTP ${response.status}`);
  return response;
}

async function rpc(method, params = [], page) {
  const request = {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
  };
  const reply = page ? await page.evaluate(async ({ url, request }) => {
    const response = await fetch(url, { ...request, mode: 'same-origin', cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`${new URL(url).pathname}: HTTP ${response.status}`);
    return response.json();
  }, { url: rpcUrl, request }) : await (await checkedFetch(rpcUrl, request)).json();
  assert(reply?.jsonrpc === '2.0' && reply.id === 1 && !reply.error && Object.hasOwn(reply, 'result'), `${method} failed on the fixture RPC`);
  return reply.result;
}

function checkRelease(bytes) {
  assert.equal(createHash('sha256').update(bytes).digest('hex'), fixture.releaseSha256, 'served release digest differs from SMOKE_FIXTURE');
  const release = JSON.parse(bytes);
  assert.equal(release?.package?.chainId, fixture.chainId, 'release chain ID differs from SMOKE_FIXTURE');
  if (rpcPath !== '/rpc') assert.equal(new URL(release?.package?.rpcUrl).pathname, rpcPath, 'release RPC path differs from SMOKE_FIXTURE');
  const genesis = release?.package?.genesisHash;
  assert(typeof genesis === 'string' && genesis.toLowerCase() === fixture.genesisHash, 'release genesis differs from SMOKE_FIXTURE');
  return release;
}

async function verifyRpcIdentity(page) {
  const chain = await rpc('eth_chainId', [], page);
  assert(typeof chain === 'string' && /^0x[0-9a-f]+$/i.test(chain) && BigInt(chain) === BigInt(fixture.chainId), 'RPC chain ID differs from SMOKE_FIXTURE');
  const genesis = await rpc('eth_getBlockByNumber', ['0x0', false], page);
  assert(typeof genesis?.hash === 'string' && genesis.hash.toLowerCase() === fixture.genesisHash, 'RPC genesis differs from SMOKE_FIXTURE');
}

async function verifyFixture() {
  checkRelease(Buffer.from(await (await checkedFetch(releaseUrl)).arrayBuffer()));
  await verifyRpcIdentity();
}

async function fundWallet(address) {
  await verifyFixture();
  // The hook must check the supplied pins at SMOKE_RPC_URL before signing or sending.
  let stdout;
  try {
    ({ stdout } = await runCommand(fund, [address], { timeout: 120_000, env: {
      ...process.env,
      SMOKE_RPC_URL: rpcUrl,
      SMOKE_CHAIN_ID: String(fixture.chainId),
      SMOKE_GENESIS_HASH: fixture.genesisHash,
      SMOKE_RELEASE_SHA256: fixture.releaseSha256,
    } }));
  } catch {
    throw new Error('FUND_WALLET failed or timed out');
  }
  const tx = stdout.trim().toLowerCase();
  assert(hash.test(tx), 'FUND_WALLET stdout must contain only the funding transaction hash');
  const receipt = await rpc('eth_getTransactionReceipt', [tx]);
  assert(receipt?.status === '0x1' && receipt.transactionHash?.toLowerCase() === tx
    && receipt.to?.toLowerCase() === address.toLowerCase(), 'funding receipt must show a successful transfer to the wallet on the fixture RPC');
  return tx;
}

async function smoke({ name, browser, userAgent }) {
  const dir = join(output, name);
  await mkdir(dir, { mode: 0o700 });
  const result = { browser: name, version: browser.version(), userAgent, fixture, stages: {}, backups: {}, outsideRequests: [], pageErrors: [] };
  const log = [];
  let context;
  let page;
  try {
    context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' });
    await context.route('**/*', (route) => {
      const target = new URL(route.request().url());
      if (target.origin === base.origin) return route.continue();
      result.outsideRequests.push(target.origin);
      return route.abort();
    });
    await context.addInitScript(() => {
      // Force Chromium onto the same fallback as Firefox. The Blob and download remain native.
      Object.defineProperty(window, 'showSaveFilePicker', { configurable: true, value: undefined });
      window.smokeDownloads = [];
      const create = URL.createObjectURL;
      const revoke = URL.revokeObjectURL;
      URL.createObjectURL = (blob) => {
        const url = create(blob);
        if (blob.type === 'application/json') window.smokeDownloads.push({ url, bytes: blob.size, created: Date.now() });
        return url;
      };
      URL.revokeObjectURL = (url) => {
        const tracked = window.smokeDownloads.find((entry) => entry.url === url);
        if (tracked) tracked.revoked = Date.now();
        return revoke(url);
      };
    });
    page = await context.newPage();
    page.setDefaultTimeout(30_000);
    page.on('console', (message) => log.push(`${new Date().toISOString()} ${message.type()} ${message.text()}`));
    page.on('pageerror', (error) => result.pageErrors.push(error.message));
    page.on('response', (response) => { if (response.status() >= 400) log.push(`${response.status()} ${new URL(response.url()).pathname}`); });

    const card = (title) => page.locator('section.card').filter({ has: page.getByRole('heading', { name: title, exact: true }) });
    const address = async () => {
      const value = await card('Identity · tab A').locator('.facts dd code[title^="0x"]').first().getAttribute('title');
      assert.match(value ?? '', /^0x[0-9a-f]{40}$/i);
      return value;
    };
    const connected = async () => {
      await page.waitForFunction(() => document.body.dataset.busy === '' && document.querySelector('#return-policy')?.value, null, { timeout: actionTimeout });
      const policy = JSON.parse(await page.locator('#return-policy').inputValue());
      assert(BigInt(policy.feeBudget) > 0n, 'the wallet must prefill a nonzero payer fee budget');
      assert.deepEqual(policy.archives, [], 'the wallet must run without an archive override');
      return policy;
    };
    const stage = async (label, action) => {
      const started = Date.now();
      const detail = await action();
      result.stages[label] = { ms: Date.now() - started, detail };
      console.log(name, label, `${result.stages[label].ms}ms`, detail ?? '');
    };
    const status = async (row, key) => {
      await row.locator('.msg').waitFor({ timeout: actionTimeout });
      const detail = await row.locator('.msg').innerText();
      assert.match(await row.getAttribute('class'), /^step ok\b/, `${key}: ${detail}`);
      return detail;
    };
    const row = (key) => page.locator(`[data-step="${key}"]`);
    const click = (key) => row(key).getByRole('button', { name: 'Run', exact: true }).click();
    const step = (key) => stage(key, async () => { await click(key); return status(row(key), key); });
    const shot = (label) => page.screenshot({ path: join(dir, `${label}.png`), fullPage: true });
    const save = async (download, filename) => {
      const file = join(dir, filename);
      await download.saveAs(file);
      const saved = Date.now();
      await chmod(file, 0o600);
      assert.equal(await download.failure(), null);
      const bytes = await readFile(file);
      const parsed = JSON.parse(bytes);
      assert.equal(parsed.version, 1);
      assert.match(parsed.pending?.returnId ?? '', /^0x[0-9a-f]{64}$/i);
      assert(parsed.pending.burnRequest && parsed.pending.certificationLocator, 'the downloaded backup must contain the exact signed burn and its locator');
      result.backups[filename] = { name: download.suggestedFilename(), bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex'), saved };
      return parsed;
    };
    const checkRevocation = async (index, filename) => {
      await page.waitForFunction((i) => window.smokeDownloads[i]?.revoked, index, { timeout: 20_000 });
      const { bytes, created, revoked } = await page.evaluate((i) => window.smokeDownloads[i], index);
      const saved = result.backups[filename];
      assert.equal(bytes, saved.bytes);
      assert(revoked - created >= 9_900, 'Blob URL was revoked before the ten-second grace period');
      assert(saved.saved <= revoked, 'backup must finish downloading before the Blob URL is revoked');
      Object.assign(saved, { downloadMs: saved.saved - created, revokeMs: revoked - created });
    };
    const wallet = new URL(base.href);
    wallet.searchParams.set('w', 'a');
    let testValueRelease = false;

    await stage('connect', async () => {
      const [release] = await Promise.all([
        page.waitForResponse(releaseUrl, { timeout: actionTimeout }),
        page.waitForResponse((response) => response.url() === rpcUrl && response.request().method() === 'POST' && response.ok(), { timeout: actionTimeout }),
        page.goto(wallet.href, { waitUntil: 'domcontentloaded' }),
      ]);
      assert(release.ok(), `wallet release returned HTTP ${release.status()}`);
      const manifest = checkRelease(await release.body());
      testValueRelease = manifest.status === 'testnet-provisional' && manifest.realValueAuthorized === false;
      result.prefilledPolicy = await connected();
      result.address = await address();
      return result.address;
    });
    await shot('01-connected');
    await stage('fund', () => fundWallet(result.address));
    await verifyRpcIdentity(page);
    await row('deposit').locator('input').fill('0.1');
    await step('deposit');
    await step('mint');
    await step('plan');
    await shot('02-minted');

    const burnFile = 'burn.private.json';
    let burnBackup;
    await stage('burn', async () => {
      if (testValueRelease) await row('burn').getByText('Test value only. Higher fees can delay payout. You may need to add test UCT or wait.', { exact: true }).waitFor();
      await verifyRpcIdentity(page);
      const download = page.waitForEvent('download', { timeout: 60_000 });
      const confirmation = page.waitForEvent('dialog', { timeout: 60_000 }).then(async (dialog) => {
        try {
          assert.equal(dialog.type(), 'confirm');
          assert.match(dialog.message(), /nb2-return\.private\.json was downloaded/);
          burnBackup = await save(await download, burnFile);
          await dialog.accept();
        } catch (error) {
          await dialog.dismiss().catch(() => {});
          throw error;
        }
      });
      await Promise.all([click('burn'), confirmation, download]);
      return status(row('burn'), 'burn');
    });
    await checkRevocation(0, burnFile);
    const exportFile = 'return-backup.private.json';
    await stage('returnBackup', async () => {
      const [download] = await Promise.all([
        page.waitForEvent('download', { timeout: 30_000 }),
        page.getByRole('button', { name: 'Download private return backup' }).click(),
      ]);
      const exported = await save(download, exportFile);
      assert.equal(exported.pending.returnId, burnBackup.pending.returnId);
      assert.deepEqual(exported.pending.burnRequest, burnBackup.pending.burnRequest);
      return exported.pending.returnId;
    });
    await checkRevocation(1, exportFile);
    await shot('03-backup');

    const chosen = card('Asset flow').locator('select option:checked').first();
    const burnedToken = await chosen.getAttribute('value');
    assert(burnedToken, 'the burned token must be selected');
    await stage('reloadResume', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await connected();
      assert.equal(await address(), result.address);
      assert.equal(await chosen.getAttribute('value'), burnedToken);
      assert.match(await chosen.innerText(), /0\.1 UCT · burned$/);
      return 'same wallet and burned return restored';
    });
    await verifyRpcIdentity(page);
    await stage('redeem', async () => {
      const redeem = row('redeem');
      const until = Date.now() + actionTimeout;
      while (Date.now() < until) {
        await redeem.getByRole('button', { name: 'Run', exact: true }).click({ timeout: Math.max(1, until - Date.now()) });
        const message = redeem.locator('.msg');
        await message.waitFor({ timeout: Math.max(1, until - Date.now()) });
        const detail = await message.innerText();
        if (await message.getAttribute('role') === 'status') {
          log.push(`redeem ${detail}`);
          await new Promise((resolve) => setTimeout(resolve, 1_000));
          continue;
        }
        assert.match(await redeem.getAttribute('class'), /^step ok\b/, `redeem: ${detail}`);
        if (detail.endsWith('Run to advance.') || detail.endsWith('Run to retry the packet.')) continue;
        assert.match(detail, /^paid 0\.1 UCT\b/);
        return detail;
      }
      throw new Error('Redeem did not reach certified Paid in time');
    });
    await shot('04-paid');
    await stage('reloadPaid', async () => {
      await page.reload({ waitUntil: 'domcontentloaded' });
      await connected();
      assert.match(await chosen.innerText(), /0\.1 UCT · redeemed$/);
      assert(await row('redeem').getByRole('button', { name: 'Run', exact: true }).isDisabled());
      return 'paid result restored with Redeem disabled';
    });
    assert.deepEqual(result.outsideRequests, []);
    assert.deepEqual(result.pageErrors, []);
    result.ok = true;
  } catch (error) {
    result.error = error.message;
    await page?.screenshot({ path: join(dir, 'failure.png'), timeout: 5_000 }).catch(() => {});
    throw error;
  } finally {
    await writeFile(join(dir, 'console.log'), log.join('\n') + '\n');
    await writeFile(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    await context?.close();
  }
}

await verifyFixture();
const playwright = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const engines = [];
try {
  // A launchServer connection can report the requested type even for a different engine.
  // Verify every selected engine in a blank page before opening any wallet.
  for (const name of names) {
    const type = playwright[name];
    const browser = await (endpoint ? type.connect(endpoint, { timeout: 20_000 }) : type.launch({ timeout: 20_000 }));
    const engine = { name, browser };
    engines.push(engine);
    const page = await browser.newPage();
    try {
      engine.userAgent = await page.evaluate(() => navigator.userAgent);
      assert(browser.browserType().name() === name && engineAgents[name].test(engine.userAgent), `Playwright did not start the requested ${name} engine`);
    } finally {
      await page.close();
    }
  }
  await mkdir(output, { mode: 0o700 });
  for (const engine of engines) {
    try { await smoke(engine); }
    catch (error) { console.error(engine.name, error); process.exitCode = 1; }
  }
} finally {
  await Promise.all(engines.map(({ browser }) => browser.close()));
}
