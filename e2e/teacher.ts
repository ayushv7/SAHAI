import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { expect, request, type Page } from '@playwright/test';

export const TEACHER = 'http://127.0.0.1:8798';
export const PIN = '246810';

export const fixture = (path: string) =>
  fileURLToPath(new URL(`../fixtures/${path}`, import.meta.url));

/** Signs in through the teacher console: sets the PIN on first run, else logs in. */
export async function signInTeacher(page: Page): Promise<void> {
  await page.goto(TEACHER);
  const setup = page.getByRole('heading', { name: 'Set a teacher PIN' });
  const login = page.getByRole('heading', { name: 'Teacher log in' });
  await expect(setup.or(login)).toBeVisible();
  await page.getByLabel('PIN', { exact: true }).fill(PIN);
  if (await setup.isVisible()) {
    await page.getByLabel('Type the PIN again').fill(PIN);
    await page.getByRole('button', { name: 'Set PIN and continue' }).click();
  } else {
    await page.getByRole('button', { name: 'Log in' }).click();
  }
  await expect(page.getByRole('heading', { level: 1, name: 'Dashboard' })).toBeVisible();
}

/** The teacher server's API, signed in, for tests that only need a chapter and a class. */
export async function teacherApi() {
  const ctx = await request.newContext({ baseURL: TEACHER });
  const status = (await (await ctx.get('/api/teacher/auth')).json()) as { pin_set: boolean };
  const signIn = await ctx.post(
    status.pin_set ? '/api/teacher/auth/login' : '/api/teacher/auth/setup',
    {
      data: { pin: PIN },
    },
  );
  expect(signIn.ok()).toBe(true);
  const csrf = ((await signIn.json()) as { csrf_token: string }).csrf_token;
  const headers = { 'X-CSRF-Token': csrf };
  return {
    async uploadChapter(): Promise<number> {
      const response = await ctx.post('/api/teacher/chapters', {
        headers,
        multipart: {
          subject: 'Science',
          title: 'Electric circuits',
          pdf: {
            name: 'electric-circuits.pdf',
            mimeType: 'application/pdf',
            buffer: readFileSync(fixture('chapter/electric-circuits.pdf')),
          },
        },
      });
      expect(response.ok()).toBe(true);
      return ((await response.json()) as { id: number }).id;
    },
    async startClass(chapterId: number): Promise<number> {
      const response = await ctx.post('/api/teacher/sessions', {
        headers,
        data: { chapter_id: chapterId },
      });
      expect(response.ok()).toBe(true);
      return ((await response.json()) as { id: number }).id;
    },
    async endClass(sessionId: number): Promise<void> {
      await ctx.post(`/api/teacher/sessions/${sessionId}/end`, { headers });
    },
    dispose: () => ctx.dispose(),
  };
}
