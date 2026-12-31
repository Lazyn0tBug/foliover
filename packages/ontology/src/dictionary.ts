import type { Ontology } from './kernel.ts';

/**
 * 本体字典单一信源提取器（DOC-10-COMMON-CAPABILITIES §5.1）：
 * 直接从本体模型提取对象状态与属性的中文名称映射，供前后端共用、避免多处手工维护文案漂移。
 */

/** 提取指定对象状态机的 `{ code: label }` 映射（未指定 stateMachineName 时取该对象首个状态机） */
export function stateLabelsOf(
  model: Ontology,
  objectName: string,
  stateMachineName?: string,
): Record<string, string> {
  const obj = model.objects.find((o) => o.name === objectName);
  const machines = obj?.states ?? [];
  if (machines.length === 0) return {};
  const sm = stateMachineName ? machines.find((s) => s.name === stateMachineName) : machines[0];
  if (!sm) return {};
  const out: Record<string, string> = {};
  for (const st of sm.states) {
    out[st.code] = st.label;
  }
  return out;
}

/** 提取指定对象直接声明的属性 `{ propertyKey: label }` 映射 */
export function propertyLabelsOf(model: Ontology, objectName: string): Record<string, string> {
  const obj = model.objects.find((o) => o.name === objectName);
  if (!obj) return {};
  const out: Record<string, string> = {};
  for (const [key, prop] of Object.entries(obj.properties)) {
    out[key] = prop.label;
  }
  return out;
}

/** 提取整份本体模型的所有状态字典，键为 `ObjectName`（多状态机时为 `ObjectName.stateMachineName`） */
export function allStateLabels(model: Ontology): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const obj of model.objects) {
    const machines = obj.states ?? [];
    for (const sm of machines) {
      const key = machines.length === 1 ? obj.name : `${obj.name}.${sm.name}`;
      const map: Record<string, string> = {};
      for (const st of sm.states) {
        map[st.code] = st.label;
      }
      out[key] = map;
    }
  }
  return out;
}
