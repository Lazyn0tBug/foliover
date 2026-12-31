/* foliover 沉浸式静态 H5 原型（遵循 P8：克制文案、少徽标、渐进披露） */
(function () {
  const D = window.PROTO_DATA;

  const state = {
    roleId: 'biz_admin',
    route: 'workspace',
    workspaceTab: 'confirm',
    projectTab: 'panorama',
    taskTab: 'items',
    overviewScope: 'ALL',
    showRiskList: false,
    openCrumb: null,
    cmdkOpen: false,
    cmdkQuery: '',
    cmdkIndex: 0,
    designReviewConfirmed: false,
    designExpertDispatched: false,
  };

  const currentRole = () => D.roles.find((r) => r.id === state.roleId) || D.roles[0];

  function showToast(msg) {
    const el = document.getElementById('toast');
    el.textContent = msg;
    el.classList.remove('hidden');
    clearTimeout(window.__toastTimer);
    window.__toastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
  }

  function navigate(route) {
    state.route = route;
    state.openCrumb = null;
    closeDrawer();
    render();
  }

  function switchRole(roleId) {
    state.roleId = roleId;
    const role = currentRole();
    state.route = role.defaultRoute;
    state.openCrumb = null;
    closeDrawer();
    render();
    showToast(`已切换：${role.name}（${role.roleLabel}）`);
  }

  function spaceOfRoute(route) {
    if (route === 'workspace') return 'home';
    if (route === 'overview') return 'decision';
    if (route === 'capabilities' || route === 'achievements') return 'assets';
    if (route === 'templates' || route === 'admin') return 'config';
    return 'rd';
  }

  /* ==================== 极简毛玻璃顶栏 ==================== */
  function renderTopbar() {
    const role = currentRole();
    const curSpace = spaceOfRoute(state.route);

    const spaces = [];
    if (role.id === 'sys_admin') {
      spaces.push({ id: 'config', label: '系统运维', route: 'admin' });
    } else if (role.id === 'leader') {
      spaces.push({ id: 'decision', label: '决策中心', route: 'overview' });
      spaces.push({ id: 'rd', label: '研发管理', route: 'task-tree' });
      spaces.push({ id: 'assets', label: '能力库', route: 'capabilities', asset: true });
    } else if (role.id === 'expert') {
      spaces.push({ id: 'home', label: '主页', route: 'workspace' });
      spaces.push({ id: 'rd', label: '我的评审', route: 'task-design-review' });
      spaces.push({ id: 'assets', label: '能力库', route: 'capabilities', asset: true });
    } else if (role.id === 'owner') {
      spaces.push({ id: 'home', label: '主页', route: 'workspace' });
      spaces.push({ id: 'rd', label: '研发管理', route: 'project-overview' });
      spaces.push({ id: 'assets', label: '能力库', route: 'capabilities', asset: true });
    } else {
      spaces.push({ id: 'home', label: '主页', route: 'workspace' });
      spaces.push({ id: 'rd', label: '研发管理', route: 'task-tree' });
      spaces.push({ id: 'decision', label: '决策中心', route: 'overview' });
      spaces.push({ id: 'assets', label: '能力库', route: 'capabilities', asset: true });
    }

    const spaceHtml = spaces
      .map(
        (s) =>
          `<button class="space-pill ${curSpace === s.id ? 'active' : ''} ${s.asset ? 'asset' : ''}" onclick="window.__nav('${s.route}')">${s.label}</button>`,
      )
      .join('');

    const showConfigGear =
      role.id === 'biz_admin' || role.id === 'sys_admin' || role.id === 'expert';
    const configMenuHtml =
      showConfigGear && state.openCrumb === 'cfg-gear'
        ? `<div class="crumb-menu right" onclick="event.stopPropagation()">
            <div class="crumb-menu-title">治理与配置</div>
            ${
              role.id === 'biz_admin'
                ? `<button class="crumb-menu-item" onclick="window.__nav('templates')">模板与目录</button>
                   <button class="crumb-menu-item" onclick="window.__nav('templates')">人员与专家组</button>
                   <button class="crumb-menu-item" onclick="window.__nav('admin')">审计日志</button>`
                : role.id === 'expert'
                  ? `<button class="crumb-menu-item" onclick="window.__nav('templates')">评分模型目录</button>`
                  : `<button class="crumb-menu-item" onclick="window.__nav('admin')">账号与 AI 模型</button>`
            }
          </div>`
        : '';

    const roleMenuHtml =
      state.openCrumb === 'role-menu'
        ? `<div class="crumb-menu right" onclick="event.stopPropagation()">
            <div class="crumb-menu-title">切换角色</div>
            ${D.roles
              .map(
                (
                  r,
                ) => `<button class="crumb-menu-item ${r.id === state.roleId ? 'active' : ''}" onclick="window.__switchRole('${r.id}')">
                  <span>${r.name}</span>
                  <span style="font-size:11.5px;color:var(--color-text-tertiary)">${r.roleLabel}</span>
                </button>`,
              )
              .join('')}
          </div>`
        : '';

    document.getElementById('topbar').innerHTML = `
      <div class="topbar-left">
        <button class="brand-btn" onclick="window.__nav('${role.defaultRoute}')">
          <img src="./favicon.svg" alt="foliover" width="22" height="22" style="border-radius:6px;display:block" />
          <span>foliover</span>
        </button>
        <nav class="space-nav">${spaceHtml}</nav>
      </div>
      <div class="topbar-right">
        ${role.readOnly ? '<span class="badge badge-primary">只读</span>' : ''}
        <div class="tool-pill-group">
          <button class="tool-pill" onclick="window.__openCmdK()">
            <span>🔍 搜索</span><kbd class="kbd">Ctrl K</kbd>
          </button>
          ${
            showConfigGear
              ? `<div class="crumb-wrap">
                  <button class="tool-pill ${state.openCrumb === 'cfg-gear' || curSpace === 'config' ? 'active' : ''}" onclick="event.stopPropagation(); window.__toggleCrumb('cfg-gear')">⚙ 配置</button>
                  ${configMenuHtml}
                </div>`
              : ''
          }
          <div class="crumb-wrap">
            <button class="tool-pill ${state.openCrumb === 'role-menu' ? 'active' : ''}" onclick="event.stopPropagation(); window.__toggleCrumb('role-menu')">
              <span class="avatar-dot">${role.name.slice(0, 1).toUpperCase()}</span>
              <span>${role.name}</span>
              <span style="font-size:10px;opacity:0.65">▾</span>
            </button>
            ${roleMenuHtml}
          </div>
        </div>
      </div>
    `;
  }

  /* ==================== 语义面包屑 + 轻量视图切换 ==================== */
  function breadcrumbsForRoute() {
    if (state.route === 'task-tree') {
      return [
        { id: 'rd', label: '研发管理' },
        {
          id: 'ps',
          label: '2026 核心研发项目集',
          current: true,
          menuTitle: '切换项目集',
          items: D.projectSets.map((ps) => ({
            label: ps.name,
            meta: ps.code,
            route: 'task-tree',
            active: ps.id === 'ps-2026-core',
          })),
        },
      ];
    }
    if (state.route === 'task-design-review' || state.route === 'task-monthly-check') {
      const task = D.tasks[state.route];
      return [
        {
          id: 'ps',
          label: task.projectSetName,
          menuTitle: '项目集',
          items: D.projectSets.map((ps) => ({
            label: ps.name,
            route: 'task-tree',
            active: ps.name === task.projectSetName,
          })),
        },
        { id: 'stage', label: task.stageName, route: 'task-tree' },
        {
          id: 'task',
          label: task.title,
          current: true,
          menuTitle: '切换同环节任务',
          items: task.siblingTasks.map((t) => ({
            label: t.title,
            meta: t.status,
            route: t.id === 'task-init-confirm' ? 'project-overview' : t.id,
            active: t.id === state.route,
          })),
        },
      ];
    }
    if (state.route === 'project-overview') {
      return [
        { id: 'ps', label: '2026 核心研发项目集', route: 'task-tree' },
        {
          id: 'proj',
          label: '智能制造数字孪生工厂底座平台',
          current: true,
          menuTitle: '切换项目',
          items: D.projects.map((p) => ({
            label: p.name,
            meta: p.stageName,
            route: 'project-overview',
            active: p.id === 'PRJ-2026-001',
          })),
        },
      ];
    }
    const simpleMap = {
      capabilities: ['能力库', '能力目录'],
      achievements: ['能力库', '成果目录'],
      templates: ['配置', '模板与目录'],
      admin: ['配置', '系统运维'],
    };
    const pair = simpleMap[state.route];
    return pair
      ? [
          { id: 'r', label: pair[0] },
          { id: 'c', label: pair[1], current: true },
        ]
      : [];
  }

  function renderSubbar() {
    if (state.route === 'workspace' || state.route === 'overview') return '';
    const role = currentRole();
    const crumbs = breadcrumbsForRoute();
    const crumbHtml = crumbs
      .map((c, idx) => {
        const sep = idx > 0 ? '<span class="crumb-sep">/</span>' : '';
        const hasMenu = c.items && c.items.length > 0;
        const isOpen = state.openCrumb === c.id;
        const menuHtml =
          hasMenu && isOpen
            ? `<div class="crumb-menu" onclick="event.stopPropagation()">
                <div class="crumb-menu-title">${c.menuTitle}</div>
                ${c.items
                  .map(
                    (
                      it,
                    ) => `<button class="crumb-menu-item ${it.active ? 'active' : ''}" onclick="window.__nav('${it.route}')">
                      <span>${it.label}</span>
                      ${it.meta ? `<span style="font-size:11.5px;color:var(--color-text-tertiary)">${it.meta}</span>` : ''}
                    </button>`,
                  )
                  .join('')}
              </div>`
            : '';
        const clickAttr = hasMenu
          ? `onclick="event.stopPropagation(); window.__toggleCrumb('${c.id}')"`
          : c.route
            ? `onclick="window.__nav('${c.route}')"`
            : '';
        return `${sep}<div class="crumb-wrap">
          <button class="crumb-btn ${c.current ? 'current' : ''}" ${clickAttr}>
            <span>${c.label}</span>${hasMenu ? '<span>▾</span>' : ''}
          </button>
          ${menuHtml}
        </div>`;
      })
      .join('');

    const space = spaceOfRoute(state.route);
    let pillsHtml = '';
    if (space === 'rd' && role.id !== 'expert') {
      const rdPills = [
        { id: 'task-tree', label: '项目集' },
        { id: 'project-overview', label: '项目档案' },
        { id: 'task-design-review', label: '评审' },
        { id: 'task-monthly-check', label: '检查' },
      ];
      pillsHtml = `<div class="sub-pills">${rdPills
        .map(
          (p) =>
            `<button class="sub-pill ${state.route === p.id ? 'active' : ''}" onclick="window.__nav('${p.id}')">${p.label}</button>`,
        )
        .join('')}</div>`;
    } else if (space === 'assets') {
      pillsHtml = `<div class="sub-pills">
        <button class="sub-pill ${state.route === 'capabilities' ? 'active' : ''}" onclick="window.__nav('capabilities')">能力目录</button>
        <button class="sub-pill ${state.route === 'achievements' ? 'active' : ''}" onclick="window.__nav('achievements')">成果目录</button>
      </div>`;
    }
    return `<div class="subbar"><nav class="breadcrumb">${crumbHtml}</nav>${pillsHtml}</div>`;
  }

  /* ==================== 主页（沉浸式 Hub，极简清爽） ==================== */
  function renderWorkspace() {
    const role = currentRole();
    if (role.id === 'expert') {
      return `
        <div class="page-header"><h1 class="page-title">我的待打分</h1></div>
        <div class="grid-2">
          <div class="card">
            <div class="card-head"><h2 class="card-title">待打分（2）</h2></div>
            <div class="list-row">
              <div>
                <div style="font-weight:600">智能制造数字孪生工厂底座平台</div>
                <div style="font-size:12px;color:var(--color-text-secondary);margin-top:2px">PRJ-2026-001 · 系统设计评审 · 第 1 场 线上会议</div>
              </div>
              <button class="btn btn-primary btn-sm" onclick="window.__toast('已进入专家打分台')">去打分</button>
            </div>
            <div class="list-row">
              <div>
                <div style="font-weight:600">边缘产线时序网关</div>
                <div style="font-size:12px;color:var(--color-text-secondary);margin-top:2px">PRJ-2026-004 · 立项评审 · 第 2 场 3 号会议室</div>
              </div>
              <button class="btn btn-primary btn-sm" onclick="window.__toast('已进入专家打分台')">去打分</button>
            </div>
          </div>
          <div class="card">
            <div class="card-head"><h2 class="card-title">已完成（1）</h2></div>
            <div class="list-row">
              <div>
                <div style="font-weight:600">内网统一身份认证中台</div>
                <div style="font-size:12px;color:var(--color-text-secondary);margin-top:2px">系统设计评审 · 91.5 分</div>
              </div>
              <span class="badge badge-success">已确认</span>
            </div>
          </div>
        </div>
      `;
    }

    if (role.id === 'owner') {
      return `
        <div class="page-header"><h1 class="page-title">我的项目</h1></div>
        <div class="card">
          <div class="list-row">
            <div>
              <div style="display:flex;align-items:center;gap:8px">
                <span style="font-weight:600;font-size:15px">智能制造数字孪生工厂底座平台</span>
                <span class="badge badge-primary">${state.designReviewConfirmed ? '初验' : '日常管理'}</span>
              </div>
              <div style="font-size:12.5px;color:var(--color-text-secondary);margin-top:4px">
                PRJ-2026-001 · 缺 1 份必需材料 · ${state.designReviewConfirmed ? '系统设计评审已通过（86.0 分）' : '系统设计评审进行中'}
              </div>
            </div>
            <button class="btn btn-primary btn-sm" onclick="window.__nav('project-overview')">进入项目 →</button>
          </div>
        </div>
      `;
    }

    const pendingConfirmCount = state.designReviewConfirmed ? 2 : 3;
    const pendingOrgCount = state.designExpertDispatched ? 1 : 2;

    return `
      <section class="hub-hero">
        <div>
          <h1 class="hub-greeting">林敏，下午好</h1>
          <p class="hub-summary">
            <strong style="color:var(--color-warning)">${pendingConfirmCount} 项待确认</strong> ·
            <strong style="color:var(--color-primary)">${pendingOrgCount} 项待组织</strong> · 本周 2 场评审会
          </p>
        </div>
        <button class="hub-search-box" onclick="window.__openCmdK()">
          <span>🔍 搜索项目、评审、检查或能力...</span>
          <kbd class="kbd">Ctrl K</kbd>
        </button>
      </section>

      <div class="grid-2">
        <div class="ps-card">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <div>
              <button class="crumb-btn current" style="padding:0;font-size:15px" onclick="window.__nav('task-tree')">2026 核心研发项目集</button>
              <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">PS-2026-01 · 5 个项目（立项 1 · 日常 2 · 初验 1 · 交付 1）</div>
            </div>
            <button class="btn btn-primary btn-sm" onclick="window.__nav('task-tree')">进入</button>
          </div>
          <div class="progress-bar">
            <div class="progress-seg" style="width:20%;background:var(--color-text-tertiary)"></div>
            <div class="progress-seg" style="width:40%;background:var(--color-primary)"></div>
            <div class="progress-seg" style="width:20%;background:var(--color-warning)"></div>
            <div class="progress-seg" style="width:20%;background:var(--color-success)"></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm" onclick="window.__nav('project-overview')">数字孪生底座 · ${state.designReviewConfirmed ? '初验' : '待确认'}</button>
            <button class="btn btn-sm" onclick="window.__nav('task-design-review')">核心账务改造 · ${state.designExpertDispatched ? '已排期' : '缺专家'}</button>
            <button class="btn btn-sm" onclick="window.__nav('project-overview')">知识图谱检索 · 待立项</button>
          </div>
        </div>

        <div class="ps-card">
          <div style="display:flex;justify-content:space-between;align-items:center">
            <div>
              <button class="crumb-btn current" style="padding:0;font-size:15px" onclick="window.__nav('task-tree')">2026 智能底座专项集</button>
              <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">PS-2026-02 · 3 个项目（立项 2 · 日常 1）</div>
            </div>
            <button class="btn btn-sm" onclick="window.__nav('task-tree')">进入</button>
          </div>
          <div class="progress-bar">
            <div class="progress-seg" style="width:66%;background:var(--color-text-tertiary)"></div>
            <div class="progress-seg" style="width:34%;background:var(--color-primary)"></div>
          </div>
          <div style="display:flex;gap:8px;flex-wrap:wrap">
            <button class="btn btn-sm" onclick="window.__nav('task-design-review')">立项评审筹备中</button>
            <button class="btn btn-sm" onclick="window.__nav('overview')">质量画像</button>
          </div>
        </div>
      </div>

      <div class="grid-2-1">
        <div class="card">
          <div class="card-head" style="padding-bottom:0;border-bottom:0">
            <div class="tabs" style="width:100%">
              <button class="tab ${state.workspaceTab === 'confirm' ? 'active' : ''}" onclick="window.__setWsTab('confirm')">待确认 (${pendingConfirmCount})</button>
              <button class="tab ${state.workspaceTab === 'organize' ? 'active' : ''}" onclick="window.__setWsTab('organize')">待组织 (${pendingOrgCount})</button>
              <button class="tab ${state.workspaceTab === 'steps' ? 'active' : ''}" onclick="window.__setWsTab('steps')">办理步骤 (2)</button>
            </div>
          </div>
          ${renderWorkspaceQueue()}
        </div>

        <div style="display:flex;flex-direction:column;gap:14px">
          <div class="card">
            <div class="card-head"><h2 class="card-title">近期评审会</h2></div>
            <div class="list-row" style="padding:10px 16px">
              <div>
                <div style="font-size:13px;font-weight:600">系统设计评审 · 第 1 场</div>
                <div style="font-size:12px;color:var(--color-text-tertiary)">今天 14:00 · 线上会议</div>
              </div>
              <span class="badge badge-success">已出分</span>
            </div>
            <div class="list-row" style="padding:10px 16px">
              <div>
                <div style="font-size:13px;font-weight:600">立项评审 · 第 2 场</div>
                <div style="font-size:12px;color:var(--color-text-tertiary)">周五 09:30 · 3 号会议室</div>
              </div>
              <button class="btn btn-sm" onclick="window.__nav('task-design-review')">查看</button>
            </div>
          </div>

          <div style="display:grid;grid-template-columns:1fr 1fr;gap:10px">
            <button class="quick-tile" onclick="window.__nav('task-design-review')"><span style="font-weight:600;font-size:13px">评审工作台</span><span>→</span></button>
            <button class="quick-tile" onclick="window.__nav('task-monthly-check')"><span style="font-weight:600;font-size:13px">检查工作台</span><span>→</span></button>
            <button class="quick-tile" onclick="window.__nav('overview')"><span style="font-weight:600;font-size:13px">决策中心</span><span>→</span></button>
            <button class="quick-tile" onclick="window.__nav('capabilities')"><span style="font-weight:600;font-size:13px;color:var(--color-asset)">能力库</span><span>→</span></button>
          </div>
        </div>
      </div>
    `;
  }

  function renderWorkspaceQueue() {
    if (state.workspaceTab === 'confirm') {
      return `<div>
        ${
          state.designReviewConfirmed
            ? ''
            : `<div class="list-row">
                <div>
                  <div style="font-weight:600">智能制造数字孪生工厂底座平台 · 系统设计评审（86.0 分）</div>
                  <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">PRJ-2026-001 · 第 1 场 线上会议 · 待确认签字件</div>
                </div>
                <button class="btn btn-primary btn-sm" onclick="window.__openDrawer('confirmReview')">确认结果</button>
              </div>`
        }
        <div class="list-row">
          <div>
            <div style="font-weight:600">12 月月报检查 · 2026 核心研发项目集</div>
            <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">3/3 已评价 · 待上传通报确认</div>
          </div>
          <button class="btn btn-sm" onclick="window.__nav('task-monthly-check')">进入 →</button>
        </div>
        <div class="list-row">
          <div>
            <div style="font-weight:600">工业知识图谱检索服务 · 立项确认</div>
            <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">PRJ-2026-005 · 立项评审已通过（82.5 分）</div>
          </div>
          <button class="btn btn-sm" onclick="window.__openDrawer('confirmReview')">登记确认</button>
        </div>
      </div>`;
    }
    if (state.workspaceTab === 'organize') {
      return `<div>
        ${
          state.designExpertDispatched
            ? ''
            : `<div class="list-row">
                <div>
                  <div style="font-weight:600">新一代核心账务分布式改造项目 · 系统设计评审</div>
                  <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">PRJ-2026-002 · 缺专家分派与评审会日程</div>
                </div>
                <button class="btn btn-primary btn-sm" onclick="window.__openDrawer('scheduleSession')">分派并排期</button>
              </div>`
        }
        <div class="list-row">
          <div>
            <div style="font-weight:600">上线初验红线门禁评审</div>
            <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">RV-2026-003 · 评分模型待确认</div>
          </div>
          <button class="btn btn-sm" onclick="window.__nav('templates')">去确认</button>
        </div>
      </div>`;
    }
    return `<div>
      <div class="list-row">
        <div>
          <div style="font-weight:600">发布「上线初验评审」材料清单</div>
          <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">2026 核心研发项目集 · 初验</div>
        </div>
        <button class="btn btn-sm" onclick="window.__openDrawer('metaTask')">去办理</button>
      </div>
    </div>`;
  }

  /* ==================== 项目集（焦点卡片 + 最近动态 + 全景矩阵） ==================== */
  function renderTaskTree() {
    const m = D.projectSetMatrix;
    const role = currentRole();
    const allTasks = m.stageColumns.flatMap((s) => s.tasks);

    return `
      <div class="page-header">
        <div>
          <div class="page-title-row">
            <h1 class="page-title">${m.name}</h1>
            <span class="mono" style="font-size:12.5px;color:var(--color-text-tertiary)">${m.code} · 5 个项目</span>
          </div>
        </div>
        <div class="btn-row">
          <button class="btn" onclick="window.__nav('task-monthly-check')">12月月报</button>
          <button class="btn btn-primary" onclick="window.__nav('task-design-review')">系统设计评审 →</button>
        </div>
      </div>

      <div class="grid-2-1">
        <div class="card">
          <div class="card-head"><h2 class="card-title">需关注的项目（3）</h2></div>
          <div class="card-body" style="display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:12px">
            <div style="border:1px solid var(--color-border);border-radius:var(--radius-md);padding:12px;display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span class="mono" style="font-size:11.5px;color:var(--color-text-tertiary)">PRJ-2026-001</span>
                <span class="badge ${state.designReviewConfirmed ? 'badge-success' : 'badge-unconfirmed'}">${state.designReviewConfirmed ? '初验' : '待确认'}</span>
              </div>
              <button class="crumb-btn current" style="padding:0;text-align:left;white-space:normal" onclick="window.__nav('project-overview')">智能制造数字孪生工厂底座平台</button>
              ${!role.readOnly && !state.designReviewConfirmed ? `<button class="btn btn-primary btn-sm" style="align-self:flex-start" onclick="window.__openDrawer('confirmReview')">确认 86.0 分</button>` : ''}
            </div>
            <div style="border:1px solid var(--color-border);border-radius:var(--radius-md);padding:12px;display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span class="mono" style="font-size:11.5px;color:var(--color-text-tertiary)">PRJ-2026-002</span>
                <span class="badge ${state.designExpertDispatched ? 'badge-primary' : 'badge-danger'}">${state.designExpertDispatched ? '已排期' : '缺专家'}</span>
              </div>
              <button class="crumb-btn current" style="padding:0;text-align:left;white-space:normal" onclick="window.__nav('project-overview')">新一代核心账务分布式改造项目</button>
              ${!role.readOnly && !state.designExpertDispatched ? `<button class="btn btn-sm" style="align-self:flex-start" onclick="window.__openDrawer('scheduleSession')">分派并排期</button>` : ''}
            </div>
            <div style="border:1px solid var(--color-border);border-radius:var(--radius-md);padding:12px;display:flex;flex-direction:column;gap:8px">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span class="mono" style="font-size:11.5px;color:var(--color-text-tertiary)">PRJ-2026-005</span>
                <span class="badge badge-warn">待立项</span>
              </div>
              <button class="crumb-btn current" style="padding:0;text-align:left;white-space:normal" onclick="window.__nav('project-overview')">工业知识图谱检索服务</button>
              ${!role.readOnly ? `<button class="btn btn-sm" style="align-self:flex-start" onclick="window.__openDrawer('confirmReview')">立项确认</button>` : ''}
            </div>
          </div>
        </div>

        <div class="card">
          <div class="card-head"><h2 class="card-title">最近动态</h2></div>
          <div class="list-row" style="padding:9px 16px"><span style="font-size:12.5px">系统设计评审第 1 场出分（86.0 分）</span><span style="font-size:11.5px;color:var(--color-text-tertiary)">10 分钟前</span></div>
          <div class="list-row" style="padding:9px 16px"><span style="font-size:12.5px">12 月月报检查完成评价</span><span style="font-size:11.5px;color:var(--color-text-tertiary)">2 小时前</span></div>
          <div class="list-row" style="padding:9px 16px"><span style="font-size:12.5px">PRJ-2026-001 上传架构设计书 v2.1</span><span style="font-size:11.5px;color:var(--color-text-tertiary)">昨天</span></div>
          <div class="list-row" style="padding:9px 16px"><span style="font-size:12.5px">PRJ-2026-003 完成交付确认</span><span style="font-size:11.5px;color:var(--color-text-tertiary)">3 天前</span></div>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2 class="card-title">项目推进矩阵</h2></div>
        <div class="matrix-wrap">
          <table class="matrix-table">
            <thead>
              <tr>
                <th rowspan="2" style="width:230px;text-align:left;background:var(--color-surface-alt)">项目</th>
                ${m.stageColumns.map((sc) => `<th colspan="${sc.tasks.length}" class="matrix-stage-head">${sc.stage.replace(/^[一二三四五]、/, '')}</th>`).join('')}
              </tr>
              <tr>
                ${allTasks
                  .map(
                    (tk) => `<th class="matrix-task-head">
                      <button class="matrix-task-btn" onclick="window.__nav('${tk.route}')">
                        <div>${tk.label}</div>
                        <div style="font-size:11px;font-weight:400;color:var(--color-text-tertiary)">${tk.progress}</div>
                      </button>
                    </th>`,
                  )
                  .join('')}
              </tr>
            </thead>
            <tbody>
              ${m.rows
                .map((row) => {
                  const stageText =
                    row.projectId === 'PRJ-2026-001' && state.designReviewConfirmed
                      ? '初验'
                      : row.stage;
                  return `<tr>
                    <td>
                      <button class="crumb-btn current" style="padding:0;text-align:left;white-space:normal" onclick="window.__nav('project-overview')">${row.name}</button>
                      <div style="font-size:11.5px;color:var(--color-text-tertiary);margin-top:2px">${row.projectId} · ${row.owner} · ${stageText}</div>
                    </td>
                    ${allTasks
                      .map((tk) => {
                        let cell = row.cells[tk.id] || { text: '—', tone: 'empty' };
                        if (cell.dynamicKey === 'designConfirm' && state.designReviewConfirmed) {
                          cell = {
                            text: '86.0 已确认',
                            tone: 'success',
                            route: 'task-design-review',
                          };
                        }
                        if (cell.dynamicKey === 'designDispatch' && state.designExpertDispatched) {
                          cell = {
                            text: '已排第 2 场',
                            tone: 'primary',
                            route: 'task-design-review',
                          };
                        }
                        if (cell.tone === 'empty') return '<td class="matrix-cell empty">—</td>';
                        const badgeCls =
                          cell.tone === 'success'
                            ? 'badge-success'
                            : cell.tone === 'unconfirmed'
                              ? 'badge-unconfirmed'
                              : cell.tone === 'danger'
                                ? 'badge-danger'
                                : cell.tone === 'warn'
                                  ? 'badge-warn'
                                  : cell.tone === 'primary'
                                    ? 'badge-primary'
                                    : 'badge-neutral';
                        const clickAttr =
                          cell.drawer && !role.readOnly
                            ? `onclick="window.__openDrawer('${cell.drawer}')"`
                            : `onclick="window.__nav('${cell.route || tk.route}')"`;
                        return `<td class="matrix-cell" ${clickAttr}><span class="badge ${badgeCls}">${cell.text}</span></td>`;
                      })
                      .join('')}
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;
  }

  /* ==================== 项目档案详情页 ==================== */
  function renderProjectOverview() {
    const role = currentRole();
    const p = D.projects[0];
    return `
      <div class="page-header">
        <div>
          <div class="page-title-row">
            <h1 class="page-title">${p.name}</h1>
            <span class="badge badge-primary">${state.designReviewConfirmed ? '初验' : p.stageName}</span>
          </div>
          <p class="page-sub">${p.id} · 2026 核心研发项目集 · ${p.owner} · ${p.dept}</p>
        </div>
        <div class="btn-row">
          <button class="btn" onclick="window.__nav('task-tree')">所属项目集</button>
          ${
            role.readOnly
              ? ''
              : `<div class="crumb-wrap">
                  <button class="btn" onclick="event.stopPropagation(); window.__toggleCrumb('proj-more')">···</button>
                  ${
                    state.openCrumb === 'proj-more'
                      ? `<div class="crumb-menu right" style="min-width:180px" onclick="event.stopPropagation()">
                          <button class="crumb-menu-item" onclick="window.__toast('编辑项目信息')">调整项目属性</button>
                          <button class="crumb-menu-item" onclick="window.__toast('管理项目成员')">管理成员</button>
                          <div style="height:1px;background:var(--color-border);margin:4px 0"></div>
                          <button class="crumb-menu-item" style="color:var(--color-danger)" onclick="window.__toast('研发中止不可撤销，需二次确认')">登记研发中止</button>
                        </div>`
                      : ''
                  }
                </div>`
          }
        </div>
      </div>

      <div class="stage-track">
        ${p.stages
          .map((s) => {
            const st =
              state.designReviewConfirmed && s.code === 'DAILY'
                ? 'done'
                : state.designReviewConfirmed && s.code === 'INITIAL_ACCEPTANCE'
                  ? 'current'
                  : s.state;
            return `<div class="stage-node ${st}" title="${s.summary}">
              <div style="display:flex;justify-content:space-between;align-items:center">
                <span style="font-weight:600">${s.name}</span>
                <span class="badge ${st === 'done' ? 'badge-success' : st === 'current' ? 'badge-primary' : 'badge-neutral'}">
                  ${st === 'done' ? '已通过' : st === 'current' ? '当前' : '待到达'}
                </span>
              </div>
            </div>`;
          })
          .join('')}
      </div>

      <div class="explain-bar">
        <span>ⓘ ${state.designReviewConfirmed ? '系统设计评审已确认通过，已进入初验。' : '立项已确认，当前待确认系统设计评审（86.0 分）。'}</span>
        ${!role.readOnly && !state.designReviewConfirmed ? `<button class="btn btn-primary btn-sm" onclick="window.__openDrawer('confirmReview')">确认结果</button>` : ''}
      </div>

      <div class="tabs">
        <button class="tab ${state.projectTab === 'panorama' ? 'active' : ''}" onclick="window.__setProjTab('panorama')">各环节进展</button>
        <button class="tab ${state.projectTab === 'materials' ? 'active' : ''}" onclick="window.__setProjTab('materials')">项目材料（缺 1）</button>
        <button class="tab ${state.projectTab === 'assets' ? 'active' : ''}" onclick="window.__setProjTab('assets')">关联能力与成果</button>
      </div>

      ${
        state.projectTab === 'materials'
          ? `<div class="card">
              <div class="card-head">
                <h2 class="card-title">项目材料</h2>
                ${role.readOnly ? '' : '<button class="btn btn-primary btn-sm" onclick="window.__toast(\'上传材料\')">上传</button>'}
              </div>
              <table class="table">
                <thead><tr><th>材料</th><th>版本</th><th>状态</th><th>更新</th></tr></thead>
                <tbody>
                  <tr><td style="font-weight:600">立项商业计划书</td><td class="mono">v1.0</td><td><span class="badge badge-success">已齐</span></td><td>陈晨 · 11-02</td></tr>
                  <tr><td style="font-weight:600">系统架构设计书</td><td class="mono">v2.1</td><td><span class="badge badge-success">已齐</span></td><td>陈晨 · 12-30</td></tr>
                  <tr><td style="font-weight:600">安全渗透预检报告</td><td class="mono">—</td><td><span class="badge badge-warn">缺少</span></td><td>待提交</td></tr>
                </tbody>
              </table>
            </div>`
          : state.projectTab === 'assets'
            ? `<div class="grid-2">
                <div class="card">
                  <div class="card-head"><h2 class="card-title">能力（2）</h2><button class="btn btn-sm" onclick="window.__nav('capabilities')">能力库 →</button></div>
                  ${p.linkedCapabilities.map((c) => `<div class="list-row"><span>${c}</span><span class="badge badge-asset">规划中</span></div>`).join('')}
                </div>
                <div class="card">
                  <div class="card-head"><h2 class="card-title">成果（1）</h2></div>
                  ${p.linkedAchievements.map((a) => `<div class="list-row"><span>${a}</span><span class="badge badge-warn">申请中</span></div>`).join('')}
                </div>
              </div>`
            : p.stages
                .map(
                  (s) => `
              <div class="card">
                <div class="card-head">
                  <h2 class="card-title">${s.name}</h2>
                  <span style="font-size:12px;color:var(--color-text-tertiary)">${s.state === 'done' ? '已完成' : s.state === 'current' ? '进行中' : '未开始'}</span>
                </div>
                ${s.items
                  .map((it) => {
                    const isConfirmed = it.canConfirm ? state.designReviewConfirmed : it.confirmed;
                    const statusBadge =
                      it.canConfirm && !isConfirmed
                        ? '<span class="badge badge-unconfirmed">待确认</span>'
                        : isConfirmed
                          ? '<span class="badge badge-success">已确认</span>'
                          : `<span class="badge badge-neutral">${it.status}</span>`;
                    return `<div class="list-row">
                      <div>
                        <div style="font-weight:600">${it.title}</div>
                        <div style="font-size:12px;color:var(--color-text-tertiary);margin-top:2px">
                          ${[it.kind, it.session, it.note].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                      <div class="btn-row">
                        ${statusBadge}
                        ${it.canConfirm && !isConfirmed && !role.readOnly ? `<button class="btn btn-primary btn-sm" onclick="window.__openDrawer('confirmReview')">确认</button>` : ''}
                      </div>
                    </div>`;
                  })
                  .join('')}
              </div>`,
                )
                .join('')
      }
    `;
  }

  /* ==================== 任务工作台（评审 / 检查） ==================== */
  function renderTaskPage(taskId) {
    const role = currentRole();
    const t = D.tasks[taskId];
    const activeBlockers = t.blockers.filter((b) => {
      if (b.id === 'blk-confirm' && state.designReviewConfirmed) return false;
      if (b.id === 'blk-dispatch' && state.designExpertDispatched) return false;
      return true;
    });

    return `
      <div class="page-header">
        <div>
          <div class="page-title-row">
            <h1 class="page-title">${t.title}</h1>
            <span class="badge badge-frozen">🔒 评分标准已锁定</span>
          </div>
          <p class="page-sub">${t.reviewModel}</p>
        </div>
        <div class="btn-row">
          ${
            role.readOnly
              ? ''
              : `<button class="btn btn-primary" onclick="window.__openDrawer('${activeBlockers[0] ? activeBlockers[0].drawer : 'confirmReview'}')">
                   ${activeBlockers[0] ? activeBlockers[0].action : '已全部就绪'}
                 </button>`
          }
        </div>
      </div>

      <section class="flow-coord">
        <div class="flow-cell">
          <div class="flow-kicker">前置依据</div>
          <div style="font-size:12.5px">${t.from.map((f) => f.label).join(' · ')}</div>
        </div>
        <div class="flow-cell">
          <div class="flow-kicker">当前进展</div>
          <div style="font-size:13px;font-weight:600">${t.progressText}</div>
        </div>
        <div class="flow-cell ${activeBlockers.length > 0 ? 'highlight' : ''}">
          <div class="flow-kicker">待处理 (${activeBlockers.length})</div>
          ${
            activeBlockers.length === 0
              ? '<span class="badge badge-success" style="align-self:flex-start">无阻塞项</span>'
              : activeBlockers
                  .map(
                    (b) => `<div class="blocker-item">
                      <span>${b.label}</span>
                      ${role.readOnly ? '' : `<button class="btn btn-primary btn-sm" onclick="window.__openDrawer('${b.drawer}')">${b.action}</button>`}
                    </div>`,
                  )
                  .join('')
          }
        </div>
        <div class="flow-cell">
          <div class="flow-kicker">完成后流转</div>
          <div style="font-size:12.5px;color:var(--color-text-secondary)">${t.downstream}</div>
        </div>
      </section>

      <div class="grid-2-1">
        <div class="card">
          <div class="card-head" style="padding-bottom:0;border-bottom:0">
            <div class="tabs" style="width:100%">
              <button class="tab ${state.taskTab === 'items' ? 'active' : ''}" onclick="window.__setTaskTab('items')">参评项目 (${t.projectItems.length})</button>
              <button class="tab ${state.taskTab === 'sessions' ? 'active' : ''}" onclick="window.__setTaskTab('sessions')">评审会场次 (${state.designExpertDispatched ? 2 : 1})</button>
              <button class="tab ${state.taskTab === 'materials' ? 'active' : ''}" onclick="window.__setTaskTab('materials')">材料清单</button>
            </div>
          </div>
          ${
            state.taskTab === 'sessions'
              ? `<div>
                  <div class="list-row">
                    <div>
                      <div style="font-weight:600">第 1 场 · 线上会议</div>
                      <div style="font-size:12px;color:var(--color-text-tertiary)">12-31 14:00 · 张明远、李敏 · 2 个项目</div>
                    </div>
                    <span class="badge badge-success">已出分</span>
                  </div>
                  ${
                    state.designExpertDispatched
                      ? `<div class="list-row">
                          <div>
                            <div style="font-weight:600">第 2 场 · 3 号会议室</div>
                            <div style="font-size:12px;color:var(--color-text-tertiary)">01-05 14:00 · 张明远、李敏 · PRJ-2026-002</div>
                          </div>
                          <span class="badge badge-primary">已排期</span>
                        </div>`
                      : `<div class="list-row">
                          <span style="font-size:12.5px;color:var(--color-text-secondary)">PRJ-2026-002 待排期</span>
                          ${role.readOnly ? '' : '<button class="btn btn-primary btn-sm" onclick="window.__openDrawer(\'scheduleSession\')">新增场次</button>'}
                        </div>`
                  }
                </div>`
              : state.taskTab === 'materials'
                ? `<div>
                    <div class="list-row"><div><div style="font-weight:600">系统架构设计书</div><div style="font-size:12px;color:var(--color-text-tertiary)">3/3 已提交</div></div><span class="badge badge-success">已齐</span></div>
                    <div class="list-row"><div><div style="font-weight:600">安全渗透预检报告</div><div style="font-size:12px;color:var(--color-text-tertiary)">PRJ-2026-001 缺 1 份</div></div><span class="badge badge-warn">2/3</span></div>
                  </div>`
                : `<table class="table">
                    <thead><tr><th>项目</th><th>场次 / 轮次</th><th>结果</th><th>操作</th></tr></thead>
                    <tbody>
                      ${t.projectItems
                        .map((item) => {
                          const isFirst =
                            item.projectId === 'PRJ-2026-001' && taskId === 'task-design-review';
                          const isSecond =
                            item.projectId === 'PRJ-2026-002' && taskId === 'task-design-review';
                          const confirmed = isFirst ? state.designReviewConfirmed : item.confirmed;
                          const sessionText =
                            isSecond && state.designExpertDispatched ? '第 2 场' : item.session;
                          return `<tr>
                            <td>
                              <button class="crumb-btn current" style="padding:0" onclick="window.__nav('project-overview')">${item.projectName}</button>
                              <div class="mono" style="font-size:11.5px;color:var(--color-text-tertiary)">${item.projectId}</div>
                            </td>
                            <td style="font-size:12.5px;color:var(--color-text-secondary)">${sessionText} · ${item.round}</td>
                            <td>
                              ${
                                item.score !== '—'
                                  ? `<span class="badge ${confirmed ? 'badge-success' : 'badge-unconfirmed'}">${item.score.replace('（通过）', '')} · ${confirmed ? '已确认' : '待确认'}</span>`
                                  : '<span style="color:var(--color-text-tertiary)">未出分</span>'
                              }
                            </td>
                            <td>
                              ${
                                role.readOnly
                                  ? '<button class="btn btn-sm" onclick="window.__nav(\'project-overview\')">查看</button>'
                                  : isFirst && !confirmed
                                    ? '<button class="btn btn-primary btn-sm" onclick="window.__openDrawer(\'confirmReview\')">确认</button>'
                                    : isSecond && !state.designExpertDispatched
                                      ? '<button class="btn btn-sm" onclick="window.__openDrawer(\'scheduleSession\')">排期</button>'
                                      : '<button class="btn btn-sm" onclick="window.__nav(\'project-overview\')">详情</button>'
                              }
                            </td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>`
          }
        </div>

        <div class="card">
          <div class="card-head"><h2 class="card-title">办理步骤</h2></div>
          ${t.steps
            .map(
              (m, idx) => `<div class="list-row">
                <div style="display:flex;align-items:center;gap:10px">
                  <span class="step-num ${m.done ? 'done' : ''}">${m.done ? '✓' : idx + 1}</span>
                  <div>
                    <div style="font-weight:500">${m.name}</div>
                    <div style="font-size:12px;color:var(--color-text-tertiary)">${m.material}</div>
                  </div>
                </div>
              </div>`,
            )
            .join('')}
        </div>
      </div>
    `;
  }

  /* ==================== 研发决策支持中心（克制、高信噪比） ==================== */
  function renderOverview() {
    return `
      <div class="page-header">
        <div class="page-title-row"><h1 class="page-title">研发决策支持中心</h1></div>
        <div class="btn-row">
          <select class="btn" style="padding:5px 10px" onchange="window.__setOverviewScope(this.value)">
            <option value="ALL" ${state.overviewScope === 'ALL' ? 'selected' : ''}>全部项目集</option>
            <option value="ps-2026-core" ${state.overviewScope === 'ps-2026-core' ? 'selected' : ''}>2026 核心研发项目集</option>
            <option value="ps-2026-ai" ${state.overviewScope === 'ps-2026-ai' ? 'selected' : ''}>2026 智能底座专项集</option>
          </select>
          <button class="btn" onclick="window.__toast('已刷新决策简报')">刷新简报</button>
        </div>
      </div>

      <div class="card" style="border-color:color-mix(in oklch, var(--color-warning) 45%, white);background:color-mix(in oklch, var(--color-warning) 5%, white)">
        <div class="card-body" style="padding:10px 16px;display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap">
          <div style="display:flex;align-items:center;gap:10px;font-size:13px">
            <span class="badge badge-warn">预警 3</span>
            <span>研发风险 1（PRJ-2026-004 复测中） · 组织卡点 2（1 待确认、1 缺专家）</span>
          </div>
          <button class="btn btn-sm" onclick="window.__toggleRiskList()">${state.showRiskList ? '收起' : '展开核查'}</button>
        </div>
        ${
          state.showRiskList
            ? `<div style="border-top:1px solid var(--color-border);background:var(--color-surface)">
                <div class="list-row" style="padding:9px 16px"><span><strong>PRJ-2026-004</strong> · 初验动态测试连续 2 轮未过</span><button class="btn btn-sm" onclick="window.__nav('project-overview')">核查</button></div>
                <div class="list-row" style="padding:9px 16px"><span><strong>PRJ-2026-001</strong> · 系统设计评审已出分（86.0）待确认</span><button class="btn btn-sm" onclick="window.__nav('task-design-review')">确认</button></div>
                <div class="list-row" style="padding:9px 16px"><span><strong>PRJ-2026-002</strong> · 缺专家分派与评审会日程</span><button class="btn btn-sm" onclick="window.__nav('task-design-review')">分派</button></div>
              </div>`
            : ''
        }
      </div>

      <div class="grid-4">
        <div class="kpi-card"><div class="kpi-label">评审一次通过率 / 均分</div><div class="kpi-val mono" style="color:var(--color-success)">75% <span style="font-size:15px;color:var(--color-text-secondary)">/ 88.2</span></div><div class="kpi-hint">最终通过率 87.5%</div></div>
        <div class="kpi-card"><div class="kpi-label">整体任务按期率</div><div class="kpi-val mono" style="color:var(--color-primary)">81.3%</div><div class="kpi-hint">重心：日常管理 / 初验</div></div>
        <div class="kpi-card"><div class="kpi-label">检查与测试达标率</div><div class="kpi-val mono">83.3%</div><div class="kpi-hint">月报 100% · 初验复测 1</div></div>
        <div class="kpi-card" onclick="window.__nav('capabilities')"><div class="kpi-label">能力与成果沉淀</div><div class="kpi-val mono" style="color:var(--color-asset)">3 · 2</div><div class="kpi-hint">2 项能力已可用</div></div>
      </div>

      <div class="grid-2">
        <div class="card">
          <div class="card-head"><h2 class="card-title">项目集质量对比</h2></div>
          <table class="table">
            <thead><tr><th>项目集</th><th>项目</th><th>一次通过</th><th>均分</th><th>工作重心</th></tr></thead>
            <tbody>
              <tr><td><button class="crumb-btn current" style="padding:0" onclick="window.__nav('task-tree')">2026 核心研发项目集</button></td><td class="mono">5</td><td><span class="badge badge-success">80%</span></td><td class="mono" style="font-weight:600">89.1</td><td style="font-size:12px;color:var(--color-text-secondary)">日常 / 初验</td></tr>
              <tr><td><button class="crumb-btn current" style="padding:0" onclick="window.__nav('task-tree')">2026 智能底座专项集</button></td><td class="mono">3</td><td><span class="badge badge-warn">67%</span></td><td class="mono" style="font-weight:600">85.4</td><td style="font-size:12px;color:var(--color-text-secondary)">立项阶段</td></tr>
            </tbody>
          </table>
        </div>

        <div class="card">
          <div class="card-head"><h2 class="card-title">关键任务完成与质量</h2></div>
          <table class="table">
            <thead><tr><th>任务</th><th>进度</th><th>质量</th><th>状态</th></tr></thead>
            <tbody>
              <tr><td style="font-weight:500">立项评审与确认</td><td class="mono">7/8</td><td style="font-size:12px">均分 86.5</td><td><span class="badge badge-success">良好</span></td></tr>
              <tr><td style="font-weight:500">系统设计评审</td><td class="mono">2/4</td><td style="font-size:12px">均分 88.8</td><td><span class="badge badge-primary">推进中</span></td></tr>
              <tr><td style="font-weight:500">12 月月报检查</td><td class="mono">3/3</td><td style="font-size:12px">1 项提醒</td><td><span class="badge badge-unconfirmed">待确认</span></td></tr>
              <tr><td style="font-weight:500">初验测试</td><td class="mono">1/2</td><td style="font-size:12px">1 项复测</td><td><span class="badge badge-warn">关注</span></td></tr>
            </tbody>
          </table>
        </div>
      </div>

      <div class="card">
        <div class="card-head"><h2 class="card-title">项目整体优势与共性缺陷</h2><span style="font-size:12px;color:var(--color-text-tertiary)">悬停维度查看明细</span></div>
        <div class="card-body grid-2">
          <div style="display:flex;flex-direction:column;gap:12px">
            <div style="font-size:12.5px;font-weight:600;color:var(--color-success)">✓ 优势维度</div>
            ${[
              ['业务价值与目标清晰度', 93, '已评项目均高于 88%，投入产出论证充分'],
              ['核心架构与技术路线', 91, 'PRJ-2026-001 / 003 架构合规度突出'],
              ['月报按时履约率', 100, '在研项目月报 100% 按时提交'],
            ]
              .map(
                ([name, pct, tip]) => `<div title="${tip}">
                  <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px"><span>${name}</span><span class="mono" style="color:var(--color-success);font-weight:600">${pct}%</span></div>
                  <div class="progress-bar"><div class="progress-seg" style="width:${pct}%;background:var(--color-success)"></div></div>
                </div>`,
              )
              .join('')}
          </div>
          <div style="display:flex;flex-direction:column;gap:12px">
            <div style="font-size:12.5px;font-weight:600;color:var(--color-danger)">! 共性短板</div>
            ${[
              ['安全门禁与渗透预检', 68, '2 个项目缺渗透预检报告，1 个项目触发整改'],
              ['初验动态测试一次通过率', 50, 'PRJ-2026-004 连续 2 轮未过'],
              ['设计文档与代码同步度', 74, '月报多次出现文档滞后提醒'],
            ]
              .map(
                ([name, pct, tip]) => `<div title="${tip}">
                  <div style="display:flex;justify-content:space-between;font-size:12.5px;margin-bottom:4px"><span>${name}</span><span class="mono" style="color:var(--color-danger);font-weight:600">${pct}%</span></div>
                  <div class="progress-bar"><div class="progress-seg" style="width:${pct}%;background:var(--color-danger)"></div></div>
                </div>`,
              )
              .join('')}
          </div>
        </div>
      </div>

      <div class="card">
        <div class="card-head">
          <h2 class="card-title">研发管理决策简报</h2>
          <span style="font-size:11.5px;color:var(--color-text-tertiary)">快照 12-31 19:30</span>
        </div>
        <div class="card-body" style="display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:14px;font-size:12.5px">
          <div style="background:var(--color-surface-alt);padding:12px 14px;border-radius:var(--radius-md)">
            <div style="font-weight:600;margin-bottom:4px">整体质量</div>
            <div style="color:var(--color-text-secondary)">核心项目集均分 89.1，重心正向初验迁移，未来两周测试与评审负载上升。</div>
          </div>
          <div style="background:var(--color-surface-alt);padding:12px 14px;border-radius:var(--radius-md)">
            <div style="font-weight:600;margin-bottom:4px">短板与卡点</div>
            <div style="color:var(--color-text-secondary)">失分集中于安全预检（PRJ-2026-001）与动态测试（PRJ-2026-004）；组织侧 2 项积压。</div>
          </div>
          <div style="background:var(--color-surface-alt);padding:12px 14px;border-radius:var(--radius-md)">
            <div style="font-weight:600;margin-bottom:4px">行动建议</div>
            <div style="color:var(--color-text-secondary)">本周清零 PRJ-2026-001 确认与 PRJ-2026-002 分派；日常管理增设安全自查基线。</div>
          </div>
        </div>
      </div>
    `;
  }

  /* ==================== 能力库与配置（简洁无冗余） ==================== */
  function renderCapabilities() {
    const role = currentRole();
    return `
      <div class="page-header">
        <div class="page-title-row"><h1 class="page-title">能力目录</h1></div>
        ${role.readOnly ? '' : '<button class="btn btn-primary btn-sm" onclick="window.__toast(\'新增能力\')">+ 登记能力</button>'}
      </div>
      <div class="card">
        <table class="table">
          <thead><tr><th>能力</th><th>版本</th><th>来源项目</th><th>可用状态</th><th>操作</th></tr></thead>
          <tbody>
            ${D.capabilities
              .map(
                (c) => `<tr>
                  <td><div style="font-weight:600">${c.name}</div><div style="font-size:11.5px;color:var(--color-text-tertiary)">${c.id} · ${c.type}</div></td>
                  <td class="mono">${c.version}</td>
                  <td><button class="crumb-btn" style="padding:0" onclick="window.__nav('project-overview')">${c.sourceProject}</button> <span style="font-size:12px;color:var(--color-text-tertiary)">· ${c.sourceStage}</span></td>
                  <td><span class="badge ${c.available ? 'badge-success' : 'badge-warn'}">${c.available ? '可用' : '规划中'}</span></td>
                  <td><button class="btn btn-sm" onclick="window.__openDrawer('lineage:${c.id}')">血缘</button></td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderAchievements() {
    return `
      <div class="page-header"><h1 class="page-title">成果目录</h1></div>
      <div class="card">
        <table class="table">
          <thead><tr><th>成果名称</th><th>类型</th><th>来源项目</th><th>状态</th></tr></thead>
          <tbody>
            ${D.achievements
              .map(
                (a) => `<tr>
                  <td><div style="font-weight:600">${a.title}</div><div class="mono" style="font-size:11.5px;color:var(--color-text-tertiary)">${a.id}</div></td>
                  <td>${a.type}</td>
                  <td style="font-size:12.5px;color:var(--color-text-secondary)">${a.sourceProject}</td>
                  <td><span class="badge ${a.status.includes('已获证') ? 'badge-success' : 'badge-warn'}">${a.status}</span></td>
                </tr>`,
              )
              .join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  function renderTemplates() {
    return `
      <div class="page-header"><h1 class="page-title">模板与目录</h1></div>
      <div class="grid-4">
        <div class="kpi-card"><div class="kpi-label">任务与步骤模板</div><div class="kpi-val mono">12</div></div>
        <div class="kpi-card"><div class="kpi-label">评审模型</div><div class="kpi-val mono">3</div></div>
        <div class="kpi-card"><div class="kpi-label">评分模型</div><div class="kpi-val mono">3</div></div>
        <div class="kpi-card"><div class="kpi-label">材料集 / 名录</div><div class="kpi-val mono">4 / 18</div></div>
      </div>
    `;
  }

  function renderAdmin() {
    return `
      <div class="page-header"><h1 class="page-title">系统管理与运维</h1></div>
      <div class="grid-2">
        <div class="card"><div class="card-head"><h2 class="card-title">AI 模型</h2><span class="badge badge-success">正常</span></div><div class="card-body" style="font-size:13px">最近响应 142ms · 连续失败 0 次</div></div>
        <div class="card"><div class="card-head"><h2 class="card-title">审计日志</h2></div><div class="card-body mono" style="font-size:12px;color:var(--color-text-secondary)">EXECUTION_COMPLETED · finalScore: "[已脱敏]"</div></div>
      </div>
    `;
  }

  /* ==================== 侧滑办理面板 ==================== */
  function openDrawer(kind) {
    const drawer = document.getElementById('drawer');
    const backdrop = document.getElementById('drawer-backdrop');
    let html = '';

    if (kind.startsWith('lineage:')) {
      const capId = kind.slice('lineage:'.length);
      const cap = D.capabilities.find((c) => c.id === capId) || D.capabilities[0];
      html = `
        <div class="drawer-head"><strong>${cap.name} · 血缘</strong><button class="btn btn-sm" onclick="closeDrawer()">✕</button></div>
        <div class="drawer-body">
          <div style="font-size:12.5px;color:var(--color-text-secondary)">${cap.id} · ${cap.version} · 来源 ${cap.sourceProject}（${cap.sourceStage}）</div>
          ${cap.relations.map((r) => `<div class="explain-bar">${r}</div>`).join('')}
        </div>
        <div class="drawer-foot">
          <button class="btn" onclick="closeDrawer()">关闭</button>
          <button class="btn btn-primary" onclick="closeDrawer(); window.__nav('project-overview')">来源项目</button>
        </div>
      `;
    } else if (kind === 'confirmReview') {
      html = `
        <div class="drawer-head"><strong>确认评审结果</strong><button class="btn btn-sm" onclick="closeDrawer()">✕</button></div>
        <div class="drawer-body" style="font-size:13px">
          <div><strong>PRJ-2026-001 · 智能制造数字孪生工厂底座平台</strong></div>
          <div style="color:var(--color-text-secondary)">系统设计评审 第 1 轮（第 1 场 线上会议）· 汇总 86.0 分（通过）</div>
          <div class="explain-bar">确认依据：专家签字材料 · 确认后通知项目方并进入「初验」。</div>
        </div>
        <div class="drawer-foot">
          <button class="btn" onclick="closeDrawer()">取消</button>
          <button class="btn btn-primary" onclick="window.__doConfirmReview()">确认并生效</button>
        </div>
      `;
    } else if (kind === 'scheduleSession') {
      html = `
        <div class="drawer-head"><strong>分派专家并排期</strong><button class="btn btn-sm" onclick="closeDrawer()">✕</button></div>
        <div class="drawer-body" style="font-size:13px">
          <div><strong>PRJ-2026-002 · 新一代核心账务分布式改造项目</strong></div>
          <div class="explain-bar">专家：张明远、李敏（已通过回避校验） · 第 2 场（01-05 14:00）</div>
        </div>
        <div class="drawer-foot">
          <button class="btn" onclick="closeDrawer()">取消</button>
          <button class="btn btn-primary" onclick="window.__doDispatchAndSchedule()">保存</button>
        </div>
      `;
    } else {
      html = `
        <div class="drawer-head"><strong>材料清单核对</strong><button class="btn btn-sm" onclick="closeDrawer()">✕</button></div>
        <div class="drawer-body" style="font-size:13px">
          <div class="explain-bar">PRJ-2026-001 缺少：安全渗透预检报告（不拦截开评）。</div>
        </div>
        <div class="drawer-foot"><button class="btn btn-primary" onclick="closeDrawer(); window.__toast('已标记完成')">完成</button></div>
      `;
    }

    drawer.innerHTML = html;
    drawer.classList.remove('hidden');
    backdrop.classList.remove('hidden');
  }

  function closeDrawer() {
    document.getElementById('drawer').classList.add('hidden');
    document.getElementById('drawer-backdrop').classList.add('hidden');
  }

  /* ==================== 全局快速定位 ==================== */
  function filteredSearchItems() {
    const role = currentRole();
    const q = state.cmdkQuery.trim().toLowerCase();
    return D.searchIndex.filter((it) => {
      if (role.scoreBlind && ['任务', '项目', '能力', '成果'].includes(it.type)) return false;
      return !q || `${it.type} ${it.code} ${it.title} ${it.status}`.toLowerCase().includes(q);
    });
  }

  function renderCmdK() {
    const items = filteredSearchItems();
    if (state.cmdkIndex >= items.length) state.cmdkIndex = 0;
    const el = document.getElementById('cmdk-results');
    el.innerHTML =
      items.length === 0
        ? '<div style="padding:20px;text-align:center;font-size:12.5px;color:var(--color-text-tertiary)">无匹配结果</div>'
        : items
            .map(
              (
                it,
                i,
              ) => `<button class="cmdk-item ${i === state.cmdkIndex ? 'selected' : ''}" onclick="window.__pickCmdK('${it.route}')">
                <div style="display:flex;align-items:center;gap:8px;min-width:0">
                  <span style="font-size:11.5px;color:var(--color-text-tertiary)">${it.type}</span>
                  <span style="font-weight:500;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${it.title}</span>
                </div>
                <span style="font-size:11.5px;color:var(--color-text-tertiary)">${it.status}</span>
              </button>`,
            )
            .join('');
  }

  function openCmdK() {
    state.cmdkOpen = true;
    state.cmdkQuery = '';
    state.cmdkIndex = 0;
    document.getElementById('cmdk-backdrop').classList.remove('hidden');
    const input = document.getElementById('cmdk-input');
    input.value = '';
    renderCmdK();
    setTimeout(() => input.focus(), 20);
  }

  function closeCmdK() {
    state.cmdkOpen = false;
    document.getElementById('cmdk-backdrop').classList.add('hidden');
  }

  function render() {
    renderTopbar();
    const content = document.getElementById('content');
    const map = {
      workspace: renderWorkspace,
      'task-tree': renderTaskTree,
      overview: renderOverview,
      'project-overview': renderProjectOverview,
      'task-design-review': () => renderTaskPage('task-design-review'),
      'task-monthly-check': () => renderTaskPage('task-monthly-check'),
      capabilities: renderCapabilities,
      achievements: renderAchievements,
      templates: renderTemplates,
      admin: renderAdmin,
    };
    content.innerHTML = renderSubbar() + (map[state.route] || renderWorkspace)();
  }

  window.__nav = navigate;
  window.__switchRole = switchRole;
  window.__toggleCrumb = (id) => {
    state.openCrumb = state.openCrumb === id ? null : id;
    render();
  };
  window.__setWsTab = (t) => {
    state.workspaceTab = t;
    render();
  };
  window.__setProjTab = (t) => {
    state.projectTab = t;
    render();
  };
  window.__setTaskTab = (t) => {
    state.taskTab = t;
    render();
  };
  window.__setOverviewScope = (s) => {
    state.overviewScope = s;
    render();
  };
  window.__toggleRiskList = () => {
    state.showRiskList = !state.showRiskList;
    render();
  };
  window.__openDrawer = openDrawer;
  window.closeDrawer = closeDrawer;
  window.__openCmdK = openCmdK;
  window.closeCmdK = closeCmdK;
  window.__pickCmdK = (r) => {
    closeCmdK();
    navigate(r);
  };
  window.__toast = showToast;
  window.__doConfirmReview = () => {
    state.designReviewConfirmed = true;
    closeDrawer();
    render();
    showToast('已确认评审结果，PRJ-2026-001 已进入初验');
  };
  window.__doDispatchAndSchedule = () => {
    state.designExpertDispatched = true;
    closeDrawer();
    render();
    showToast('已完成分派并排入第 2 场');
  };

  document.addEventListener('click', () => {
    if (state.openCrumb) {
      state.openCrumb = null;
      render();
    }
  });

  document.addEventListener('keydown', (e) => {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault();
      if (state.cmdkOpen) closeCmdK();
      else openCmdK();
      return;
    }
    if (!state.cmdkOpen) return;
    const items = filteredSearchItems();
    if (e.key === 'Escape') closeCmdK();
    else if (e.key === 'ArrowDown') {
      e.preventDefault();
      state.cmdkIndex = (state.cmdkIndex + 1) % Math.max(1, items.length);
      renderCmdK();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      state.cmdkIndex =
        (state.cmdkIndex - 1 + Math.max(1, items.length)) % Math.max(1, items.length);
      renderCmdK();
    } else if (e.key === 'Enter' && items[state.cmdkIndex]) {
      e.preventDefault();
      window.__pickCmdK(items[state.cmdkIndex].route);
    }
  });

  document.getElementById('cmdk-input').addEventListener('input', (e) => {
    state.cmdkQuery = e.target.value;
    state.cmdkIndex = 0;
    renderCmdK();
  });

  render();
})();
