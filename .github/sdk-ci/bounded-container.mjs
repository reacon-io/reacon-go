// Runs one CI container under a wall clock. Killing the `docker run` client
// would leave the container running, so every container gets a unique name and
// an expired one is removed through the daemon. Exit code 124 marks the expiry.
import { spawn, execFile } from 'node:child_process';
import { randomUUID } from 'node:crypto';

export const DEFAULT_CONTAINER_WALL_CLOCK_SECONDS = 2400;

export function containerWallClockSeconds(environment = process.env) {
  const value = environment.REACON_CI_CONTAINER_WALL_CLOCK_SECONDS;
  if (value === undefined || value === '') return DEFAULT_CONTAINER_WALL_CLOCK_SECONDS;
  const seconds = Number(value);
  if (!Number.isSafeInteger(seconds) || seconds < 1 || seconds > 6 * 3600)
    throw Error('REACON_CI_CONTAINER_WALL_CLOCK_SECONDS must be an integer from 1 to 21600');
  return seconds;
}

// npm inside CI containers: bounded registry fetches, retries for transient
// network errors, and the per-image cache before the network.
export const npmNetworkEnvironment = Object.freeze({
  npm_config_fetch_timeout: '60000', npm_config_fetch_retries: '3',
  npm_config_fetch_retry_mintimeout: '2000', npm_config_fetch_retry_maxtimeout: '20000',
  npm_config_prefer_offline: 'true',
});

export function runBoundedContainer(args, { seconds = containerWallClockSeconds(), outputs = [], docker = 'docker', log = console.error } = {}) {
  if (args[0] !== 'run' || args.includes('--name')) throw Error('Bounded containers start with `run` and get their own name');
  const name = `reacon-ci-${randomUUID()}`;
  return new Promise((done, reject) => {
    const child = spawn(docker, ['run', '--name', name, ...args.slice(1)], { stdio: ['ignore', 'pipe', 'pipe'] });
    for (const output of outputs) { child.stdout.pipe(output, { end: false }); child.stderr.pipe(output, { end: false }); }
    let expired = false;
    const timer = setTimeout(() => {
      expired = true;
      log(`CI container exceeded its ${seconds} s wall clock; removing ${name}`);
      execFile(docker, ['rm', '--force', name], { timeout: 60_000 }, () => setTimeout(() => child.kill('SIGKILL'), 10_000).unref());
    }, seconds * 1000);
    child.once('error', error => { clearTimeout(timer); reject(error); });
    child.once('close', code => { clearTimeout(timer); done(expired ? 124 : code ?? 1); });
  });
}
