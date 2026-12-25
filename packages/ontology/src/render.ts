/**
 * 把本体模型生成一页可读的 HTML：对象、属性、状态、关系、逻辑与动作，各标实施状态。
 * 纯函数，只拼字符串；写文件由 scripts/ontology-page.ts 负责。
 */
import type { ImplStatus, Maintainer, Maintainers, Ontology, PropertyType } from './kernel.ts';

const STATUS: Record<ImplStatus, [string, string]> = {
  IMPLEMENTED: ['已实施', 'ok'],
  PARTIAL: ['部分实施', 'part'],
  PLANNED: ['待实施', 'todo'],
};
const WHO: Record<Maintainer, string> = {
  BIZ_ADMIN: '业务管理员',
  PROJECT_MEMBER: '项目人员',
  EXPERT: '专家',
  SYS_ADMIN: '系统管理员',
  SYSTEM: '系统写入',
  DERIVED: '推出',
};
const who = (m: Maintainers): string =>
  (typeof m === 'string' ? [m] : m).map((x) => WHO[x]).join('、');
const CARD: Record<string, string> = {
  ONE_TO_ONE: '一对一',
  MANY_TO_ONE: '多对一',
  MANY_TO_MANY: '多对多',
};

function esc(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
const badge = (s: ImplStatus) => `<span class="st ${STATUS[s][1]}">${STATUS[s][0]}</span>`;

function typeText(t: PropertyType, label: (name: string) => string): string {
  switch (t.kind) {
    case 'string':
      return '文字';
    case 'integer':
      return '整数';
    case 'number':
      return '数值';
    case 'boolean':
      return '是/否';
    case 'datetime':
      return '时间';
    case 'enum':
      return `枚举：${t.values.join(' / ')}`;
    case 'ref':
      return `→ ${label(t.object)}`;
    case 'list':
      return `列表（${typeText(t.of, label)}）`;
    case 'json':
      return t.shape;
  }
}

export interface DomainGroup {
  label: string;
  objects: readonly string[];
}

export function renderOntologyHtml(
  o: Ontology,
  title = 'foliover 本体模型',
  groups: readonly DomainGroup[] = [],
): string {
  const labels = new Map(o.objects.map((x) => [x.name, x.label]));
  const label = (name: string) => labels.get(name) ?? name;
  const parts: string[] = [];

  const filled = o.objects.filter((x) => !x.outsideSlice);
  const outside = o.objects.filter((x) => x.outsideSlice);
  parts.push(
    `<p class="lead">对象 ${filled.length} 个${outside.length ? `（另有 ${outside.length} 个待补齐的对象只列名称）` : ''}、关系 ${o.relations.length} 条、逻辑 ${o.logic.length} 条、动作 ${o.actions.length} 个。本页由本体模型自动生成。</p>`,
  );

  const grouped = groups.length
    ? groups
    : [{ label: '对象、属性与状态', objects: filled.map((x) => x.name) }];
  parts.push(
    `<nav class="toc">${grouped.map((g, i) => `<a href="#g${i}">${esc(g.label)}</a>`).join('')}<a href="#relations">关系</a><a href="#logic">逻辑</a><a href="#actions">动作</a></nav>`,
  );
  const byName = new Map(filled.map((x) => [x.name, x]));
  grouped.forEach((g, i) => {
    parts.push(`<h2 id="g${i}">${esc(g.label)}</h2>`);
    for (const name of g.objects) {
      const obj = byName.get(name);
      if (obj) renderObject(obj);
    }
  });
  function renderObject(obj: (typeof filled)[number]): void {
    parts.push(
      `<section class="card"><h3 id="${esc(obj.name)}">${esc(obj.label)} <code>${esc(obj.name)}</code> ${badge(obj.implStatus)}</h3>`,
    );
    parts.push(
      `<p>${esc(obj.description)}</p><p class="muted">${obj.abstract ? '抽象对象；' : ''}${obj.specializes ? `细化自${esc(label(obj.specializes))}；` : ''}依据 ${esc(obj.docRef)}${obj.implNote ? `；${esc(obj.implNote)}` : ''}</p>`,
    );
    parts.push(
      '<table><thead><tr><th>属性</th><th>含义</th><th>类型</th><th>必填</th><th>维护</th><th>说明</th></tr></thead><tbody>',
    );
    for (const [key, p] of Object.entries(obj.properties)) {
      parts.push(
        `<tr><td><code>${esc(key)}</code></td><td>${esc(p.label)}</td><td>${esc(typeText(p.type, label))}</td><td>${p.required ? '是' : ''}</td><td>${who(p.maintainedBy)}</td><td>${esc(p.note ?? '')}</td></tr>`,
      );
    }
    parts.push('</tbody></table>');
    for (const sm of obj.states ?? []) {
      const how = sm.property
        ? `保存在 <code>${esc(sm.property)}</code>`
        : `由逻辑 <code>${esc(sm.derivedBy ?? '')}</code> 推出`;
      parts.push(
        `<p><b>${esc(sm.label)}</b>（${how}）：${sm.states.map((s) => esc(s.label)).join('、')}</p><ul class="tr">`,
      );
      for (const t of sm.transitions) {
        const name = (code: string) => esc(sm.states.find((s) => s.code === code)?.label ?? code);
        parts.push(`<li>${name(t.from)} → ${name(t.to)}：${esc(t.by)}</li>`);
      }
      parts.push('</ul>');
    }
    parts.push('</section>');
  }
  if (outside.length) {
    parts.push(
      `<p class="muted">待补齐的对象：${outside.map((x) => `${esc(x.label)}（${esc(x.docRef)}）`).join('、')}。</p>`,
    );
  }

  parts.push(
    '<h2 id="relations">关系</h2><table><thead><tr><th>关系</th><th>从</th><th>到</th><th>数量</th><th>必填</th><th>说明</th></tr></thead><tbody>',
  );
  for (const r of o.relations) {
    parts.push(
      `<tr><td>${esc(r.label)}</td><td>${esc(label(r.from))}</td><td>${esc(label(r.to))}</td><td>${CARD[r.cardinality]}</td><td>${r.required ? '是' : ''}</td><td>${esc(r.note ?? '')}</td></tr>`,
    );
  }
  parts.push('</tbody></table>');

  parts.push(
    '<h2 id="logic">逻辑：推出值与不变量</h2><table><thead><tr><th>逻辑</th><th>种类</th><th>规则</th><th>实施</th><th>实现位置</th></tr></thead><tbody>',
  );
  for (const l of o.logic) {
    const where = l.implementedBy
      ? `<code>${esc(l.implementedBy.file)}</code><br><code>${esc(l.implementedBy.exportName)}</code>`
      : '';
    parts.push(
      `<tr><td>${esc(l.label)}<br><span class="muted">${esc(l.docRef)}</span></td><td>${l.kind === 'DERIVED' ? '推出值' : '不变量'}</td><td>${esc(l.rule)}</td><td>${badge(l.implStatus)}</td><td class="small">${where}</td></tr>`,
    );
  }
  parts.push('</tbody></table>');

  parts.push('<h2 id="actions">动作</h2>');
  for (const a of o.actions) {
    parts.push(
      `<section class="card"><h3>${esc(a.label)} <code>${esc(a.name)}</code> ${badge(a.implStatus)}</h3>`,
    );
    parts.push(
      `<p class="muted">作用于${esc(label(a.on))}；由${who(a.actor)}执行；依据 ${esc(a.docRef)}</p>`,
    );
    for (const [level, title2] of [
      ['BLOCK', '拦截（不满足不能执行）'],
      ['WARN', '提示（不拦截，界面上标出）'],
    ] as const) {
      const list = a.preconditions.filter((p) => p.level === level);
      if (!list.length) continue;
      parts.push(`<p><b>${title2}</b></p><ul>`);
      for (const p of list) parts.push(`<li>${esc(p.label)} ${badge(p.implStatus)}</li>`);
      parts.push('</ul>');
    }
    parts.push(`<p><b>效果</b></p><ul>${a.effects.map((e) => `<li>${esc(e)}</li>`).join('')}</ul>`);
    parts.push(`<p><b>审计</b>：${esc(a.audit)}</p>`);
    if (a.implementedBy?.length) {
      parts.push(
        `<p class="small"><b>实现位置</b>：${a.implementedBy.map((r) => `<code>${esc(r.file)}</code> 的 <code>${esc(r.exportName)}</code>`).join('；')}</p>`,
      );
    }
    parts.push('</section>');
  }

  return `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<style>
:root{--bg:oklch(98.5% .006 70);--paper:#fff;--ink:oklch(24% .02 50);--muted:oklch(50% .02 50);--line:oklch(90% .012 60);--accent:oklch(62% .15 45);--ok:oklch(55% .12 150);--part:oklch(62% .13 75);--todo:oklch(58% .14 30)}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 "PingFang SC","Noto Sans SC","Microsoft YaHei",system-ui,sans-serif}
main{max-width:1100px;margin:24px auto;background:var(--paper);border:1px solid var(--line);border-radius:14px;padding:clamp(18px,4vw,44px)}
h1{font-size:26px;margin:0 0 8px}h2{font-size:20px;margin:36px 0 12px;padding-bottom:6px;border-bottom:2px solid var(--accent)}h3{font-size:17px;margin:4px 0 8px}
.card{border:1px solid var(--line);border-radius:10px;padding:14px 16px;margin:14px 0}
table{border-collapse:collapse;width:100%;font-size:13.5px;margin:8px 0;display:block;overflow-x:auto}th,td{border:1px solid var(--line);padding:5px 8px;text-align:left;vertical-align:top}th{background:oklch(96% .015 60)}
code{font-family:Consolas,monospace;font-size:12.5px;background:oklch(96% .01 60);padding:1px 4px;border-radius:4px}
.muted{color:var(--muted);font-size:13px}.small{font-size:12.5px}.lead{color:var(--muted)}
.st{display:inline-block;font-size:12px;font-weight:600;padding:1px 8px;border-radius:999px;color:#fff;vertical-align:middle}.st.ok{background:var(--ok)}.st.part{background:var(--part)}.st.todo{background:var(--todo)}
ul.tr{margin-top:0}
.toc{display:flex;flex-wrap:wrap;gap:6px 14px;margin:10px 0 0;font-size:14px}.toc a{color:var(--accent);text-decoration:none}
.bar{position:fixed;right:20px;bottom:20px}.bar button{border:0;background:var(--accent);color:#fff;padding:10px 16px;border-radius:999px;font-size:14px;cursor:pointer}
@page{size:A4;margin:14mm}@media print{body{background:#fff}main{border:0;margin:0;padding:0}.bar,.toc{display:none}.card,table{break-inside:avoid}.st{print-color-adjust:exact;-webkit-print-color-adjust:exact}}
</style></head><body><main><h1>${esc(title)}</h1>
${parts.join('\n')}
</main><div class="bar"><button onclick="window.print()">打印 / 存为 A4 PDF</button></div></body></html>
`;
}
