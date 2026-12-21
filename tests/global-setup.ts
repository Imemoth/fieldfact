/** Elindítja a helyi FieldFact szervert (npm run serve), ha még nem fut. */
import { spawn } from 'node:child_process';

const up = () => fetch('http://127.0.0.1:5000/api/dev/mailbox').then((r) => r.ok).catch(() => false);

export default async function globalSetup() {
  if (await up()) return;
  const server = spawn(process.execPath, ['--import', 'tsx', 'scripts/dev-server.ts'], { stdio: ['ignore', 'ignore', 'inherit'] });
  for (let i = 0; i < 60; i++) {
    if (await up()) return () => void server.kill();
    if (server.exitCode !== null) break;
    await new Promise((r) => setTimeout(r, 500));
  }
  server.kill();
  throw new Error('A helyi szerver nem indult el. Fut a helyi Supabase (npm run db:start)?');
}
