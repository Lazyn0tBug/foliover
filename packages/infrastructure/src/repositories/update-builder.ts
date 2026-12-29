// 「按补丁更新一行」的 UPDATE 语句生成器，SQLite 与 PostgreSQL 共用。
// 以前每个仓储方法都手写 sets.push('col = ?') / args.push(v) 再 join 拼成 SQL，
// 两种数据库各写一份，占位符（? 与 $n）、JSON、布尔、时间的写法各不相同，容易漏改。
// 这里把这些差异收在一处；列名只接受小写标识符，值一律走参数，不拼进 SQL 文本。

export type SqlDialect = 'sqlite' | 'postgres';

const IDENTIFIER = /^[a-z_][a-z0-9_]*$/;

function assertIdentifier(name: string): string {
  if (!IDENTIFIER.test(name)) {
    throw new Error(`非法的 SQL 标识符：${name}`);
  }
  return name;
}

export interface UpdateStatement {
  sql: string;
  args: unknown[];
}

export class UpdateBuilder {
  private readonly sets: string[] = [];
  private readonly args: unknown[] = [];
  private readonly table: string;

  constructor(
    private readonly dialect: SqlDialect,
    table: string,
  ) {
    this.table = assertIdentifier(table);
  }

  private bind(value: unknown, pgCast = ''): string {
    this.args.push(value);
    return this.dialect === 'postgres' ? `$${this.args.length}${pgCast}` : '?';
  }

  private nowExpression(): string {
    return this.dialect === 'postgres' ? 'NOW()' : `datetime('now')`;
  }

  /** 设置普通列；value 为 undefined 表示补丁没提到这一列，跳过不改。 */
  set(column: string, value: unknown): this {
    if (value === undefined) return this;
    this.sets.push(`${assertIdentifier(column)} = ${this.bind(value)}`);
    return this;
  }

  /**
   * JSON 列：undefined 跳过，null 写 NULL，其余序列化成 JSON 文本后写入。
   * PostgreSQL 写成 `$n::text::jsonb`：参数按文本传、由数据库解析成 jsonb。
   * 不能只写 `$n::jsonb`：postgres.js 会把参数类型认作 jsonb，再对已序列化的文本 JSON.stringify 一次，
   * 存进去的就成了「内容是 JSON 文本的字符串」（双重编码）。
   */
  setJson(column: string, value: unknown): this {
    if (value === undefined) return this;
    const encoded = value === null ? null : JSON.stringify(value);
    this.sets.push(`${assertIdentifier(column)} = ${this.bind(encoded, '::text::jsonb')}`);
    return this;
  }

  /** 布尔列：SQLite 存 0/1，PostgreSQL 存 boolean。 */
  setBoolean(column: string, value: boolean | undefined): this {
    if (value === undefined) return this;
    this.sets.push(
      `${assertIdentifier(column)} = ${this.bind(this.dialect === 'postgres' ? value : value ? 1 : 0)}`,
    );
    return this;
  }

  /** 时间列（ISO 字符串）：PostgreSQL 转成 timestamptz。 */
  setTimestamp(column: string, value: string | null | undefined): this {
    if (value === undefined) return this;
    this.sets.push(`${assertIdentifier(column)} = ${this.bind(value, '::timestamptz')}`);
    return this;
  }

  /** 把列设为数据库当前时间。 */
  setNow(column: string): this {
    this.sets.push(`${assertIdentifier(column)} = ${this.nowExpression()}`);
    return this;
  }

  /** 把列设为 NULL。 */
  setNull(column: string): this {
    this.sets.push(`${assertIdentifier(column)} = NULL`);
    return this;
  }

  /** 补丁里是否有任何要改的列（不含 build 时自动加的 updated_at）。 */
  get hasChanges(): boolean {
    return this.sets.length > 0;
  }

  /**
   * 生成 `UPDATE <table> SET … , updated_at = <now> WHERE id = <id> [AND <extraWhereSql>]`。
   * extraWhereSql 只能是不带参数的固定条件（例如状态限定），由调用方写死，不接受外部输入。
   */
  buildById(
    id: unknown,
    options: { extraWhereSql?: string; touchUpdatedAt?: boolean } = {},
  ): UpdateStatement {
    return this.buildByKey('id', id, options);
  }

  /** 同 buildById，按另一个唯一列定位（例如以编码为主键的表）。 */
  buildByKey(
    column: string,
    value: unknown,
    options: { extraWhereSql?: string; touchUpdatedAt?: boolean } = {},
  ): UpdateStatement {
    if (!this.hasChanges) throw new Error(`UPDATE ${this.table} 没有任何要修改的列`);
    const sets = [...this.sets];
    if (options.touchUpdatedAt !== false) sets.push(`updated_at = ${this.nowExpression()}`);
    // 不改动 this.args，同一个 builder 可以重复 build
    const args = [...this.args, value];
    const where = [
      `${assertIdentifier(column)} = ${this.dialect === 'postgres' ? `$${args.length}` : '?'}`,
    ];
    if (options.extraWhereSql) where.push(options.extraWhereSql);
    return {
      sql: `UPDATE ${this.table} SET ${sets.join(', ')} WHERE ${where.join(' AND ')}`,
      args,
    };
  }
}
