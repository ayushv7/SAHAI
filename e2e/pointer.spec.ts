import { expect, test } from '@playwright/test';
import { expectAccessible } from './axe';
import { teacherApi } from './teacher';

test('Pointer narration speaks role and name under the mouse (N1)', async ({ browser }) => {
  const context = await browser.newContext();
  // A spy in place of the browser voice: records each utterance's text.
  await context.addInitScript(() => {
    const spoken: string[] = [];
    Object.assign(window, { __spoken: spoken });
    Object.defineProperty(window, 'speechSynthesis', {
      value: {
        speak: (u: SpeechSynthesisUtterance) => spoken.push(u.text),
        cancel: () => undefined,
        pause: () => undefined,
        resume: () => undefined,
        getVoices: () => [],
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      },
    });
  });
  const page = await context.newPage();
  const spoken = () => page.evaluate(() => (window as unknown as { __spoken: string[] }).__spoken);

  await page.goto('/');
  const dialog = page.getByRole('dialog', { name: 'How do you learn best?' });
  await dialog.getByRole('checkbox', { name: /Non-visual/ }).check();
  await dialog.getByRole('button', { name: 'Save and continue' }).click();

  const heading = page.getByRole('heading', { level: 1 });
  await heading.hover();
  await expect.poll(spoken).toContainEqual(expect.stringMatching(/^Heading level 1, /));

  await page.getByRole('link', { name: 'Join a class' }).hover();
  await expect.poll(spoken).toContain('Link, Join a class');

  await page.getByRole('heading', { level: 2, name: 'Classroom' }).hover();
  await expect.poll(spoken).toContain('Heading level 2, Classroom');

  // Pages as printed: hovering a sentence on the real PDF page reads that sentence.
  const teacher = await teacherApi();
  const chapterId = await teacher.uploadChapter();
  await teacher.dispose();
  await page.goto(`/learn/${chapterId}/pages`);
  const sentence = page.locator('[data-narration]').first();
  await expect(sentence).toBeAttached({ timeout: 20_000 });
  const text = await sentence.getAttribute('data-narration');
  await sentence.hover({ force: true });
  await expect.poll(spoken).toContain(text);
  await expectAccessible(page, 'pages as printed');

  // Off: no more speech.
  await page.keyboard.press('Alt+Shift+P');
  const count = (await spoken()).length;
  await page.getByRole('heading', { level: 1 }).hover();
  await page.waitForTimeout(600);
  expect((await spoken()).length).toBe(count);
  await expectAccessible(page, 'home with pointer narration');
  await context.close();
});
