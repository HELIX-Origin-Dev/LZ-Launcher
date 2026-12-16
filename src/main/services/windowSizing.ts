/**
 * Window geometry clamping for resolution/DPI diversity.
 *
 * Electron speaks DIP (device-independent pixels) and Chromium handles
 * per-monitor scaling natively, so layout itself is resolution-free
 * (rem/fluid CSS throughout). The one place raw numbers can break is
 * the initial/minimum window size: on a small display at high OS
 * scaling (e.g. 1366×768 @150% ≈ 910×512 DIP of workspace) a fixed
 * 960×600 minimum is wider/taller than the screen. Clamp every
 * dimension to the display work area; on roomy displays (incl. 4K+)
 * the familiar 1280×840 defaults pass through untouched.
 */

export interface WorkAreaSize {
  width: number;
  height: number;
}

export interface WindowGeometry {
  width: number;
  height: number;
  minWidth: number;
  minHeight: number;
}

export const DEFAULT_WINDOW_WIDTH = 1280;
export const DEFAULT_WINDOW_HEIGHT = 840;
export const MIN_WINDOW_WIDTH = 960;
export const MIN_WINDOW_HEIGHT = 600;

export function clampWindowGeometry(workArea: WorkAreaSize): WindowGeometry {
  const areaWidth = Math.max(320, Math.floor(workArea.width) || 320);
  const areaHeight = Math.max(200, Math.floor(workArea.height) || 200);
  return {
    width: Math.min(DEFAULT_WINDOW_WIDTH, areaWidth),
    height: Math.min(DEFAULT_WINDOW_HEIGHT, areaHeight),
    minWidth: Math.min(MIN_WINDOW_WIDTH, areaWidth),
    minHeight: Math.min(MIN_WINDOW_HEIGHT, areaHeight),
  };
}
