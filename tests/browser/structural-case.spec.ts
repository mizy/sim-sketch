import {readFile} from 'node:fs/promises';
import {test, expect} from '@playwright/test';
import type {Page} from '@playwright/test';

async function menu(page: Page, id: string) {
  await page.locator('.menu summary').click();
  await page.locator('#' + id).click();
}
async function projectFile(page: Page) {
  const download = page.waitForEvent('download');
  await menu(page, 'export-json');
  return JSON.parse(await readFile((await (await download).path())!, 'utf8'));
}
async function drag(page: Page, x: number, y: number, toX: number, toY: number) {
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(toX, toY, {steps: 8});
  await page.mouse.up();
}
test.beforeEach(async ({page}) => {
  await page.goto('/?renderer=canvas2d');
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
});

test('edge-attached load moves, survives reopening, and becomes unresolved after target deletion', async ({
  page
}) => {
  await menu(page, 'new');
  await page.click('button[data-tool=rect]');
  await drag(page, 380, 250, 620, 450);
  await page.click('button[data-tool=arrow]');
  await drag(page, 800, 350, 620, 350);
  const before = await projectFile(page);
  expect(before.marks[0].anchor.shapeId).toBe(before.shapes[0].id);
  await page.click('button[data-tool=select]');
  await drag(page, 500, 340, 600, 400);
  const after = await projectFile(page);
  expect(after.shapes[0].b[0]).not.toBe(before.shapes[0].b[0]);
  expect(after.marks[0].b[0]).toBeCloseTo(after.shapes[0].b[0], 6);
  expect(after.revisionId).not.toBe(before.revisionId);
  await page.keyboard.press('Delete');
  await page.click('#open-case');
  await expect(page.locator('#case-issues')).toContainText('原目标已失效');
  await expect(page.locator('#solve-case')).toBeDisabled();
  await page.click('[aria-label="关闭结构工况"]');
  await page.click('#undo');
  expect((await projectFile(page)).marks[0].anchor).toEqual(after.marks[0].anchor);
  await menu(page, 'new');
  await page.setInputFiles('#project-file', {
    name: 'part.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(after))
  });
  await expect(page.locator('[data-shape-id]')).toHaveCount(1);
  await page.reload();
  await expect(page.locator('main')).not.toHaveAttribute('inert', '');
  expect((await projectFile(page)).revisionId).toBe(after.revisionId);
});

test('bracket review and beam solve, revision-bound advice requires human review', async ({page}) => {
  await menu(page, 'demo');
  await page.click('#open-case');
  await expect(page.locator('#case-issues')).toContainText('受载面');
  await expect(page.locator('#solve-case')).toBeDisabled();
  await page.click('[aria-label="关闭结构工况"]');
  await menu(page, 'beam-demo');
  await page.click('#open-case');
  await page.click('#solve-case');
  await expect(page.locator('#result-values')).toContainText('-1.5625 mm');
  const download = page.waitForEvent('download');
  await page.click('#export-case');
  const task = JSON.parse(await readFile((await (await download).path())!, 'utf8'));
  expect(task.state).toBe('ready');
  expect(task.result.reactionY_N).toBe(100);
  const proposal = {
    format: 'sim-sketch/advice',
    version: 1,
    revisionId: task.revisionId,
    changes: [{markId: task.solverInput.loads[0].markId, reason: '试验载荷减半', set: {value: 50}}]
  };
  await page.setInputFiles('#advice-file', {
    name: 'reply.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(proposal))
  });
  await expect(page.locator('#advice-diff')).toContainText('100 → 50');
  await page.click('#apply-advice');
  await expect(page.locator('#solve-case')).toBeDisabled();
  await page.locator('#case-issues button').first().click();
  await page.locator('[name="confirmed"]').check();
  await page.click('#edit-form button[type=submit]');
  await page.click('#solve-case');
  await expect(page.locator('#result-values')).toContainText('-0.78125 mm');
  await page.setInputFiles('#advice-file', {
    name: 'stale.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(proposal))
  });
  await expect(page.locator('#case-feedback')).toContainText('修订号不匹配');
});

test('two-point calibration, physical dimensions and direct rebind use model coordinates', async ({page}) => {
  await menu(page, 'new');
  await page.click('button[data-tool=rect]');
  await drag(page, 400, 300, 600, 400);
  await page.click('#open-case');
  await page.locator('#case-settings summary').click();
  await page.fill('#known-distance', '120');
  await page.click('#pick-scale');
  await page.mouse.click(400, 300);
  await page.mouse.click(600, 300);
  await page.locator('#case-model button[type=submit]').click();
  await page.click('[aria-label="关闭结构工况"]');
  await page.click('button[data-tool=select]');
  await page.locator('#board [data-shape-id] path').first().click();
  await page.click('#edit-dimensions');
  await page.fill('#size-first', '120');
  await page.fill('#size-second', '60');
  await page.locator('#size-form button.primary').click();
  await page.click('button[data-tool=arrow]');
  await drag(page, 800, 500, 750, 480);
  await page.click('#rebind-mark');
  await page.mouse.click(600, 350);
  const data = await projectFile(page);
  expect(Math.abs(data.shapes[0].b[0] - data.shapes[0].a[0]) * data.analysis.mmPerUnit).toBeCloseTo(120, 8);
  expect(Math.abs(data.shapes[0].b[1] - data.shapes[0].a[1]) * data.analysis.mmPerUnit).toBeCloseTo(60, 8);
  expect(data.marks[0].anchor?.shapeId).toBe(data.shapes[0].id);
});

test('image-based AI suggestions are previewed and a stored result is versioned', async ({page}) => {
  await menu(page, 'beam-demo');
  await page.click('#open-case');
  await page.click('#solve-case');
  await page.route('**/api/review', async route => {
    const {image, context} = route.request().postDataJSON();
    expect(image).toMatch(/^data:image\/png;base64,/);
    expect(context.solverInput.loads).toHaveLength(1);
    await route.fulfill({
      json: {
        format: 'sim-sketch/advice',
        version: 1,
        revisionId: context.revisionId,
        questions: ['请核对试验截面'],
        model: {reason: '试验单的截面宽为 25 mm', set: {width: 25}},
        changes: []
      }
    });
  });
  await page.click('#ask-ai');
  await expect(page.locator('#advice-diff')).toContainText('20 → 25');
  await expect(page.locator('#case-width')).toHaveValue('20');
  await page.click('#apply-advice');
  await expect(page.locator('#case-width')).toHaveValue('25');
  await expect(page.locator('#case-result h3')).toContainText('历史结果');
  await expect(page.locator('#solve-case')).toBeDisabled();
  await page.click('[aria-label="关闭结构工况"]');
  await page.reload();
  await page.click('#open-case');
  await expect(page.locator('#case-result h3')).toContainText('历史结果');
});

test('stylus samples retain pressure through fitting, restoration and undo', async ({page, context}) => {
  await menu(page, 'new');
  await page.click('button[data-tool=pen]');
  await page.selectOption('#pen-fit', 'hold');
  const cdp = await context.newCDPSession(page);
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mousePressed',
    x: 300,
    y: 300,
    button: 'left',
    buttons: 1,
    pointerType: 'pen',
    force: 0.2
  });
  for (let i = 1; i <= 12; i++)
    await cdp.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: 300 + i * 8,
      y: 300 + (i * i) / 3,
      buttons: 1,
      pointerType: 'pen',
      force: i / 15
    });
  await page.waitForTimeout(550); // activation threshold is 450 ms
  await cdp.send('Input.dispatchMouseEvent', {
    type: 'mouseReleased',
    x: 396,
    y: 348,
    button: 'left',
    pointerType: 'pen'
  });
  const drawn = (await projectFile(page)).marks[0];
  expect(drawn.curve.segments.length).toBeGreaterThan(0);
  expect(drawn.ink.some((s: {pressure: number}) => s.pressure > 0.6)).toBe(true);
  await page.click('#restore-ink');
  const raw = (await projectFile(page)).marks[0];
  expect(raw.curve).toBeUndefined();
  expect(raw.points).toEqual(raw.ink.map((s: {point: number[]}) => s.point));
  await page.click('#undo');
  expect((await projectFile(page)).marks[0].curve).toEqual(drawn.curve);
});

test('a desktop project opens on touch, retains its revision and can be solved', async ({page, browser}) => {
  await menu(page, 'beam-demo');
  const file = await projectFile(page);
  const mobile = await browser.newContext({viewport: {width: 390, height: 844}, isMobile: true, hasTouch: true});
  try {
    const phone = await mobile.newPage();
    phone.setDefaultTimeout(5000);
    await phone.goto('http://127.0.0.1:18766/?renderer=canvas2d');
    await phone.locator('main:not([inert])').waitFor();
    const choice = phone.waitForEvent('filechooser');
    await phone.locator('.menu summary').tap();
    await phone.locator('#open-project').tap();
    await (
      await choice
    ).setFiles({name: 'beam.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(file))});
    await expect(phone.locator('[data-shape-id]')).toHaveCount(1);
    await phone.locator('#open-case').tap();
    await phone.locator('#solve-case').tap();
    await expect(phone.locator('#result-values')).toContainText('-1.5625 mm');
    await expect(phone.locator('#case-result h3')).toContainText(file.revisionId.slice(0, 8));
  } finally {
    await mobile.close();
  }
});

test('a declared rectangular face gives a calibrated pressure resultant while beam solving stays blocked', async ({
  page
}) => {
  await menu(page, 'new');
  await page.click('button[data-tool=rect]');
  await drag(page, 380, 250, 620, 450);
  await page.click('button[data-tool=arrow]');
  await drag(page, 800, 350, 620, 350);
  await page.click('#edit-selected');
  await page.selectOption('#condition-role', 'pressure');
  await page.fill('[name=value]', '1');
  await page.fill('[name=unit]', 'MPa');
  await page.check('#planar-check');
  await page.check('[name=confirmed]');
  await page.click('#edit-form button[type=submit]');
  await page.click('#open-case');
  await page.locator('#case-settings summary').click();
  await page.fill('#case-scale', '1');
  await page.locator('#case-model button[type=submit]').click();
  await expect(page.locator('#planar-values')).toContainText('已确认');
  await expect(page.locator('#solve-case')).toBeDisabled();
  const d = page.waitForEvent('download');
  await page.click('#export-case');
  const task = JSON.parse(await readFile((await (await d).path())!, 'utf8'));
  const rect = task.evidence.shapes[0],
    check = task.planarLoads[0].check;
  expect(check.totalN).toBeCloseTo(Math.abs((rect.b[0] - rect.a[0]) * (rect.b[1] - rect.a[1])), 6);
  expect(check.axis).toBe('-Z');
  expect(task.solverInput).toBeNull();
});
