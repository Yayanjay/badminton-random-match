import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const REPO_ROOT = path.resolve(import.meta.dirname, '..');

async function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      if (!addr || typeof addr === 'string') {
        srv.close(() => reject(new Error('Failed to get free port')));
        return;
      }
      const { port } = addr;
      srv.close(() => resolve(port));
    });
  });
}

async function startCompiledServer(opts: {
  port: number;
  dbPath: string;
  hostPin: string;
}): Promise<ChildProcess> {
  const proc = spawn('node', ['dist/server/entry-node.js'], {
    cwd: REPO_ROOT,
    env: {
      ...process.env,
      PORT: String(opts.port),
      HOST: '127.0.0.1',
      DB_PATH: opts.dbPath,
      HOST_PIN: opts.hostPin,
      SESSION_SECRET: 'e2e-browser-test-secret-32chars-min',
      TRUST_PROXY: 'false',
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const baseUrl = `http://127.0.0.1:${opts.port}`;
  const deadline = Date.now() + 15_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) {
      throw new Error(`Server exited early with code ${proc.exitCode}`);
    }
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.ok) return proc;
    } catch {
      // wait for server boot
    }
    await new Promise((r) => setTimeout(r, 150));
  }
  proc.kill('SIGTERM');
  throw new Error('Timed out waiting for compiled server /api/health');
}

async function stopServer(proc: ChildProcess | null) {
  if (!proc || proc.exitCode !== null) return;
  proc.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      proc.kill('SIGKILL');
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function waitVisible(locator: ReturnType<Page['locator']>, timeout = 5000) {
  await locator.first().waitFor({ state: 'visible', timeout });
}

async function waitCount(locator: ReturnType<Page['locator']>, count: number) {
  expect(await locator.count()).toBe(count);
}

async function enterPinInModal(page: Page, pin: string) {
  // Switch keypad to text input if "Use letters" button is visible, or tap keypad digits
  const useLettersBtn = page.getByRole('button', { name: 'Use letters' });
  if (await useLettersBtn.isVisible().catch(() => false)) {
    await useLettersBtn.click();
  }
  const input = page.getByLabel('Host PIN');
  await input.fill(pin);
  await page.getByRole('button', { name: 'Unlock' }).click();
}

describe('Playwright 375px Mobile Dual-Browser E2E Journeys (ZAY-38)', () => {
  let browser: Browser;
  let serverProc: ChildProcess | null = null;
  let lockoutProc: ChildProcess | null = null;
  let tmpDir: string;
  let baseUrl: string;
  let hostCtx: BrowserContext;
  let playerCtx: BrowserContext;
  let hostPage: Page;
  let playerPage: Page;
  const hostErrors: string[] = [];
  const playerErrors: string[] = [];

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brm-e2e-'));
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProc = await startCompiledServer({
      port,
      dbPath: path.join(tmpDir, 'e2e.sqlite'),
      hostPin: '246810',
    });

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ['--no-sandbox'],
    });

    hostCtx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      locale: 'en-US',
      acceptDownloads: true,
    });
    playerCtx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      locale: 'en-US',
      acceptDownloads: true,
    });

    hostPage = await hostCtx.newPage();
    playerPage = await playerCtx.newPage();

    hostPage.on('pageerror', (err) => hostErrors.push(`pageerror: ${err.message}`));
    hostPage.on('console', (msg) => {
      if (msg.type() === 'error') hostErrors.push(`console.error: ${msg.text()}`);
    });
    playerPage.on('pageerror', (err) => playerErrors.push(`pageerror: ${err.message}`));
    playerPage.on('console', (msg) => {
      if (msg.type() === 'error') playerErrors.push(`console.error: ${msg.text()}`);
    });
  }, 30_000);

  afterAll(async () => {
    await hostCtx?.close().catch(() => {});
    await playerCtx?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await stopServer(serverProc);
    await stopServer(lockoutProc);
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('runs complete Host + Read-Only Player mobile journeys with zero console/page errors', async () => {
    // 1. Read-only Player view + Bilingual ID/EN toggle
    await playerPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await waitVisible(playerPage.getByRole('button', { name: 'Read only' }));
    await waitCount(playerPage.getByRole('button', { name: 'New session' }), 0);

    // Toggle ID -> EN on Player page
    await playerPage.getByRole('button', { name: 'ID', exact: true }).click();
    await waitVisible(playerPage.getByRole('button', { name: 'Lihat saja' }));
    await playerPage.getByRole('button', { name: 'EN', exact: true }).click();
    await waitVisible(playerPage.getByRole('button', { name: 'Read only' }));

    // 2. Host wrong PIN -> valid PIN unlock
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await hostPage.getByRole('button', { name: 'Read only' }).click();
    await enterPinInModal(hostPage, '999999');
    await waitVisible(hostPage.getByText('Wrong PIN. Try again.'));

    await enterPinInModal(hostPage, '246810');
    await waitVisible(hostPage.getByRole('button', { name: 'Host' }));

    // 3. Create Club + Roster (4M + 1F = 5 players -> Mixed Doubles triggers GENDER_FALLBACK)
    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Players' }).click();
    await hostPage.getByRole('button', { name: 'New club' }).click();
    await hostPage.locator('#club-form-name').fill('PB Mabar E2E');
    await hostPage.getByRole('button', { name: 'Save' }).click();
    await waitVisible(hostPage.getByText('PB Mabar E2E'));

    const rosterPlayers = [
      { name: 'Adi', gender: 'Man', skill: '4' },
      { name: 'Budi', gender: 'Man', skill: '3' },
      { name: 'Candra', gender: 'Man', skill: '3' },
      { name: 'Dodi', gender: 'Man', skill: '2' },
      { name: 'Eva', gender: 'Woman', skill: '3' },
    ];
    for (const p of rosterPlayers) {
      await hostPage.getByRole('button', { name: 'Add player' }).click();
      await hostPage.getByLabel('Name').fill(p.name);
      await hostPage.getByRole('tab', { name: p.gender, exact: true }).click();
      await hostPage.getByRole('button', { name: p.skill, exact: true }).click();
      await hostPage.getByRole('button', { name: 'Save' }).click();
      await waitVisible(hostPage.getByText(p.name));
    }

    // 4. 3-step Session Setup (Mixed Doubles -> GENDER_FALLBACK)
    await hostPage.getByRole('tab', { name: 'New session' }).click();
    await hostPage.getByRole('button', { name: 'Select all' }).click();
    await hostPage.getByRole('button', { name: 'Next' }).click();

    await hostPage.getByRole('tab', { name: 'Mixed', exact: true }).click();
    await hostPage.getByRole('button', { name: 'Next' }).click();

    await hostPage.getByRole('button', { name: 'Generate first round' }).click();
    await waitVisible(hostPage.getByText('Court 1'), 10_000);
    await waitVisible(hostPage.getByText(/Gender rule relaxed/i));

    // 5. Live Courts: 2-tap player swap (court <-> bench) + Reshuffle
    const benchHeading = hostPage.locator('h3', { hasText: /^Waiting \(1\)/ });
    await waitVisible(benchHeading);
    const benchSection = benchHeading.locator('..').locator('..');
    const firstBenchBtn = benchSection.locator('button').first();
    const benchName = (await firstBenchBtn.innerText()).trim().split('\n')[0];

    // Tap first court player, then tap bench player
    const courtHeading = hostPage.getByText('Court 1', { exact: true });
    const courtCard = courtHeading.locator('..').locator('..');
    await courtCard.locator('button').filter({ hasText: /Adi|Budi|Candra|Dodi|Eva/ }).first().click();
    await firstBenchBtn.click();
    await hostPage.waitForTimeout(400);
    expect(await courtCard.innerText()).toContain(benchName);

    // Pre-start Reshuffle (confirms swap-override dialog)
    await hostPage.getByRole('button', { name: 'Reshuffle' }).click();
    const confirmReshuffle = hostPage.getByRole('alertdialog').getByRole('button', { name: 'Reshuffle' });
    await confirmReshuffle.click();

    // 6. Manage Players: Late guest + Rest toggle
    await hostPage.getByRole('button', { name: 'Manage players' }).click();
    await hostPage.getByRole('button', { name: 'Add late player' }).click();
    await hostPage.getByPlaceholder('Name').fill('Tamu E2E');
    await hostPage.getByRole('button', { name: 'Add guest' }).click();
    await waitVisible(hostPage.getByText('Tamu E2E'));
    await hostPage.getByRole('dialog').getByRole('button', { name: 'Close' }).click();

    // 7. Fast Score Entry -> verify Read-Only Player sees updated score
    await hostPage.getByRole('button', { name: 'Enter score' }).click();
    await hostPage.getByRole('button', { name: '21', exact: true }).first().click();
    await hostPage.getByRole('button', { name: '15', exact: true }).nth(1).click();
    await hostPage.getByRole('button', { name: 'Save score' }).click();
    await waitVisible(hostPage.getByText('21'));
    await waitVisible(hostPage.getByText('15'));

    // Player context reloads and sees live score with zero Host controls
    await playerPage.reload({ waitUntil: 'networkidle' });
    await waitVisible(playerPage.getByText('21'));
    await waitVisible(playerPage.getByText('15'));
    await waitCount(playerPage.getByRole('button', { name: 'Enter score' }), 0);
    await waitCount(playerPage.getByRole('button', { name: 'Manage players' }), 0);

    // 8. Session Leaderboard
    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Ranking' }).click();
    await waitVisible(hostPage.getByRole('columnheader', { name: 'W', exact: true }));

    // 9. Cost Splitter (More -> Cost split)
    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'More' }).click();
    await hostPage.getByRole('button', { name: /Cost split/i }).click();
    await hostPage.locator('#cost-court').fill('120000');
    await hostPage.getByRole('button', { name: 'Save' }).click();
    await waitVisible(hostPage.getByText(/120[.,]000/));

    // Toggle Exempt on first participant & Paid on second
    const exemptButtons = hostPage.getByRole('button', { name: /Exempt/i });
    if ((await exemptButtons.count()) > 0) {
      await exemptButtons.first().click();
    }
    const unpaidButtons = hostPage.getByRole('button', { name: 'Unpaid' });
    if ((await unpaidButtons.count()) > 0) {
      await unpaidButtons.first().click();
      await waitVisible(hostPage.getByRole('button', { name: 'Paid' }));
    }

    // 10. End Session -> History Detail -> History List
    await hostPage.getByRole('button', { name: 'Back', exact: true }).click();
    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Live' }).click();
    await hostPage.getByRole('button', { name: 'End session' }).click();
    await hostPage.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click();
    await waitVisible(hostPage.getByRole('button', { name: 'Back' }));
    await waitVisible(hostPage.getByText('21'));
    await hostPage.getByRole('button', { name: 'Back', exact: true }).click();
    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'History' }).click();
    await waitVisible(hostPage.getByText('Round by round'));

    // 10b. Read-Only Player (zero PIN) 9:16 Share Recap on Completed History Detail (ZAY-52/53)
    await playerPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'History' }).click();
    await waitVisible(playerPage.getByText('Round by round'));
    await playerPage.getByText('Round by round').first().click();
    await waitVisible(playerPage.getByRole('button', { name: 'Share recap', exact: true }));
    await playerPage.getByRole('button', { name: 'Share recap', exact: true }).click();

    const previewCanvas = playerPage.getByTestId('recap-preview-canvas');
    await waitVisible(previewCanvas);
    const canvasDims = await previewCanvas.evaluate((el) => {
      const c = el as HTMLCanvasElement;
      return { width: c.width, height: c.height };
    });
    expect(canvasDims).toEqual({ width: 1080, height: 1920 });

    // Switch through all 4 styles in Poster & Transparent Overlay modes
    for (const styleLabel of ['Noir Volt', 'Blaze Heat', 'Aqua Glass', 'Score Card']) {
      await playerPage.getByRole('radio', { name: styleLabel }).click();
      await playerPage.waitForTimeout(80);
    }

    // Switch to Transparent Overlay and verify true alpha=0 corners + opaque foreground across all 4 styles
    await playerPage.getByRole('tab', { name: 'Transparent Overlay' }).click();
    const overlayStyles = [
      { label: 'Noir Volt', id: 'noir_volt' },
      { label: 'Blaze Heat', id: 'blaze_heat' },
      { label: 'Aqua Glass', id: 'aqua_glass' },
      { label: 'Score Card', id: 'broadcast_card' },
    ];
    for (const style of overlayStyles) {
      await playerPage.getByRole('radio', { name: style.label }).click();
      await playerPage.waitForTimeout(120);
      expect(await previewCanvas.getAttribute('data-style')).toBe(style.id);
      const alphaCheck = await previewCanvas.evaluate((el) => {
        const c = el as HTMLCanvasElement;
        const ctx = c.getContext('2d');
        if (!ctx) return { cornerAlphas: [-1], hasOpaque: false };
        const cornerAlphas = [
          ctx.getImageData(0, 0, 1, 1).data[3] ?? -1,
          ctx.getImageData(c.width - 1, 0, 1, 1).data[3] ?? -1,
          ctx.getImageData(0, c.height - 1, 1, 1).data[3] ?? -1,
          ctx.getImageData(c.width - 1, c.height - 1, 1, 1).data[3] ?? -1,
        ];
        const sample = ctx.getImageData(0, 0, c.width, c.height).data;
        let hasOpaque = false;
        for (let i = 3; i < sample.length; i += 400) {
          if ((sample[i] ?? 0) > 100) {
            hasOpaque = true;
            break;
          }
        }
        return { cornerAlphas, hasOpaque };
      });
      expect(alphaCheck.cornerAlphas).toEqual([0, 0, 0, 0]);
      expect(alphaCheck.hasOpaque).toBe(true);
    }

    // Check 375px zero horizontal overflow while sheet is open
    const sheetOverflow = await playerPage.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(sheetOverflow).toBe(false);

    // Trigger Save PNG download and verify valid PNG file bytes
    const [pngDownload] = await Promise.all([
      playerPage.waitForEvent('download'),
      playerPage.getByRole('button', { name: 'Save PNG' }).click(),
    ]);
    expect(pngDownload.suggestedFilename()).toMatch(/^brm-recap-.*-broadcast_card-overlay\.png$/);
    const pngPath = path.join(tmpDir, pngDownload.suggestedFilename());
    await pngDownload.saveAs(pngPath);
    const pngBytes = fs.readFileSync(pngPath);
    expect(pngBytes.subarray(0, 4)).toEqual(Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    // Close Share Recap sheet
    await playerPage.getByRole('dialog', { name: 'Share recap' }).getByRole('button', { name: 'Close' }).click();

    // 11. JSON Backup Export & Malformed Import Rejection & Valid Restore
    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'More' }).click();
    await hostPage.getByRole('button', { name: /Backup/i }).click();
    const [download] = await Promise.all([
      hostPage.waitForEvent('download'),
      hostPage.getByRole('button', { name: 'Download backup' }).click(),
    ]);
    const backupPath = path.join(tmpDir, download.suggestedFilename());
    await download.saveAs(backupPath);
    const exportedJson = JSON.parse(fs.readFileSync(backupPath, 'utf8'));
    expect(exportedJson.schemaVersion).toBe(1);

    // Malformed import -> rejected cleanly without corrupting data
    const badBackupPath = path.join(tmpDir, 'bad-backup.json');
    fs.writeFileSync(badBackupPath, JSON.stringify({ ...exportedJson, schemaVersion: 999 }));
    const fileInput = hostPage.locator('input[type="file"]');
    await fileInput.setInputFiles(badBackupPath);
    await waitVisible(hostPage.getByText(/invalid|nothing was changed|schema/i));

    // Valid import round-trip
    await fileInput.setInputFiles(backupPath);
    await waitVisible(hostPage.getByRole('button', { name: 'Replace all data' }));
    await hostPage.getByRole('button', { name: 'Replace all data' }).click();
    await hostPage.getByRole('alertdialog').getByRole('button', { name: 'Replace all data' }).click();
    await waitVisible(hostPage.getByText(/restored|imported|success/i));

    // 12. Mobile UX & PWA checks (overflow at 375px & 360px, >=44px tap targets, manifest)
    await hostPage.getByRole('button', { name: 'Back', exact: true }).click();
    for (const width of [375, 360]) {
      await hostPage.setViewportSize({ width, height: 667 });
      const overflow = await hostPage.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow).toBe(false);
    }

    const navHeights = await hostPage
      .locator('nav button')
      .evaluateAll((els) => els.map((el) => el.getBoundingClientRect().height));
    expect(navHeights.length).toBe(5);
    for (const h of navHeights) {
      expect(h).toBeGreaterThanOrEqual(44);
    }

    const manifestRes = await fetch(`${baseUrl}/manifest.webmanifest`);
    expect(manifestRes.status).toBe(200);
    const manifest = (await manifestRes.json()) as { name?: string };
    expect(manifest.name).toBeTruthy();

    const unexpectedHostErrors = hostErrors.filter((e) => !e.includes('401 (Unauthorized)'));
    const unexpectedPlayerErrors = playerErrors.filter((e) => !e.includes('401 (Unauthorized)'));
    expect(unexpectedHostErrors).toEqual([]);
    expect(unexpectedPlayerErrors).toEqual([]);
  }, 60_000);

  it('enforces 5-attempt PIN rate-limit lockout in the real browser UI', async () => {
    const port = await getFreePort();
    const lockoutUrl = `http://127.0.0.1:${port}`;
    lockoutProc = await startCompiledServer({
      port,
      dbPath: path.join(tmpDir, 'lockout.sqlite'),
      hostPin: '123456',
    });

    const ctx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      locale: 'en-US',
    });
    const page = await ctx.newPage();
    await page.goto(lockoutUrl, { waitUntil: 'networkidle' });
    await page.getByRole('button', { name: 'Read only' }).click();

    for (let i = 0; i < 5; i += 1) {
      await enterPinInModal(page, '000000');
      await page.waitForTimeout(100);
    }
    // 6th attempt triggers 429 rate-limit banner
    await enterPinInModal(page, '000000');
    await waitVisible(page.getByText(/Too many tries/i));
    await ctx.close();
  }, 30_000);
});

describe('Playwright 375px Host-Only Payment Accounts & Copy Summary E2E (ZAY-57)', () => {
  let browser: Browser;
  let serverProc: ChildProcess | null = null;
  let tmpDir: string;
  let baseUrl: string;
  let hostCtx: BrowserContext;
  let playerCtx: BrowserContext;
  let hostPage: Page;
  let playerPage: Page;
  let sessionId: string;
  const hostErrors: string[] = [];
  const playerErrors: string[] = [];
  const playerPaymentRequests: string[] = [];

  async function readCopiedSummary(page: Page): Promise<string> {
    await page.getByRole('button', { name: /^(Copy summary|Salin ringkasan)$/ }).click();
    const fallbackArea = page.locator('textarea[readonly]');
    if (await fallbackArea.isVisible({ timeout: 400 }).catch(() => false)) {
      const value = await fallbackArea.inputValue();
      await page.getByRole('dialog').getByRole('button', { name: /^(Close|Tutup)$/ }).click();
      return value;
    }
    return page.evaluate(() => navigator.clipboard.readText());
  }

  async function assertNoHorizontalOverflow(page: Page) {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brm-e2e-pa-'));
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProc = await startCompiledServer({
      port,
      dbPath: path.join(tmpDir, 'e2e-pa.sqlite'),
      hostPin: '357911',
    });

    browser = await chromium.launch({
      executablePath: CHROME_PATH,
      headless: true,
      args: ['--no-sandbox'],
    });

    hostCtx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      locale: 'en-US',
    });
    playerCtx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      locale: 'en-US',
    });

    await hostCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });
    await playerCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });

    const cspScript = () => {
      window.addEventListener('securitypolicyviolation', (e) => {
        console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`);
      });
    };
    await hostCtx.addInitScript(cspScript);
    await playerCtx.addInitScript(cspScript);

    hostPage = await hostCtx.newPage();
    playerPage = await playerCtx.newPage();

    hostPage.on('pageerror', (err) => hostErrors.push(`pageerror: ${err.message}`));
    hostPage.on('console', (msg) => {
      if (msg.type() === 'error') hostErrors.push(`console.error: ${msg.text()}`);
    });
    playerPage.on('pageerror', (err) => playerErrors.push(`pageerror: ${err.message}`));
    playerPage.on('console', (msg) => {
      if (msg.type() === 'error') playerErrors.push(`console.error: ${msg.text()}`);
    });
    playerPage.on('request', (req) => {
      if (req.url().includes('payment-accounts')) {
        playerPaymentRequests.push(`${req.method()} ${req.url()}`);
      }
    });
    playerPage.on('response', (res) => {
      if (res.url().includes('payment-accounts')) {
        playerPaymentRequests.push(`RES ${res.status()} ${res.url()}`);
      }
    });

    // Unlock Host PIN in hostPage and seed a session + expense
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await hostPage.getByRole('button', { name: 'Read only' }).click();
    await enterPinInModal(hostPage, '357911');
    await waitVisible(hostPage.getByRole('button', { name: 'Host' }));

    sessionId = await hostPage.evaluate(async () => {
      const createRes = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Mabar ZAY-57',
          format: 'doubles',
          scheduleMode: 'round_by_round',
          courtCount: 1,
          players: [
            { displayName: 'Adi' },
            { displayName: 'Budi' },
            { displayName: 'Candra' },
            { displayName: 'Dodi' },
          ],
          generateFirstRound: false,
        }),
      });
      if (!createRes.ok) throw new Error(`Create session failed: ${createRes.status}`);
      const created = (await createRes.json()) as { session: { id: string } };
      const id = created.session.id;

      const expRes = await fetch(`/api/sessions/${encodeURIComponent(id)}/expense`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          currency: 'IDR',
          courtFee: 100000,
          shuttlecockMode: 'unit',
          shuttlecockQty: 0,
          shuttlecockUnitPrice: 0,
          extraFee: 0,
          notes: '',
        }),
      });
      if (!expRes.ok) throw new Error(`Upsert expense failed: ${expRes.status}`);
      return id;
    });
  }, 30_000);

  afterAll(async () => {
    await hostCtx?.close().catch(() => {});
    await playerCtx?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await stopServer(serverProc);
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('hides transfer accounts from Read-Only visitors with zero API probes and omits them from Copy Summary', async () => {
    await playerPage.goto(`${baseUrl}/cost/${sessionId}`, { waitUntil: 'networkidle' });
    await waitVisible(playerPage.getByText(/100[.,]000/));

    await waitCount(playerPage.getByRole('heading', { name: /Transfer accounts|Rekening transfer/i }), 0);
    await waitCount(playerPage.getByRole('checkbox'), 0);
    await waitCount(playerPage.getByRole('button', { name: /^(Add|Add account)$/ }), 0);
    expect(playerPaymentRequests).toEqual([]);

    const summary = await readCopiedSummary(playerPage);
    expect(summary).toContain('Mabar ZAY-57');
    expect(summary).toContain('- Adi:');
    expect(summary).not.toContain('Transfer to:');
    expect(summary).not.toContain('Transfer ke:');
    expect(summary.endsWith('\n')).toBe(false);

    await assertNoHorizontalOverflow(playerPage);
  }, 30_000);

  it('supports Host account CRUD, bilingual Copy Summary formatting, explicit 0-selection persistence, and lock cleanup', async () => {
    await hostPage.goto(`${baseUrl}/cost/${sessionId}`, { waitUntil: 'networkidle' });
    await waitVisible(hostPage.getByRole('heading', { name: 'Transfer accounts' }));
    await waitVisible(
      hostPage.getByText('Save bank or e-wallet accounts to include them in Copy Summary.'),
    );

    // 1. Add BCA Bank account (including invalid number client validation check)
    await hostPage.getByRole('button', { name: 'Add account' }).click();
    const addDialog = hostPage.getByRole('dialog', { name: 'Add account' });
    await waitVisible(addDialog);
    await assertNoHorizontalOverflow(hostPage);

    await addDialog.getByRole('button', { name: 'BCA', exact: true }).click();
    expect(await addDialog.locator('#pa-provider').inputValue()).toBe('BCA');

    await addDialog.locator('#pa-number').fill('123@invalid!');
    await waitVisible(
      addDialog.getByText('Use letters, numbers, spaces, or - + ( ) . only.'),
    );
    expect(await addDialog.getByRole('button', { name: 'Save' }).isDisabled()).toBe(true);

    await addDialog.locator('#pa-number').fill('1234567890');
    await addDialog.locator('#pa-holder').fill('Budi Santoso');
    await addDialog.locator('#pa-notes').fill('Free BI-FAST');
    await addDialog.getByRole('button', { name: 'Save' }).click();

    await addDialog.waitFor({ state: 'hidden', timeout: 5000 });
    const bcaCheckbox = hostPage.getByRole('checkbox', { name: 'BCA 1234567890' });
    await waitVisible(bcaCheckbox);
    await expect.poll(() => bcaCheckbox.getAttribute('aria-checked')).toBe('true');
    await waitVisible(hostPage.getByText('1 of 1 included in Copy Summary'));
    await waitVisible(
      hostPage.getByText('Using default accounts. Toggle any checkbox to customize this session.'),
    );
    await waitVisible(hostPage.getByText('Budi Santoso · Free BI-FAST'));

    // 2. Add GoPay E-Wallet account (without note)
    await hostPage.getByRole('button', { name: 'Add', exact: true }).click();
    const addDialog2 = hostPage.getByRole('dialog', { name: 'Add account' });
    await waitVisible(addDialog2);
    await addDialog2.getByRole('tab', { name: 'E-Wallet', exact: true }).click();
    await waitVisible(addDialog2.getByText('Phone / E-Wallet number *'));
    await addDialog2.getByRole('button', { name: 'GoPay', exact: true }).click();
    await addDialog2.locator('#pa-number').fill('0812-3456-7890');
    await addDialog2.locator('#pa-holder').fill('Budi Santoso');
    await addDialog2.getByRole('button', { name: 'Save' }).click();

    await addDialog2.waitFor({ state: 'hidden', timeout: 5000 });
    const gopayCheckbox = hostPage.getByRole('checkbox', { name: 'GoPay 0812-3456-7890' });
    await waitVisible(gopayCheckbox);
    await expect.poll(() => gopayCheckbox.getAttribute('aria-checked')).toBe('true');
    await waitVisible(hostPage.getByText('2 of 2 included in Copy Summary'));

    // Verify type pills and Default pills on both rows
    const bcaRowText = await bcaCheckbox.locator('..').innerText();
    expect(bcaRowText).toContain('BCA');
    expect(bcaRowText).toContain('Bank');
    expect(bcaRowText).toContain('Default');

    const gopayRowText = await gopayCheckbox.locator('..').innerText();
    expect(gopayRowText).toContain('GoPay');
    expect(gopayRowText).toContain('E-Wallet');
    expect(gopayRowText).toContain('Default');
    expect(gopayRowText).toContain('0812-3456-7890');
    await assertNoHorizontalOverflow(hostPage);

    // 3. Verify Read-Only visitor STILL sees zero PII & zero network calls even after accounts exist
    await playerPage.reload({ waitUntil: 'networkidle' });
    await waitVisible(playerPage.getByText(/100[.,]000/));
    const playerText = await playerPage.evaluate(() => document.body.innerText);
    expect(playerText).not.toContain('1234567890');
    expect(playerText).not.toContain('0812-3456-7890');
    expect(playerText).not.toContain('Transfer accounts');
    expect(playerPaymentRequests).toEqual([]);
    const playerSummary = await readCopiedSummary(playerPage);
    expect(playerSummary).not.toContain('Transfer to:');
    expect(playerSummary).not.toContain('1234567890');

    // 4. Verify Copy Summary output in EN & ID matches Section 7.4 exactly (order preserved, note omitted when empty)
    const enSummary = await readCopiedSummary(hostPage);
    const expectedEnBlock = [
      '',
      'Transfer to:',
      '- BCA (Bank): 1234567890 — Budi Santoso (Free BI-FAST)',
      '- GoPay (E-Wallet): 0812-3456-7890 — Budi Santoso',
    ].join('\n');
    expect(enSummary.endsWith(expectedEnBlock)).toBe(true);
    expect(enSummary.indexOf('BCA (Bank)')).toBeLessThan(enSummary.indexOf('GoPay (E-Wallet)'));
    expect(enSummary).not.toContain('0812-3456-7890 — Budi Santoso ()');

    // Switch to ID locale
    await hostPage.getByRole('button', { name: 'ID', exact: true }).click();
    await waitVisible(hostPage.getByRole('heading', { name: 'Rekening transfer' }));
    await waitVisible(hostPage.getByText('a.n. Budi Santoso · Free BI-FAST'));

    const idSummary = await readCopiedSummary(hostPage);
    const expectedIdBlock = [
      '',
      'Transfer ke:',
      '- BCA (Bank): 1234567890 a.n. Budi Santoso (Free BI-FAST)',
      '- GoPay (E-Wallet): 0812-3456-7890 a.n. Budi Santoso',
    ].join('\n');
    expect(idSummary.endsWith(expectedIdBlock)).toBe(true);
    expect(idSummary.indexOf('BCA (Bank)')).toBeLessThan(idSummary.indexOf('GoPay (E-Wallet)'));

    // Switch back to EN
    await hostPage.getByRole('button', { name: 'EN', exact: true }).click();
    await waitVisible(hostPage.getByRole('heading', { name: 'Transfer accounts' }));

    // 5. Toggle selection down to explicit 0 selected, verify reload persistence, then re-select
    await bcaCheckbox.click();
    await expect.poll(() => bcaCheckbox.getAttribute('aria-checked')).toBe('false');
    await waitVisible(hostPage.getByText('1 of 2 included in Copy Summary'));

    await gopayCheckbox.click();
    await expect.poll(() => gopayCheckbox.getAttribute('aria-checked')).toBe('false');
    await waitVisible(hostPage.getByText('0 of 2 included in Copy Summary'));
    await waitVisible(
      hostPage.getByText('0 selected for this session — Copy Summary will omit transfer details.'),
    );

    const zeroSummary = await readCopiedSummary(hostPage);
    expect(zeroSummary).not.toContain('Transfer to:');
    expect(zeroSummary).not.toContain('1234567890');
    expect(zeroSummary.endsWith('\n')).toBe(false);

    // Reload and confirm explicit 0 selection persisted (did not fall back to defaults)
    await hostPage.reload({ waitUntil: 'networkidle' });
    await waitVisible(hostPage.getByText('0 of 2 included in Copy Summary'));
    await expect
      .poll(() => hostPage.getByRole('checkbox', { name: 'BCA 1234567890' }).getAttribute('aria-checked'))
      .toBe('false');
    await expect
      .poll(() =>
        hostPage.getByRole('checkbox', { name: 'GoPay 0812-3456-7890' }).getAttribute('aria-checked'),
      )
      .toBe('false');

    // Re-select both accounts
    await hostPage.getByRole('checkbox', { name: 'BCA 1234567890' }).click();
    await expect
      .poll(() => hostPage.getByRole('checkbox', { name: 'BCA 1234567890' }).getAttribute('aria-checked'))
      .toBe('true');
    await hostPage.getByRole('checkbox', { name: 'GoPay 0812-3456-7890' }).click();
    await expect
      .poll(() =>
        hostPage.getByRole('checkbox', { name: 'GoPay 0812-3456-7890' }).getAttribute('aria-checked'),
      )
      .toBe('true');

    // 6. Edit BCA account via ActionMenu
    const bcaRowAfter = hostPage.getByRole('checkbox', { name: 'BCA 1234567890' }).locator('..');
    const bcaMenuTrigger = bcaRowAfter.getByRole('button', { name: 'Account actions' });
    await bcaMenuTrigger.click();
    const bcaMenuId = await bcaMenuTrigger.getAttribute('aria-controls');
    expect(bcaMenuId).toBeTruthy();
    await hostPage.locator(`#${bcaMenuId}`).getByRole('menuitem', { name: 'Edit' }).click();
    const editDialog = hostPage.getByRole('dialog', { name: 'Edit transfer account' });
    await waitVisible(editDialog);
    expect(await editDialog.locator('#pa-provider').inputValue()).toBe('BCA');
    await editDialog.locator('#pa-holder').fill('Budi Treasury');
    await editDialog.locator('#pa-notes').fill('BI-FAST OK');
    await editDialog.getByRole('button', { name: 'Save' }).click();
    await editDialog.waitFor({ state: 'hidden', timeout: 5000 });
    await waitVisible(hostPage.getByText('Budi Treasury · BI-FAST OK'));

    // 7. Delete GoPay account via ActionMenu + confirmation Sheet
    const gopayRowAfter = hostPage
      .getByRole('checkbox', { name: 'GoPay 0812-3456-7890' })
      .locator('..');
    const gopayMenuTrigger = gopayRowAfter.getByRole('button', { name: 'Account actions' });
    await gopayMenuTrigger.click();
    const gopayMenuId = await gopayMenuTrigger.getAttribute('aria-controls');
    expect(gopayMenuId).toBeTruthy();
    await hostPage.locator(`#${gopayMenuId}`).getByRole('menuitem', { name: 'Delete' }).click();
    const deleteDialog = hostPage.getByRole('dialog', { name: 'Delete transfer account?' });
    await waitVisible(deleteDialog);
    expect(await deleteDialog.innerText()).toContain('GoPay · 0812-3456-7890');
    await deleteDialog.getByRole('button', { name: 'Delete', exact: true }).click();
    await deleteDialog.waitFor({ state: 'hidden', timeout: 5000 });
    await waitVisible(hostPage.getByText('1 of 1 included in Copy Summary'));
    await expect
      .poll(() => hostPage.getByRole('checkbox', { name: 'GoPay 0812-3456-7890' }).count())
      .toBe(0);

    // 8. Reload page and confirm edited BCA + deleted GoPay persisted
    await hostPage.reload({ waitUntil: 'networkidle' });
    await waitVisible(hostPage.getByRole('checkbox', { name: 'BCA 1234567890' }));
    await expect
      .poll(() => hostPage.getByRole('checkbox', { name: 'BCA 1234567890' }).getAttribute('aria-checked'))
      .toBe('true');
    await waitVisible(hostPage.getByText('Budi Treasury · BI-FAST OK'));
    await waitCount(hostPage.getByRole('checkbox', { name: 'GoPay 0812-3456-7890' }), 0);

    // 9. Lock Host PIN -> verify transfer accounts disappear immediately (<1s) and zero PII in DOM
    await hostPage.getByRole('button', { name: 'Host', exact: true }).click();
    await hostPage.getByRole('alertdialog').getByRole('button', { name: 'Lock' }).click();
    await expect
      .poll(() => hostPage.getByRole('heading', { name: 'Transfer accounts' }).count(), {
        timeout: 1000,
      })
      .toBe(0);
    await expect.poll(() => hostPage.getByRole('checkbox').count(), { timeout: 1000 }).toBe(0);
    const lockedDomText = await hostPage.evaluate(() => document.body.innerText);
    expect(lockedDomText).not.toContain('1234567890');
    expect(lockedDomText).not.toContain('Budi Treasury');

    const lockedSummary = await readCopiedSummary(hostPage);
    expect(lockedSummary).not.toContain('Transfer to:');
    expect(lockedSummary).not.toContain('1234567890');
    expect(lockedSummary.endsWith('\n')).toBe(false);

    await assertNoHorizontalOverflow(hostPage);
    expect(hostErrors).toEqual([]);
    expect(playerErrors).toEqual([]);
    expect(playerPaymentRequests).toEqual([]);
  }, 60_000);
});
