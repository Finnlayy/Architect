// Shared by public scans and private calls in this process; deploy one egress worker.
let tail: Promise<unknown> = Promise.resolve();
let recent: { at: number; weight: number }[] = [];
let blockedUntil = 0;
export function pausePionexRequests(ms = 60_000): void {
  blockedUntil = Math.max(blockedUntil, Date.now() + ms);
}
export function acquirePionexBudget(weight = 1): Promise<void> {
  const result = tail.then(async () => {
    for (;;) {
      const now = Date.now();
      recent = recent.filter((r) => now - r.at < 1100);
      if (now >= blockedUntil && recent.reduce((sum, r) => sum + r.weight, 0) + weight <= 8) {
        recent.push({ at: now, weight }); return;
      }
      await new Promise((resolve) => setTimeout(resolve, Math.max(100, Math.min(1000, blockedUntil - now))));
    }
  });
  tail = result.catch(() => {});
  return result;
}
