/**
 * 本体模型的描述方式（DOC-02 §1）：对象、属性、状态、关系、逻辑、动作。
 *
 * 模型用普通的 TypeScript 对象写成，运行时读得到：一致性检查、可读页面与以后的 Skill/MCP 都读它。
 * 这里不执行业务：动作由领域层与用例层实现，模型只宣告它们是什么、由谁实现；
 * 逻辑（推出值与不变量）可以带一个纯函数，用来在快照上求值或核对。
 */

/** 实施状态：已实施、部分实施、计划 */
export type ImplStatus = 'IMPLEMENTED' | 'PARTIAL' | 'PLANNED';

/** 属性由谁维护：业务管理员、项目人员、专家、系统管理员、系统写入，或由其他数据推出 */
export type Maintainer =
  | 'BIZ_ADMIN'
  | 'PROJECT_MEMBER'
  | 'EXPERT'
  | 'SYS_ADMIN'
  | 'SYSTEM'
  | 'DERIVED';

/** 一方维护，或几方中任何一方都可以维护 */
export type Maintainers = Maintainer | readonly Maintainer[];

export type PropertyType =
  | { kind: 'string' }
  | { kind: 'integer' }
  | { kind: 'number' }
  | { kind: 'boolean' }
  | { kind: 'datetime' }
  | { kind: 'enum'; values: readonly string[] }
  | { kind: 'ref'; object: string }
  | { kind: 'list'; of: PropertyType }
  | { kind: 'json'; shape: string };

export interface PropertyDef {
  label: string;
  type: PropertyType;
  required: boolean;
  maintainedBy: Maintainers;
  note?: string;
}

export interface StateDef {
  code: string;
  label: string;
}

/** 一条状态：保存在某个属性上，或由逻辑推出（`derivedBy` 指向逻辑名） */
export interface StateMachineDef {
  name: string;
  label: string;
  property?: string;
  derivedBy?: string;
  states: readonly StateDef[];
  initial: string;
  transitions: readonly { from: string; to: string; by: string }[];
}

export interface ObjectDef {
  name: string;
  label: string;
  description: string;
  docRef: string;
  implStatus: ImplStatus;
  implNote?: string;
  /** 尚未补齐的对象：只写名称与文档位置，属性待写 */
  outsideSlice?: boolean;
  /** 抽象对象：只给出共同属性，由具体对象细化（如子环节、节点项） */
  abstract?: boolean;
  /** 细化的对象名：继承它的属性，只列增加的属性 */
  specializes?: string;
  properties: Readonly<Record<string, PropertyDef>>;
  states?: readonly StateMachineDef[];
}

export type Cardinality = 'ONE_TO_ONE' | 'MANY_TO_ONE' | 'MANY_TO_MANY';

export interface RelationDef {
  name: string;
  label: string;
  from: string;
  to: string;
  cardinality: Cardinality;
  required: boolean;
  /** 关系落在 from 对象的哪个属性上（多对多时可空） */
  viaProperty?: string;
  note?: string;
}

/** 代码里实现某条逻辑或某个动作的位置：文件与导出名，一致性检查据此核对 */
export interface CodeRef {
  file: string;
  exportName: string;
}

export interface LogicDef {
  name: string;
  label: string;
  kind: 'DERIVED' | 'INVARIANT';
  on: readonly string[];
  docRef: string;
  implStatus: ImplStatus;
  rule: string;
  implementedBy?: CodeRef;
}

/** 前置条件分两级：拦截（不满足不能执行）与提示（不拦截，界面上标出） */
export type PreconditionLevel = 'BLOCK' | 'WARN';

export interface PreconditionDef<Ctx> {
  id: string;
  level: PreconditionLevel;
  label: string;
  implStatus: ImplStatus;
  /** 写成方法签名，注册表才能以 `ActionDef<unknown>` 统一收录各动作 */
  holds(ctx: Ctx): boolean;
}

export interface ActionDef<Ctx = unknown> {
  name: string;
  label: string;
  on: string;
  actor: Maintainers;
  docRef: string;
  implStatus: ImplStatus;
  params: Readonly<Record<string, PropertyDef>>;
  preconditions: readonly PreconditionDef<Ctx>[];
  effects: readonly string[];
  audit: string;
  implementedBy?: readonly CodeRef[];
  /** 本体文档里以概念出现、在模型里落成这个动作的名称，如「分派（`Dispatch`）」 */
  concept?: string;
}

export interface Ontology {
  objects: readonly ObjectDef[];
  relations: readonly RelationDef[];
  logic: readonly LogicDef[];
  /** 动作的上下文各不相同，注册表里只关心它们的宣告部分 */
  actions: readonly ActionDef<unknown>[];
}

export interface PreconditionFinding {
  id: string;
  label: string;
}

export interface ActionCheck {
  allowed: boolean;
  blocked: PreconditionFinding[];
  warnings: PreconditionFinding[];
}

/** 在给定上下文上逐条求前置条件：任一拦截条件不满足即不允许，提示条件只收集 */
export function checkAction<Ctx>(action: ActionDef<Ctx>, ctx: Ctx): ActionCheck {
  const blocked: PreconditionFinding[] = [];
  const warnings: PreconditionFinding[] = [];
  for (const p of action.preconditions) {
    if (p.holds(ctx)) continue;
    (p.level === 'BLOCK' ? blocked : warnings).push({ id: p.id, label: p.label });
  }
  return { allowed: blocked.length === 0, blocked, warnings };
}

function typeRefs(type: PropertyType): string[] {
  if (type.kind === 'ref') return [type.object];
  if (type.kind === 'list') return typeRefs(type.of);
  return [];
}

/**
 * 模型自身的完整性：名称唯一，关系两端、引用属性、动作对象都存在，
 * 状态的初始值与转换都落在已列出的状态上，状态属性是同值的枚举，推出状态指向已有逻辑。
 */
export function validateOntology(o: Ontology): string[] {
  const problems: string[] = [];
  const objects = new Map(o.objects.map((obj) => [obj.name, obj]));
  const logicNames = new Set(o.logic.map((l) => l.name));
  const seen = new Set<string>();
  const unique = (kind: string, name: string) => {
    const key = `${kind}:${name}`;
    if (seen.has(key)) problems.push(`${kind} 「${name}」重名`);
    seen.add(key);
  };

  for (const obj of o.objects) {
    unique('对象', obj.name);
    if (!obj.docRef.startsWith('DOC-02 '))
      problems.push(`对象 ${obj.name} 的文档位置应写成「DOC-02 §x.y」`);
    if (obj.specializes && !objects.has(obj.specializes)) {
      problems.push(`对象 ${obj.name} 细化的 ${obj.specializes} 不是已定义的对象`);
    }
    for (const [key, prop] of Object.entries(obj.properties)) {
      for (const target of typeRefs(prop.type)) {
        if (!objects.has(target)) problems.push(`${obj.name}.${key} 引用了不存在的对象 ${target}`);
      }
    }
    for (const sm of obj.states ?? []) {
      const codes = new Set(sm.states.map((s) => s.code));
      if (!codes.has(sm.initial))
        problems.push(`${obj.name} 的状态「${sm.label}」初始值 ${sm.initial} 不在状态里`);
      for (const t of sm.transitions) {
        if (!codes.has(t.from) || !codes.has(t.to)) {
          problems.push(
            `${obj.name} 的状态「${sm.label}」有落在状态之外的转换 ${t.from} → ${t.to}`,
          );
        }
      }
      if (sm.property) {
        const prop = obj.properties[sm.property];
        if (!prop || prop.type.kind !== 'enum') {
          problems.push(`${obj.name} 的状态「${sm.label}」应保存在一个枚举属性上`);
        } else if ([...prop.type.values].sort().join() !== [...codes].sort().join()) {
          problems.push(`${obj.name}.${sm.property} 的取值与状态「${sm.label}」不一致`);
        }
      } else if (!sm.derivedBy || !logicNames.has(sm.derivedBy)) {
        problems.push(`${obj.name} 的状态「${sm.label}」既不保存在属性上，也没有指向推出它的逻辑`);
      }
    }
  }

  for (const rel of o.relations) {
    unique('关系', rel.name);
    for (const end of [rel.from, rel.to]) {
      if (!objects.has(end)) problems.push(`关系 ${rel.name} 的一端 ${end} 不是已定义的对象`);
    }
    if (rel.viaProperty && !objects.get(rel.from)?.properties[rel.viaProperty]) {
      problems.push(`关系 ${rel.name} 落在不存在的属性 ${rel.from}.${rel.viaProperty}`);
    }
  }

  for (const l of o.logic) {
    unique('逻辑', l.name);
    for (const target of l.on) {
      if (!objects.has(target)) problems.push(`逻辑 ${l.name} 作用于不存在的对象 ${target}`);
    }
  }

  for (const a of o.actions) {
    unique('动作', a.name);
    if (!objects.has(a.on)) problems.push(`动作 ${a.name} 作用于不存在的对象 ${a.on}`);
    const ids = new Set<string>();
    for (const p of a.preconditions) {
      if (ids.has(p.id)) problems.push(`动作 ${a.name} 的前置条件 ${p.id} 重复`);
      ids.add(p.id);
    }
  }
  return problems;
}

/** 模型里引用的全部代码位置，供一致性检查核对文件与导出名 */
export function listCodeRefs(o: Ontology): { owner: string; ref: CodeRef }[] {
  const refs: { owner: string; ref: CodeRef }[] = [];
  for (const l of o.logic)
    if (l.implementedBy) refs.push({ owner: `逻辑 ${l.name}`, ref: l.implementedBy });
  for (const a of o.actions)
    for (const ref of a.implementedBy ?? []) refs.push({ owner: `动作 ${a.name}`, ref });
  return refs;
}
