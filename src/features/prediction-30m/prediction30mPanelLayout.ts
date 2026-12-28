/** Hard cap so the always-on 30m window cannot cover the price chart. */
export const PREDICTION_30M_PANEL_MAX_HEIGHT_PX = 196;

export function prediction30mPanelFitsChart(panelHeightPx: number, chartHeightPx: number): boolean {
  if (!(panelHeightPx > 0) || !(chartHeightPx > 0)) return false;
  return panelHeightPx <= PREDICTION_30M_PANEL_MAX_HEIGHT_PX && panelHeightPx <= chartHeightPx * 0.5;
}
