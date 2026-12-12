import { expect, test } from '@playwright/test';
import { expectAccessible } from './axe';
import { teacherApi } from './teacher';

test('Pathway journey: pick a pathway → join class → chapter → tutor → quiz offline', async ({
  browser,
}) => {
  // The teacher's side, through the teacher server's API: a chapter and a live class.
  const teacher = await teacherApi();
  const chapterId = await teacher.uploadChapter();
  await teacher.startClass(chapterId);
  await teacher.dispose();

  const context = await browser.newContext();
  const page = await context.newPage();

  await test.step('Pick a pathway at first visit', async () => {
    await page.goto('/');
    const dialog = page.getByRole('dialog', { name: 'How do you learn best?' });
    await dialog.getByRole('checkbox', { name: /Deaf & hard of hearing/ }).check();
    await dialog.getByRole('button', { name: 'Save and continue' }).click();
    await expect(page.getByRole('navigation', { name: 'Your pathways' })).toContainText(
      'Deaf & hard of hearing',
    );
    await expectAccessible(page, 'student home');
  });

  await test.step('Join the class: captions first, a question alert, the ISL slot', async () => {
    await page.getByRole('link', { name: 'Join the live class' }).click();
    await expect(page.locator('.captions')).toHaveClass(/captions--primary/);
    await expect(page.getByText('Question asked:')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByRole('region', { name: 'Indian Sign Language clip' })).toBeVisible();
    await expect(page.getByText('Why this is on')).toBeVisible();
    await expectAccessible(page, 'classroom, Deaf & HoH');
  });

  await test.step('Chapter opens transcript-first', async () => {
    await page.getByRole('link', { name: 'Open Electric circuits' }).click({ timeout: 30_000 });
    await expect(page.getByRole('heading', { level: 2 }).first()).toHaveText('Class transcripts');
    await expectAccessible(page, 'chapter, Deaf & HoH');
  });

  await test.step('Tutor answers with sources, and refuses what it cannot verify', async () => {
    const question = page.getByRole('textbox', { name: 'Your question' });
    await question.fill('Explain Ohm’s law');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(page.getByRole('group', { name: 'Answer style' })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Show source, p. 2' }).first()).toBeVisible();

    await question.fill('How does Ohm’s law work in quantum computers?');
    await page.getByRole('button', { name: 'Ask', exact: true }).click();
    await expect(
      page
        .locator('.exchanges')
        .getByText('I can’t verify that from this chapter. These are the nearest sources:'),
    ).toBeVisible();
    await expectAccessible(page, 'tutor');
  });

  await test.step('Quiz works offline and syncs when back', async () => {
    await page.evaluate(() => navigator.serviceWorker.ready);
    await page.goto(`/learn/${chapterId}/quiz`);
    await expect(page.getByRole('button', { name: 'Check answer' })).toBeVisible();

    await context.setOffline(true);
    await page.reload();
    await expect(page.getByText('Offline: using the quiz saved on this device.')).toBeVisible();
    await page.getByRole('radio', { name: 'A flow of electric charge' }).check();
    await page.getByRole('button', { name: 'Check answer' }).click();
    await expect(page.getByText('answer waiting to sync')).toBeVisible();
    await expectAccessible(page, 'offline quiz');

    await context.setOffline(false);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await expect(page.locator('.sync')).toHaveCount(0, { timeout: 30_000 });
  });

  await context.close();
});
