/** 超过这个绝对值后双精度已没有可舍入的小数位，原样返回。 */
const ROUND_PASSTHROUGH_ABS = 1e15;

/**
 * 四舍五入到 digits 位小数（0~10），按十进制规则而不是二进制：
 * 1. 先取 15 位有效数字，去掉运算带来的二进制误差（如 250.005 / 3 = 83.33499999999999 → 83.335）；
 * 2. 再按十进制移位（改写指数，如 1.005e0 → 1.005e2）放大，避免乘以 100 时又引入误差（1.005 * 100 = 100.49999999999999）；
 * 3. 负数按绝对值舍入（-1.005 → -1.01），与 Excel 的 ROUND 和中文「四舍五入」一致；结果不会是 -0。
 * 早先的写法 `Math.round((v + 1e-12) * 100) / 100` 的补偿量是固定的 1e-12，
 * 数值上百万后小于浮点误差，补偿失效（1234567.005 → 1234567）；负数则被推向错误的方向（-1.005 → -1）。
 */
export function roundHalfUp(value: number, digits = 2): number {
  if (!Number.isInteger(digits) || digits < 0 || digits > 10) {
    throw new RangeError(`roundHalfUp: digits 必须是 0~10 的整数，收到 ${digits}`);
  }
  if (!Number.isFinite(value)) return value;
  const abs = Math.abs(value);
  if (abs >= ROUND_PASSTHROUGH_ABS) return value;
  const normalized = Number(abs.toPrecision(15));
  if (normalized === 0) return 0;
  // 按「尾数e指数」移位：极小数（5e-7）与普通小数走同一条路，不依赖数字转字符串时是否用指数写法
  const [mantissa, exponent] = normalized.toExponential().split('e');
  const shifted = Math.round(Number(`${mantissa}e${Number(exponent) + digits}`));
  const rounded = Number(`${shifted}e-${digits}`);
  return value < 0 && rounded !== 0 ? -rounded : rounded;
}

/** 四舍五入到 2 位小数（分数统一精度）。 */
export function roundHalfUp2(value: number): number {
  return roundHalfUp(value, 2);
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
