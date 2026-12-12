// Starts one SAHA server for the e2e tests: `node e2e/start-server.mjs student|teacher <student
// port> <teacher port>`. Both use the built apps and the same fresh database for this run.
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const [role = 'student', studentPort = '8799', teacherPort = '8798'] = process.argv.slice(2);
const root = fileURLToPath(new URL('..', import.meta.url));
const run = process.env.SAHA_E2E_RUN ?? 'local';

const server = spawn('uv', ['run', role === 'teacher' ? 'saha-teacher' : 'saha-server'], {
  cwd: `${root}apps/server`,
  stdio: 'inherit',
  env: {
    ...process.env,
    HOST: '127.0.0.1',
    PORT: studentPort,
    TEACHER_PORT: teacherPort,
    LAN_HOST: '127.0.0.1',
    DATA_DIR: `${root}.e2e-data/${run}`,
    WEB_DIST: `${root}apps/web/dist`,
    TEACHER_WEB_DIST: `${root}apps/teacher/dist`,
    LECTURE_PACE_SECONDS: '0.3',
    // Deterministic providers, whatever apps/server/.env says for local use.
    SPEECH: 'scripted',
    TUTOR: 'cached',
    DIAGRAM: 'preverified',
    TRANSLATION: 'off',
    AUTO_ANALYZE_DIAGRAMS: 'false',
    WATCH_INTERVAL_S: '0.2',
  },
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.on(signal, () => {
    server.kill(signal);
  });
}
server.on('exit', (code) => {
  process.exit(code ?? 0);
});
