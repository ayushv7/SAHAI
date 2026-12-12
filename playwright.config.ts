import { rmSync } from 'node:fs';
import { defineConfig } from '@playwright/test';

const STUDENT_PORT = 8799;
const TEACHER_PORT = 8798;

// Both servers share one fresh database per run. The runner (not each worker) picks it.
if (!process.env.SAHA_E2E_RUN) {
  rmSync('.e2e-data', { recursive: true, force: true });
  process.env.SAHA_E2E_RUN = String(Date.now());
}
const shared = { SAHA_E2E_RUN: process.env.SAHA_E2E_RUN };

export default defineConfig({
  testDir: 'e2e',
  timeout: 180_000,
  expect: { timeout: 20_000 },
  workers: 1,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: `http://127.0.0.1:${STUDENT_PORT}`,
    // Locally, drive the installed Chrome; CI installs Playwright's Chromium.
    ...(process.env.CI ? {} : { channel: 'chrome' }),
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: `node e2e/start-server.mjs student ${STUDENT_PORT} ${TEACHER_PORT}`,
      url: `http://127.0.0.1:${STUDENT_PORT}/api/health`,
      env: shared,
      reuseExistingServer: false,
      timeout: 60_000,
    },
    {
      command: `node e2e/start-server.mjs teacher ${STUDENT_PORT} ${TEACHER_PORT}`,
      url: `http://127.0.0.1:${TEACHER_PORT}/api/teacher/health`,
      env: shared,
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
