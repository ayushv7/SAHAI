import { expect, test } from '@playwright/test';
import { expectAccessible } from './axe';
import { fixture, signInTeacher } from './teacher';

test('Teacher console: log in → upload → start class → student joins by QR → end → transcript', async ({
  browser,
  request,
}) => {
  // Teacher endpoints do not exist on the student server.
  expect((await request.get('/api/teacher/overview')).status()).toBe(404);
  expect((await request.post('/api/teacher/sessions', { data: { chapter_id: 1 } })).status()).toBe(
    404,
  );

  const teacher = await (await browser.newContext()).newPage();
  const student = await (await browser.newContext()).newPage();
  let chapterUrl = '';

  await test.step('Teacher logs in and uploads a chapter', async () => {
    await signInTeacher(teacher);
    await expectAccessible(teacher, 'dashboard');
    await teacher
      .getByRole('navigation', { name: 'Teacher' })
      .getByRole('link', { name: 'Upload' })
      .click();
    await teacher.getByLabel('Subject').fill('Science');
    await teacher.getByLabel('Chapter title').fill('Electric circuits, period 2');
    await teacher
      .getByLabel('Choose the chapter PDF')
      .setInputFiles(fixture('chapter/electric-circuits.pdf'));
    await teacher.getByRole('button', { name: 'Upload chapter' }).click();
    await expect(
      teacher.getByRole('heading', { name: '“Electric circuits, period 2” is ready' }),
    ).toBeVisible();
  });

  await test.step('Teacher starts the class; the student joins from the QR code', async () => {
    await teacher.getByRole('button', { name: 'Start a class with this chapter' }).click();
    const qr = teacher.getByRole('img', { name: /^QR code that opens / });
    const joinUrl = ((await qr.getAttribute('aria-label')) ?? '').replace(
      'QR code that opens ',
      '',
    );
    await student.goto(joinUrl);
    await expect(student.getByRole('dialog', { name: 'How do you learn best?' })).toHaveCount(0);
    await expect(student.locator('.captions')).toContainText(/\w+/);
    await expect(teacher.getByText('1 student device connected')).toBeVisible();
    await expect(teacher.getByRole('region', { name: 'Caption monitor' })).toContainText(
      'Good morning',
    );
  });

  await test.step('Teacher ends the class; the student sees the transcript', async () => {
    await teacher.getByRole('button', { name: /End class/ }).click();
    await expect(teacher.getByText('Class ended.')).toBeVisible();
    await expect(student.getByText('The class has ended.')).toBeVisible();
    await student.getByRole('link', { name: /^Open Electric circuits, period 2$/ }).click();
    chapterUrl = student.url();
    await student.getByRole('button', { name: 'Skip for now' }).click();
    await student.getByRole('radio', { name: 'Captions and transcripts' }).check({ force: true });
    await expect(student.locator('.transcript')).toContainText('Good morning');
    await expectAccessible(student, 'chapter with transcript');
  });

  await test.step('Teacher reviews the transcript in the console', async () => {
    await teacher.getByRole('link', { name: 'Review the transcript' }).click();
    await expect(
      teacher.getByRole('button', { name: /Correct the line at/ }).first(),
    ).toBeVisible();
    await expectAccessible(teacher, 'transcripts');
    expect(chapterUrl).toMatch(/\/learn\/\d+$/);
  });
});
