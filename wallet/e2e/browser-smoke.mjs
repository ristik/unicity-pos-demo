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
assert(url && output && fund, 'FUND_WALLET=<executable> node e2e/browser-smoke.mjs <loopback /demo/ URL> <new evidence dir> [firefox|chromium ...]');
const base = new URL(url);
assert(['127.0.0.1', 'localhost', '[::1]'].includes(base.hostname) && base.pathname === '/demo/', 'use the private loopback demo');
const { chromium, firefox } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright');
const browsers = { firefox, chromium };
const names = selection.length ? selection : Object.keys(browsers);
assert(names.every((name) => Object.hasOwn(browsers, name)), 'choose firefox, chromium or both');
process.umask(0o077);
await mkdir(output, { mode: 0o700 });

const runCommand = promisify(execFile);
const actionTimeout = 180_000;

async function smoke(name) {
  const dir = join(output, name);
  await mkdir(dir, { mode: 0o700 });
  const type = browsers[name];
  const endpoint = process.env.PLAYWRIGHT_WS;
  const browser = await (endpoint ? type.connect(endpoint, { timeout: 20_000 }) : type.launch({ timeout: 20_000 }));
  const result = { browser: name, version: browser.version(), stages: {}, backups: {}, outsideRequests: [], pageErrors: [] };
  const log = [];
  let page;
  try {
    const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 1100 }, serviceWorkers: 'block' });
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

    await stage('connect', async () => {
      await page.goto(wallet.href, { waitUntil: 'domcontentloaded' });
      result.prefilledPolicy = await connected();
      result.address = await address();
      return result.address;
    });
    await shot('01-connected');
    await stage('fund', async () => (await runCommand(fund, [result.address], { timeout: 120_000 })).stdout.trim());
    await row('deposit').locator('input').fill('0.1');
    await step('deposit');
    await step('mint');
    await step('plan');
    await shot('02-minted');

    const burnFile = 'burn.private.json';
    let burnBackup;
    await stage('burn', async () => {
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
    await step('redeem');
    assert.match(result.stages.redeem.detail, /^paid 0\.1 UCT\b/);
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
    try {
      await writeFile(join(dir, 'console.log'), log.join('\n') + '\n');
      await writeFile(join(dir, 'result.json'), JSON.stringify(result, null, 2) + '\n');
    } finally {
      await browser.close();
    }
  }
}

let failed = false;
for (const name of names) {
  try { await smoke(name); }
  catch (error) { console.error(name, error); failed = true; }
}
process.exitCode = failed ? 1 : 0;
