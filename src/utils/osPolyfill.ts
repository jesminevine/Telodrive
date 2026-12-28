// Minimal browser polyfill for Node's 'os' module, aliased in vite.config.ts.
// GramJS calls os.type() and os.release() when creating a TelegramClient to
// build the default device model / system version strings.
export const EOL = '\n';

export function type(): string {
  return 'Browser';
}

export function release(): string {
  return '1.0';
}

export function platform(): string {
  return 'browser';
}

export function arch(): string {
  return 'javascript';
}

export function cpus(): Array<Record<string, unknown>> {
  return [];
}

export function totalmem(): number {
  return 0;
}

export function freemem(): number {
  return 0;
}

export function hostname(): string {
  return 'browser';
}

export function homedir(): string {
  return '/';
}

export function tmpdir(): string {
  return '/tmp';
}

const osShim = {
  EOL,
  type,
  release,
  platform,
  arch,
  cpus,
  totalmem,
  freemem,
  hostname,
  homedir,
  tmpdir,
};

export default osShim;
