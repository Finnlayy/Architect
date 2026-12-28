import { activeStatus } from './contracts';
import type { OrderService } from './orderService';

export function startPionexReconciler(service: OrderService): () => void {
  let stopped = false;
  let cursor = 0;
  let lastWarning = 0;
  let timer: ReturnType<typeof setTimeout>;
  const tick = async () => {
    try {
      const orders = (await service.store.read()).orders.filter((o) => activeStatus(o.status));
      if (orders.length) {
        const order = orders[cursor++ % orders.length];
        await service.reconcile(order.id);
      }
    } catch {
      // Rate-limit diagnostics too, and never log a raw exchange/driver error.
      if (Date.now() - lastWarning > 60_000) {
        console.warn('[Pionex] Reconciliation paused: storage, quote, or upstream unavailable.');
        lastWarning = Date.now();
      }
    } finally {
      if (!stopped) { timer = setTimeout(tick, 5000); timer.unref(); }
    }
  };
  timer = setTimeout(tick, 5000);
  timer.unref();
  return () => { stopped = true; clearTimeout(timer); };
}
