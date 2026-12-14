let enabled = false;

export function setDevLogging(value: boolean): void {
  enabled = value;
}

export function devLog(scope: string, ...args: unknown[]): void {
  if (!enabled) return;
  // eslint-disable-next-line no-console
  console.log(`[HIKR:${scope}]`, ...args);
}

export function devWarn(scope: string, ...args: unknown[]): void {
  if (!enabled) return;
  // eslint-disable-next-line no-console
  console.warn(`[HIKR:${scope}]`, ...args);
}
