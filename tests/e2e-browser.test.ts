import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

const CHROME_PATH = '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome';
const REPO_ROOT = path.resolve(import.meta.dirname, '..');

function launchChromium(): Promise<Browser> {
  const executablePath = fs.existsSync(CHROME_PATH) ? CHROME_PATH : undefined;
  return chromium.launch({
    ...(executablePath ? { executablePath } : {}),
    headless: true,
    args: ['--no-sandbox'],
  });
}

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

    browser = await launchChromium();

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

    // 8. Session Leaderboard (SessionLeaderboardTable + row expand)
    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Ranking' }).click();
    await waitVisible(hostPage.getByRole('columnheader', { name: 'W', exact: true }));
    await hostPage.locator('tbody tr').first().click();
    await waitVisible(hostPage.getByText(/GP: 1 ·/));

    // 9. More page has NO duplicate Cost Splitter shortcut; open Cost Splitter via LivePage header
    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'More' }).click();
    await waitVisible(hostPage.getByRole('button', { name: /Backup/i }));
    await waitCount(hostPage.getByRole('button', { name: /Cost split|Patungan/i }), 0);

    await hostPage.getByRole('navigation', { name: 'Primary' }).getByRole('button', { name: 'Live' }).click();
    await hostPage.getByRole('button', { name: 'Cost split' }).click();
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
    expect(pngDownload.suggestedFilename()).toMatch(/^courtmatch-recap-.*-broadcast_card-overlay\.png$/);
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
    expect(exportedJson.app).toBe('courtmatch');

    // Malformed import -> rejected cleanly without corrupting data
    const badBackupPath = path.join(tmpDir, 'bad-backup.json');
    fs.writeFileSync(badBackupPath, JSON.stringify({ ...exportedJson, schemaVersion: 999 }));
    const fileInput = hostPage.locator('input[type="file"]');
    await fileInput.setInputFiles(badBackupPath);
    await waitVisible(hostPage.getByText(/invalid|nothing was changed|schema/i));

    // Direct import of exported app: 'courtmatch' backup through the UI
    await fileInput.setInputFiles(backupPath);
    await waitVisible(hostPage.getByRole('button', { name: 'Replace all data' }));
    await hostPage.getByRole('button', { name: 'Replace all data' }).click();
    await hostPage.getByRole('alertdialog').getByRole('button', { name: 'Replace all data' }).click();
    await waitVisible(hostPage.getByText(/restored|imported|success/i));

    // Legacy app: 'badminton-random-match' backup still imports cleanly through the UI
    const legacyBackupPath = path.join(tmpDir, 'legacy-backup.json');
    fs.writeFileSync(
      legacyBackupPath,
      JSON.stringify({ ...exportedJson, app: 'badminton-random-match' }),
    );
    await fileInput.setInputFiles(legacyBackupPath);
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

    browser = await launchChromium();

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

describe('Playwright 375px Public /leaderboard/:clubId Option B — Share Recap & Recent Club Sessions (ZAY-62)', () => {
  let browser: Browser;
  let serverProc: ChildProcess | null = null;
  let tmpDir: string;
  let baseUrl: string;
  let hostCtx: BrowserContext;
  let visitorCtx: BrowserContext;
  let hostPage: Page;
  let visitorPage: Page;

  let clubAId = '';
  let clubBId = '';
  let clubBPlayers: { id: string; name: string }[] = [];
  let clubALiveSessionId = '';

  const visitorErrors: string[] = [];
  const visitorUnauthorized: string[] = [];
  const visitorPaymentRequests: string[] = [];

  async function assertNoHorizontalOverflow(page: Page) {
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);
  }

  async function assertCanvasRendered(page: Page, expectTransparentCorners: boolean) {
    const canvas = page.getByTestId('recap-preview-canvas');
    await waitVisible(canvas);
    await expect
      .poll(
        async () =>
          canvas.evaluate(
            (el, transparent) => {
              const c = el as HTMLCanvasElement;
              if (c.width !== 1080 || c.height !== 1920) return false;
              const ctx = c.getContext('2d');
              if (!ctx) return false;
              const corners = [
                ctx.getImageData(0, 0, 1, 1).data[3] ?? -1,
                ctx.getImageData(c.width - 1, 0, 1, 1).data[3] ?? -1,
                ctx.getImageData(0, c.height - 1, 1, 1).data[3] ?? -1,
                ctx.getImageData(c.width - 1, c.height - 1, 1, 1).data[3] ?? -1,
              ];
              const cornersOk = transparent
                ? corners.every((a) => a === 0)
                : corners.every((a) => a > 200);
              if (!cornersOk) return false;
              const data = ctx.getImageData(0, 0, c.width, c.height).data;
              for (let i = 3; i < data.length; i += 400) {
                if ((data[i] ?? 0) > 100) return true;
              }
              return false;
            },
            expectTransparentCorners,
          ),
        { timeout: 5000 },
      )
      .toBe(true);
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brm-e2e-lb-'));
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProc = await startCompiledServer({
      port,
      dbPath: path.join(tmpDir, 'e2e-lb.sqlite'),
      hostPin: '468246',
    });

    browser = await launchChromium();

    hostCtx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      locale: 'en-US',
    });
    visitorCtx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      locale: 'en-US',
    });

    await visitorCtx.addInitScript(() => {
      window.addEventListener('securitypolicyviolation', (e) => {
        console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`);
      });
    });

    hostPage = await hostCtx.newPage();
    visitorPage = await visitorCtx.newPage();

    visitorPage.on('pageerror', (err) => visitorErrors.push(`pageerror: ${err.message}`));
    visitorPage.on('console', (msg) => {
      if (msg.type() === 'error') visitorErrors.push(`console.error: ${msg.text()}`);
    });
    visitorPage.on('request', (req) => {
      if (req.url().includes('/api/payment-accounts') || req.url().includes('payment-accounts')) {
        visitorPaymentRequests.push(`${req.method()} ${req.url()}`);
      }
    });
    visitorPage.on('response', (res) => {
      if (res.status() === 401) {
        visitorUnauthorized.push(`${res.status()} ${res.url()}`);
      }
      if (res.url().includes('/api/payment-accounts') || res.url().includes('payment-accounts')) {
        visitorPaymentRequests.push(`RES ${res.status()} ${res.url()}`);
      }
    });

    // Unlock Host PIN via UI, then seed Club A & Club B sessions via authenticated API
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await hostPage.getByRole('button', { name: 'Read only' }).click();
    await enterPinInModal(hostPage, '468246');
    await waitVisible(hostPage.getByRole('button', { name: 'Host' }));

    const seeded = await hostPage.evaluate(async () => {
      async function apiJson<T>(url: string, method: string, body?: unknown): Promise<T> {
        const res = await fetch(url, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        if (!res.ok) {
          throw new Error(`${method} ${url} failed: ${res.status} ${await res.text()}`);
        }
        return (await res.json()) as T;
      }

      const waitMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

      const clubARes = await apiJson<{ club: { id: string } }>('/api/clubs', 'POST', {
        name: 'Club Alpha',
      });
      const clubBRes = await apiJson<{ club: { id: string } }>('/api/clubs', 'POST', {
        name: 'Club Beta',
      });

      const playersARes = await apiJson<{ players: { id: string; name: string }[] }>(
        `/api/clubs/${encodeURIComponent(clubARes.club.id)}/players`,
        'POST',
        {
          players: [
            { name: 'Alice A' },
            { name: 'Bob A' },
            { name: 'Charlie A' },
            { name: 'Diana A' },
          ],
        },
      );
      const playersBRes = await apiJson<{ players: { id: string; name: string }[] }>(
        `/api/clubs/${encodeURIComponent(clubBRes.club.id)}/players`,
        'POST',
        {
          players: [
            { name: 'Eko B' },
            { name: 'Fajar B' },
            { name: 'Gita B' },
            { name: 'Hana B' },
          ],
        },
      );

      interface Snapshot {
        session: { id: string };
        players: { id: string; displayName: string }[];
        rounds: { matches: { id: string; teamA: string[]; teamB: string[] }[] }[];
      }

      // 1. Earlier completed session for Club A: Alice A's team wins 21-7 (+14)
      const clubASess1 = await apiJson<Snapshot>('/api/sessions', 'POST', {
        clubId: clubARes.club.id,
        title: 'Club A Session 1',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playersARes.players.map((p) => ({ playerId: p.id, displayName: p.name })),
        generateFirstRound: true,
      });
      const aliceSp1 = clubASess1.players.find((p) => p.displayName === 'Alice A')!.id;
      const matchA1 = clubASess1.rounds[0]!.matches[0]!;
      const aliceInTeamA1 = matchA1.teamA.includes(aliceSp1);
      await apiJson(`/api/matches/${encodeURIComponent(matchA1.id)}/score`, 'PATCH', {
        teamAScore: aliceInTeamA1 ? 21 : 7,
        teamBScore: aliceInTeamA1 ? 7 : 21,
      });
      await apiJson(`/api/sessions/${encodeURIComponent(clubASess1.session.id)}`, 'PATCH', {
        status: 'completed',
      });

      await waitMs(30);

      // 2. Completed session for Club B (must NEVER leak into Club A)
      const clubBSess1 = await apiJson<Snapshot>('/api/sessions', 'POST', {
        clubId: clubBRes.club.id,
        title: 'Club B Session 1',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playersBRes.players.map((p) => ({ playerId: p.id, displayName: p.name })),
        generateFirstRound: true,
      });
      const matchB1 = clubBSess1.rounds[0]!.matches[0]!;
      await apiJson(`/api/matches/${encodeURIComponent(matchB1.id)}/score`, 'PATCH', {
        teamAScore: 21,
        teamBScore: 10,
      });
      await apiJson(`/api/sessions/${encodeURIComponent(clubBSess1.session.id)}`, 'PATCH', {
        status: 'completed',
      });

      await waitMs(30);

      // 3. Active scored live session for Club A: Alice A's team loses 18-21 (-3)
      const clubALive = await apiJson<Snapshot>('/api/sessions', 'POST', {
        clubId: clubARes.club.id,
        title: 'Club A Live Session',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playersARes.players.map((p) => ({ playerId: p.id, displayName: p.name })),
        generateFirstRound: true,
      });
      const aliceSpLive = clubALive.players.find((p) => p.displayName === 'Alice A')!.id;
      const matchALive = clubALive.rounds[0]!.matches[0]!;
      const aliceInTeamALive = matchALive.teamA.includes(aliceSpLive);
      await apiJson(`/api/matches/${encodeURIComponent(matchALive.id)}/score`, 'PATCH', {
        teamAScore: aliceInTeamALive ? 18 : 21,
        teamBScore: aliceInTeamALive ? 21 : 18,
      });

      return {
        clubAId: clubARes.club.id,
        clubBId: clubBRes.club.id,
        clubBPlayers: playersBRes.players,
        clubALiveSessionId: clubALive.session.id,
      };
    });

    clubAId = seeded.clubAId;
    clubBId = seeded.clubBId;
    clubBPlayers = seeded.clubBPlayers;
    clubALiveSessionId = seeded.clubALiveSessionId;
  }, 30_000);

  afterAll(async () => {
    await hostCtx?.close().catch(() => {});
    await visitorCtx?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await stopServer(serverProc);
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('supports zero-PIN live & recent club session recaps with strict clubId isolation at 375px', async () => {
    // 1. Read-Only visitor opens /leaderboard/:clubA (no Host PIN)
    await visitorPage.goto(`${baseUrl}/leaderboard/${encodeURIComponent(clubAId)}`, {
      waitUntil: 'networkidle',
    });
    await waitVisible(visitorPage.getByRole('heading', { name: 'Club Alpha' }));
    await waitVisible(visitorPage.locator('header').getByText('Live', { exact: true }));
    await waitCount(visitorPage.getByRole('button', { name: /Read only|Host/i }), 0);
    await waitCount(visitorPage.getByRole('navigation', { name: 'Primary' }), 0);

    // Check bilingual ID/EN toggle on the Session tab label
    await visitorPage.getByRole('button', { name: 'ID', exact: true }).click();
    await waitVisible(visitorPage.getByRole('tab', { name: 'Sesi', exact: true }));
    await visitorPage.getByRole('tab', { name: 'Sesi', exact: true }).click();
    await waitVisible(visitorPage.getByRole('combobox', { name: 'Pilih sesi' }));
    await waitVisible(visitorPage.getByRole('button', { name: 'Bagikan recap', exact: true }));

    // Switch back to EN
    await visitorPage.getByRole('button', { name: 'EN', exact: true }).click();
    await waitVisible(visitorPage.getByRole('tab', { name: 'Session', exact: true }));

    // Verify Club A Live Session is auto-selected and Live scores (+3 / -3) appear
    const sessionSelect = visitorPage.getByRole('combobox', { name: 'Select session' });
    await waitVisible(sessionSelect);
    await expect.poll(() => sessionSelect.innerText()).toContain('Club A Live Session');
    await waitVisible(visitorPage.getByRole('button', { name: 'Share recap', exact: true }));
    await waitVisible(visitorPage.getByRole('button', { name: 'Share recap Alice A' }));
    await waitVisible(visitorPage.getByText('+3', { exact: true }));
    await assertNoHorizontalOverflow(visitorPage);

    // 2. Per-player quick share: click Alice A's share button -> ShareRecapSheet pre-selected to Alice A
    await visitorPage.getByRole('button', { name: 'Share recap Alice A' }).click();
    const recapDialog = visitorPage.getByRole('dialog', { name: 'Share recap' });
    await waitVisible(recapDialog);
    const playerSelect = recapDialog.getByRole('combobox', { name: 'Player' });
    expect((await playerSelect.innerText()).trim()).toBe('Alice A');

    // Verify canvas renders cleanly in Poster mode
    await assertCanvasRendered(visitorPage, false);

    // Switch to Transparent Overlay mode and verify clean alpha=0 corners + opaque foreground
    await recapDialog.getByRole('tab', { name: 'Transparent Overlay' }).click();
    await assertCanvasRendered(visitorPage, true);
    await assertNoHorizontalOverflow(visitorPage);

    // Close sheet
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // 3. Top-level Share recap CTA opens ShareRecapSheet cleanly
    await visitorPage.getByRole('button', { name: 'Share recap', exact: true }).click();
    await waitVisible(recapDialog);
    await assertCanvasRendered(visitorPage, true);
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    expect(visitorUnauthorized).toEqual([]);
    expect(visitorPaymentRequests).toEqual([]);

    // 4. Host ends Club A Live Session and starts an active session for Club B (Club B Live Session)
    await hostPage.evaluate(
      async ({ liveId, bId, bPlayers }) => {
        const endRes = await fetch(`/api/sessions/${encodeURIComponent(liveId)}`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ status: 'completed' }),
        });
        if (!endRes.ok) throw new Error(`End Club A live failed: ${endRes.status}`);

        const startBRes = await fetch('/api/sessions', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            clubId: bId,
            title: 'Club B Live Session',
            format: 'doubles',
            scheduleMode: 'round_by_round',
            courtCount: 1,
            players: bPlayers.map((p) => ({ playerId: p.id, displayName: p.name })),
            generateFirstRound: true,
          }),
        });
        if (!startBRes.ok) throw new Error(`Start Club B live failed: ${startBRes.status}`);
      },
      { liveId: clubALiveSessionId, bId: clubBId, bPlayers: clubBPlayers },
    );

    // 5. Read-Only visitor reloads /leaderboard/:clubA and opens Session tab
    await visitorPage.reload({ waitUntil: 'networkidle' });
    await waitVisible(visitorPage.getByRole('heading', { name: 'Club Alpha' }));
    // Strict clubId isolation: Club A must show NO Live badge even though Club B is live!
    await waitCount(visitorPage.locator('header').getByText('Live', { exact: true }), 0);

    await visitorPage.getByRole('tab', { name: 'Session', exact: true }).click();
    const sessionSelectAfter = visitorPage.getByRole('combobox', { name: 'Select session' });
    await waitVisible(sessionSelectAfter);
    // Newest ended session (Club A Live Session) is auto-selected
    await expect.poll(() => sessionSelectAfter.innerText()).toContain('Club A Live Session');
    await waitVisible(visitorPage.getByText('+3', { exact: true }));

    // 6. Open session dropdown -> ONLY Club A's 2 sessions appear (Club B NEVER leaks)
    await sessionSelectAfter.click();
    const listboxId = await sessionSelectAfter.getAttribute('aria-controls');
    expect(listboxId).toBeTruthy();
    const listbox = visitorPage.locator(`#${listboxId}`);
    await waitVisible(listbox);
    const options = listbox.getByRole('option');
    expect(await options.count()).toBe(2);
    const listboxText = await listbox.innerText();
    expect(listboxText).toContain('Club A Live Session');
    expect(listboxText).toContain('Club A Session 1');
    expect(listboxText).not.toContain('Club B Session 1');
    expect(listboxText).not.toContain('Club B Live Session');
    expect(listboxText).not.toContain('Live ·');

    // 7. Switch to Club A Session 1 -> leaderboard updates to Session 1's scores (+14)
    await listbox.getByRole('option', { name: /Club A Session 1/ }).click();
    await waitVisible(visitorPage.getByText('+14', { exact: true }));
    await waitCount(visitorPage.getByText('+3', { exact: true }), 0);

    // Open ShareRecapSheet for Alice A -> verify Session 1 snapshot (Alice A won 1W-0L!)
    await visitorPage.getByRole('button', { name: 'Share recap Alice A' }).click();
    await waitVisible(recapDialog);
    const playerSelectSess1 = recapDialog.getByRole('combobox', { name: 'Player' });
    expect((await playerSelectSess1.innerText()).trim()).toBe('Alice A');
    await playerSelectSess1.click();
    const playerListboxId = await playerSelectSess1.getAttribute('aria-controls');
    expect(playerListboxId).toBeTruthy();
    const aliceOptionText = await visitorPage
      .locator(`#${playerListboxId}`)
      .getByRole('option', { name: /Alice A/ })
      .innerText();
    expect(aliceOptionText).toContain('1W–0L');
    // Close player dropdown by selecting Alice A again
    await visitorPage
      .locator(`#${playerListboxId}`)
      .getByRole('option', { name: /Alice A/ })
      .click();

    await assertCanvasRendered(visitorPage, false);
    await assertNoHorizontalOverflow(visitorPage);
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Final mobile overflow check at 375px and 360px + zero errors/401/payment-accounts
    for (const width of [375, 360]) {
      await visitorPage.setViewportSize({ width, height: 667 });
      await assertNoHorizontalOverflow(visitorPage);
    }

    expect(visitorUnauthorized).toEqual([]);
    expect(visitorPaymentRequests).toEqual([]);
    expect(visitorErrors).toEqual([]);
  }, 60_000);
});


describe('Playwright 375px/360px CourtMatch Multi-Sport & Padel E2E (ZAY-68)', () => {
  let browser: Browser;
  let serverProc: ChildProcess | null = null;
  let tmpDir: string;
  let baseUrl: string;
  let hostCtx: BrowserContext;
  let playerCtx: BrowserContext;
  let hostPage: Page;
  let playerPage: Page;
  const hostErrors: string[] = [];
  const playerErrors: string[] = [];
  const playerPaymentRequests: string[] = [];

  async function assertNoHorizontalOverflow(page: Page, widths: number[] = [375, 360]) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 667 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    }
    await page.setViewportSize({ width: 375, height: 667 });
  }

  async function readCopiedSummary(page: Page): Promise<string> {
    await page.getByRole('button', { name: 'Copy summary' }).click();
    const fallbackArea = page.locator('textarea[readonly]');
    if (await fallbackArea.isVisible({ timeout: 400 }).catch(() => false)) {
      const value = await fallbackArea.inputValue();
      await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
      return value;
    }
    return page.evaluate(() => navigator.clipboard.readText());
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-e2e-padel-'));
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProc = await startCompiledServer({
      port,
      dbPath: path.join(tmpDir, 'e2e-padel.sqlite'),
      hostPin: '579135',
    });

    browser = await launchChromium();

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

    await hostCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });
    await playerCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });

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
  }, 30_000);

  afterAll(async () => {
    await hostCtx?.close().catch(() => {});
    await playerCtx?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await stopServer(serverProc);
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('verifies CourtMatch rebrand, Padel club/wizard, Social Mexicano, Tournament Bo3, Padel Cost Splitter, Sport Filters & ShareRecap at 375px/360px', async () => {
    // 1. CourtMatch rebrand: <title>, TopBar wordmark, zero horizontal overflow, no image in TopBar
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
    expect(await hostPage.title()).toBe('CourtMatch — Badminton & Padel');
    await waitVisible(hostPage.locator('header h1', { hasText: 'CourtMatch' }));
    expect(await hostPage.locator('header img').count()).toBe(0);
    await assertNoHorizontalOverflow(hostPage, [375, 360]);

    // Unlock Host PIN
    await hostPage.getByRole('button', { name: 'Read only' }).click();
    await enterPinInModal(hostPage, '579135');
    await waitVisible(hostPage.getByRole('button', { name: 'Host' }));

    // 2. Club defaultSport (Padel) creation + edit + helper note
    await hostPage
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('button', { name: 'Players' })
      .click();
    await hostPage.getByRole('button', { name: 'New club' }).click();
    const clubDialog = hostPage.getByRole('dialog', { name: 'New club' });
    await waitVisible(clubDialog);
    await clubDialog.locator('#club-form-name').fill('Dpro Padel Club');
    await waitVisible(
      clubDialog.getByText('Default for new sessions. Existing sessions keep their sport.'),
    );
    await clubDialog
      .getByRole('tablist', { name: 'Main sport' })
      .getByRole('tab', { name: 'Padel', exact: true })
      .click();
    await clubDialog.getByRole('button', { name: 'Save' }).click();
    await clubDialog.waitFor({ state: 'hidden', timeout: 5000 });
    await waitVisible(hostPage.getByText('Dpro Padel Club'));

    // Edit club -> verify Padel preselected + helper note, toggle to Badminton & back to Padel
    const clubActionsBtn = hostPage.getByRole('button', { name: 'Club actions' });
    await clubActionsBtn.click();
    const clubMenuId = await clubActionsBtn.getAttribute('aria-controls');
    expect(clubMenuId).toBeTruthy();
    await hostPage.locator(`#${clubMenuId}`).getByRole('menuitem', { name: 'Edit club' }).click();
    const editClubDialog = hostPage.getByRole('dialog', { name: 'Edit club' });
    await waitVisible(editClubDialog);
    expect(
      await editClubDialog
        .getByRole('tablist', { name: 'Main sport' })
        .getByRole('tab', { name: 'Padel', exact: true })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await waitVisible(
      editClubDialog.getByText('Default for new sessions. Existing sessions keep their sport.'),
    );
    await editClubDialog
      .getByRole('tablist', { name: 'Main sport' })
      .getByRole('tab', { name: 'Badminton', exact: true })
      .click();
    await editClubDialog.getByRole('button', { name: 'Save' }).click();
    await editClubDialog.waitFor({ state: 'hidden', timeout: 5000 });

    await clubActionsBtn.click();
    const clubMenuId2 = await clubActionsBtn.getAttribute('aria-controls');
    await hostPage.locator(`#${clubMenuId2}`).getByRole('menuitem', { name: 'Edit club' }).click();
    await waitVisible(editClubDialog);
    expect(
      await editClubDialog
        .getByRole('tablist', { name: 'Main sport' })
        .getByRole('tab', { name: 'Badminton', exact: true })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await editClubDialog
      .getByRole('tablist', { name: 'Main sport' })
      .getByRole('tab', { name: 'Padel', exact: true })
      .click();
    await editClubDialog.getByRole('button', { name: 'Save' }).click();
    await editClubDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Bulk add 4 Padel players
    await hostPage.getByRole('button', { name: 'Add player' }).click();
    const addPlayerDialog = hostPage.getByRole('dialog', { name: 'Add player' });
    await addPlayerDialog.getByRole('tab', { name: 'Paste many names' }).click();
    await addPlayerDialog.locator('textarea').fill('Raka\nBudi\nCandra\nDodi');
    await addPlayerDialog.getByRole('button', { name: 'Save' }).click();
    await addPlayerDialog.waitFor({ state: 'hidden', timeout: 5000 });
    await waitVisible(hostPage.getByText('Raka'));

    // Capture clubId via API for later public /leaderboard/:clubId verification
    const padelClubId = await hostPage.evaluate(async () => {
      const res = await fetch('/api/clubs');
      const data = (await res.json()) as { clubs: { id: string; name: string }[] };
      return data.clubs.find((c) => c.name === 'Dpro Padel Club')!.id;
    });

    // 3. New Session Wizard: preselected Padel, sport switch resets + toast, Singles + Mexicano guard
    await hostPage.getByRole('tab', { name: 'New session' }).click();
    await hostPage.getByRole('button', { name: 'Select all' }).click();
    await hostPage.getByRole('button', { name: 'Next' }).click();

    const sportTabs = hostPage.getByRole('tablist', { name: 'Sport' });
    await waitVisible(sportTabs);
    expect(
      await sportTabs.getByRole('tab', { name: 'Padel', exact: true }).getAttribute('aria-selected'),
    ).toBe('true');

    // Switch Padel -> Badminton -> verify toast & Badminton default
    await sportTabs.getByRole('tab', { name: 'Badminton', exact: true }).click();
    await waitVisible(hostPage.getByText('Rules updated for Badminton.'));

    // Switch Badminton -> Padel -> verify toast & Padel defaults
    await sportTabs.getByRole('tab', { name: 'Padel', exact: true }).click();
    await waitVisible(hostPage.getByText('Rules updated for Padel.'));

    // Select Mexicano, then switch Format -> Singles -> auto-revert + disabled Mexicano card
    await hostPage.getByRole('button', { name: /Mexicano/ }).click();
    await hostPage
      .getByRole('tablist', { name: 'Format' })
      .getByRole('tab', { name: 'Singles', exact: true })
      .click();
    await waitVisible(hostPage.getByText('Singles selected. Switched to Americano.'));
    const mexicanoCard = hostPage.getByRole('button', { name: /Mexicano/ });
    expect(await mexicanoCard.getAttribute('aria-disabled')).toBe('true');
    await waitVisible(mexicanoCard.getByText('Doubles only'));

    // Switch back to Doubles, pick Mexicano, review & start
    await hostPage
      .getByRole('tablist', { name: 'Format' })
      .getByRole('tab', { name: 'Doubles', exact: true })
      .click();
    await hostPage.getByRole('button', { name: /Mexicano/ }).click();
    await assertNoHorizontalOverflow(hostPage, [360]);
    await hostPage.getByRole('button', { name: 'Next' }).click();

    await waitVisible(hostPage.getByText('Social Padel'));
    await waitVisible(hostPage.getByText('24 pts'));
    await hostPage.locator('#session-title').fill('Padel Mexicano E2E');
    await hostPage.getByRole('button', { name: 'Generate first round' }).click();
    await waitVisible(hostPage.getByText('Court 1'), 10_000);

    const mexicanoSessionId = await hostPage.evaluate(async () => {
      const res = await fetch('/api/sessions/active');
      const data = (await res.json()) as { session: { id: string } };
      return data.session.id;
    });

    // 4. Social Padel Mexicano: auto-complement, neutral Draw (12-12), Round 2+ Mexicano hint
    await hostPage.getByRole('button', { name: 'Enter score' }).click();
    const scoreDialog = hostPage.getByRole('dialog');
    await waitVisible(scoreDialog.getByText('Team B fills in automatically (24 total points).'));
    await scoreDialog.getByRole('button', { name: '12', exact: true }).first().click();
    await waitVisible(scoreDialog.getByText('Draw 12–12'));
    await waitVisible(scoreDialog.getByText('Draws are allowed. Both teams keep their points.'));
    await scoreDialog.getByRole('button', { name: 'Save score' }).click();
    await scoreDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Neutral Draw badge on Live court card
    await waitVisible(hostPage.getByText('Draw', { exact: true }));

    // Generate Round 2 -> Mexicano toast + Round 2+ Mexicano hint caption
    await hostPage.getByRole('button', { name: 'Next round' }).click();
    await waitVisible(hostPage.getByText('Round 2 paired from the live standings.'));
    await waitVisible(
      hostPage.getByText('Round 2 pairings: #1 + #4 vs #2 + #3 from the live standings.'),
    );

    // Read-Only player also sees Round 2 Mexicano hint caption with zero Host buttons
    await playerPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await waitVisible(
      playerPage.getByText('Round 2 pairings: #1 + #4 vs #2 + #3 from the live standings.'),
    );
    await waitCount(playerPage.getByRole('button', { name: 'Enter score' }), 0);

    // Score Round 2 (15 - 9 auto-complement)
    await hostPage.getByRole('button', { name: 'Enter score' }).click();
    await scoreDialog.getByRole('button', { name: '15', exact: true }).first().click();
    await scoreDialog.getByRole('button', { name: 'Save score' }).click();
    await scoreDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // 8. CourtMatch 9:16 ShareRecapSheet on Social Padel Mexicano
    await hostPage
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('button', { name: 'Ranking' })
      .click();
    await waitVisible(hostPage.getByText(/Padel · Mexicano/));
    await waitVisible(hostPage.getByRole('columnheader', { name: 'D', exact: true }));
    await hostPage.getByRole('button', { name: 'Share recap', exact: true }).click();
    const recapDialog = hostPage.getByRole('dialog', { name: 'Share recap' });
    await waitVisible(recapDialog);
    const recapCanvas = recapDialog.getByTestId('recap-preview-canvas');
    expect(await recapCanvas.getAttribute('data-sport')).toBe('padel');
    expect(await recapCanvas.getAttribute('data-pill')).toBe('PADEL · MEXICANO');
    expect((await recapDialog.innerText()).toLowerCase()).not.toContain('shuttlecock');

    const [padelPngDownload] = await Promise.all([
      hostPage.waitForEvent('download'),
      recapDialog.getByRole('button', { name: 'Save PNG' }).click(),
    ]);
    expect(padelPngDownload.suggestedFilename()).toMatch(/^courtmatch-recap-.*\.png$/);
    const padelPngPath = path.join(tmpDir, padelPngDownload.suggestedFilename());
    await padelPngDownload.saveAs(padelPngPath);
    expect(fs.readFileSync(padelPngPath).subarray(0, 4)).toEqual(
      Buffer.from([0x89, 0x50, 0x4e, 0x47]),
    );
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // 6. Cost Splitter Padel labels + By can default + Read-Only privacy
    await hostPage.goto(`${baseUrl}/cost/${encodeURIComponent(mexicanoSessionId)}`, {
      waitUntil: 'networkidle',
    });
    await waitVisible(hostPage.getByText('Padel balls'));
    expect(
      await hostPage.getByRole('tab', { name: 'By can', exact: true }).getAttribute('aria-selected'),
    ).toBe('true');
    await waitVisible(hostPage.getByText('Cans used'));
    await waitVisible(hostPage.getByText('Price per can'));
    await waitVisible(hostPage.getByText('Extras (racket rental, drinks…)'));
    expect(await hostPage.locator('#cost-notes').getAttribute('placeholder')).toBe(
      'e.g. Racket rental',
    );
    expect((await hostPage.evaluate(() => document.body.innerText)).toLowerCase()).not.toContain(
      'shuttlecock',
    );

    await hostPage.locator('#cost-court').fill('200000');
    await hostPage.locator('#cost-unit').fill('90000');
    // Increment cans qty to 2
    const qtyInput = hostPage.locator('input[type="number"]').nth(1);
    await qtyInput.fill('2');
    await hostPage.getByRole('button', { name: 'Save' }).click();
    await waitVisible(hostPage.getByText(/380[.,]000/));

    const padelCostSummary = await readCopiedSummary(hostPage);
    expect(padelCostSummary).toContain('Padel balls');
    expect(padelCostSummary).toContain('By can');
    expect(padelCostSummary.toLowerCase()).not.toContain('shuttlecock');

    // Read-Only visitor on Padel Cost Splitter: adaptive labels, ZERO payment accounts UI/API
    await playerPage.goto(`${baseUrl}/cost/${encodeURIComponent(mexicanoSessionId)}`, {
      waitUntil: 'networkidle',
    });
    await waitVisible(playerPage.getByText(/Padel balls/));
    await waitCount(playerPage.getByRole('heading', { name: /Transfer accounts/i }), 0);
    expect(playerPaymentRequests).toEqual([]);
    await assertNoHorizontalOverflow(playerPage, [375, 360]);

    // End Mexicano session -> verify HistoryDetailPage shows Draw badge & 12–12
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await hostPage.getByRole('button', { name: 'End session' }).click();
    await hostPage.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click();
    await waitVisible(hostPage.getByText(/Padel · Social Padel · Mexicano/));
    await waitVisible(hostPage.getByText('12–12'));
    await waitVisible(hostPage.getByText('Draw', { exact: true }));

    // 5. Tournament Padel Best of 3: Live Point (+1, 0/15/30/40, Undo, Save progress in Read-Only) AND Final Score quick entry
    await hostPage.goto(`${baseUrl}/players/new`, { waitUntil: 'networkidle' });
    await hostPage.getByRole('button', { name: 'Select all' }).click();
    await hostPage.getByRole('button', { name: 'Next' }).click();
    await hostPage
      .getByRole('tablist', { name: 'Scoring style' })
      .getByRole('tab', { name: 'Tournament Padel', exact: true })
      .click();
    await hostPage.getByRole('radio', { name: /Best of 3/ }).click();
    await waitVisible(hostPage.getByText('10-point Super Tiebreak in Set 3'));
    await hostPage.getByRole('button', { name: 'Next' }).click();
    await waitVisible(hostPage.getByText('Tournament Padel'));
    await hostPage.locator('#session-title').fill('Padel Tourney Bo3 E2E');
    await hostPage.getByRole('button', { name: 'Generate first round' }).click();
    await waitVisible(hostPage.getByText('Court 1'), 10_000);

    // 5a. Live Point entry -> +1 Team A (15, 30, 40), +1 Team B (15, 30), Undo (30->15), +1 Team B (30), Save progress
    await hostPage.getByRole('button', { name: 'Enter score' }).click();
    const tourneyDialog = hostPage.getByRole('dialog');
    await waitVisible(tourneyDialog.getByRole('button', { name: '+1 Team A' }));
    await tourneyDialog.getByRole('button', { name: '+1 Team A' }).click();
    await waitVisible(tourneyDialog.getByText('15', { exact: true }));
    await tourneyDialog.getByRole('button', { name: '+1 Team A' }).click();
    await waitVisible(tourneyDialog.getByText('30', { exact: true }));
    await tourneyDialog.getByRole('button', { name: '+1 Team A' }).click();
    await waitVisible(tourneyDialog.getByText('40', { exact: true }));

    await tourneyDialog.getByRole('button', { name: '+1 Team B' }).click();
    await tourneyDialog.getByRole('button', { name: '+1 Team B' }).click();
    await waitVisible(tourneyDialog.getByText('30', { exact: true }));

    // Undo last point -> rolls Team B back from 30 to 15
    await tourneyDialog.getByRole('button', { name: 'Undo last point' }).click();
    await waitVisible(tourneyDialog.getByText('15', { exact: true }));
    await tourneyDialog.getByRole('button', { name: '+1 Team B' }).click();
    await waitVisible(tourneyDialog.getByText('30', { exact: true }));

    await tourneyDialog.getByRole('button', { name: 'Save progress' }).click();
    await waitVisible(hostPage.getByText('Progress saved'));
    await tourneyDialog.getByRole('button', { name: 'Close' }).click();
    await tourneyDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Read-Only Player sees live tournament progress (40 / 30 + Playing) with zero Host controls
    await playerPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await waitVisible(playerPage.getByText('40', { exact: true }));
    await waitVisible(playerPage.getByText('30', { exact: true }));
    await waitVisible(playerPage.getByText('Playing', { exact: true }));
    await waitCount(playerPage.getByRole('button', { name: /Enter score|Edit score/i }), 0);
    await assertNoHorizontalOverflow(playerPage, [375, 360]);

    // 5b. Switch to Final Score quick set entry (confirm discard live progress), test inline validation + Set 3 Super Tiebreak
    await hostPage.getByRole('button', { name: /Enter score|Edit score/i }).click();
    await waitVisible(tourneyDialog);
    await tourneyDialog.getByRole('tab', { name: 'Final Score', exact: true }).click();
    const discardDialog = hostPage.getByRole('alertdialog');
    await waitVisible(discardDialog);
    await discardDialog.getByRole('button', { name: 'Switch to final score' }).click();

    // Invalid Set 1 (6-5) -> inline validation error & Save disabled
    await tourneyDialog.getByLabel('Set 1 Team A').fill('6');
    await tourneyDialog.getByLabel('Set 1 Team B').fill('5');
    await waitVisible(tourneyDialog.getByText("That's not a finished set score."));
    expect(
      await tourneyDialog.getByRole('button', { name: 'Save final score' }).isDisabled(),
    ).toBe(true);

    // Valid split 1-1 -> Set 3 Super Tiebreak auto-appears
    await tourneyDialog.getByLabel('Set 1 Team B').fill('4');
    await tourneyDialog.getByLabel('Set 2 Team A').fill('3');
    await tourneyDialog.getByLabel('Set 2 Team B').fill('6');
    await waitVisible(tourneyDialog.getByText('Set 3 · 10-pt Super Tiebreak'));
    await tourneyDialog.getByLabel('Set 3 Team A').fill('10');
    await tourneyDialog.getByLabel('Set 3 Team B').fill('7');
    await waitVisible(tourneyDialog.getByText(/win 2-1/));

    await tourneyDialog.getByRole('button', { name: 'Save final score' }).click();
    await tourneyDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Live court card shows compact set strip 6-4 · 3-6 · 10-7
    await waitVisible(hostPage.getByText('6-4 · 3-6 · 10-7'));

    // Ranking This session shows Set +/- + expanded lb.row_sets + ShareRecap PADEL · TOURNEY
    await hostPage
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('button', { name: 'Ranking' })
      .click();
    await waitVisible(hostPage.getByRole('columnheader', { name: 'Set +/-', exact: true }));
    await hostPage.locator('tbody tr').first().click();
    await waitVisible(hostPage.getByText(/Sets 2–1 · Games 10–10/));
    await hostPage.getByRole('button', { name: 'Share recap', exact: true }).click();
    await waitVisible(recapDialog);
    expect(await recapDialog.getByTestId('recap-preview-canvas').getAttribute('data-pill')).toBe(
      'PADEL · TOURNEY',
    );
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // End Tournament Padel session -> HistoryDetailPage shows Tournament metadata + set line
    await hostPage
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('button', { name: 'Live' })
      .click();
    await hostPage.getByRole('button', { name: 'End session' }).click();
    await hostPage.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click();
    await waitVisible(hostPage.getByText(/Padel · Tournament Padel · Best of 3 · Golden Point/));
    await waitVisible(hostPage.getByText('6-4 · 3-6 · 10-7'));

    // 7a. Sport-filtered Ranking All-time (no "All" option, lb.empty_sport on Badminton)
    await hostPage.goto(`${baseUrl}/ranking`, { waitUntil: 'networkidle' });
    await hostPage.getByRole('tab', { name: 'All-time', exact: true }).click();
    const rankingSportTabs = hostPage.getByRole('tablist', { name: 'Sport' });
    await waitVisible(rankingSportTabs);
    expect(await rankingSportTabs.getByRole('tab').count()).toBe(2);
    await rankingSportTabs.getByRole('tab', { name: 'Padel', exact: true }).click();
    await waitVisible(hostPage.getByText('Raka'));
    await rankingSportTabs.getByRole('tab', { name: 'Badminton', exact: true }).click();
    await waitVisible(hostPage.getByText('No finished matches for this sport yet.'));
    await waitVisible(rankingSportTabs);
    await assertNoHorizontalOverflow(hostPage, [375, 360]);

    // 7b. Sport-filtered History Session Archive directly (NO duplicate All-time ranking tab) at 360px
    await hostPage.goto(`${baseUrl}/history`, { waitUntil: 'networkidle' });
    await hostPage.setViewportSize({ width: 360, height: 667 });
    await waitCount(hostPage.getByRole('tab', { name: /All-time ranking|Peringkat total/i }), 0);
    await waitCount(hostPage.getByRole('tab', { name: /^Sessions$|^Sesi$/ }), 0);
    const historySportTabs = hostPage.getByRole('tablist', { name: 'Sport' });
    await waitVisible(historySportTabs);
    await historySportTabs.getByRole('tab', { name: 'Padel', exact: true }).click();
    await waitVisible(hostPage.getByText('Padel Mexicano E2E'));
    await waitVisible(hostPage.getByText('Mexicano', { exact: true }));
    await waitVisible(hostPage.getByText('Padel Tourney Bo3 E2E'));
    await assertNoHorizontalOverflow(hostPage, [360]);

    // 7c. Public /leaderboard/:clubId: defaults to club.defaultSport (Padel), lb.empty_sport on Badminton, filter persists across 5s polling, Session meta includes sport
    await playerPage.goto(`${baseUrl}/leaderboard/${encodeURIComponent(padelClubId)}`, {
      waitUntil: 'networkidle',
    });
    await waitVisible(playerPage.getByRole('heading', { name: 'Dpro Padel Club' }));
    const publicSportTabs = playerPage.getByRole('tablist', { name: 'Sport' });
    await waitVisible(publicSportTabs);
    await expect
      .poll(() =>
        publicSportTabs.getByRole('tab', { name: 'Padel', exact: true }).getAttribute('aria-selected'),
      )
      .toBe('true');
    await waitVisible(playerPage.getByText('Raka'));

    // Switch to Badminton -> lb.empty_sport single card (filter stays visible)
    await publicSportTabs.getByRole('tab', { name: 'Badminton', exact: true }).click();
    await waitVisible(playerPage.getByText('No finished matches for this sport yet.'));
    await waitVisible(publicSportTabs);

    // Wait across a 5s active-session poll cycle -> verify Badminton stays selected
    await playerPage.waitForTimeout(5600);
    expect(
      await publicSportTabs
        .getByRole('tab', { name: 'Badminton', exact: true })
        .getAttribute('aria-selected'),
    ).toBe('true');
    await waitVisible(playerPage.getByText('No finished matches for this sport yet.'));

    // Session tab: picker option meta & header metadata include Padel
    await playerPage.getByRole('tab', { name: 'Session', exact: true }).click();
    const pubSessionSelect = playerPage.getByRole('combobox', { name: 'Select session' });
    await waitVisible(pubSessionSelect);
    await waitVisible(playerPage.getByText(/Padel ·/));
    await pubSessionSelect.click();
    const pubListboxId = await pubSessionSelect.getAttribute('aria-controls');
    expect(pubListboxId).toBeTruthy();
    const pubListboxText = await playerPage.locator(`#${pubListboxId}`).innerText();
    expect(pubListboxText).toContain('Padel ·');
    await playerPage.locator(`#${pubListboxId}`).getByRole('option').first().click();

    await assertNoHorizontalOverflow(playerPage, [375, 360]);

    const unexpectedHostErrors = hostErrors.filter((e) => !e.includes('401 (Unauthorized)'));
    const unexpectedPlayerErrors = playerErrors.filter((e) => !e.includes('401 (Unauthorized)'));
    expect(unexpectedHostErrors).toEqual([]);
    expect(unexpectedPlayerErrors).toEqual([]);
    expect(playerPaymentRequests).toEqual([]);
  }, 120_000);
});

describe('Playwright 375px/360px Direct Session Leaderboard Share Link (ZAY-73)', () => {
  let browser: Browser;
  let serverProc: ChildProcess | null = null;
  let tmpDir: string;
  let baseUrl: string;
  let hostCtx: BrowserContext;
  let visitorCtx: BrowserContext;
  let hostPage: Page;
  let visitorPage: Page;
  const hostErrors: string[] = [];
  const visitorErrors: string[] = [];
  const visitorPageErrors: string[] = [];
  const visitorPaymentRequests: string[] = [];
  const visitorUnauthorized: string[] = [];

  async function assertNoHorizontalOverflow(page: Page, widths: number[] = [375, 360]) {
    for (const width of widths) {
      await page.setViewportSize({ width, height: 667 });
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth > window.innerWidth,
      );
      expect(overflow, `horizontal overflow at ${width}px`).toBe(false);
    }
    await page.setViewportSize({ width: 375, height: 667 });
  }

  async function assertTouchTargetsAtLeast44(page: Page) {
    const violations = await page.evaluate(() => {
      const bad: string[] = [];
      const els = Array.from(document.querySelectorAll<HTMLElement>('button, a[href]'));
      for (const el of els) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        if (rect.height < 43.5 || rect.width < 43.5) {
          bad.push(
            `${el.tagName} "${(el.getAttribute('aria-label') || el.innerText || '').trim()}" ${Math.round(rect.width)}x${Math.round(rect.height)}`,
          );
        }
      }
      return bad;
    });
    expect(violations).toEqual([]);
  }

  async function assertCanvasRendered(page: Page) {
    const canvas = page.getByTestId('recap-preview-canvas');
    await waitVisible(canvas);
    await expect
      .poll(
        () =>
          canvas.evaluate((el) => {
            const c = el as HTMLCanvasElement;
            if (c.width !== 1080 || c.height !== 1920) return false;
            const ctx = c.getContext('2d');
            if (!ctx) return false;
            const data = ctx.getImageData(0, 0, c.width, c.height).data;
            for (let i = 3; i < data.length; i += 400) {
              if ((data[i] ?? 0) > 100) return true;
            }
            return false;
          }),
        { timeout: 5000 },
      )
      .toBe(true);
  }

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cm-e2e-zay73-'));
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProc = await startCompiledServer({
      port,
      dbPath: path.join(tmpDir, 'e2e-zay73.sqlite'),
      hostPin: '737373',
    });

    browser = await launchChromium();

    hostCtx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      locale: 'en-US',
    });
    visitorCtx = await browser.newContext({
      viewport: { width: 375, height: 667 },
      hasTouch: true,
      locale: 'en-US',
    });

    await hostCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });
    await visitorCtx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: baseUrl });

    await visitorCtx.addInitScript(() => {
      window.addEventListener('securitypolicyviolation', (e) => {
        console.error(`CSP violation: ${e.violatedDirective} ${e.blockedURI}`);
      });
    });

    hostPage = await hostCtx.newPage();
    visitorPage = await visitorCtx.newPage();

    hostPage.on('pageerror', (err) => hostErrors.push(`pageerror: ${err.message}`));
    hostPage.on('console', (msg) => {
      if (msg.type() === 'error') hostErrors.push(`console.error: ${msg.text()}`);
    });
    visitorPage.on('pageerror', (err) => {
      visitorPageErrors.push(`pageerror: ${err.message}`);
      visitorErrors.push(`pageerror: ${err.message}`);
    });
    visitorPage.on('console', (msg) => {
      if (msg.type() === 'error') visitorErrors.push(`console.error: ${msg.text()}`);
    });
    visitorPage.on('request', (req) => {
      if (req.url().includes('/api/payment-accounts') || req.url().includes('payment-accounts')) {
        visitorPaymentRequests.push(`${req.method()} ${req.url()}`);
      }
    });
    visitorPage.on('response', (res) => {
      if (res.status() === 401) {
        visitorUnauthorized.push(`${res.status()} ${res.url()}`);
      }
    });
  }, 30_000);

  afterAll(async () => {
    await hostCtx?.close().catch(() => {});
    await visitorCtx?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await stopServer(serverProc);
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('supports canonical /leaderboard/session/:id links, clean Club Hub, unified Club/Session link labels, and shared SessionLeaderboardTable at 360px/375px', async () => {
    // Unlock Host and seed two clubs (Club Alpha & Club Beta) + an earlier completed session for Club Alpha + an active unscored session
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await hostPage.getByRole('button', { name: 'Read only' }).click();
    await enterPinInModal(hostPage, '737373');
    await waitVisible(hostPage.getByRole('button', { name: 'Host' }));

    const seeded = await hostPage.evaluate(async () => {
      async function apiJson<T>(url: string, method: string, body?: unknown): Promise<T> {
        const res = await fetch(url, {
          method,
          headers: body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
          body: body !== undefined ? JSON.stringify(body) : undefined,
        });
        if (!res.ok) throw new Error(`${method} ${url} failed: ${res.status} ${await res.text()}`);
        return (await res.json()) as T;
      }

      const clubA = await apiJson<{ club: { id: string } }>('/api/clubs', 'POST', {
        name: 'Club Shuttle Alpha',
      });
      const clubB = await apiJson<{ club: { id: string } }>('/api/clubs', 'POST', {
        name: 'Club Shuttle Beta',
      });

      const playersA = await apiJson<{ players: { id: string; name: string }[] }>(
        `/api/clubs/${encodeURIComponent(clubA.club.id)}/players`,
        'POST',
        {
          players: [{ name: 'Ayu' }, { name: 'Bima' }, { name: 'Citra' }, { name: 'Danu' }],
        },
      );
      const playersB = await apiJson<{ players: { id: string; name: string }[] }>(
        `/api/clubs/${encodeURIComponent(clubB.club.id)}/players`,
        'POST',
        {
          players: [{ name: 'Edo' }, { name: 'Fina' }, { name: 'Gilang' }, { name: 'Hani' }],
        },
      );

      interface Snap {
        session: { id: string };
        players: { id: string; displayName: string }[];
        rounds: { matches: { id: string; teamA: string[]; teamB: string[] }[] }[];
      }

      // Earlier completed session for Club Alpha (for deep-link test)
      const earlierSess = await apiJson<Snap>('/api/sessions', 'POST', {
        clubId: clubA.club.id,
        title: 'Alpha Earlier Completed',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playersA.players.map((p) => ({ playerId: p.id, displayName: p.name })),
        generateFirstRound: true,
      });
      const earlierMatch = earlierSess.rounds[0]!.matches[0]!;
      await apiJson(`/api/matches/${encodeURIComponent(earlierMatch.id)}/score`, 'PATCH', {
        teamAScore: 21,
        teamBScore: 9,
      });
      await apiJson(`/api/sessions/${encodeURIComponent(earlierSess.session.id)}`, 'PATCH', {
        status: 'completed',
      });

      // Completed session for Club Beta (must NEVER leak into Club Alpha deep link)
      const clubBSess = await apiJson<Snap>('/api/sessions', 'POST', {
        clubId: clubB.club.id,
        title: 'Beta Secret Session',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playersB.players.map((p) => ({ playerId: p.id, displayName: p.name })),
        generateFirstRound: true,
      });
      const betaMatch = clubBSess.rounds[0]!.matches[0]!;
      await apiJson(`/api/matches/${encodeURIComponent(betaMatch.id)}/score`, 'PATCH', {
        teamAScore: 21,
        teamBScore: 15,
      });
      await apiJson(`/api/sessions/${encodeURIComponent(clubBSess.session.id)}`, 'PATCH', {
        status: 'completed',
      });

      // Active Club Alpha session (initially 0 scored matches!)
      const activeSess = await apiJson<Snap>('/api/sessions', 'POST', {
        clubId: clubA.club.id,
        title: 'Alpha Friday Night',
        format: 'doubles',
        scheduleMode: 'round_by_round',
        courtCount: 1,
        players: playersA.players.map((p) => ({ playerId: p.id, displayName: p.name })),
        generateFirstRound: true,
      });

      return {
        clubAId: clubA.club.id,
        clubBId: clubB.club.id,
        earlierSessionId: earlierSess.session.id,
        clubBSessionId: clubBSess.session.id,
        activeSessionId: activeSess.session.id,
        activeMatchId: activeSess.rounds[0]!.matches[0]!.id,
      };
    });

    const expectedSessionUrl = `${baseUrl}/leaderboard/session/${encodeURIComponent(seeded.activeSessionId)}`;
    const expectedClubUrl = `${baseUrl}/leaderboard/${encodeURIComponent(seeded.clubAId)}`;

    // a1) Active club session BEFORE match 1 is scored:
    // Session link button exists on LivePage (Host + Read-Only) and RankingPage ("This session")
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await waitVisible(hostPage.getByRole('heading', { name: 'Alpha Friday Night' }));
    const liveShareBtn = hostPage.getByRole('button', { name: 'Session link' });
    await waitVisible(liveShareBtn);
    await liveShareBtn.click();
    await waitVisible(hostPage.getByText('Session leaderboard link copied.'));
    expect(await hostPage.evaluate(() => navigator.clipboard.readText())).toBe(expectedSessionUrl);
    await assertNoHorizontalOverflow(hostPage, [360, 375]);

    // Read-Only visitor on LivePage also sees Session link button cleanly at 360px
    await visitorPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await waitVisible(visitorPage.getByRole('button', { name: 'Session link' }));
    await assertNoHorizontalOverflow(visitorPage, [360, 375]);

    // RankingPage ("This session") BEFORE match 1 is scored also has Session link button
    await hostPage
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('button', { name: 'Ranking' })
      .click();
    await waitVisible(hostPage.getByText('No finished matches yet.'));
    const rankingShareBtn = hostPage.getByRole('button', { name: 'Session link' });
    await waitVisible(rankingShareBtn);
    await rankingShareBtn.click();
    expect(await hostPage.evaluate(() => navigator.clipboard.readText())).toBe(expectedSessionUrl);

    // RankingPage ("All-time") Club link button copies /leaderboard/:clubId distinctly from Session link
    await hostPage.getByRole('tab', { name: 'All-time', exact: true }).click();
    const clubCombo = hostPage.getByRole('combobox', { name: 'Club' });
    await waitVisible(clubCombo);
    await clubCombo.click();
    const clubListboxId = await clubCombo.getAttribute('aria-controls');
    expect(clubListboxId).toBeTruthy();
    await hostPage
      .locator(`#${clubListboxId}`)
      .getByRole('option', { name: /Club Shuttle Alpha/ })
      .click();
    const rankingClubLinkBtn = hostPage.getByRole('button', { name: 'Club link', exact: true });
    await waitVisible(rankingClubLinkBtn);
    await rankingClubLinkBtn.click();
    await waitVisible(hostPage.getByText('Leaderboard link copied'));
    expect(await hostPage.evaluate(() => navigator.clipboard.readText())).toBe(expectedClubUrl);

    // PlayersPage: Host Club actions dropdown has "Club link" & Read-Only icon button has "Club link"
    await hostPage
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('button', { name: 'Players' })
      .click();
    const clubActionsBtn = hostPage.getByRole('button', { name: 'Club actions' });
    await waitVisible(clubActionsBtn);
    await clubActionsBtn.click();
    const clubMenuId = await clubActionsBtn.getAttribute('aria-controls');
    expect(clubMenuId).toBeTruthy();
    const clubLinkMenuItem = hostPage
      .locator(`#${clubMenuId}`)
      .getByRole('menuitem', { name: 'Club link', exact: true });
    await waitVisible(clubLinkMenuItem);
    await clubLinkMenuItem.click();
    expect(await hostPage.evaluate(() => navigator.clipboard.readText())).toBe(expectedClubUrl);

    await visitorPage
      .getByRole('navigation', { name: 'Primary' })
      .getByRole('button', { name: 'Players' })
      .click();
    const visitorClubLinkBtn = visitorPage.getByRole('button', { name: 'Club link', exact: true });
    await waitVisible(visitorClubLinkBtn);
    await visitorClubLinkBtn.click();
    expect(await visitorPage.evaluate(() => navigator.clipboard.readText())).toBe(expectedClubUrl);

    // Open /leaderboard/session/:sessionId while 0 matches scored -> Live badge, Session link, empty card
    await visitorPage.goto(expectedSessionUrl, { waitUntil: 'networkidle' });
    await waitVisible(visitorPage.getByRole('heading', { name: 'Alpha Friday Night' }));
    await waitVisible(visitorPage.locator('header').getByText('Live', { exact: true }));
    await waitVisible(visitorPage.getByText('No finished matches yet.'));
    await waitVisible(visitorPage.getByRole('button', { name: 'Session link' }));
    await waitVisible(visitorPage.getByRole('link', { name: 'All-time club' }));
    await waitCount(visitorPage.getByRole('button', { name: /Read only|Host/i }), 0);
    await waitCount(visitorPage.getByRole('navigation', { name: 'Primary' }), 0);

    // Score match 1 via API, then reload /leaderboard/session/:sessionId in Read-Only visitor
    await hostPage.evaluate(async (matchId) => {
      const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/score`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ teamAScore: 21, teamBScore: 14 }),
      });
      if (!res.ok) throw new Error(`score failed: ${res.status}`);
    }, seeded.activeMatchId);

    // a2) Active scored club session on /leaderboard/session/:sessionId:
    // Live badge, All-time club pill, SessionLeaderboardTable + row expand, header & per-player Share Recap 9:16 canvas
    await visitorPage.goto(expectedSessionUrl, { waitUntil: 'networkidle' });
    await waitVisible(visitorPage.getByRole('heading', { name: 'Alpha Friday Night' }));
    await waitVisible(visitorPage.locator('header').getByText('Live', { exact: true }));
    await waitVisible(visitorPage.getByRole('link', { name: 'All-time club' }));
    await waitVisible(visitorPage.getByText('+7', { exact: true }));
    await visitorPage.locator('tbody tr').first().click();
    await waitVisible(visitorPage.getByText(/GP: 1 · 21–14/));

    // Session link button on standalone page works & copies full URL
    await visitorPage.getByRole('button', { name: 'Session link' }).click();
    await waitVisible(visitorPage.getByText('Session leaderboard link copied.'));
    expect(await visitorPage.evaluate(() => navigator.clipboard.readText())).toBe(expectedSessionUrl);

    // Header Share recap CTA -> ShareRecapSheet with rendered 9:16 canvas
    await visitorPage.getByRole('button', { name: 'Share recap', exact: true }).click();
    const recapDialog = visitorPage.getByRole('dialog', { name: 'Share recap' });
    await waitVisible(recapDialog);
    await assertCanvasRendered(visitorPage);
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Per-player Share icon button -> ShareRecapSheet with rendered 9:16 canvas
    await visitorPage.getByRole('button', { name: 'Share recap Ayu' }).click();
    await waitVisible(recapDialog);
    await assertCanvasRendered(visitorPage);
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Verify zero horizontal overflow at 360px/375px and all interactive targets >= 44x44px
    await assertNoHorizontalOverflow(visitorPage, [360, 375]);
    await assertTouchTargetsAtLeast44(visitorPage);

    // b) Host clicks End Session -> HistoryDetailPage has distinct Session link + Share recap & SessionLeaderboardTable
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });
    await hostPage.getByRole('button', { name: 'End session' }).click();
    await hostPage.getByRole('alertdialog').getByRole('button', { name: 'End session' }).click();
    await waitVisible(hostPage.getByRole('button', { name: 'Session link', exact: true }));
    await waitVisible(hostPage.getByRole('button', { name: 'Share recap', exact: true }));
    await hostPage.locator('tbody tr').first().click();
    await waitVisible(hostPage.getByText(/GP: 1 · 21–14/));
    await hostPage.getByRole('button', { name: 'Session link', exact: true }).click();
    expect(await hostPage.evaluate(() => navigator.clipboard.readText())).toBe(expectedSessionUrl);

    // Reopen the EXACT same /leaderboard/session/:sessionId URL -> Completed badge (NOT "No session in progress")
    await visitorPage.goto(expectedSessionUrl, { waitUntil: 'networkidle' });
    await waitVisible(visitorPage.getByRole('heading', { name: 'Alpha Friday Night' }));
    await waitVisible(visitorPage.locator('header').getByText('Completed', { exact: true }));
    await waitCount(visitorPage.getByText('No session in progress'), 0);
    await waitVisible(visitorPage.getByText('+7', { exact: true }));

    // Both header & per-player Share recap still work after End Session!
    await visitorPage.getByRole('button', { name: 'Share recap', exact: true }).click();
    await waitVisible(recapDialog);
    await assertCanvasRendered(visitorPage);
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    await visitorPage.getByRole('button', { name: 'Share recap Bima' }).click();
    await waitVisible(recapDialog);
    await assertCanvasRendered(visitorPage);
    await recapDialog.getByRole('button', { name: 'Close' }).click();
    await recapDialog.waitFor({ state: 'hidden', timeout: 5000 });

    // Bilingual ID/EN toggle on standalone session page
    await visitorPage.getByRole('button', { name: 'ID', exact: true }).click();
    await waitVisible(visitorPage.locator('header').getByText('Selesai', { exact: true }));
    await waitVisible(visitorPage.getByRole('button', { name: 'Link sesi' }));
    await waitVisible(visitorPage.getByRole('link', { name: 'Klasemen klub' }));
    await visitorPage.getByRole('button', { name: 'EN', exact: true }).click();
    await waitVisible(visitorPage.locator('header').getByText('Completed', { exact: true }));

    await assertNoHorizontalOverflow(visitorPage, [360, 375]);
    await assertTouchTargetsAtLeast44(visitorPage);

    // c) Ad-hoc non-club session (clubId: null) created via API -> works cleanly & omits All-time club pill
    const adHocSessionId = await hostPage.evaluate(async () => {
      const createRes = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clubId: null,
          title: 'Ad-hoc Sunday Mabar',
          format: 'doubles',
          scheduleMode: 'round_by_round',
          courtCount: 1,
          players: [
            { displayName: 'Guest 1' },
            { displayName: 'Guest 2' },
            { displayName: 'Guest 3' },
            { displayName: 'Guest 4' },
          ],
          generateFirstRound: true,
        }),
      });
      if (!createRes.ok) throw new Error(`ad-hoc create failed: ${createRes.status}`);
      const snap = (await createRes.json()) as {
        session: { id: string };
        rounds: { matches: { id: string }[] }[];
      };
      const scoreRes = await fetch(
        `/api/matches/${encodeURIComponent(snap.rounds[0]!.matches[0]!.id)}/score`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ teamAScore: 21, teamBScore: 11 }),
        },
      );
      if (!scoreRes.ok) throw new Error(`ad-hoc score failed: ${scoreRes.status}`);
      return snap.session.id;
    });

    await visitorPage.goto(
      `${baseUrl}/leaderboard/session/${encodeURIComponent(adHocSessionId)}`,
      { waitUntil: 'networkidle' },
    );
    await waitVisible(visitorPage.getByRole('heading', { name: 'Ad-hoc Sunday Mabar' }));
    await waitVisible(visitorPage.locator('header').getByText('Live', { exact: true }));
    await waitVisible(visitorPage.getByText('+10', { exact: true }));
    await waitCount(visitorPage.getByRole('link', { name: /All-time club|Klasemen klub/i }), 0);
    await assertNoHorizontalOverflow(visitorPage, [360, 375]);

    // d) /leaderboard/:clubId stays clean as Club Hub (no ?session= deep-link override, no redundant Session link button, strict club isolation)
    await visitorPage.goto(
      `${baseUrl}/leaderboard/${encodeURIComponent(seeded.clubAId)}?session=${encodeURIComponent(seeded.earlierSessionId)}`,
      { waitUntil: 'networkidle' },
    );
    await waitVisible(visitorPage.getByRole('heading', { name: 'Club Shuttle Alpha' }));
    expect(
      await visitorPage.getByRole('tab', { name: 'All-time', exact: true }).getAttribute('aria-selected'),
    ).toBe('true');

    // Switch to Session tab -> recent club sessions switcher + Share recap + SessionLeaderboardTable (NO redundant Session link button, NO Club Beta leak)
    await visitorPage.getByRole('tab', { name: 'Session', exact: true }).click();
    const sessionSelect = visitorPage.getByRole('combobox', { name: 'Select session' });
    await waitVisible(sessionSelect);
    await waitVisible(visitorPage.getByRole('button', { name: 'Share recap', exact: true }));
    await waitCount(visitorPage.getByRole('button', { name: /Session link|Share link/i }), 0);
    await visitorPage.locator('tbody tr').first().click();
    await waitVisible(visitorPage.getByText(/GP: 1 ·/));
    expect(await visitorPage.locator('main').innerText()).not.toContain('Beta Secret Session');
    expect(await visitorPage.locator('main').innerText()).not.toContain('Edo');
    await assertNoHorizontalOverflow(visitorPage, [360, 375]);
    await assertTouchTargetsAtLeast44(visitorPage);

    // Assert zero errors before testing 404 route
    expect(visitorErrors).toEqual([]);
    expect(visitorUnauthorized).toEqual([]);
    expect(visitorPaymentRequests).toEqual([]);

    // e) Unknown/deleted sessionId shows clean "Session not found" card with zero crash
    await visitorPage.goto(`${baseUrl}/leaderboard/session/00000000-0000-0000-0000-000000000404`, {
      waitUntil: 'networkidle',
    });
    await waitVisible(visitorPage.getByText('Session not found').first());
    await waitVisible(
      visitorPage.getByText('This session link may be wrong or the session was deleted.'),
    );
    await assertNoHorizontalOverflow(visitorPage, [360, 375]);

    const unexpectedVisitorErrors = visitorErrors.filter(
      (e) => !e.includes('404 (Not Found)'),
    );
    expect(visitorPageErrors).toEqual([]);
    expect(unexpectedVisitorErrors).toEqual([]);
    expect(visitorUnauthorized).toEqual([]);
    expect(visitorPaymentRequests).toEqual([]);
    expect(hostErrors.filter((e) => !e.includes('401 (Unauthorized)'))).toEqual([]);
  }, 90_000);
});
