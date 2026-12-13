/**
 * Half-up rounding to 2 decimal places using scaled integers to avoid IEEE-754 drift.
 */
export function roundHalfUp2(value: number): number {
  const scaled = Math.round((value + 1e-12) * 100);
  return scaled / 100;
}

const STEP_EPSILON = 1e-6;

/** 数值是否为步长的整数倍（容忍浮点误差）。 */
export function isStepMultiple(value: number, step: number): boolean {
  if (!Number.isFinite(value) || !Number.isFinite(step) || step <= 0) {
    return false;
  }
  const ratio = value / step;
  return Math.abs(ratio - Math.round(ratio)) < STEP_EPSILON;
}
