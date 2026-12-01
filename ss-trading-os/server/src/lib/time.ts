/** All timestamps are stored as ISO 8601 UTC. A test can replace the clock. */
let clock: () => Date = () => new Date();

export function setClock(fn: () => Date): void {
  clock = fn;
}
export function resetClock(): void {
  clock = () => new Date();
}
export function now(): Date {
  return clock();
}
export function nowIso(): string {
  return clock().toISOString();
}
export function addMs(iso: string, ms: number): string {
  return new Date(Date.parse(iso) + ms).toISOString();
}
