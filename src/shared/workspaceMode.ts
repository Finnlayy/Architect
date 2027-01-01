/**
 * Workspace-mode contract for the OMEGA NIO shell.
 *
 * `PROP_FIRM` is its own workspace tab. It is intentionally NOT a page inside
 * the Livestream (`STREAM`) workspace: the stream is studio-only.
 */
export type WorkspaceMode =
  | 'TERMINAL'
  | 'BACKTEST'
  | 'OPTIMIZER'
  | 'PROP_FIRM'
  | 'PIONEX_WALLET'
  | 'RADIAL_CONFIG'
  | 'LIVESTREAM';

export interface WorkspaceNavItem {
  mode: WorkspaceMode;
  label: string;
}

/** Ordered header tabs: Terminal, Backtest, Optimizer, Prop Firm, Pionex Wallet, Rechtsklick-Config, Stream. */
export const WORKSPACE_NAV: readonly WorkspaceNavItem[] = [
  { mode: 'TERMINAL', label: 'TERMINAL' },
  { mode: 'BACKTEST', label: 'BACKTEST-STUDIO' },
  { mode: 'OPTIMIZER', label: 'OPTIMIZER-LAB' },
  { mode: 'PROP_FIRM', label: 'PROP-FIRM' },
  { mode: 'PIONEX_WALLET', label: 'WALLET' },
  { mode: 'RADIAL_CONFIG', label: 'RECHTSKLICK' },
  { mode: 'LIVESTREAM', label: 'STREAM' },
];

export function isLivestreamMode(mode: WorkspaceMode): boolean {
  switch (mode) {
    case 'LIVESTREAM':
      return true;
    case 'TERMINAL':
    case 'BACKTEST':
    case 'OPTIMIZER':
    case 'PROP_FIRM':
    case 'PIONEX_WALLET':
    case 'RADIAL_CONFIG':
      return false;
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
}

export function isPropFirmMode(mode: WorkspaceMode): boolean {
  switch (mode) {
    case 'PROP_FIRM':
      return true;
    case 'TERMINAL':
    case 'BACKTEST':
    case 'OPTIMIZER':
    case 'PIONEX_WALLET':
    case 'RADIAL_CONFIG':
    case 'LIVESTREAM':
      return false;
    default: {
      const exhaustive: never = mode;
      return exhaustive;
    }
  }
}

/**
 * The Livestream workspace is studio-only. Keeping this as an explicit
 * contract makes the split testable instead of a comment nobody reads.
 */
export function streamContainsPropFirm(): false {
  return false;
}
