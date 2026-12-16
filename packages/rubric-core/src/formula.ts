/**
 * 评分公式：Excel 式表达式的解析、类型检查与求值（不使用 eval）。
 *
 * 只支持：数字、TRUE/FALSE、变量（`应完成`、`已完成`、`完成率`、`满分`）、括号、
 * 四则运算与负号、比较（= <> < <= > >=，也接受 == !=）、
 * 函数 MIN MAX IF ROUND ABS INT AND OR NOT。
 * 没有循环、没有字符串、不能访问任何外部对象；长度与嵌套深度都有上限。
 */

export type FormulaValueType = 'number' | 'boolean';
export type FormulaValue = number | boolean;

export type FormulaNode =
  | { kind: 'num'; value: number }
  | { kind: 'bool'; value: boolean }
  | { kind: 'var'; name: string }
  | { kind: 'neg'; operand: FormulaNode }
  | { kind: 'bin'; op: BinaryOp; left: FormulaNode; right: FormulaNode }
  | { kind: 'call'; fn: FunctionName; args: FormulaNode[] };

type BinaryOp = '+' | '-' | '*' | '/' | '=' | '<>' | '<' | '<=' | '>' | '>=';

const FUNCTIONS = ['MIN', 'MAX', 'IF', 'ROUND', 'ABS', 'INT', 'AND', 'OR', 'NOT'] as const;
type FunctionName = (typeof FUNCTIONS)[number];

/** 公式里固定可用的变量：本项满分（仅计分项） */
export const MAX_SCORE_VAR = '满分';
/** 客观项录入的应完成个数 */
export const TARGET_VAR = '应完成';
/** 客观项录入的已完成个数 */
export const ACTUAL_VAR = '已完成';
/** 完成率 = 已完成 / 应完成 × 100（百分数），由系统算出 */
export const RATE_VAR = '完成率';

/** 保留字：函数名、TRUE/FALSE 与固定变量名 */
export const RESERVED_NAMES: ReadonlySet<string> = new Set<string>([
  ...FUNCTIONS,
  'TRUE',
  'FALSE',
  MAX_SCORE_VAR,
  TARGET_VAR,
  ACTUAL_VAR,
  RATE_VAR,
]);

/** 变量名：中文、字母、下划线开头，后接中文、字母、数字、下划线 */
export const FORMULA_NAME_RE = /^[\p{L}_][\p{L}\p{N}_]*$/u;

const MAX_FORMULA_LENGTH = 1000;
const MAX_DEPTH = 40;

export class FormulaError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'FormulaError';
  }
}

type Token =
  | { t: 'num'; v: number; pos: number }
  | { t: 'name'; v: string; pos: number }
  | { t: 'op'; v: string; pos: number }
  | { t: 'end'; pos: number };

function tokenize(src: string): Token[] {
  const tokens: Token[] = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) {
      i += 1;
      continue;
    }
    if (/[0-9.]/.test(ch)) {
      const m = /^(\d+(\.\d*)?|\.\d+)/.exec(src.slice(i));
      if (!m) throw new FormulaError(`第 ${i + 1} 个字符附近的数字格式不对`);
      tokens.push({ t: 'num', v: Number(m[0]), pos: i });
      i += m[0].length;
      continue;
    }
    const nameMatch = /^[\p{L}_][\p{L}\p{N}_]*/u.exec(src.slice(i));
    if (nameMatch) {
      tokens.push({ t: 'name', v: nameMatch[0], pos: i });
      i += nameMatch[0].length;
      continue;
    }
    const two = src.slice(i, i + 2);
    if (['<=', '>=', '<>', '==', '!='].includes(two)) {
      tokens.push({ t: 'op', v: two === '==' ? '=' : two === '!=' ? '<>' : two, pos: i });
      i += 2;
      continue;
    }
    if ('+-*/()<>=,，'.includes(ch)) {
      tokens.push({ t: 'op', v: ch === '，' ? ',' : ch, pos: i });
      i += 1;
      continue;
    }
    throw new FormulaError(`公式里有不支持的字符「${ch}」`);
  }
  tokens.push({ t: 'end', pos: src.length });
  return tokens;
}

/** 解析公式为语法树；语法错误抛 FormulaError。 */
export function parseFormula(src: string): FormulaNode {
  const text = (src ?? '').trim();
  if (!text) throw new FormulaError('公式不能为空');
  if (text.length > MAX_FORMULA_LENGTH) {
    throw new FormulaError(`公式不能超过 ${MAX_FORMULA_LENGTH} 个字符`);
  }
  const tokens = tokenize(text);
  let p = 0;
  let depth = 0;

  const peek = () => tokens[p];
  const isOp = (v: string) => {
    const tk = tokens[p];
    return tk.t === 'op' && tk.v === v;
  };
  const expectOp = (v: string) => {
    if (!isOp(v)) {
      throw new FormulaError(`公式在第 ${peek().pos + 1} 个字符附近缺少「${v}」`);
    }
    p += 1;
  };
  const enter = () => {
    depth += 1;
    if (depth > MAX_DEPTH) throw new FormulaError(`公式嵌套不能超过 ${MAX_DEPTH} 层`);
  };

  // 优先级：比较 < 加减 < 乘除 < 负号 < 基本项
  function comparison(): FormulaNode {
    let left = additive();
    while (true) {
      const tk = peek();
      if (tk.t === 'op' && ['=', '<>', '<', '<=', '>', '>='].includes(tk.v)) {
        p += 1;
        const right = additive();
        left = { kind: 'bin', op: tk.v as BinaryOp, left, right };
      } else {
        return left;
      }
    }
  }
  function additive(): FormulaNode {
    let left = multiplicative();
    while (isOp('+') || isOp('-')) {
      const op = (peek() as { v: string }).v as BinaryOp;
      p += 1;
      left = { kind: 'bin', op, left, right: multiplicative() };
    }
    return left;
  }
  function multiplicative(): FormulaNode {
    let left = unary();
    while (isOp('*') || isOp('/')) {
      const op = (peek() as { v: string }).v as BinaryOp;
      p += 1;
      left = { kind: 'bin', op, left, right: unary() };
    }
    return left;
  }
  function unary(): FormulaNode {
    if (isOp('-')) {
      p += 1;
      enter();
      const operand = unary();
      depth -= 1;
      return { kind: 'neg', operand };
    }
    if (isOp('+')) {
      p += 1;
      return unary();
    }
    return primary();
  }
  function primary(): FormulaNode {
    const tk = peek();
    if (tk.t === 'num') {
      p += 1;
      return { kind: 'num', value: tk.v };
    }
    if (tk.t === 'op' && tk.v === '(') {
      p += 1;
      enter();
      const inner = comparison();
      depth -= 1;
      expectOp(')');
      return inner;
    }
    if (tk.t === 'name') {
      p += 1;
      const upper = tk.v.toUpperCase();
      if (upper === 'TRUE') return { kind: 'bool', value: true };
      if (upper === 'FALSE') return { kind: 'bool', value: false };
      if (isOp('(')) {
        if (!(FUNCTIONS as readonly string[]).includes(upper)) {
          throw new FormulaError(`不支持函数 ${tk.v}，可用：${FUNCTIONS.join('、')}`);
        }
        p += 1;
        enter();
        const args: FormulaNode[] = [];
        if (!isOp(')')) {
          args.push(comparison());
          while (isOp(',')) {
            p += 1;
            args.push(comparison());
          }
        }
        depth -= 1;
        expectOp(')');
        const fn = upper as FunctionName;
        checkArity(fn, args.length);
        return { kind: 'call', fn, args };
      }
      return { kind: 'var', name: tk.v };
    }
    if (tk.t === 'end') throw new FormulaError('公式不完整');
    throw new FormulaError(`公式在第 ${tk.pos + 1} 个字符附近有多余的「${tk.v}」`);
  }

  const root = comparison();
  if (peek().t !== 'end') {
    throw new FormulaError(`公式在第 ${peek().pos + 1} 个字符附近有多余内容`);
  }
  return root;
}

function checkArity(fn: FunctionName, n: number): void {
  const fail = (need: string) => {
    throw new FormulaError(`函数 ${fn} 需要${need}个参数，实际 ${n} 个`);
  };
  switch (fn) {
    case 'MIN':
    case 'MAX':
    case 'AND':
    case 'OR':
      if (n < 1) fail('至少 1 ');
      return;
    case 'IF':
      if (n !== 3) fail(' 3 ');
      return;
    case 'ROUND':
      if (n < 1 || n > 2) fail(' 1~2 ');
      return;
    case 'ABS':
    case 'INT':
    case 'NOT':
      if (n !== 1) fail(' 1 ');
      return;
  }
}

/** 公式里用到的变量名 */
export function collectVariables(node: FormulaNode, out = new Set<string>()): Set<string> {
  switch (node.kind) {
    case 'var':
      out.add(node.name);
      break;
    case 'neg':
      collectVariables(node.operand, out);
      break;
    case 'bin':
      collectVariables(node.left, out);
      collectVariables(node.right, out);
      break;
    case 'call':
      node.args.forEach((a) => collectVariables(a, out));
      break;
  }
  return out;
}

const typeLabel = (t: FormulaValueType) => (t === 'number' ? '数值' : '是/否');

/** 静态类型检查：返回公式结果类型；类型不符抛 FormulaError。 */
export function typeCheckFormula(
  node: FormulaNode,
  vars: ReadonlyMap<string, FormulaValueType>,
): FormulaValueType {
  const need = (n: FormulaNode, want: FormulaValueType, where: string) => {
    const got = typeCheckFormula(n, vars);
    if (got !== want) {
      throw new FormulaError(`${where}需要${typeLabel(want)}，实际是${typeLabel(got)}`);
    }
  };
  switch (node.kind) {
    case 'num':
      return 'number';
    case 'bool':
      return 'boolean';
    case 'var': {
      const t = vars.get(node.name);
      if (!t)
        throw new FormulaError(
          `公式里的「${node.name}」不能用：只能引用${[...vars.keys()].map((k) => `「${k}」`).join('、')}`,
        );
      return t;
    }
    case 'neg':
      need(node.operand, 'number', '负号后面');
      return 'number';
    case 'bin': {
      if (['+', '-', '*', '/'].includes(node.op)) {
        need(node.left, 'number', `「${node.op}」左边`);
        need(node.right, 'number', `「${node.op}」右边`);
        return 'number';
      }
      if (node.op === '=' || node.op === '<>') {
        const l = typeCheckFormula(node.left, vars);
        const r = typeCheckFormula(node.right, vars);
        if (l !== r) throw new FormulaError(`「${node.op}」两边类型不同`);
        return 'boolean';
      }
      need(node.left, 'number', `「${node.op}」左边`);
      need(node.right, 'number', `「${node.op}」右边`);
      return 'boolean';
    }
    case 'call': {
      const { fn, args } = node;
      if (fn === 'IF') {
        need(args[0], 'boolean', 'IF 的条件');
        const a = typeCheckFormula(args[1], vars);
        const b = typeCheckFormula(args[2], vars);
        if (a !== b) throw new FormulaError('IF 的两个结果类型必须相同');
        return a;
      }
      if (fn === 'AND' || fn === 'OR' || fn === 'NOT') {
        args.forEach((a) => need(a, 'boolean', `${fn} 的参数`));
        return 'boolean';
      }
      args.forEach((a) => need(a, 'number', `${fn} 的参数`));
      return 'number';
    }
  }
}

/** 求值；除以零、结果不是有限数等抛 FormulaError。 */
export function evaluateFormula(
  node: FormulaNode,
  env: ReadonlyMap<string, FormulaValue>,
): FormulaValue {
  const num = (n: FormulaNode): number => {
    const v = evaluateFormula(n, env);
    if (typeof v !== 'number') throw new FormulaError('需要数值');
    return v;
  };
  const bool = (n: FormulaNode): boolean => {
    const v = evaluateFormula(n, env);
    if (typeof v !== 'boolean') throw new FormulaError('需要是/否');
    return v;
  };
  const finite = (v: number): number => {
    if (!Number.isFinite(v)) throw new FormulaError('计算结果不是有效数字');
    return v;
  };
  switch (node.kind) {
    case 'num':
      return node.value;
    case 'bool':
      return node.value;
    case 'var': {
      const v = env.get(node.name);
      if (v === undefined) throw new FormulaError(`缺少「${node.name}」的值`);
      return v;
    }
    case 'neg':
      return -num(node.operand);
    case 'bin': {
      const { op } = node;
      if (op === '=' || op === '<>') {
        const l = evaluateFormula(node.left, env);
        const r = evaluateFormula(node.right, env);
        const eq =
          typeof l === 'number' && typeof r === 'number' ? Math.abs(l - r) <= 1e-9 : l === r;
        return op === '=' ? eq : !eq;
      }
      const l = num(node.left);
      const r = num(node.right);
      switch (op) {
        case '+':
          return finite(l + r);
        case '-':
          return finite(l - r);
        case '*':
          return finite(l * r);
        case '/':
          if (r === 0) throw new FormulaError('公式出现除以零');
          return finite(l / r);
        case '<':
          return l < r - 1e-9;
        case '<=':
          return l <= r + 1e-9;
        case '>':
          return l > r + 1e-9;
        case '>=':
          return l >= r - 1e-9;
      }
      throw new FormulaError(`未知运算符 ${op}`);
    }
    case 'call': {
      const { fn, args } = node;
      switch (fn) {
        case 'IF':
          return bool(args[0]) ? evaluateFormula(args[1], env) : evaluateFormula(args[2], env);
        case 'AND':
          return args.every((a) => bool(a));
        case 'OR':
          return args.some((a) => bool(a));
        case 'NOT':
          return !bool(args[0]);
        case 'MIN':
          return Math.min(...args.map(num));
        case 'MAX':
          return Math.max(...args.map(num));
        case 'ABS':
          return Math.abs(num(args[0]));
        case 'INT':
          return Math.floor(num(args[0]));
        case 'ROUND': {
          const digits = args.length > 1 ? Math.trunc(num(args[1])) : 0;
          if (digits < 0 || digits > 6) throw new FormulaError('ROUND 的位数必须在 0~6 之间');
          const f = 10 ** digits;
          const v = num(args[0]);
          return Math.sign(v) * (Math.round(Math.abs(v) * f + 1e-9) / f);
        }
      }
    }
  }
  throw new FormulaError('无法计算公式');
}
