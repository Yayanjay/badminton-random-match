import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { SessionSnapshotDto } from '../src/shared/types.js';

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
      SESSION_SECRET: 'e2e-umpire-scoreboard-secret-32chars',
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

async function enterUmpirePin(page: Page, pin: string) {
  for (const ch of pin) {
    await page.getByTestId(`pin-key-${ch}`).click();
  }
  await page.getByTestId('umpire-unlock-submit').click();
}

async function checkNoHorizontalOverflow(page: Page) {
  const dims = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    clientWidth: document.documentElement.clientWidth,
  }));
  expect(dims.scrollWidth).toBeLessThanOrEqual(dims.clientWidth);
}

type Rect = { x: number; y: number; width: number; height: number };

function rectsOverlap(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y;
}

function expectNoRectOverlap(a: Rect | null, b: Rect | null, label: string) {
  expect(a, `${label}: first rect missing`).not.toBeNull();
  expect(b, `${label}: second rect missing`).not.toBeNull();
  expect(
    rectsOverlap(a!, b!),
    `${label}: unexpected overlap ${JSON.stringify({ a, b })}`,
  ).toBe(false);
}

async function clickCenterOfTestId(page: Page, testId: string) {
  const loc = page.getByTestId(testId);
  await loc.waitFor({ state: 'visible' });
  const box = await loc.boundingBox();
  expect(box, `Missing bounding box for ${testId}`).not.toBeNull();
  await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2);
}

async function waitForBoardOrientation(
  page: Page,
  vp: { width: number; height: number },
) {
  const expectPortrait = vp.height > vp.width;
  await page.waitForFunction(
    ({ isPortrait, width, height }) => {
      if (
        Math.abs(window.innerWidth - width) > 1 ||
        Math.abs(window.innerHeight - height) > 1
      ) {
        return false;
      }

      const leftHalf = document.querySelector('[data-testid="court-half-left"]');
      const rightHalf = document.querySelector('[data-testid="court-half-right"]');
      const leftTile = document.querySelector('[data-testid="score-tile-left"]');
      const rightTile = document.querySelector('[data-testid="score-tile-right"]');
      const boxLeftTop = document.querySelector('[data-testid="box-left-top"]');
      const boxLeftBottom = document.querySelector('[data-testid="box-left-bottom"]');
      const boxRightTop = document.querySelector('[data-testid="box-right-top"]');
      const boxRightBottom = document.querySelector('[data-testid="box-right-bottom"]');

      const els = [
        leftHalf,
        rightHalf,
        leftTile,
        rightTile,
        boxLeftTop,
        boxLeftBottom,
        boxRightTop,
        boxRightBottom,
      ];
      if (els.some((el) => !el || !el.isConnected)) return false;

      const rects = els.map((el) => el!.getBoundingClientRect());
      if (rects.some((r) => r.width <= 0 || r.height <= 0)) return false;

      const [leftHalfRect, rightHalfRect, leftTileRect, rightTileRect] = rects;

      if (isPortrait) {
        return (
          rightHalfRect.top >= leftHalfRect.bottom - 2 &&
          rightTileRect.top >= leftTileRect.bottom - 2
        );
      }
      return (
        rightHalfRect.left >= leftHalfRect.right - 2 &&
        rightTileRect.left >= leftTileRect.right - 2
      );
    },
    { isPortrait: expectPortrait, width: vp.width, height: vp.height },
    { timeout: 5000 },
  );
}

async function assertScoreTilesNoOverlap(
  page: Page,
  opts: { interactive: boolean; label: string },
) {
  const vp = page.viewportSize();
  if (vp) {
    await waitForBoardOrientation(page, vp);
  }

  const leftTile = page.getByTestId('score-tile-left');
  const rightTile = page.getByTestId('score-tile-right');
  await leftTile.waitFor({ state: 'visible' });
  await rightTile.waitFor({ state: 'visible' });

  const leftTileBox = await leftTile.boundingBox();
  const rightTileBox = await rightTile.boundingBox();
  const boxLeftTop = await page.getByTestId('box-left-top').boundingBox();
  const boxLeftBottom = await page.getByTestId('box-left-bottom').boundingBox();
  const boxRightTop = await page.getByTestId('box-right-top').boundingBox();
  const boxRightBottom = await page.getByTestId('box-right-bottom').boundingBox();

  expectNoRectOverlap(leftTileBox, rightTileBox, `${opts.label} left-vs-right tile`);
  expectNoRectOverlap(leftTileBox, boxLeftTop, `${opts.label} left-tile vs box-left-top`);
  expectNoRectOverlap(leftTileBox, boxLeftBottom, `${opts.label} left-tile vs box-left-bottom`);
  expectNoRectOverlap(rightTileBox, boxRightTop, `${opts.label} right-tile vs box-right-top`);
  expectNoRectOverlap(rightTileBox, boxRightBottom, `${opts.label} right-tile vs box-right-bottom`);

  if (opts.interactive) {
    const swapSidesBox = await page.getByTestId('swap-sides-btn').boundingBox();
    const bottomBarBox = await page
      .getByTestId('umpire-finish-btn')
      .locator('../..')
      .boundingBox();

    expectNoRectOverlap(leftTileBox, swapSidesBox, `${opts.label} left-tile vs swap-sides-btn`);
    expectNoRectOverlap(rightTileBox, swapSidesBox, `${opts.label} right-tile vs swap-sides-btn`);
    expectNoRectOverlap(leftTileBox, bottomBarBox, `${opts.label} left-tile vs bottom-bar`);
    expectNoRectOverlap(rightTileBox, bottomBarBox, `${opts.label} right-tile vs bottom-bar`);
  }
}

describe('Playwright E2E — Multi-Court Badminton Umpire & Public Scoreboard (ZAY-80)', () => {
  let browser: Browser;
  let serverProc: ChildProcess | null = null;
  let tmpDir: string;
  let baseUrl: string;

  let hostCtx: BrowserContext;
  let umpire1Ctx: BrowserContext;
  let umpire2Ctx: BrowserContext;
  let publicCtx: BrowserContext;

  let hostPage: Page;
  let umpire1Page: Page;
  let umpire2Page: Page;
  let publicPage: Page;

  const pageErrors: string[] = [];
  const umpirePaymentRequests: string[] = [];
  const publicPaymentRequests: string[] = [];
  const publicActiveSessionRequests: string[] = [];

  beforeAll(async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'brm-e2e-umpire-'));
    const port = await getFreePort();
    baseUrl = `http://127.0.0.1:${port}`;
    serverProc = await startCompiledServer({
      port,
      dbPath: path.join(tmpDir, 'umpire-e2e.sqlite'),
      hostPin: '246810',
    });

    browser = await launchChromium();

    hostCtx = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
      locale: 'en-US',
    });
    umpire1Ctx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      locale: 'en-US',
    });
    umpire2Ctx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      locale: 'en-US',
    });
    publicCtx = await browser.newContext({
      viewport: { width: 844, height: 390 },
      hasTouch: true,
      locale: 'en-US',
    });

    hostPage = await hostCtx.newPage();
    umpire1Page = await umpire1Ctx.newPage();
    umpire2Page = await umpire2Ctx.newPage();
    publicPage = await publicCtx.newPage();

    for (const [label, p] of [
      ['host', hostPage],
      ['umpire1', umpire1Page],
      ['umpire2', umpire2Page],
      ['public', publicPage],
    ] as const) {
      p.on('pageerror', (err) => pageErrors.push(`${label} pageerror: ${err.message}`));
    }

    umpire1Page.on('request', (req) => {
      if (req.url().includes('/api/payment-accounts')) {
        umpirePaymentRequests.push(req.url());
      }
    });
    publicPage.on('request', (req) => {
      if (req.url().includes('/api/payment-accounts')) {
        publicPaymentRequests.push(req.url());
      }
      if (req.url().includes('/api/sessions/active')) {
        publicActiveSessionRequests.push(req.url());
      }
    });
  }, 30_000);

  afterAll(async () => {
    await hostCtx?.close().catch(() => {});
    await umpire1Ctx?.close().catch(() => {});
    await umpire2Ctx?.close().catch(() => {});
    await publicCtx?.close().catch(() => {});
    await browser?.close().catch(() => {});
    await stopServer(serverProc);
    if (tmpDir) fs.rmSync(tmpDir, { recursive: true, force: true });
  });

  it('verifies 100% EN/ID i18n parity for all umpire.* and scoreboard.* keys', () => {
    const enDict = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'src/web/lib/i18n/en.json'), 'utf8'),
    ) as Record<string, string>;
    const idDict = JSON.parse(
      fs.readFileSync(path.join(REPO_ROOT, 'src/web/lib/i18n/id.json'), 'utf8'),
    ) as Record<string, string>;

    const enKeys = Object.keys(enDict).sort();
    const idKeys = Object.keys(idDict).sort();
    expect(idKeys).toEqual(enKeys);

    const requiredKeys = [
      'umpire.host_btn',
      'umpire.sheet_title',
      'umpire.sheet_desc',
      'umpire.custom_pin_label',
      'umpire.custom_pin_placeholder',
      'umpire.enable',
      'umpire.enabled_toast',
      'umpire.pin_label',
      'umpire.pin_active',
      'umpire.pin_shown_once',
      'umpire.pin_hidden_note',
      'umpire.copy_pin',
      'umpire.pin_copied',
      'umpire.new_pin',
      'umpire.new_pin_confirm',
      'umpire.new_pin_desc',
      'umpire.disable',
      'umpire.disable_confirm',
      'umpire.disable_desc',
      'umpire.disabled_toast',
      'umpire.court_links_title',
      'umpire.copy_umpire_link',
      'umpire.copy_scoreboard_link',
      'umpire.umpire_link_copied',
      'umpire.scoreboard_link_copied',
      'umpire.unlock_title',
      'umpire.select_court',
      'umpire.unlock_cta',
      'umpire.unlocked_toast',
      'umpire.open_scoreboard',
      'umpire.err_invalid_pin',
      'umpire.err_rate_limited',
      'umpire.err_disabled',
      'umpire.err_session_ended',
      'umpire.err_not_available',
      'umpire.view_leaderboard',
      'umpire.target_to',
      'umpire.target_total',
      'umpire.serving',
      'umpire.add_point_for',
      'umpire.swap_partners',
      'umpire.swap_sides',
      'umpire.switch_server',
      'umpire.timer_start',
      'umpire.timer_pause',
      'umpire.rally_history',
      'umpire.rally_empty',
      'umpire.rally_item',
      'umpire.undo',
      'umpire.finish',
      'umpire.finish_title',
      'umpire.finish_desc',
      'umpire.finish_confirm',
      'umpire.keep_playing',
      'umpire.match_finished_toast',
      'umpire.menu_title',
      'umpire.switch_court',
      'umpire.lock_umpire',
      'umpire.locked_toast',
      'umpire.syncing',
      'umpire.offline_retrying',
      'umpire.conflict_synced',
      'umpire.rotate_title',
      'umpire.rotate_desc',
      'umpire.rotate_fullscreen_cta',
      'umpire.continue_portrait',
      'umpire.enter_fullscreen',
      'umpire.exit_fullscreen',
      'scoreboard.live',
      'scoreboard.final',
      'scoreboard.winner_banner',
      'scoreboard.waiting_next',
      'scoreboard.waiting_title',
      'scoreboard.waiting_desc',
      'scoreboard.session_ended',
      'scoreboard.reconnecting',
      'scoreboard.fullscreen',
      'scoreboard.exit_fullscreen',
      'scoreboard.portrait_tip',
    ];

    for (const key of requiredKeys) {
      expect(enDict[key], `Missing EN key: ${key}`).toBeTruthy();
      expect(idDict[key], `Missing ID key: ${key}`).toBeTruthy();
    }
  });

  it('verifies compiled PWA manifest allows free orientation (any)', () => {
    const manifestPath = path.join(REPO_ROOT, 'dist/web/manifest.webmanifest');
    expect(fs.existsSync(manifestPath)).toBe(true);
    const raw = fs.readFileSync(manifestPath, 'utf8');
    expect(raw).toContain('"orientation":"any"');
  });

  it('runs end-to-end multi-court Host PIN setup, Umpire scoring, cross-court 403, public scoreboard polling, and portrait overflow checks', async () => {
    // 1. Host unlocks & creates a 2-court Badminton Doubles session via API in hostCtx
    await hostPage.goto(baseUrl, { waitUntil: 'networkidle' });

    const sessionData = await hostPage.evaluate(async () => {
      const unlockRes = await fetch('/api/auth/unlock', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ pin: '246810' }),
      });
      if (!unlockRes.ok) throw new Error('Host unlock failed');

      const createRes = await fetch('/api/sessions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'Dpro Multi-Court E2E',
          sport: 'badminton',
          format: 'doubles',
          scheduleMode: 'round_by_round',
          courtCount: 2,
          targetScore: 21,
          players: [
            { displayName: 'Andi' },
            { displayName: 'Budi' },
            { displayName: 'Citra' },
            { displayName: 'Dina' },
            { displayName: 'Eko' },
            { displayName: 'Fajar' },
            { displayName: 'Gita' },
            { displayName: 'Hadi' },
          ],
          generateFirstRound: true,
        }),
      });
      if (!createRes.ok) throw new Error('Session creation failed');
      return (await createRes.json()) as SessionSnapshotDto;
    });

    const sessionId = sessionData.session.id;
    const court1Match = sessionData.rounds[0].matches.find((m) => m.courtNumber === 1)!;
    const court2Match = sessionData.rounds[0].matches.find((m) => m.courtNumber === 2)!;
    expect(court1Match).toBeTruthy();
    expect(court2Match).toBeTruthy();

    // Reload LivePage as Host and open UmpireControlSheet
    await hostPage.reload({ waitUntil: 'networkidle' });
    await hostPage.getByTestId('host-umpire-btn').waitFor({ state: 'visible', timeout: 5000 });
    await hostPage.getByTestId('host-umpire-btn').click();

    await hostPage.getByRole('button', { name: 'Enable umpire mode' }).click();
    await hostPage.getByTestId('umpire-fresh-pin').waitFor({ state: 'visible', timeout: 5000 });
    const generatedPin = (await hostPage.getByTestId('umpire-fresh-pin').innerText()).trim();
    expect(generatedPin).toMatch(/^\d{4}$/);

    // Verify PIN is NOT stored in localStorage or sessionStorage
    const storedPinLeak = await hostPage.evaluate((pin) => {
      const ls = JSON.stringify(window.localStorage);
      const ss = JSON.stringify(window.sessionStorage);
      return ls.includes(pin) || ss.includes(pin);
    }, generatedPin);
    expect(storedPinLeak).toBe(false);

    // Verify Copy PIN + per-court Umpire/Scoreboard link buttons exist
    await hostPage.getByRole('button', { name: 'Copy PIN' }).waitFor({ state: 'visible' });
    await hostPage.getByTestId('copy-umpire-link-1').waitFor({ state: 'visible' });
    await hostPage.getByTestId('copy-scoreboard-link-1').waitFor({ state: 'visible' });
    await hostPage.getByTestId('copy-umpire-link-2').waitFor({ state: 'visible' });
    await hostPage.getByTestId('copy-scoreboard-link-2').waitFor({ state: 'visible' });

    // Close sheet and verify active dot on LivePage, then reload to confirm PIN masks after reload
    await hostPage.getByRole('dialog').getByRole('button', { name: 'Close' }).click();
    await hostPage.getByTestId('umpire-active-dot').waitFor({ state: 'visible' });

    await hostPage.reload({ waitUntil: 'networkidle' });
    await hostPage.getByTestId('host-umpire-btn').click();
    await hostPage.getByTestId('umpire-masked-pin').waitFor({ state: 'visible' });
    expect(await hostPage.getByRole('button', { name: 'Copy PIN' }).count()).toBe(0);

    // 2. Umpire Court 1 unlocks via PIN on /umpire/:sid/court/1 (landscape 844x390)
    await umpire1Page.goto(`${baseUrl}/umpire/${sessionId}/court/1`, {
      waitUntil: 'networkidle',
    });

    // Wrong PIN first -> user-friendly error with zero HTTP status code leakage
    const wrongPin = generatedPin === '0000' ? '9999' : '0000';
    await enterUmpirePin(umpire1Page, wrongPin);
    await umpire1Page.getByText('Wrong umpire PIN. Try again.').waitFor({ state: 'visible' });
    expect(await umpire1Page.locator('body').innerText()).not.toContain('401');

    // Valid PIN unlock
    await enterUmpirePin(umpire1Page, generatedPin);
    await umpire1Page.getByTestId('court-half-left').waitFor({ state: 'visible', timeout: 5000 });
    await checkNoHorizontalOverflow(umpire1Page);

    // Initial 0-0 BWF diagonal service boxes:
    // Left Half (Team A): Bottom-Left = right box (even), holding initial server shuttlecock
    // Right Half (Team B): Top-Right = right box (even), holding diagonal receiver dot
    await umpire1Page.getByTestId('score-tile-left').waitFor({ state: 'visible' });
    await umpire1Page.getByTestId('score-tile-right').waitFor({ state: 'visible' });
    expect(await umpire1Page.getByTestId('score-tile-left').getAttribute('data-serving-tile')).toBe(
      'true',
    );
    expect(
      await umpire1Page.getByTestId('score-tile-right').getAttribute('data-serving-tile'),
    ).toBe('false');
    expect(await umpire1Page.getByTestId('score-left').innerText()).toBe('00');
    expect(await umpire1Page.getByTestId('score-right').innerText()).toBe('00');
    expect(await umpire1Page.getByTestId('court-half-left').getAttribute('data-team')).toBe('A');
    expect(
      await umpire1Page.getByTestId('box-left-bottom').locator('[data-serving="true"]').count(),
    ).toBe(1);
    expect(
      await umpire1Page.getByTestId('box-right-top').locator('[data-receiving="true"]').count(),
    ).toBe(1);
    const initialServerId = await umpire1Page
      .getByTestId('box-left-bottom')
      .locator('[data-serving="true"]')
      .getAttribute('data-player-id');
    expect(initialServerId).toBeTruthy();

    // Tap directly at the center of score-tile-left (verifies pointer-events-none passthrough -> +1 Team A -> 01-00)
    await clickCenterOfTestId(umpire1Page, 'score-tile-left');
    await umpire1Page.waitForFunction(
      () => document.querySelector('[data-testid="score-left"]')?.textContent?.trim() === '01',
    );
    expect(await umpire1Page.getByTestId('score-tile-left').getAttribute('data-serving-tile')).toBe(
      'true',
    );
    expect(
      await umpire1Page.getByTestId('score-tile-right').getAttribute('data-serving-tile'),
    ).toBe('false');
    expect(
      await umpire1Page.getByTestId('box-left-top').locator('[data-serving="true"]').getAttribute('data-player-id'),
    ).toBe(initialServerId);
    expect(
      await umpire1Page.getByTestId('box-right-bottom').locator('[data-receiving="true"]').count(),
    ).toBe(1);

    // Wait >200ms (anti-double-tap guard) then tap directly at the center of score-tile-right (+1 Team B -> 01-01 side-out)
    await umpire1Page.waitForTimeout(220);
    await clickCenterOfTestId(umpire1Page, 'score-tile-right');
    await umpire1Page.waitForFunction(
      () => document.querySelector('[data-testid="score-right"]')?.textContent?.trim() === '01',
    );
    // Serving highlight flips to right tile
    expect(await umpire1Page.getByTestId('score-tile-left').getAttribute('data-serving-tile')).toBe(
      'false',
    );
    expect(
      await umpire1Page.getByTestId('score-tile-right').getAttribute('data-serving-tile'),
    ).toBe('true');
    // Team B serves from Bottom-Right (odd score 1)
    expect(
      await umpire1Page.getByTestId('box-right-bottom').locator('[data-serving="true"]').count(),
    ).toBe(1);

    // Undo rolls back to 01-00 and restores Team A serving in Top-Left
    await umpire1Page.getByTestId('umpire-undo-btn').click();
    await umpire1Page.waitForFunction(
      () => document.querySelector('[data-testid="score-right"]')?.textContent?.trim() === '00',
    );
    expect(await umpire1Page.getByTestId('score-tile-left').getAttribute('data-serving-tile')).toBe(
      'true',
    );
    expect(
      await umpire1Page.getByTestId('score-tile-right').getAttribute('data-serving-tile'),
    ).toBe('false');
    expect(
      await umpire1Page.getByTestId('box-left-top').locator('[data-serving="true"]').getAttribute('data-player-id'),
    ).toBe(initialServerId);

    // Swap Sides swaps Cobalt/Teal halves (Team B left 00, Team A right 01)
    await umpire1Page.getByTestId('swap-sides-btn').click();
    await umpire1Page.waitForFunction(
      () => document.querySelector('[data-testid="court-half-left"]')?.getAttribute('data-team') === 'B',
    );
    expect(await umpire1Page.getByTestId('score-left').innerText()).toBe('00');
    expect(await umpire1Page.getByTestId('score-right').innerText()).toBe('01');
    expect(await umpire1Page.getByTestId('score-tile-left').getAttribute('data-serving-tile')).toBe(
      'false',
    );
    expect(
      await umpire1Page.getByTestId('score-tile-right').getAttribute('data-serving-tile'),
    ).toBe('true');
    // Team A is now on Right Half, odd score 1 -> Bottom-Right box serves
    expect(
      await umpire1Page.getByTestId('box-right-bottom').locator('[data-serving="true"]').getAttribute('data-player-id'),
    ).toBe(initialServerId);

    // Swap Sides back so Team A is on Left again
    await umpire1Page.getByTestId('swap-sides-btn').click();
    await umpire1Page.waitForFunction(
      () => document.querySelector('[data-testid="court-half-left"]')?.getAttribute('data-team') === 'A',
    );
    expect(await umpire1Page.getByTestId('score-tile-left').getAttribute('data-serving-tile')).toBe(
      'true',
    );
    expect(
      await umpire1Page.getByTestId('score-tile-right').getAttribute('data-serving-tile'),
    ).toBe('false');

    // 3. Cross-court isolation: Umpire Court 1 attempting PATCH on Court 2 match gets 403
    const crossCourtStatus = await umpire1Page.evaluate(
      async ({ matchId, teamA, teamB }) => {
        const res = await fetch(`/api/matches/${encodeURIComponent(matchId)}/live-score`, {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            detail: {
              version: 1,
              kind: 'badminton_live',
              initialTeamA: teamA,
              initialTeamB: teamB,
              initialServerTeam: 'A',
              sidesSwapped: false,
              rallyHistory: ['A'],
              startedAtMs: null,
              endedAtMs: null,
              revision: 0,
            },
          }),
        });
        return res.status;
      },
      {
        matchId: court2Match.id,
        teamA: court2Match.teamA,
        teamB: court2Match.teamB,
      },
    );
    expect(crossCourtStatus).toBe(403);

    // 4. Umpire Court 2 unlocks independently and scores concurrently without interfering with Court 1
    await umpire2Page.goto(`${baseUrl}/umpire/${sessionId}/court/2`, {
      waitUntil: 'networkidle',
    });
    await enterUmpirePin(umpire2Page, generatedPin);
    await umpire2Page.getByTestId('court-half-left').waitFor({ state: 'visible', timeout: 5000 });

    await umpire2Page.getByTestId('tap-half-right').click();
    await umpire2Page.waitForTimeout(220);
    await umpire2Page.getByTestId('tap-half-right').click();
    await umpire2Page.waitForFunction(
      () => document.querySelector('[data-testid="score-right"]')?.textContent?.trim() === '02',
    );
    expect(await umpire2Page.getByTestId('score-left').innerText()).toBe('00');
    // Court 1 remains completely untouched at 01-00
    expect(await umpire1Page.getByTestId('score-left').innerText()).toBe('01');
    expect(await umpire1Page.getByTestId('score-right').innerText()).toBe('00');

    // 5. Public Scoreboard /scoreboard/:sid/court/1 (zero PIN, zero edit buttons, live polling)
    await publicPage.goto(`${baseUrl}/scoreboard/${sessionId}/court/1`, {
      waitUntil: 'networkidle',
    });
    await publicPage.getByTestId('scoreboard-live-badge').waitFor({ state: 'visible', timeout: 5000 });
    await publicPage.getByTestId('score-tile-left').waitFor({ state: 'visible' });
    await publicPage.getByTestId('score-tile-right').waitFor({ state: 'visible' });
    expect(await publicPage.getByTestId('score-tile-left').getAttribute('data-serving-tile')).toBe(
      'true',
    );
    expect(await publicPage.getByTestId('score-tile-right').getAttribute('data-serving-tile')).toBe(
      'false',
    );
    expect(await publicPage.getByTestId('score-left').innerText()).toBe('01');
    expect(await publicPage.getByTestId('score-right').innerText()).toBe('00');

    // Verify ZERO edit controls & ZERO interactive buttons inside court halves in public scoreboard DOM
    expect(await publicPage.getByTestId('court-half-left').locator('button').count()).toBe(0);
    expect(await publicPage.getByTestId('court-half-right').locator('button').count()).toBe(0);
    for (const testId of [
      'tap-half-left',
      'tap-half-right',
      'swap-sides-btn',
      'swap-partners-left',
      'swap-partners-right',
      'switch-initial-server',
      'umpire-undo-btn',
      'umpire-finish-btn',
    ]) {
      expect(await publicPage.getByTestId(testId).count(), `Unexpected control: ${testId}`).toBe(0);
    }

    // Umpire Court 1 taps another point -> 02-00 -> Public Scoreboard live-syncs via polling
    await umpire1Page.waitForTimeout(220);
    await umpire1Page.getByTestId('tap-half-left').click();
    await umpire1Page.waitForFunction(
      () => document.querySelector('[data-testid="score-left"]')?.textContent?.trim() === '02',
    );
    await publicPage.waitForFunction(
      () => document.querySelector('[data-testid="score-left"]')?.textContent?.trim() === '02',
      { timeout: 6000 },
    );

    // Verify Escape closes the Finish Match dialog when not submitting
    await umpire1Page.getByTestId('umpire-finish-btn').click();
    await umpire1Page.getByRole('alertdialog').waitFor({ state: 'visible' });
    await umpire1Page.keyboard.press('Escape');
    await umpire1Page.getByRole('alertdialog').waitFor({ state: 'hidden' });

    // Umpire Court 1 Finishes match -> transitions to completed/waiting & Public Scoreboard shows Final banner
    await umpire1Page.getByTestId('umpire-finish-btn').click();
    await umpire1Page.getByTestId('confirm-finish-btn').click();
    await umpire1Page.getByText('Waiting for next match on Court 1…').waitFor({
      state: 'visible',
      timeout: 5000,
    });
    await publicPage.getByTestId('scoreboard-final-banner').waitFor({
      state: 'visible',
      timeout: 6000,
    });
    // Completed match clears serving highlight on both score tiles
    expect(await publicPage.getByTestId('score-tile-left').getAttribute('data-serving-tile')).toBe(
      'false',
    );
    expect(await publicPage.getByTestId('score-tile-right').getAttribute('data-serving-tile')).toBe(
      'false',
    );

    // 6. Fullscreen toggle, landscape lock & viewport checks (667x375, 812x375, 360x800, 375x812)
    for (const vp of [
      { width: 667, height: 375 },
      { width: 812, height: 375 },
    ]) {
      await umpire2Page.setViewportSize(vp);
      await waitForBoardOrientation(umpire2Page, vp);
      await checkNoHorizontalOverflow(umpire2Page);
      await assertScoreTilesNoOverlap(umpire2Page, {
        interactive: true,
        label: `umpire landscape ${vp.width}x${vp.height}`,
      });
    }

    const landscapeFsBtn = umpire2Page.getByTestId('umpire-fullscreen-btn');
    await landscapeFsBtn.waitFor({ state: 'visible' });
    const landscapeFsBox = await landscapeFsBtn.boundingBox();
    expect(landscapeFsBox).not.toBeNull();
    expect(landscapeFsBox!.width).toBeGreaterThanOrEqual(44);
    expect(landscapeFsBox!.height).toBeGreaterThanOrEqual(44);

    // Instrument Fullscreen APIs to verify enter & exit toggle deterministically in headless Chromium
    await umpire2Page.evaluate(() => {
      const state = { activeEl: null as Element | null, requestCalls: 0, exitCalls: 0 };
      (window as unknown as Record<string, unknown>).__fsSpy = state;

      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        get: () => state.activeEl,
      });

      Element.prototype.requestFullscreen = function () {
        state.requestCalls += 1;
        state.activeEl = this;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      };

      Document.prototype.exitFullscreen = function () {
        state.exitCalls += 1;
        state.activeEl = null;
        document.dispatchEvent(new Event('fullscreenchange'));
        return Promise.resolve();
      };
    });

    expect(await landscapeFsBtn.getAttribute('aria-label')).toBe('Full screen');
    await landscapeFsBtn.click();
    await umpire2Page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="umpire-fullscreen-btn"]')
          ?.getAttribute('aria-label') === 'Exit full screen',
    );
    await landscapeFsBtn.click();
    await umpire2Page.waitForFunction(
      () =>
        document
          .querySelector('[data-testid="umpire-fullscreen-btn"]')
          ?.getAttribute('aria-label') === 'Full screen',
    );

    const fsCounts = await umpire2Page.evaluate(() => {
      const spy = (window as unknown as Record<string, { requestCalls: number; exitCalls: number }>)
        .__fsSpy;
      return { requestCalls: spy.requestCalls, exitCalls: spy.exitCalls };
    });
    expect(fsCounts.requestCalls).toBe(1);
    expect(fsCounts.exitCalls).toBe(1);

    // Portrait viewport 360x800 & 375x812 checks (Rotate overlay fullscreen CTA + portrait fallback + 0px overflow)
    await umpire2Page.setViewportSize({ width: 360, height: 800 });
    await umpire2Page.getByTestId('portrait-rotate-overlay').waitFor({ state: 'visible' });
    await checkNoHorizontalOverflow(umpire2Page);

    const portraitOverlayFsBtn = umpire2Page.getByTestId('portrait-fullscreen-btn');
    await portraitOverlayFsBtn.waitFor({ state: 'visible' });
    const portraitOverlayFsBox = await portraitOverlayFsBtn.boundingBox();
    expect(portraitOverlayFsBox).not.toBeNull();
    expect(portraitOverlayFsBox!.height).toBeGreaterThanOrEqual(44);

    // Clicking portrait overlay CTA triggers requestFullscreen
    await portraitOverlayFsBtn.click();
    const afterOverlayCounts = await umpire2Page.evaluate(() => {
      const spy = (window as unknown as Record<string, { requestCalls: number; exitCalls: number }>)
        .__fsSpy;
      return { requestCalls: spy.requestCalls, exitCalls: spy.exitCalls };
    });
    expect(afterOverlayCounts.requestCalls).toBe(2);

    // Also check portrait overlay at 375x812
    await umpire2Page.setViewportSize({ width: 375, height: 812 });
    await checkNoHorizontalOverflow(umpire2Page);
    const portraitOverlay375Box = await portraitOverlayFsBtn.boundingBox();
    expect(portraitOverlay375Box).not.toBeNull();
    expect(portraitOverlay375Box!.height).toBeGreaterThanOrEqual(44);

    // Dismiss overlay to portrait fallback and verify umpire-fullscreen-btn >=44x44 & 0px overflow at 360x800 and 375x812
    await umpire2Page.getByTestId('continue-portrait-btn').click();
    await umpire2Page.getByTestId('portrait-rotate-overlay').waitFor({ state: 'hidden' });

    for (const vp of [
      { width: 360, height: 800 },
      { width: 375, height: 812 },
    ]) {
      await umpire2Page.setViewportSize(vp);
      await waitForBoardOrientation(umpire2Page, vp);
      await checkNoHorizontalOverflow(umpire2Page);
      await assertScoreTilesNoOverlap(umpire2Page, {
        interactive: true,
        label: `umpire portrait ${vp.width}x${vp.height}`,
      });
      const btnBox = await umpire2Page.getByTestId('umpire-fullscreen-btn').boundingBox();
      expect(btnBox).not.toBeNull();
      expect(btnBox!.width).toBeGreaterThanOrEqual(44);
      expect(btnBox!.height).toBeGreaterThanOrEqual(44);
    }

    // Public Scoreboard on Court 2 (still live) across landscape & portrait viewports -> no blocking wall, 0px overflow, zero overlap, zero buttons inside court halves
    await publicPage.goto(`${baseUrl}/scoreboard/${sessionId}/court/2`, {
      waitUntil: 'networkidle',
    });
    await publicPage.getByTestId('scoreboard-live-badge').waitFor({ state: 'visible', timeout: 5000 });

    for (const vp of [
      { width: 667, height: 375 },
      { width: 812, height: 375 },
      { width: 360, height: 800 },
      { width: 375, height: 812 },
    ]) {
      await publicPage.setViewportSize(vp);
      await waitForBoardOrientation(publicPage, vp);
      expect(await publicPage.getByTestId('portrait-rotate-overlay').count()).toBe(0);
      await checkNoHorizontalOverflow(publicPage);
      await assertScoreTilesNoOverlap(publicPage, {
        interactive: false,
        label: `scoreboard ${vp.width}x${vp.height}`,
      });
      expect(await publicPage.getByTestId('court-half-left').locator('button').count()).toBe(0);
      expect(await publicPage.getByTestId('court-half-right').locator('button').count()).toBe(0);
    }

    // Security & network hygiene checks
    expect(umpirePaymentRequests).toEqual([]);
    expect(publicPaymentRequests).toEqual([]);
    expect(publicActiveSessionRequests).toEqual([]);
    expect(pageErrors).toEqual([]);
  }, 60_000);
});
