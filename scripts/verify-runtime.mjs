#!/usr/bin/env node
/**
 * Pocket Empires — Headless Chromium Runtime & Feature-Map Verifier
 *
 * Verifies the 100% Offline 50-Level CPU Siege Campaign across all viewports:
 *  - Validates `FEATURE_MAP.json` (all 32 user-facing selectors + source file links)
 *  - Serves `dist/client` as a pure static bundle on `127.0.0.1:0` (zero server API needed!)
 *  - Verifies Splash (`560x420` & `360x380`) with strict zero scroll overflow
 *  - Verifies Desktop (`1280x800`), Mobile (`390x844`), and Compact Mobile (`360x640`):
 *      50-Level Campaign Home (Chapters I-V, Level 1..50 lock states, Rival briefing) ->
 *      Offline Settings modal -> Launch Level 1 Battle -> Speed/Pause/Keep/Town Bell ->
 *      Build ghost preview -> Scout Advisor -> Taunt 30 ->
 *      Victory Modal (`Control+Shift+V`) -> Next Level (`Lv.1 -> Lv.2` unlock progression!)
 *  - Asserts `0` console errors and `0` uncaught page errors across every viewport
 */
import { existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '../node_modules/playwright-core/index.mjs';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(SCRIPT_DIR, '..');
const DIST_CLIENT_DIR = path.join(REPO_ROOT, 'dist', 'client');
const FEATURE_MAP_PATH = path.join(REPO_ROOT, 'FEATURE_MAP.json');

function resolveChromiumPath() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const candidates = [
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
    '/usr/bin/google-chrome',
    '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
    '/Applications/Chromium.app/Contents/MacOS/Chromium',
  ];
  for (const candidate of candidates) {
    if (existsSync(candidate)) return candidate;
  }
  return '/usr/bin/chromium';
}

const CHROMIUM_PATH = resolveChromiumPath();

const REQUIRED_FEATURES = [
  'splash_play_cta',
  'campaign_home',
  'campaign_progress_pill',
  'campaign_chapter_tabs',
  'campaign_level_grid',
  'campaign_level_card',
  'war_room_play_daily',
  'home_settings_btn',
  'settings_close_btn',
  'settings_toggle_sound',
  'settings_toggle_ambience',
  'hud_level_pill',
  'hud_pause_btn',
  'hud_age_up_btn',
  'hud_train_trebuchet',
  'hud_resource_ledger',
  'hud_scout_advisor_btn',
  'hud_taunt_btn',
  'hud_speed_toggle',
  'hud_onboarding_steps',
  'hud_keep_btn',
  'hud_selection_inspector',
  'squad_idle_villager',
  'squad_all_army',
  'squad_siege_keep',
  'dock_mode_train',
  'dock_mode_build',
  'minimap_canvas',
  'chronicle_modal',
  'chronicle_next_level_btn',
  'chronicle_levels_btn',
  'chronicle_momentum_chart',
];

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff2': 'font/woff2',
  '.ico': 'image/x-icon',
};

function assertCondition(condition, message) {
  if (!condition) {
    throw new Error(message);
  }
}

function parseScreenshotsDir(argv) {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--screenshots') {
      const next = argv[i + 1];
      assertCondition(
        typeof next === 'string' && next.trim().length > 0 && !next.startsWith('--'),
        'Expected directory path after "--screenshots".',
      );
      return path.resolve(next.trim());
    }
    if (arg.startsWith('--screenshots=')) {
      const val = arg.slice('--screenshots='.length).trim();
      assertCondition(val.length > 0, 'Expected non-empty directory path in "--screenshots=<dir>".');
      return path.resolve(val);
    }
  }
  return null;
}

function loadAndValidateFeatureMap() {
  assertCondition(
    existsSync(FEATURE_MAP_PATH),
    `Missing FEATURE_MAP.json at ${FEATURE_MAP_PATH}.`,
  );
  const raw = JSON.parse(readFileSync(FEATURE_MAP_PATH, 'utf8'));
  assertCondition(raw && typeof raw === 'object', 'FEATURE_MAP.json root must be an object.');

  for (const key of REQUIRED_FEATURES) {
    const entry = raw[key];
    assertCondition(entry && typeof entry === 'object', `FEATURE_MAP.json missing "${key}".`);
    for (const field of ['route', 'component', 'file', 'selectorRoleOrText', 'description']) {
      assertCondition(
        typeof entry[field] === 'string' && entry[field].trim().length > 0,
        `FEATURE_MAP.json["${key}"].${field} must be a non-empty string.`,
      );
    }
    const sourceAbs = path.join(REPO_ROOT, entry.file);
    assertCondition(
      existsSync(sourceAbs),
      `FEATURE_MAP.json["${key}"].file points to missing file "${entry.file}".`,
    );
  }

  return raw;
}

async function startStaticClientServer() {
  for (const htmlFile of ['splash.html', 'game.html']) {
    const target = path.join(DIST_CLIENT_DIR, htmlFile);
    assertCondition(
      existsSync(target),
      `Missing built asset ${target}. Run "npm run build:client" before "node scripts/verify-runtime.mjs".`,
    );
  }

  return new Promise((resolve, reject) => {
    const server = createServer((req, res) => {
      const reqUrl = new URL(req.url ?? '/', 'http://127.0.0.1');
      if (reqUrl.pathname === '/favicon.ico') {
        res.writeHead(204);
        res.end();
        return;
      }

      const relPath = decodeURIComponent(reqUrl.pathname === '/' ? '/game.html' : reqUrl.pathname);
      const safeTarget = path.resolve(DIST_CLIENT_DIR, `.${relPath}`);
      if (!safeTarget.startsWith(DIST_CLIENT_DIR)) {
        res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }

      if (!existsSync(safeTarget) || !statSync(safeTarget).isFile()) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Not found: ${relPath}`);
        return;
      }

      const ext = path.extname(safeTarget).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      res.writeHead(200, {
        'Content-Type': contentType,
        'Cache-Control': 'no-store',
      });
      res.end(readFileSync(safeTarget));
    });

    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = typeof addr === 'object' && addr ? addr.port : 0;
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((resClose) => {
            server.close(() => resClose());
          }),
      });
    });
  });
}

function attachErrorCollectors(page) {
  /** @type {string[]} */
  const consoleErrors = [];
  /** @type {string[]} */
  const pageErrors = [];

  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err?.stack || err?.message || String(err));
  });

  return { consoleErrors, pageErrors };
}

async function waitAnimationFrames(page, count = 2) {
  await page.evaluate(async (frames) => {
    for (let i = 0; i < frames; i++) {
      await new Promise((resolve) => requestAnimationFrame(() => resolve(undefined)));
    }
  }, count);
}

async function verifySplashViewport(browser, baseUrl, featureMap, viewport, label, screenshotsDir) {
  const startedAt = performance.now();
  const context = await browser.newContext({
    viewport,
    deviceScaleFactor: viewport.width <= 380 ? 2 : 1,
  });
  const page = await context.newPage();
  const { consoleErrors, pageErrors } = attachErrorCollectors(page);

  try {
    await page.goto(`${baseUrl}/splash.html`, { waitUntil: 'domcontentloaded' });
    const playCta = page.locator(featureMap.splash_play_cta.selectorRoleOrText);
    await playCta.waitFor({ state: 'visible', timeout: 8000 });
    await waitAnimationFrames(page, 2);

    if (screenshotsDir) {
      await page.screenshot({
        path: path.join(screenshotsDir, `splash-${viewport.width}x${viewport.height}.png`),
      });
    }

    const metrics = await page.evaluate(() => {
      const doc = document.documentElement;
      const splash = document.querySelector('.pe-splash');
      const diorama = document.querySelector('.pe-diorama-slot svg');
      const bodyText = document.body.innerText || '';
      return {
        docScrollHeight: doc.scrollHeight,
        docClientHeight: doc.clientHeight,
        docScrollWidth: doc.scrollWidth,
        docClientWidth: doc.clientWidth,
        splashScrollHeight: splash ? splash.scrollHeight : -1,
        splashClientHeight: splash ? splash.clientHeight : -1,
        hasDioramaSvg: Boolean(diorama),
        hasTitle: bodyText.includes('POCKET EMPIRES'),
        hasCampaignBadge: bodyText.includes('LEVEL 1 / 50') && bodyText.includes('150 Crowns'),
      };
    });

    assertCondition(metrics.hasTitle, `${label}: Splash title "POCKET EMPIRES" missing.`);
    assertCondition(metrics.hasCampaignBadge, `${label}: Splash 50-Level Campaign badge missing.`);
    assertCondition(metrics.hasDioramaSvg, `${label}: Isometric diorama SVG missing.`);
    assertCondition(
      metrics.docScrollHeight <= metrics.docClientHeight + 1,
      `${label}: Document vertical scroll overflow (${metrics.docScrollHeight} > ${metrics.docClientHeight} + 1).`,
    );
    assertCondition(
      metrics.docScrollWidth <= metrics.docClientWidth + 1,
      `${label}: Document horizontal scroll overflow (${metrics.docScrollWidth} > ${metrics.docClientWidth} + 1).`,
    );
    assertCondition(
      metrics.splashScrollHeight > 0 &&
        metrics.splashScrollHeight <= metrics.splashClientHeight + 1,
      `${label}: .pe-splash vertical scroll overflow (${metrics.splashScrollHeight} > ${metrics.splashClientHeight} + 1).`,
    );

    const ctaBox = await playCta.boundingBox();
    assertCondition(ctaBox !== null, `${label}: splash_play_cta has null boundingBox.`);
    assertCondition(
      ctaBox.x >= 0 &&
        ctaBox.y >= 0 &&
        ctaBox.x + ctaBox.width <= viewport.width + 1 &&
        ctaBox.y + ctaBox.height <= viewport.height + 1,
      `${label}: splash_play_cta clipped outside ${viewport.width}x${viewport.height} (${JSON.stringify(ctaBox)}).`,
    );

    assertCondition(
      consoleErrors.length === 0,
      `${label}: Expected 0 console errors, got: ${consoleErrors.join(' | ')}`,
    );
    assertCondition(
      pageErrors.length === 0,
      `${label}: Expected 0 page errors, got: ${pageErrors.join(' | ')}`,
    );

    return {
      suite: label,
      viewport: `${viewport.width}x${viewport.height}`,
      detail: `scroll ${metrics.docScrollHeight}/${metrics.docClientHeight}px · 50-Lv Offline CTA`,
      errors: `${consoleErrors.length} / ${pageErrors.length}`,
      ms: Math.round(performance.now() - startedAt),
      status: 'PASS',
    };
  } finally {
    await context.close();
  }
}

async function verifyGameFlow(browser, baseUrl, featureMap, opts) {
  const { label, viewport, isMobile, screenshotsDir } = opts;
  const shotPrefix = opts.shotPrefix || (isMobile ? 'mobile' : 'desktop');
  const startedAt = performance.now();
  const context = await browser.newContext({
    viewport,
    isMobile,
    hasTouch: isMobile,
    deviceScaleFactor: isMobile ? 2 : 1,
  });
  const page = await context.newPage();
  const { consoleErrors, pageErrors } = attachErrorCollectors(page);

  const loc = (featureKey) => page.locator(featureMap[featureKey].selectorRoleOrText);

  try {
    await page.goto(`${baseUrl}/game.html`, { waitUntil: 'domcontentloaded' });

    // 1. Offline 50-Level CPU Campaign Home over Live Isometric Village
    await loc('campaign_home').waitFor({ state: 'visible', timeout: 8000 });
    await loc('campaign_progress_pill').waitFor({ state: 'visible', timeout: 5000 });
    await loc('campaign_chapter_tabs').waitFor({ state: 'visible', timeout: 5000 });
    await loc('campaign_level_grid').waitFor({ state: 'visible', timeout: 5000 });
    await loc('campaign_level_card').waitFor({ state: 'visible', timeout: 5000 });
    await loc('campaign_specialty_badge').waitFor({ state: 'visible', timeout: 5000 });
    await loc('war_room_tutorial_btn').waitFor({ state: 'visible', timeout: 5000 });
    await loc('war_room_daily_siege_btn').waitFor({ state: 'visible', timeout: 5000 });
    await loc('war_room_play_daily').waitFor({ state: 'visible', timeout: 5000 });
    await loc('home_settings_btn').waitFor({ state: 'visible', timeout: 5000 });

    const homeMetrics = await page.evaluate(() => {
      const doc = document.documentElement;
      const c = document.querySelector('main canvas');
      return {
        hasCanvas: Boolean(c && c.width > 0 && c.height > 0),
        docScrollHeight: doc.scrollHeight,
        docClientHeight: doc.clientHeight,
        docScrollWidth: doc.scrollWidth,
        docClientWidth: doc.clientWidth,
      };
    });
    assertCondition(
      homeMetrics.hasCanvas,
      `${label}: Expected live isometric village canvas rendered behind Campaign Home overlay.`,
    );
    assertCondition(
      homeMetrics.docScrollHeight <= homeMetrics.docClientHeight + 1 &&
        homeMetrics.docScrollWidth <= homeMetrics.docClientWidth + 1,
      `${label}: Campaign Home overflowed viewport (${JSON.stringify(homeMetrics)}).`,
    );

    // Verify Level 1 starts unlocked while Level 2 and Chapter V Level 50 start locked
    assertCondition(
      await page.locator('[data-testid="level-btn-1"]').isEnabled(),
      `${label}: Expected Level 1 to start unlocked.`,
    );
    assertCondition(
      await page.locator('[data-testid="level-btn-2"]').isDisabled(),
      `${label}: Expected Level 2 to start locked before beating Level 1.`,
    );

    await page.locator('[data-testid="chapter-tab-5"]').click();
    await page.locator('[data-testid="level-btn-50"]').waitFor({ state: 'visible', timeout: 5000 });
    assertCondition(
      await page.locator('[data-testid="level-btn-50"]').isDisabled(),
      `${label}: Expected Level 50 Final Boss to start locked.`,
    );
    await page.locator('[data-testid="chapter-tab-1"]').click();
    await page.locator('[data-testid="level-btn-1"]').waitFor({ state: 'visible', timeout: 5000 });

    await waitAnimationFrames(page, 4);
    if (screenshotsDir) {
      await page.screenshot({
        path: path.join(screenshotsDir, `${shotPrefix}-war-room.png`),
      });
    }

    // 2. Offline Settings Modal (Sound & Procedural Lute Ambience toggles)
    await loc('home_settings_btn').click();
    await loc('settings_toggle_sound').waitFor({ state: 'visible', timeout: 5000 });
    await loc('settings_toggle_ambience').waitFor({ state: 'visible', timeout: 5000 });
    await loc('settings_close_btn').click();

    // 3. Launch Level 1 Battle ("BATTLE — LEVEL 1")
    await loc('war_room_play_daily').click();

    await loc('hud_resource_ledger').waitFor({ state: 'visible', timeout: 8000 });
    await loc('hud_level_pill').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_specialty_pill').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_royal_attacks').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_train_dragon').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_pause_btn').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_age_up_btn').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_train_trebuchet').waitFor({ state: 'visible', timeout: 5000 });
    await loc('minimap_canvas').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_scout_advisor_btn').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_taunt_btn').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_onboarding_steps').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_speed_toggle').waitFor({ state: 'visible', timeout: 5000 });
    await loc('squad_idle_villager').waitFor({ state: 'visible', timeout: 5000 });
    await loc('squad_all_army').waitFor({ state: 'visible', timeout: 5000 });
    await loc('squad_siege_keep').waitFor({ state: 'visible', timeout: 5000 });
    await loc('dock_mode_train').waitFor({ state: 'visible', timeout: 5000 });
    await loc('dock_mode_build').waitFor({ state: 'visible', timeout: 5000 });

    const levelPillText = (await loc('hud_level_pill').innerText()).trim();
    assertCondition(
      levelPillText.includes('Lv.1'),
      `${label}: Expected hud_level_pill to display "Lv.1", got "${levelPillText}".`,
    );

    // Speed toggle cycles 1× -> 1.5× -> 2× -> 1× -> 1.5×
    await loc('hud_speed_toggle').click();
    assertCondition(
      (await loc('hud_speed_toggle').innerText()).includes('1.5×'),
      `${label}: Expected 1.5× after first speed click.`,
    );
    await loc('hud_speed_toggle').click();
    assertCondition(
      (await loc('hud_speed_toggle').innerText()).includes('2×'),
      `${label}: Expected 2× after second speed click.`,
    );
    await loc('hud_speed_toggle').click();
    await loc('hud_speed_toggle').click();

    // Pause & Resume toggle
    await loc('hud_pause_btn').click();
    await page.locator('[data-testid="hud-paused-banner"]').waitFor({ state: 'visible', timeout: 5000 });
    await loc('hud_pause_btn').click();

    await waitAnimationFrames(page, 3);

    const ledgerOverflow = await page.evaluate(() => {
      const strip = document.querySelector('.pe-top-ledger > div');
      const wood = document.querySelector('.pe-res-pill[title="Wood"]');
      const woodRect = wood ? wood.getBoundingClientRect() : null;
      return {
        scrollWidth: strip ? strip.scrollWidth : 0,
        clientWidth: strip ? strip.clientWidth : 0,
        woodLeft: woodRect ? Math.round(woodRect.left) : -999,
      };
    });
    assertCondition(
      ledgerOverflow.scrollWidth <= ledgerOverflow.clientWidth + 1 && ledgerOverflow.woodLeft >= 0,
      `${label}: Top resource ledger overflowed (${JSON.stringify(ledgerOverflow)}).`,
    );

    if (screenshotsDir) {
      await page.screenshot({
        path: path.join(screenshotsDir, `${shotPrefix}-gameplay-hud.png`),
      });
    }

    const canvasCheck = await page.evaluate(() => {
      const canvases = Array.from(document.querySelectorAll('main canvas'));
      return {
        count: canvases.length,
        mainW: canvases[0] ? canvases[0].width : 0,
        miniW: canvases[1] ? canvases[1].width : 0,
        docScrollWidth: document.documentElement.scrollWidth,
        docClientWidth: document.documentElement.clientWidth,
      };
    });
    assertCondition(
      canvasCheck.count >= 2 && canvasCheck.mainW > 0 && canvasCheck.miniW > 0,
      `${label}: Expected rendered main + minimap canvases.`,
    );
    assertCondition(
      canvasCheck.docScrollWidth <= canvasCheck.docClientWidth + 1,
      `${label}: Horizontal HUD overflow (${canvasCheck.docScrollWidth} > ${canvasCheck.docClientWidth} + 1).`,
    );

    // Verify 2D non-overlap with Minimap
    const ageUpBox = await loc('hud_age_up_btn').boundingBox();
    const scoutBtnBox = await loc('hud_scout_advisor_btn').boundingBox();
    const miniBox = await loc('minimap_canvas').boundingBox();
    assertCondition(
      ageUpBox !== null && scoutBtnBox !== null && miniBox !== null,
      `${label}: Missing boundingBox for HUD elements.`,
    );
    const overlaps2d = (a, b) =>
      a.x < b.x + b.width &&
      a.x + a.width > b.x &&
      a.y < b.y + b.height &&
      a.y + a.height > b.y;
    assertCondition(
      !overlaps2d(ageUpBox, miniBox) && !overlaps2d(scoutBtnBox, miniBox),
      `${label}: HUD element overlaps Minimap in 2D.`,
    );

    // Keep inspector + Town Bell + Fast Charge Keep!
    await loc('hud_keep_btn').click();
    await loc('hud_selection_inspector').waitFor({ state: 'visible', timeout: 5000 });
    const bellBtn = page.locator('[data-testid="hud-town-bell-btn"]');
    await bellBtn.waitFor({ state: 'visible', timeout: 5000 });
    await bellBtn.click();
    assertCondition(
      (await bellBtn.innerText()).includes('All Clear'),
      `${label}: Expected Town Bell toggle.`,
    );
    await bellBtn.click();
    await loc('squad_all_army').click();
    await loc('squad_siege_keep').click();

    // 4. Build Mode Ghost Preview
    await loc('dock_mode_build').click();
    const campCard = page.locator('button[title^="Homestead Camp"]');
    await campCard.waitFor({ state: 'visible', timeout: 5000 });
    await campCard.click();
    await page.locator('role=button[name="Cancel"s]').waitFor({ state: 'visible', timeout: 5000 });
    await page.mouse.move(Math.round(viewport.width * 0.5), Math.round(viewport.height * 0.46));
    await waitAnimationFrames(page, 2);
    await page.locator('role=button[name="Cancel"s]').click();
    await loc('dock_mode_train').click();

    // 5. Scout Advisor & Taunt 30
    await loc('hud_scout_advisor_btn').click();
    await waitAnimationFrames(page, 2);
    await loc('hud_taunt_btn').click();
    const wololoTauntBtn = page.locator('role=button[name=/^30\\s+Wololo!$/]');
    await wololoTauntBtn.waitFor({ state: 'visible', timeout: 5000 });
    await wololoTauntBtn.click();

    // 6. Desktop End-State Victory -> Next Level (Lv.1 -> Lv.2) -> Campaign Grid Unlock Verification
    if (!isMobile) {
      await page.keyboard.press('Control+Shift+KeyV');
      const chronicleModal = loc('chronicle_modal');
      await chronicleModal.waitFor({ state: 'visible', timeout: 5000 });

      const modalText = await chronicleModal.innerText();
      assertCondition(
        modalText.includes('VICTORY'),
        `${label}: Expected Victory headline inside ChronicleModal.`,
      );
      assertCondition(
        !/\p{Extended_Pictographic}/u.test(modalText),
        `${label}: ChronicleModal leaked raw emoji glyph.`,
      );
      await loc('chronicle_momentum_chart').waitFor({ state: 'visible', timeout: 5000 });

      const nextLevelBtn = loc('chronicle_next_level_btn');
      await nextLevelBtn.waitFor({ state: 'visible', timeout: 5000 });
      const levelsBtn = loc('chronicle_levels_btn');
      await levelsBtn.waitFor({ state: 'visible', timeout: 5000 });
      const levelsBtnBox = await levelsBtn.boundingBox();
      assertCondition(
        levelsBtnBox !== null && levelsBtnBox.y + levelsBtnBox.height <= viewport.height + 1,
        `${label}: ChronicleModal bottom CTA clipped off viewport.`,
      );

      await waitAnimationFrames(page, 2);
      if (screenshotsDir) {
        await page.screenshot({
          path: path.join(screenshotsDir, 'desktop-chronicle-victory.png'),
        });
      }

      // Advance directly into Level 2!
      await nextLevelBtn.click();
      await loc('hud_level_pill').waitFor({ state: 'visible', timeout: 5000 });
      const lv2Text = (await loc('hud_level_pill').innerText()).trim();
      assertCondition(
        lv2Text.includes('Lv.2'),
        `${label}: Expected NEXT LEVEL CTA to advance directly into Lv.2, got "${lv2Text}".`,
      );

      // Return to All 50 Levels and verify Level 2 is unlocked & Cleared 1/50 · 3/150 Crowns persisted!
      await page.locator('[data-testid="hud-settings-btn"]').click();
      await page.locator('[data-testid="settings-exit-levels-btn"]').click();
      await loc('campaign_home').waitFor({ state: 'visible', timeout: 5000 });
      assertCondition(
        await page.locator('[data-testid="level-btn-2"]').isEnabled(),
        `${label}: Expected Level 2 to be unlocked on Campaign Grid after clearing Level 1.`,
      );
      const progressText = (await loc('campaign_progress_pill').innerText()).trim();
      assertCondition(
        progressText.includes('Cleared 1/50') && progressText.includes('3/150'),
        `${label}: Expected Campaign Progress "Cleared 1/50 · 3/150", got "${progressText}".`,
      );

      // 7. Verify High-Level Dragon & Royal Attacks Gameplay (Level 37: Fire Dragon + Hand Cannoneer + All 4 Royal Attacks)
      await page.evaluate(() => {
        localStorage.setItem(
          'empire:campaign:v1',
          JSON.stringify({
            version: 1,
            unlockedLevel: 37,
            selectedLevel: 37,
            totalCrowns: 90,
            levels: {},
          }),
        );
      });
      await page.reload({ waitUntil: 'domcontentloaded' });
      await loc('war_room_play_daily').waitFor({ state: 'visible', timeout: 5000 });
      await loc('war_room_play_daily').click();
      await loc('hud_level_pill').waitFor({ state: 'visible', timeout: 5000 });
      assertCondition(
        (await loc('hud_level_pill').innerText()).includes('Lv.37'),
        `${label}: Expected Lv.37 Dragon Siege HUD.`,
      );
      const warCryBtn = page.locator('[data-testid="hud-attack-war_cry"]');
      const dragonStrikeBtn = page.locator('[data-testid="hud-attack-dragon_strike"]');
      await warCryBtn.waitFor({ state: 'visible', timeout: 5000 });
      await dragonStrikeBtn.waitFor({ state: 'visible', timeout: 5000 });
      await warCryBtn.click();
      await dragonStrikeBtn.click();
      assertCondition(
        await dragonStrikeBtn.isDisabled(),
        `${label}: Expected Sky Dragon Fury button to enter cooldown after activation.`,
      );
      await waitAnimationFrames(page, 4);
      if (screenshotsDir) {
        await page.screenshot({
          path: path.join(screenshotsDir, 'desktop-dragon-siege.png'),
        });
      }

      // 8. Verify 6-Step Interactive Hands-On Onboarding Battle + [I] Auto-Pausing Building Codex + Revenge Loop
      await page.locator('[data-testid="hud-settings-btn"]').click();
      await page.locator('[data-testid="settings-play-tutorial-btn"]').click();
      const coach = page.locator('[data-testid="hud-tutorial-coach"]');
      await coach.waitFor({ state: 'visible', timeout: 5000 });
      assertCondition(
        (await coach.innerText()).toUpperCase().includes('STEP 1 / 6'),
        `${label}: Expected Step 1 / 6 in Interactive Onboarding Coach.`,
      );
      await page.locator('[data-testid="hud-train-militia"]').click();
      assertCondition(
        (await coach.innerText()).toUpperCase().includes('STEP 2 / 6'),
        `${label}: Expected Step 2 / 6 after training Swordsman.`,
      );
      await page.locator('[data-testid="hud-tutorial-quick-camp-btn"]').click();
      assertCondition(
        (await coach.innerText()).toUpperCase().includes('STEP 3 / 6'),
        `${label}: Expected Step 3 / 6 (Building Name & [I] Info) after placing Camp.`,
      );
      // Select Keep -> Verify full Building Name "Town Center" + Info [I] button -> Open & Auto-Pause Codex -> Resume!
      await loc('hud_keep_btn').click();
      assertCondition(
        (await loc('hud_selection_inspector').innerText()).includes('Town Center'),
        `${label}: Expected full building name "Town Center" in inspector when clicked.`,
      );
      await page.keyboard.press('KeyI');
      const bModal = page.locator('[data-testid="building-info-modal"]');
      await bModal.waitFor({ state: 'visible', timeout: 5000 });
      assertCondition(
        (await bModal.innerText()).includes('BATTLE PAUSED') &&
          (await bModal.innerText()).includes('Town Center'),
        `${label}: Expected auto-paused Building Codex modal on pressing [I].`,
      );
      await page.locator('[data-testid="building-info-resume-btn"]').click();
      assertCondition(
        (await coach.innerText()).toUpperCase().includes('STEP 4 / 6'),
        `${label}: Expected Step 4 / 6 after inspecting Building Codex.`,
      );
      await loc('hud_speed_toggle').click();
      assertCondition(
        (await coach.innerText()).toUpperCase().includes('STEP 5 / 6'),
        `${label}: Expected Step 5 / 6 after toggling Battle Speed.`,
      );
      await page.locator('[data-testid="hud-attack-arrow_volley"]').click();
      assertCondition(
        (await coach.innerText()).toUpperCase().includes('STEP 6 / 6'),
        `${label}: Expected Step 6 / 6 after firing Arrow Rain.`,
      );
      await loc('squad_siege_keep').click();
      assertCondition(
        (await coach.innerText()).toUpperCase().includes('ALL CONTROLS MASTERED'),
        `${label}: Expected final completion prompt after tapping Siege Keep!.`,
      );
      if (screenshotsDir) {
        await page.screenshot({
          path: path.join(screenshotsDir, 'desktop-onboarding-tutorial.png'),
        });
      }

      // 9. Verify Rival Ego-Sting Defeat -> TAKE REVENGE NOW! (+60G Fury) -> Grudge Settled!
      await page.locator('[data-testid="hud-settings-btn"]').click();
      await page.locator('[data-testid="settings-exit-levels-btn"]').click();
      await loc('war_room_play_daily').click();
      await loc('hud_level_pill').waitFor({ state: 'visible', timeout: 5000 });
      await page.keyboard.press('Control+Shift+KeyD');
      await page.locator('[data-testid="chronicle-grudge-active-pill"]').waitFor({ state: 'visible', timeout: 5000 });
      await page.locator('[data-testid="chronicle-retry-btn"]').click();
      await loc('hud_level_pill').waitFor({ state: 'visible', timeout: 5000 });
      await page.keyboard.press('Control+Shift+KeyV');
      await page.locator('[data-testid="chronicle-revenge-settled-pill"]').waitFor({ state: 'visible', timeout: 5000 });
    }

    assertCondition(
      consoleErrors.length === 0,
      `${label}: Expected 0 console errors, got: ${consoleErrors.join(' | ')}`,
    );
    assertCondition(
      pageErrors.length === 0,
      `${label}: Expected 0 page errors, got: ${pageErrors.join(' | ')}`,
    );

    const flowSummary = !isMobile
      ? '50-Lv Grid · Lv.1 Victory · Next -> Lv.2 Unlocked'
      : '50-Lv Grid · Offline Settings · Lv.1 Fast Siege · Taunt 30';

    return {
      suite: label,
      viewport: `${viewport.width}x${viewport.height}`,
      detail: flowSummary,
      errors: `${consoleErrors.length} / ${pageErrors.length}`,
      ms: Math.round(performance.now() - startedAt),
      status: 'PASS',
    };
  } finally {
    await context.close();
  }
}

async function main() {
  const screenshotsDir = parseScreenshotsDir(process.argv.slice(2));
  if (screenshotsDir) {
    mkdirSync(screenshotsDir, { recursive: true });
  }

  const featureMap = loadAndValidateFeatureMap();
  assertCondition(
    existsSync(CHROMIUM_PATH),
    `Chromium binary not found at ${CHROMIUM_PATH}. Set CHROMIUM_PATH if installed elsewhere.`,
  );

  const server = await startStaticClientServer();
  const browser = await chromium.launch({
    executablePath: CHROMIUM_PATH,
    headless: true,
    args: ['--no-sandbox', '--disable-dev-shm-usage', '--mute-audio'],
  });

  /** @type {Array<{ suite: string, viewport: string, detail: string, errors: string, ms: number, status: string }>} */
  const rows = [];

  try {
    rows.push({
      suite: 'FEATURE_MAP Schema & Files',
      viewport: 'static',
      detail: `${REQUIRED_FEATURES.length}/${REQUIRED_FEATURES.length} features mapped & verified`,
      errors: '0 / 0',
      ms: 1,
      status: 'PASS',
    });

    rows.push(
      await verifySplashViewport(
        browser,
        server.baseUrl,
        featureMap,
        { width: 560, height: 420 },
        'Splash Feed Card (Standard)',
        screenshotsDir,
      ),
    );

    rows.push(
      await verifySplashViewport(
        browser,
        server.baseUrl,
        featureMap,
        { width: 360, height: 380 },
        'Splash Feed Card (Compact)',
        screenshotsDir,
      ),
    );

    rows.push(
      await verifyGameFlow(browser, server.baseUrl, featureMap, {
        label: 'Desktop Full Siege Flow',
        viewport: { width: 1280, height: 800 },
        isMobile: false,
        screenshotsDir,
      }),
    );

    rows.push(
      await verifyGameFlow(browser, server.baseUrl, featureMap, {
        label: 'Mobile Full Siege Flow',
        viewport: { width: 390, height: 844 },
        isMobile: true,
        shotPrefix: 'mobile',
        screenshotsDir,
      }),
    );

    rows.push(
      await verifyGameFlow(browser, server.baseUrl, featureMap, {
        label: 'Compact Mobile Siege Flow',
        viewport: { width: 360, height: 640 },
        isMobile: true,
        shotPrefix: 'mobile-compact',
        screenshotsDir,
      }),
    );
  } finally {
    await browser.close();
    await server.close();
  }

  console.log('==================================================================================================================');
  console.log(' POCKET EMPIRES — PLAYWRIGHT HEADLESS CHROMIUM RUNTIME VERIFICATION REPORT');
  console.log('==================================================================================================================');
  console.log(
    'Suite                       | Viewport  | Verified Invariants & Flows                             | Err (C/P) | Time   | Status',
  );
  console.log(
    '----------------------------+-----------+---------------------------------------------------------+-----------+--------+-------',
  );
  for (const r of rows) {
    console.log(
      `${r.suite.padEnd(27)} | ${r.viewport.padEnd(9)} | ${r.detail.padEnd(55)} | ${r.errors.padEnd(9)} | ${`${r.ms}ms`.padStart(6)} | ${r.status}`,
    );
  }
  console.log('==================================================================================================================');
  if (screenshotsDir) {
    console.log(`Saved runtime verification screenshots to ${screenshotsDir}`);
  }
  console.log(
    `verify-runtime PASS — ${rows.length}/${rows.length} suites passed with 0 console errors & 0 page errors!`,
  );
}

main().catch((err) => {
  console.error('\n[VERIFY_RUNTIME_FAILED]', err instanceof Error ? err.message : err);
  process.exit(1);
});
