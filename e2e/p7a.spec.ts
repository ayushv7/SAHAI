import { expect, test } from '@playwright/test';
import { expectAccessible } from './axe';
import { teacherApi } from './teacher';

async function chapterWithLiveClass() {
  const teacher = await teacherApi();
  const chapterId = await teacher.uploadChapter();
  const sessionId = await teacher.startClass(chapterId);
  return { chapterId, sessionId, teacher };
}

test('A QR deep link shows live captions straight away, with no onboarding', async ({
  browser,
}) => {
  const { sessionId, teacher } = await chapterWithLiveClass();
  const page = await (await browser.newContext()).newPage();
  await page.goto(`/classroom/${sessionId}`);
  await expect(page.locator('.captions')).toContainText(/\w+/, { timeout: 20_000 });
  await expect(page.getByRole('dialog', { name: 'How do you learn best?' })).toHaveCount(0);
  await expectAccessible(page, 'classroom via QR');
  await teacher.endClass(sessionId);
  await teacher.dispose();
});

test('Profile sheet changes apply across the app', async ({ browser }) => {
  const { chapterId, sessionId, teacher } = await chapterWithLiveClass();
  await teacher.endClass(sessionId);
  await teacher.dispose();
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip for now' }).click();

  await page.getByRole('button', { name: /Your profile/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Your profile' });
  await sheet.getByText('Reading', { exact: true }).click();
  await expect(sheet.locator('.pathway-card--on')).toHaveCount(1);
  await expect(
    sheet
      .getByRole('region', { name: 'Preview of live captions' })
      .locator('mark.key-term')
      .first(),
  ).toBeVisible();
  await expectAccessible(page, 'profile sheet');
  await sheet.getByRole('button', { name: 'Close' }).click();

  await expect(page.getByRole('navigation', { name: 'Your pathways' })).toContainText('Reading');
  await expect(page.getByRole('button', { name: /Your profile/ })).toContainText('Reading');
  await page.goto(`/learn/${chapterId}`);
  await expect(page.getByRole('heading', { level: 2, name: 'ConceptFlow' })).toBeVisible();
});

test('Motion Off renders with no animation', async ({ browser }) => {
  const page = await (
    await browser.newContext({ viewport: { width: 1440, height: 900 } })
  ).newPage();
  await page.goto('/');
  await page.getByRole('button', { name: 'Skip for now' }).click();
  await page.getByRole('button', { name: /Your profile/ }).click();
  const sheet = page.getByRole('dialog', { name: 'Your profile' });
  // The change runs inside a view transition, so it lands a frame later.
  await sheet.getByRole('radio', { name: 'Off' }).click();
  await expect(sheet.getByRole('radio', { name: 'Off' })).toBeChecked();
  await sheet.getByRole('button', { name: 'Close' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-motion', 'off');

  await page.getByRole('link', { name: 'Pathways' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pathways' })).toBeVisible();
  const running = await page.evaluate(
    () => document.getAnimations().filter((a) => a.playState === 'running').length,
  );
  expect(running).toBe(0);
  const transition = await page
    .getByRole('link', { name: 'Pathways' })
    .evaluate((el) => getComputedStyle(el).transitionDuration);
  expect(transition.split(',').every((d) => parseFloat(d) === 0)).toBe(true);
});
