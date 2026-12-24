import { setTimeout as sleep } from 'node:timers/promises';

import { run } from '#slack-notify/action';

process.exitCode = await run({
  env: process.env,
  now: new Date(),
  fetch,
  sleep,
  log: (line) => {
    process.stdout.write(`${line}\n`);
  },
});
