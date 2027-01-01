import { useCallback, useEffect, useRef, useState } from 'react';
import {
  fetchPaperTrades,
  type ClosedPaperTradeDto,
  type OpenPaperPositionDto,
} from '../../services/krakenCliProxyRegistry';

const POLL_MS = 3_000;
/** One missed answer can be a hiccup (Redis loading, server restart), two in a row are a fault. */
const FAULT_AFTER = 2;

/** Open positions and closed trades of all paper books, plus the reason when nothing can be booked. */
export function usePaperTrades() {
  const [openPositions, setOpenPositions] = useState<OpenPaperPositionDto[]>([]);
  const [closedTrades, setClosedTrades] = useState<ClosedPaperTradeDto[]>([]);
  const [storeProblem, setStoreProblem] = useState('');
  const faultsRef = useRef(0);
  const requestRef = useRef(0);

  const refresh = useCallback(async () => {
    const request = ++requestRef.current;
    let problem = '';
    try {
      const data = await fetchPaperTrades();
      if (request !== requestRef.current) return;
      setOpenPositions(data.openPositions);
      setClosedTrades(data.closedTrades);
      problem = data.storeProblem;
    } catch {
      if (request !== requestRef.current) return;
      problem = 'Der App-Server antwortet nicht. Orders werden gerade nicht gebucht.';
    }
    faultsRef.current = problem ? faultsRef.current + 1 : 0;
    if (!problem) setStoreProblem('');
    else if (faultsRef.current >= FAULT_AFTER) setStoreProblem(problem);
  }, []);

  useEffect(() => {
    void refresh();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh();
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [refresh]);

  return { openPositions, closedTrades, storeProblem, refresh };
}
