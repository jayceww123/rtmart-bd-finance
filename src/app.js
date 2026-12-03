import {
  businesses, types, bdItems, groups, key, n, rate, moneyFields, evidenceFields,
  monthNow, priorMonth, groupFor, uid, empty, validateRecord, totals, sample,
  columns, headings, importRecords, allocate
} from './model.js';
import {
  DEFAULT_CLOUD_CONFIG, getCloudConfig, setCloudConfig, clearCloudConfig,
  hasCloudToken, loadFromGitHub, loadInitialWorkspace, saveWorkspaceState,
  loginWorker, logoutWorker
} from './storage.js';

const icons = {
  overview: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="9" rx="1"/><rect x="14" y="3" width="7" height="5" rx="1"/><rect x="14" y="12" width="7" height="9" rx="1"/><rect x="3" y="16" width="7" height="5" rx="1"/></svg>',
  bd: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M12 2l8 4.5v11L12 22l-8-4.5v-11L12 2z"/><path d="M12 22V12"/><path d="M20 6.5L12 12 4 6.5"/></svg>',
  report: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/><path d="M8 13h8M8 17h6"/></svg>',
  records: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M9 4v16"/></svg>',
  plans: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 19h16M7 15V9m5 6V5m5 10v-4"/></svg>',
  cases: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><circle cx="12" cy="12" r="9"/><path d="M12 8v4m0 4h.01"/></svg>',
  mapping: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/></svg>',
  history: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/><path d="M12 7v5l3 2"/></svg>'
};

const navGroups = [
  {
    label: '经营分析',
    items: [
      ['overview', '经营总览'],
      ['bd', 'BD 增值专题'],
      ['report', '月度一页提纲']
    ]
  },
  {
    label: '台账与测算',
    items: [
      ['records', '经营数据台账'],
      ['plans', '成本分摊测算'],
      ['cases', '异常与闭环']
    ]
  },
  {
    label: '口径与版本',
    items: [
      ['mapping', '管报映射'],
      ['history', '版本与云端备份']
    ]
  }
];

const allPages = [
  ...navGroups.flatMap(g => g.items),
  ['tasks', '开发任务清单']
];

const $ = id => document.getElementById(id);
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const labels = Object.fromEntries(columns.map((k, i) => [k, headings[i]]));

const defaultFilter = () => ({ month: demo ? '2026-10' : (unique(state.records.map(r => r.month)).at(-1) ?? monthNow()), region: '', warehouse: '', business: '', type: '实际' });
const filter = { month: '2026-10', region: '', warehouse: '', business: '', type: '实际' };

let state = empty();
let revision = 0;
let remoteSha = null;
let storageMode = 'local'; // 'github' | 'worker' | 'local'
let cloudConfig = getCloudConfig();
let ready = false;
let demo = true;
let saving = false;
let active = 'overview';
let chartMetric = 'revenue';
let overviewTab = 'business';
let recordSearch = '';
let toastTimer;

const defaultPlan = () => ({
  month: filter.month,
  name: '',
  region: filter.region,
  warehouse: filter.warehouse,
  scope: '共用车场',
  driver: '箱',
  pool: 120000,
  coldQty: 30000,
  bdQty: 15000,
  shift: 10,
  bdBoxes: 15000,
  planRevenue: '',
  planDirect: '',
  target: '代送',
  source: '',
  basis: '',
  proof: '',
  status: '待核实'
});
let draftPlan = defaultPlan();

const snapshot = () => structuredClone(state);
const val = (a, d = 1) => a == null || !Number.isFinite(a) ? '—' : a.toLocaleString('zh-CN', { minimumFractionDigits: d, maximumFractionDigits: d });
const wan = a => val(a == null ? null : a / 10000);
const pct = a => a == null ? '—' : val(a) + '%';
const delta = a => a == null ? '—' : (a > 0 ? '+' : '') + wan(a);
const diff = (a, b) => a == null || b == null ? null : a - b;
const badge = (label, kind = '') => `<span class="badge ${kind}">${esc(label || '待核实')}</span>`;
const status = value => badge(value, value === '已核实' || value === '已闭环' ? 'green' : value === '进行中' ? 'blue' : 'amber');
const button = (label, action, kind = '') => `<button type="button" class="btn ${kind}" data-action="${esc(action)}">${esc(label)}</button>`;
const actions = (...items) => `<div class="actions">${items.join('')}</div>`;
const field = (label, control) => `<label><span>${esc(label)}</span>${control}</label>`;
const input = (name, value = '', type = 'text', attrs = '') => `<input name="${name}" type="${type}" value="${esc(value)}" ${attrs}>`;
const select = (name, value, options, any) => `<select name="${name}">${any ? `<option value="">${esc(any)}</option>` : ''}${options.map(v => `<option${v === value ? ' selected' : ''}>${esc(v)}</option>`).join('')}</select>`;
const area = (name, value) => `<textarea name="${name}" rows="2">${esc(value)}</textarea>`;
const formatText = v => esc(v || '待核实');
const unique = a => [...new Set(a.filter(Boolean))].sort((a, b) => a.localeCompare(b, 'zh-CN'));

function cellObj(c) {
  return (c && typeof c === 'object' && !Array.isArray(c)) ? c : { html: c };
}

function colObj(c) {
  return (c && typeof c === 'object') ? c : { label: c, num: false };
}

function table(cols, rowList, ariaLabel = '数据表格') {
  if (!rowList.length) return '<div class="empty">当前筛选范围内暂无数据记录。</div>';
  const normCols = cols.map(colObj);
  const thead = `<thead><tr>${normCols.map(c => `<th scope="col" class="${c.num ? 'num' : ''}">${esc(c.label)}</th>`).join('')}</tr></thead>`;
  const tbody = `<tbody>${rowList.map(row => {
    const cells = row.map((raw, idx) => {
      const col = normCols[idx] || { label: '', num: false };
      const cell = cellObj(raw);
      const cls = [col.num ? 'num' : '', cell.cls || ''].filter(Boolean).join(' ');
      if (idx === 0) {
        return `<th scope="row" class="${cls}">${cell.html}</th>`;
      }
      return `<td data-label="${esc(col.label)}" class="${cls}">${cell.html}</td>`;
    }).join('');
    return `<tr>${cells}</tr>`;
  }).join('')}</tbody>`;
  return `<div tabindex="0" role="region" aria-label="${esc(ariaLabel)}" class="table-wrap"><table>${thead}${tbody}</table></div>`;
}

const panel = (title, sub, body, extra = '') =>
  `<section class="panel"><div class="panel-head"><div><h2>${esc(title)}</h2>${sub ? `<p>${esc(sub)}</p>` : ''}</div>${extra}</div>${body}</section>`;

function matches(r, { month = filter.month, business = filter.business, type = filter.type } = {}) {
  const detail = r.recordScope === 'BD填报明细';
  const detailSelected = business && business !== 'BD' && bdItems.includes(business);
  return (!detail || detailSelected) && (!month || r.month === month) && (!type || r.type === type) &&
    (!filter.region || r.region === filter.region) && (!filter.warehouse || r.warehouse === filter.warehouse) &&
    (!business || (business === 'BD' ? bdItems.includes(r.business) : business === r.business));
}

const rows = opts => state.records.filter(r => matches(r, opts));
const dimensions = opts => new Set(rows(opts).map(r => [r.region, r.warehouse, r.business].join('\x1f')));
const comparable = (a, b) => a.size > 0 && a.size === b.size && [...a].every(k => b.has(k));
const totalsFor = opts => totals(rows(opts));
const caseList = () => state.cases.filter(c => (!c.month || c.month === filter.month) && (!filter.business || c.business === filter.business || (filter.business === 'BD' && bdItems.includes(c.business))) && (!filter.region || !c.region || c.region === filter.region) && (!filter.warehouse || !c.warehouse || c.warehouse === filter.warehouse));

function notify(msg) {
  const el = $('toast');
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 4200);
}

function updateSyncUi(message, stateKind = '') {
  $('sync').textContent = message;
  const syncBtn = $('sync-btn');
  const dot = $('mode-dot');
  const modeLabel = $('mode-label');
  const modeBtn = document.querySelector('.sidefoot-btn');
  syncBtn.className = 'sync-btn' + (stateKind === 'cloud' ? ' is-cloud' : stateKind === 'error' ? ' is-error' : '');
  dot.className = 'status-dot' + (stateKind === 'cloud' ? ' cloud' : stateKind === 'error' ? ' error' : '');
  if (storageMode === 'github') {
    modeLabel.textContent = `GitHub 私有库 · ${cloudConfig.repo}`;
    if (modeBtn) modeBtn.textContent = '配置 GitHub 云端同步';
  } else if (storageMode === 'worker') {
    modeLabel.textContent = 'Cloudflare D1 数据库';
    if (modeBtn) modeBtn.textContent = '云端账号与同步';
  } else if (storageMode === 'worker-locked') {
    modeLabel.textContent = 'Cloudflare D1 · 待登录';
    if (modeBtn) modeBtn.textContent = '输入访问口令';
  } else {
    modeLabel.textContent = '本地暂存模式';
    if (modeBtn) modeBtn.textContent = '配置 GitHub 云端同步';
  }
}

async function load() {
  try {
    const res = await loadInitialWorkspace();
    storageMode = res.mode;
    cloudConfig = res.cfg;
    revision = res.revision ?? 0;
    remoteSha = res.sha ?? null;
    demo = !res.state;
    state = res.state ?? sample();
    filter.month = demo ? '2026-10' : (unique(state.records.map(r => r.month)).at(-1) ?? monthNow());
    draftPlan = defaultPlan();
    ready = true;
    if (storageMode === 'github') {
      updateSyncUi(demo ? 'GitHub 云端已连接 · 演示模式' : `GitHub 云端已同步 (v${revision})`, 'cloud');
    } else if (storageMode === 'worker') {
      updateSyncUi(demo ? 'Cloudflare D1 已连接 · 演示模式' : `Cloudflare D1 已同步 (v${revision})`, 'cloud');
    } else if (storageMode === 'worker-locked') {
      updateSyncUi('点击输入访问口令登录', '');
      setTimeout(() => { if (storageMode === 'worker-locked' && !dialog.open) workerAuthModal(); }, 60);
    } else {
      updateSyncUi(demo ? '本地演示 · 点击连接 GitHub 云端' : `本地已保存 (v${revision})`, '');
    }
  } catch (e) {
    storageMode = hasCloudToken(cloudConfig) ? 'github' : 'local';
    state = sample();
    demo = true;
    ready = true;
    updateSyncUi('云端读取失败 · 点击检查配置', 'error');
    notify(e.message || '云端连接失败，已切换演示预览');
  }
  render();
}

async function change(next, message, showDemo = false) {
  if (!ready || saving) {
    notify('请等待同步初始化或上一次保存完成');
    return false;
  }
  if (storageMode === 'worker-locked') {
    notify('请先输入访问口令登录云端后再保存');
    workerAuthModal();
    return false;
  }
  saving = true;
  updateSyncUi('正在保存…', storageMode !== 'local' ? 'cloud' : '');
  try {
    const res = await saveWorkspaceState({
      mode: storageMode,
      cfg: cloudConfig,
      revision,
      sha: remoteSha,
      state: next,
      message
    });
    revision = res.revision;
    remoteSha = res.sha ?? remoteSha;
    state = next;
    demo = showDemo;
    if (storageMode === 'github') {
      updateSyncUi(`GitHub 云端已同步 (v${revision})`, 'cloud');
      notify(`${message}（已同步至 GitHub 私有库）`);
    } else if (storageMode === 'worker') {
      updateSyncUi(`Cloudflare D1 已同步 (v${revision})`, 'cloud');
      notify(`${message}（已写入 Cloudflare D1）`);
    } else {
      updateSyncUi(`本地已保存 (v${revision})`, '');
      notify(`${message}（当前为本地保存，可连接 GitHub 跨设备同步）`);
    }
    return true;
  } catch (e) {
    updateSyncUi('保存失败 · 点击重试/配置', 'error');
    notify(e.message || '保存失败，请重试');
    return false;
  } finally {
    saving = false;
  }
}

const workspaceCopy = () => demo ? empty() : snapshot();

function filters() {
  const regions = unique(state.records.map(r => r.region));
  const warehouses = unique(state.records.filter(r => !filter.region || r.region === filter.region).map(r => r.warehouse));
  const hasCustom = Boolean(filter.region || filter.warehouse || filter.business || filter.type !== '实际');
  return `<form id="filters" class="filters" aria-label="经营筛选">
    <label class="filter-item"><span>月份</span>${input('month', filter.month, 'month', 'required')}</label>
    <label class="filter-item"><span>区域</span>${select('region', filter.region, regions, '全部区域')}</label>
    <label class="filter-item"><span>仓库</span>${select('warehouse', filter.warehouse, warehouses, '全部仓库')}</label>
    <label class="filter-item"><span>业务</span>${select('business', filter.business, businesses, '全部业务')}</label>
    <label class="filter-item"><span>口径</span>${select('type', filter.type, types)}</label>
    ${hasCustom ? button('重置筛选', 'reset-filter', 'ghost small') : ''}
  </form>`;
}

const descriptions = {
  overview: '核心经营指标、七个月走势与分业务损益对比。',
  records: '按月维护实际、预算与季度预估台账，支持 CSV 批量导入。',
  bd: '追踪 BD 增值子业务单箱成本、利润环比及专属/共用归属。',
  plans: '调整分摊动因与作业量，右侧实时测算冷链与 BD 分摊影响。',
  cases: '自动扫描异常并追踪问题责任人、结论与闭环凭证。',
  mapping: '维护业务线与广报科目的编码映射与认定依据。',
  report: '根据当前筛选自动生成月度一页经营汇报提纲。',
  history: '管理本地快照、JSON 导出/恢复与 GitHub 私有库同步。',
  tasks: '从待核实数据与未闭环事项导出自动化对账任务清单。'
};

function render() {
  const hash = location.hash.slice(1);
  active = allPages.some(([id]) => id === hash) ? hash : 'overview';
  const title = allPages.find(([id]) => id === active)[1];
  $('crumb').textContent = title;
  $('demo-pill').hidden = !demo;

  $('nav').innerHTML = navGroups.map(g =>
    `<p class="nav-group-label">${esc(g.label)}</p>` +
    g.items.map(([id, label]) =>
      `<a href="#${id}" ${active === id ? 'aria-current="page"' : ''}>${icons[id] || ''}<span>${esc(label)}</span></a>`
    ).join('')
  ).join('');

  const topActions = {
    overview: actions(button('月度提纲', 'goto:report'), button('＋ 录入数据', 'record', 'primary')),
    records: actions(button('下载模板', 'template'), button('导入 CSV', 'import'), button('＋ 录入数据', 'record', 'primary')),
    bd: actions(button('记录成本归属', 'case:bd', 'primary')),
    plans: actions(button('版本快照', 'goto:history')),
    cases: actions(button('＋ 新增问题', 'case', 'primary')),
    mapping: actions(button('＋ 新增映射', 'mapping', 'primary')),
    report: actions(button('导出 Markdown', 'report', 'primary')),
    history: actions(button('云端同步设置', 'cloud-config'), button('导出备份', 'backup'), button('导入备份', 'restoreFile'), button('＋ 保存快照', 'snapshot', 'primary')),
    tasks: actions(button('导出 Markdown', 'tasks', 'primary'))
  };

  const renderers = { overview, records, bd, plans, cases, mapping, report, history, tasks };
  $('main').innerHTML = `
    <div class="page-head">
      <div><h1>${esc(title)}</h1><p>${esc(descriptions[active])}</p></div>
      ${topActions[active]}
    </div>
    ${!['history', 'mapping', 'tasks'].includes(active) ? filters() : ''}
    ${renderers[active]()}
  `;
}

function metric(label, value, hint, tone = '', badgeHtml = '') {
  return `<article class="metric">
    <div class="metric-top"><span class="metric-label">${esc(label)}</span>${badgeHtml}</div>
    <strong class="${tone}">${esc(value)}</strong>
    <small>${esc(hint)}</small>
  </article>`;
}

function overview() {
  const current = totalsFor();
  const target = totalsFor({ type: '预算' });
  const forecast = totalsFor({ type: '季度预估' });
  const before = totalsFor({ month: priorMonth(filter.month) });
  const sameTarget = comparable(dimensions({}), dimensions({ type: '预算' }));
  const sameForecast = comparable(dimensions({}), dimensions({ type: '季度预估' }));
  const samePrior = comparable(dimensions({}), dimensions({ month: priorMonth(filter.month) }));
  const attainment = filter.type === '实际' && target.revenue > 0 && sameTarget ? rate(current.revenue, target.revenue) : null;
  const issues = anomalies();
  const openCases = caseList().filter(c => c.status !== '已闭环').length;

  const cards = [
    metric(
      '营业收入（万元）',
      wan(current.revenue),
      samePrior ? `环比 ${delta(diff(current.revenue, before.revenue))} 万元` : '上月同口径待核实',
      '',
      attainment != null ? badge(`预算达成 ${pct(attainment)}`, attainment >= 100 ? 'green' : 'amber') : ''
    ),
    metric(
      '经营利润（万元）',
      wan(current.profit),
      `利润率 ${pct(current.margin)}`,
      current.profit != null ? (current.profit < 0 ? 'neg' : 'pos') : ''
    ),
    metric(
      '成本与费用（万元）',
      wan(current.cost != null && current.expense != null ? current.cost + current.expense : current.cost),
      `成本 ${wan(current.cost)} · 费用 ${wan(current.expense)}（费用率 ${pct(current.expenseRate)}）`
    ),
    metric(
      '履约与闭环',
      pct(current.fulfillment),
      `自动异常 ${issues.length} 项 · 未闭环 ${openCases} 项`,
      current.fulfillment != null && current.fulfillment < 95 ? 'orange' : '',
      openCases > 0 ? badge(`${openCases} 待闭环`, 'amber') : badge('正常', 'green')
    )
  ];

  const tabSwitcher = `<div class="seg" role="tablist" aria-label="总览明细切换">
    <button type="button" class="btn ${overviewTab === 'business' ? 'selected' : ''}" data-action="ovtab:business">分业务损益</button>
    <button type="button" class="btn ${overviewTab === 'variance' ? 'selected' : ''}" data-action="ovtab:variance">实际 vs 计划差异</button>
  </div>`;

  return `<section aria-label="核心经营指标" class="metrics">${cards.join('')}</section>
    <div class="overview-grid">
      ${panel(
        '七个月经营趋势',
        '按月比较干仓、冷链和 BD（单位：万元）',
        chart(),
        `<div class="seg">${button('收入', 'chart:revenue', chartMetric === 'revenue' ? 'selected' : '')}${button('利润', 'chart:profit', chartMetric === 'profit' ? 'selected' : '')}</div>`
      )}
      ${panel(
        '本月经营关注',
        '差异追踪与未闭环事项',
        `<div class="signals">
          ${signal('预算差异', sameTarget ? `${delta(diff(current.revenue, target.revenue))} 万元` : '预算覆盖待核实', sameTarget ? '当期实际减预算收入' : '请核对仓库及业务覆盖范围', 'gold')}
          ${signal('季度预估差异', sameForecast ? `${delta(diff(current.revenue, forecast.revenue))} 万元` : '预估覆盖待核实', '当期收入减季度预估', 'violet')}
          ${signal('异常与待办', `${issues.length} 项自动异常`, `${openCases} 项人工待闭环`, 'teal')}
        </div>`,
        button('进入闭环', 'goto:cases', 'small')
      )}
    </div>
    ${panel(
      overviewTab === 'business' ? '本月分业务损益' : '实际与计划差异对比',
      overviewTab === 'business' ? '金额单位为万元；利润 = 收入 − 成本 − 费用。' : '实际减预算/季度预估，维度不一致时标为待核实。',
      overviewTab === 'business' ? businessTable() : varianceTable(),
      tabSwitcher
    )}`;
}

function signal(title, summary, detail, tone) {
  return `<div class="signal"><div class="signal-icon ${tone}" aria-hidden="true">◆</div><div><span>${esc(title)}</span><strong>${esc(summary)}</strong><small>${esc(detail)}</small></div></div>`;
}

function chart() {
  const months = [filter.month];
  for (let i = 0; i < 6; i++) months.unshift(priorMonth(months[0]));
  const selected = filter.business ? [groupFor(filter.business)] : groups;
  const series = selected.map(g => ({ g, color: groups.indexOf(g), values: months.map(month => totalsFor({ month, business: filter.business || g })[chartMetric]) }));
  const data = series.flatMap(r => r.values).filter(v => v != null);
  if (!data.length) return '<div class="empty">当前范围暂无可绘制的趋势数据。</div>';
  const low = Math.min(0, ...data), high = Math.max(0, ...data), step = (high - low || 1) / 4;
  const x = i => 62 + i * 105, y = a => 186 - (a - low) / (high - low || 1) * 150;
  const lines = Array.from({ length: 5 }, (_, i) => {
    const tick = low + i * step;
    return `<line class="gridline" x1="62" x2="692" y1="${y(tick)}" y2="${y(tick)}"/><text x="52" y="${y(tick) + 4}" text-anchor="end">${val(tick / 10000, 0)}</text>`;
  }).join('');
  const geometry = series.map(s => s.values.map((v, i) => {
    if (v == null) return '';
    const previous = s.values[i - 1];
    return (previous == null ? '' : `<line class="trend-line series-${s.color}" x1="${x(i - 1)}" x2="${x(i)}" y1="${y(previous)}" y2="${y(v)}"/>`) +
      `<circle class="trend-point series-${s.color}" cx="${x(i)}" cy="${y(v)}" r="4"><title>${months[i]} ${esc(filter.business || s.g)} ${wan(v)} 万元</title></circle>`;
  }).join('')).join('');
  const legend = series.map(s => `<span><i class="legend-${s.color}"></i>${esc(filter.business || s.g)}</span>`).join('');
  return `<div class="chart">
    <div class="chart-legend">${legend}</div>
    <svg viewBox="0 0 726 220" role="img" aria-label="${chartMetric === 'revenue' ? '收入' : '利润'}七个月趋势">${lines}${geometry}${months.map((m, i) => `<text x="${x(i)}" y="210" text-anchor="middle">${Number(m.slice(-2))}月</text>`).join('')}</svg>
    <details><summary>查看趋势数字明细</summary>${table([{ label: '月份' }, ...series.map(s => ({ label: filter.business || s.g, num: true }))], months.map((m, i) => [esc(m), ...series.map(s => wan(s.values[i]))]), '趋势数字明细')}</details>
  </div>`;
}

function businessTable() {
  const entries = filter.business ? [filter.business] : groups;
  const output = entries.map(g => {
    const a = totalsFor({ business: g }), b = totalsFor({ business: g, type: '预算' });
    const same = comparable(dimensions({ business: g }), dimensions({ business: g, type: '预算' }));
    return [
      esc(g),
      wan(a.revenue),
      pct(filter.type === '实际' && same && b.revenue > 0 ? rate(a.revenue, b.revenue) : null),
      wan(a.cost),
      wan(a.expense),
      { html: wan(a.profit), cls: a.profit != null ? (a.profit < 0 ? 'neg' : 'pos') : '' },
      pct(a.margin),
      pct(a.fulfillment),
      same ? delta(diff(a.revenue, b.revenue)) : '—'
    ];
  });
  return table([
    { label: '业务' }, { label: '收入(万)', num: true }, { label: '预算达成', num: true },
    { label: '成本(万)', num: true }, { label: '费用(万)', num: true }, { label: '利润(万)', num: true },
    { label: '利润率', num: true }, { label: '履约率', num: true }, { label: '收入预算差', num: true }
  ], output, '本月分业务损益');
}

function varianceTable() {
  const actual = totalsFor({ type: '实际' });
  const list = ['预算', '季度预估'].map(type => {
    const compare = totalsFor({ type });
    if (!comparable(dimensions({ type: '实际' }), dimensions({ type }))) {
      return [esc(type), status('待核实'), '—', '—', '—', '—', '—'];
    }
    return [
      esc(type),
      ...['revenue', 'cost', 'expense', 'profit'].map(k => delta(diff(actual[k], compare[k]))),
      ...['margin', 'fulfillment'].map(k => val(diff(actual[k], compare[k])))
    ];
  });
  return table([
    { label: '对照口径' }, { label: '收入差(万)', num: true }, { label: '成本差(万)', num: true },
    { label: '费用差(万)', num: true }, { label: '利润差(万)', num: true },
    { label: '利润率差(pct)', num: true }, { label: '履约率差(pct)', num: true }
  ], list, '实际与计划差异');
}

function records() {
  const q = recordSearch.trim().toLowerCase();
  const current = rows().filter(r => !q || [r.region, r.warehouse, r.business, r.type, r.source].some(v => (v || '').toLowerCase().includes(q)));
  const searchBox = `<input id="record-search" class="inline-search" type="search" placeholder="搜索仓库 / 业务 / 来源…" value="${esc(recordSearch)}" aria-label="搜索经营数据">`;
  return panel(
    '月度经营台账',
    `共 ${current.length} 条记录（录入按元，表格按万元右对齐展示）。`,
    table([
      { label: '月份' }, { label: '区域 / 仓库' }, { label: '业务 · 口径' },
      { label: '收入(万)', num: true }, { label: '成本/费用(万)', num: true }, { label: '利润(万)', num: true },
      { label: '状态' }, { label: '操作' }
    ], current.map(r => {
      const t = totals([r]);
      const i = state.records.indexOf(r);
      const costExp = r.cost != null || r.expense != null ? `${wan(r.cost)} / ${wan(r.expense)}` : '—';
      return [
        esc(r.month),
        esc(`${r.region} / ${r.warehouse}`),
        `${esc(r.business)} ${badge(r.type)}`,
        wan(r.revenue),
        costExp,
        { html: wan(t.profit), cls: t.profit != null ? (t.profit < 0 ? 'neg' : 'pos') : '' },
        status(r.status),
        button('编辑', `record:${i}`, 'small')
      ];
    }), '月度经营台账'),
    searchBox
  );
}

function bd() {
  const entries = bdItems.filter(b => !filter.business || filter.business === 'BD' || b === filter.business);
  const output = entries.map(b => {
    const raw = rows({ business: b }).filter(r => r.business === b);
    const current = totals(raw);
    const prior = totals(rows({ month: priorMonth(filter.month), business: b }).filter(r => r.business === b));
    const move = diff(current.profit, prior.profit);
    const priorKeys = new Set(rows({ month: priorMonth(filter.month), business: b }).filter(r => r.business === b).map(r => r.region + '\x1f' + r.warehouse));
    const currentKeys = new Set(raw.map(r => r.region + '\x1f' + r.warehouse));
    const valid = comparable(currentKeys, priorKeys) && move != null;
    const owner = state.cases.filter(c => c.month === filter.month && c.business === b && c.category === '成本归属' && (!filter.region || !c.region || c.region === filter.region) && (!filter.warehouse || !c.warehouse || c.warehouse === filter.warehouse)).at(-1);
    return [
      esc(b),
      wan(current.revenue),
      { html: wan(current.profit), cls: current.profit != null ? (current.profit < 0 ? 'neg' : 'pos') : '' },
      pct(current.margin),
      val(current.boxCost, 2),
      valid ? delta(move) : '—',
      owner ? `${esc(owner.conclusion || owner.title)} ${status(owner.status)}` : status('待核实'),
      button('成本归属', owner ? `case-edit:${state.cases.indexOf(owner)}` : `case:${b}`, 'small')
    ];
  });
  return panel(
    'BD 子业务损益',
    '金额为万元，单箱成本为元/箱。标记为 BD 填报明细的数据按子业务展示，不与总览 BD 汇总重复叠加。',
    table([
      { label: 'BD 子业务' }, { label: '收入(万)', num: true }, { label: '利润(万)', num: true },
      { label: '利润率', num: true }, { label: '单箱成本(元)', num: true }, { label: '利润环比', num: true },
      { label: '成本归属' }, { label: '操作' }
    ], output, 'BD 子业务损益')
  ) + panel(
    'BD 成本归属台账',
    '追踪专属作业、共用人车场及内部划点。',
    caseTable(caseList().filter(c => bdItems.includes(c.business) || c.business === '冷链'))
  );
}

function anomalies() {
  const found = [];
  const selected = rows();
  for (const r of selected) {
    const id = state.records.indexOf(r), tag = `${r.region} / ${r.warehouse} / ${r.business}`;
    const t = totals([r]);
    if (r.status !== '已核实' || !r.source || !r.basis || !r.proof) found.push([tag, '来源、口径或证据待核实', id]);
    if (t.profit == null) found.push([tag, '成本或费用缺失，利润待核实', id]);
    if (t.profit < 0) found.push([tag, `利润为负 ${wan(t.profit)} 万元`, id]);
    if (t.fulfillment != null && t.fulfillment < 95) found.push([tag, `履约率低于 95%：${pct(t.fulfillment)}`, id]);
    if (r.business === 'BD' && selected.some(s => s.region === r.region && s.warehouse === r.warehouse && s.business !== 'BD' && bdItems.includes(s.business))) {
      found.push([tag, 'BD 行与子业务同仓同月并存，核实是否重复汇总', id]);
    }
    if (r.type === '实际' && !state.records.some(b => key({ ...r, type: '预算' }) === key(b))) found.push([tag, '缺少同口径预算', id]);
  }
  return found;
}

function caseTable(list) {
  return table([
    { label: '事项' }, { label: '业务 / 类型' }, { label: '责任人' },
    { label: '状态' }, { label: '下一步动作' }, { label: '操作' }
  ], list.map(c => [
    esc(c.title),
    { html: `${esc(c.business)} · ${esc(c.category || '数据核实')}`, cls: 'nowrap' },
    formatText(c.owner),
    status(c.status),
    { html: formatText(c.next), cls: 'col-text' },
    button('编辑', `case-edit:${state.cases.indexOf(c)}`, 'small')
  ]), '问题闭环列表');
}

function cases() {
  const list = anomalies();
  return panel(
    '自动异常扫描',
    '按当前筛选扫描缺失数据、负利润、预算缺口、BD 重叠及低于 95% 的履约。',
    table([
      { label: '对象' }, { label: '异常说明' }, { label: '原始台账' }, { label: '转为待办' }
    ], list.map(([tag, issue, id], idx) => [
      esc(tag),
      { html: esc(issue), cls: 'col-text' },
      button('查看', `record:${id}`, 'small'),
      button('建立问题', `anomaly:${id}:${idx}`, 'small')
    ]), '自动异常扫描')
  ) + panel(
    '待办与闭环记录',
    '关闭问题时需填写当前结论及核实凭证。',
    caseTable(caseList())
  );
}

function mapping() {
  return panel(
    '业务与广报科目映射',
    '确认实际广报编码、口径及凭证后更新为已核实。',
    table([
      { label: '业务' }, { label: '广报项目' }, { label: '编码' },
      { label: '数据源' }, { label: '映射口径' }, { label: '状态' }, { label: '操作' }
    ], state.mappings.map((m, i) => [
      esc(m.business),
      esc(m.report),
      formatText(m.code),
      formatText(m.source),
      { html: formatText(m.basis), cls: 'col-text' },
      status(m.status),
      button('编辑', `mapping:${i}`, 'small')
    ]), '广报科目映射')
  );
}

const drivers = ['吨', '方', '趟', '公里', '箱', '工时', '面积'];

function livePreviewHtml(p) {
  const pool = n(p.pool), coldQty = n(p.coldQty), bdQty = n(p.bdQty), shift = n(p.shift) ?? 10, bdBoxes = n(p.bdBoxes);
  const base = allocate(pool, coldQty, bdQty);
  if (!base) {
    return '<div class="empty">请输入有效的共用成本池（≥0）和冷链 / BD 作业量（总和 > 0），此处将实时显示分摊结果。</div>';
  }
  const coldShare = 100 - base.bdShare;
  return `
    <div class="split-bar" aria-label="冷链与 BD 分摊占比">
      <div class="split-bar-cold" style="width:${coldShare.toFixed(1)}%"></div>
      <div class="split-bar-bd" style="width:${base.bdShare.toFixed(1)}%"></div>
    </div>
    <div class="split-stats">
      <div class="split-stat"><span>冷链承担（${val(coldShare, 1)}%）</span><strong>${val(base.cold, 2)} 元</strong><small>作业量 ${val(coldQty, 0)} ${esc(p.driver || '箱')}</small></div>
      <div class="split-stat"><span>${esc(p.target || 'BD')} 承担（${val(base.bdShare, 1)}%）</span><strong>${val(base.bd, 2)} 元</strong><small>${bdBoxes > 0 ? `单箱影响 ${val(base.bd / bdBoxes, 2)} 元/箱` : `作业量 ${val(bdQty, 0)} ${esc(p.driver || '箱')}`}</small></div>
    </div>
    ${sensitivity({ ...p, pool, coldQty, bdQty, shift, bdBoxes })}
  `;
}

function planList() {
  return state.plans.filter(p => p.month === filter.month && (!filter.region || p.region === filter.region) && (!filter.warehouse || p.warehouse === filter.warehouse) && (!filter.business || filter.business === '冷链' || (filter.business === 'BD' ? bdItems.includes(p.target) : p.target === filter.business)));
}

function plans() {
  const p = draftPlan;
  const formHtml = `<form id="plan-form">
    <div class="form-grid">
      ${field('方案名称', input('name', p.name, 'text', 'placeholder="例如：10月车场按箱分摊" required'))}
      ${field('共用成本池名称', input('scope', p.scope, 'text', 'required'))}
      ${field('BD 承担业务', select('target', p.target, bdItems))}
      ${field('分摊动因', select('driver', p.driver, drivers))}
      ${field('共用成本池（元）', input('pool', p.pool, 'number', 'min="0" step="0.01" required'))}
      ${field('冷链作业量', input('coldQty', p.coldQty, 'number', 'min="0" step="any" required'))}
      ${field('BD 作业量', input('bdQty', p.bdQty, 'number', 'min="0" step="any" required'))}
      ${field('BD 作业量敏感度（±%）', input('shift', p.shift, 'number', 'min="0" max="100" step="any" required'))}
    </div>
    <details class="form-fold">
      <summary>补充维度、测算净贡献与审计口径（可选）</summary>
      <div class="form-grid">
        ${field('月份', input('month', p.month, 'month', 'required'))}
        ${field('BD 箱量（单箱影响）', input('bdBoxes', p.bdBoxes, 'number', 'min="0" step="1"'))}
        ${field('区域', input('region', p.region))}
        ${field('仓库', input('warehouse', p.warehouse))}
        ${field('业务方案收入（元）', input('planRevenue', p.planRevenue, 'number', 'step="0.01"'))}
        ${field('专属成本及费用（元）', input('planDirect', p.planDirect, 'number', 'step="0.01"'))}
        ${field('来源', input('source', p.source))}
        ${field('分摊口径', input('basis', p.basis))}
        ${field('证据', input('proof', p.proof))}
        ${field('核实状态', select('status', p.status, ['待核实', '已核实']))}
      </div>
    </details>
    <div class="form-actions">
      <button class="btn primary" type="submit" value="save">保存为新方案</button>
    </div>
  </form>`;

  return `<div class="plans-layout">
    ${panel('分摊参数设定', '输入成本池与各方作业量，右侧实时联动测算。', formHtml)}
    <div class="plans-preview">${panel('实时分摊与敏感度试算', '固定成本池与冷链作业量，评估 BD 作业量波动对单箱成本的影响。', `<div id="plan-live">${livePreviewHtml(p)}</div>`)}</div>
  </div>
  ${panel(
    '已保存方案对比',
    '按同月同仓成本池对比不同分摊动因方案。',
    table([
      { label: '方案' }, { label: '成本池 / 业务' }, { label: '动因' },
      { label: '成本池(元)', num: true }, { label: '冷链(元)', num: true }, { label: 'BD(元)', num: true },
      { label: 'BD 占比', num: true }, { label: '操作' }
    ], planList().map(item => {
      const res = allocate(item.pool, item.coldQty, item.bdQty);
      return [
        esc(item.name),
        esc(`${item.scope} / ${item.target}`),
        esc(item.driver),
        val(item.pool, 2),
        val(res?.cold, 2),
        val(res?.bd, 2),
        pct(res?.bdShare),
        button('载入', `plan-load:${state.plans.indexOf(item)}`, 'small')
      ];
    }), '已保存分摊方案')
  )}
  ${panel('同成本池方案差异', '以最早保存方案为基准对比利润影响。', planComparison())}`;
}

function planComparison() {
  const poolKey = p => JSON.stringify([p.month, p.region, p.warehouse, p.scope, p.pool, p.target]);
  const baseline = new Map();
  const output = [];
  for (const p of planList()) {
    const current = allocate(p.pool, p.coldQty, p.bdQty);
    const first = baseline.get(poolKey(p));
    if (!first) { baseline.set(poolKey(p), p); continue; }
    const ref = allocate(first.pool, first.coldQty, first.bdQty);
    output.push([esc(first.name), esc(p.name), esc(`${p.scope} / ${p.target}`), val(diff(ref?.cold, current?.cold), 2), val(diff(ref?.bd, current?.bd), 2)]);
  }
  return table([
    { label: '基准方案' }, { label: '对比方案' }, { label: '共用成本池' },
    { label: '冷链利润变化(元)', num: true }, { label: 'BD 利润变化(元)', num: true }
  ], output, '同成本池方案差异');
}

function sensitivity(p) {
  const base = allocate(p.pool, p.coldQty, p.bdQty);
  return table([
    { label: '情景' }, { label: 'BD 作业量', num: true },
    { label: '冷链(元)', num: true }, { label: 'BD(元)', num: true },
    { label: 'BD 单箱(元)', num: true }
  ], [-p.shift, 0, p.shift].map((shift, i) => {
    const res = allocate(p.pool, p.coldQty, p.bdQty, shift);
    return [
      esc(`${['低情景', '基准', '高情景'][i]} (${shift > 0 ? '+' : ''}${shift}%)`),
      `${val(p.bdQty * (1 + shift / 100), 1)} ${esc(p.driver)}`,
      val(res?.cold, 2),
      val(res?.bd, 2),
      val(p.bdBoxes && res ? res.bd / p.bdBoxes : null, 2)
    ];
  }), '分摊敏感度测算');
}

function outline() {
  const actual = totalsFor({ type: '实际' }), budget = totalsFor({ type: '预算' }), estimate = totalsFor({ type: '季度预估' });
  const coverage = dimensions({ type: '实际' });
  const compBudget = comparable(coverage, dimensions({ type: '预算' }));
  const compEstimate = comparable(coverage, dimensions({ type: '季度预估' }));
  const prev = { type: '实际', month: priorMonth(filter.month) };
  const compPrev = comparable(coverage, dimensions(prev));
  const g = filter.business ? [filter.business] : groups;
  const changes = g.map(b => {
    const a = { business: b, type: '实际' }, p = { ...prev, business: b };
    return { b, t: totalsFor(a), delta: comparable(dimensions(a), dimensions(p)) ? diff(totalsFor(a).profit, totalsFor(p).profit) : null };
  }).filter(x => x.delta != null).sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta));
  const most = changes[0];
  const unverified = rows({ type: '实际' }).filter(r => r.status !== '已核实').length;
  const repeated = rows({ type: '实际' }).some(r => r.business === 'BD' && rows({ type: '实际' }).some(s => s.region === r.region && s.warehouse === r.warehouse && s.business !== 'BD' && bdItems.includes(s.business)));
  const checks = caseList().filter(c => c.status !== '已闭环');
  const scope = [filter.region || '全部区域', filter.warehouse || '全部仓库', filter.business || '全部业务'].join(' / ');
  return {
    title: `${filter.month} 月度经营一页提纲`,
    scope: `${scope} · 实际口径${demo ? ' · 示例数据' : unverified || repeated ? ' · 待核实' : ''}`,
    findings: [
      actual.revenue == null ? '待核实：本月实际收入尚未录入。' : `实际收入 ${wan(actual.revenue)} 万元。` + (compBudget ? `较预算 ${delta(diff(actual.revenue, budget.revenue))} 万元，达成率 ${pct(budget.revenue > 0 ? rate(actual.revenue, budget.revenue) : null)}。` : '预算覆盖待核实。') + (compEstimate ? `较季度预估 ${delta(diff(actual.revenue, estimate.revenue))} 万元。` : '预估覆盖待核实。'),
      actual.profit == null ? '待核实：缺少完整实际、成本或费用，无法计算利润。' : `实际利润 ${wan(actual.profit)} 万元，利润率 ${pct(actual.margin)}。` + (compPrev && diff(actual.profit, totalsFor(prev).profit) != null ? `环比 ${delta(diff(actual.profit, totalsFor(prev).profit))} 万元。` : '环比覆盖或上月利润待核实。'),
      most ? `${most.b} 的利润环比变动绝对额在同口径可比较业务中最大，为 ${delta(most.delta)} 万元。成本归属和业务成因待核实。` : '待核实：干仓、冷链与 BD 的利润驱动，暂缺完整同口径历史数据。'
    ],
    questions: [
      compBudget ? '收入偏差由单量、客户结构还是结算价格驱动？对应证据在哪里？' : '预算与实际覆盖的仓库、业务和月份何时能对齐？',
      '共用人车场采用哪种分摊动因？调整后冷链、代送与自提各承担多少？',
      '内部划点和冷链新客奖分别对应哪些服务或客户？哪些单据能支持归属？'
    ],
    decisions: [
      ...(unverified ? [`复核 ${unverified} 条尚待核实的实际数据及凭证。`] : []),
      ...(repeated ? ['核实 BD 行与子业务是否重复计入，复核合计。'] : []),
      ...checks.map(c => `${c.title}。${c.pending || c.next || '待核实'}；责任人 ${c.owner || '待指定'}`),
      '确认广报科目、取数截点和最终分摊方案后定版。'
    ]
  };
}

const htmlList = items => `<ol class="prose-list">${items.map(x => `<li>${esc(x)}</li>`).join('')}</ol>`;
const mdList = items => items.map((s, i) => `${i + 1}. ${s}`).join('\n');

function report() {
  const o = outline();
  return `<div class="report-banner"><strong>${esc(o.title)}</strong><span>${esc(o.scope)}</span></div>
    <div class="report-grid">
      ${panel('核心经营结论', '', htmlList(o.findings))}
      ${panel('管理层可能追问', '', htmlList(o.questions))}
      ${panel('待确认的数据或决策', '', htmlList(o.decisions))}
    </div>`;
}

function history() {
  const isCf = storageMode === 'worker' || storageMode === 'worker-locked';
  const cloudBanner = isCf
    ? panel(
        'Cloudflare D1 云端存储状态',
        storageMode === 'worker'
          ? `已登录并连接 Cloudflare D1 数据库，当前云端版本 v${revision}。换设备或换浏览器只需输入同一口令即可同步。`
          : '当前处于待登录状态，输入访问口令后即可读取与保存 Cloudflare D1 云端数据。',
        actions(
          button(storageMode === 'worker' ? '同步管理 / 退出登录' : '输入访问口令', 'cloud-config', 'primary'),
          button('导出开发任务清单', 'goto:tasks', '')
        )
      )
    : panel(
        'GitHub 私有仓库云端同步状态',
        storageMode === 'github'
          ? `已连接私有库 ${cloudConfig.owner}/${cloudConfig.repo}（分支 ${cloudConfig.branch} · 文件 ${cloudConfig.path}），当前云端版本 v${revision}。`
          : '当前尚未配置 GitHub Token，修改内容暂存于当前浏览器本地。连接你的私有仓库后即可多设备云端同步。',
        actions(
          button(storageMode === 'github' ? '管理云端配置 / 手动同步' : '连接 GitHub 私有仓库', 'cloud-config', 'primary'),
          button('导出开发任务清单', 'goto:tasks', '')
        )
      );
  return cloudBanner + panel(
    '历史快照列表',
    '手动快照和恢复前自动备份均保留在工作台数据中。',
    table([
      { label: '版本名称' }, { label: '时间（北京时间）' },
      { label: '数据(条)', num: true }, { label: '问题(条)', num: true }, { label: '方案(条)', num: true },
      { label: '操作' }
    ], [...state.snapshots].reverse().map(h => {
      const idx = state.snapshots.indexOf(h);
      return [
        esc(h.name),
        { html: esc(new Date(h.date).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai' })), cls: 'nowrap' },
        val(h.data.records.length, 0),
        val(h.data.cases.length, 0),
        val(h.data.plans.length, 0),
        actions(button('查看', `snapshot-view:${idx}`, 'small'), button('恢复', `snapshot-restore:${idx}`, 'small'))
      ];
    }), '历史版本快照')
  );
}

function taskItems() {
  const actual = rows({ type: '实际' });
  const issues = actual.filter(r => r.status !== '已核实');
  const followups = caseList().filter(c => c.status !== '已闭环');
  return [
    {
      title: '数据处理与对账',
      items: [
        '整合 WMS、海鼎、中台和历史手工账，保留原始表、行号、批次和导入时间。',
        '按月份、区域、仓号、订单号和服务类型标准化，输出重复、未匹配、跨月与缺字段清单。',
        '验收：同一月仓业务和数据类型唯一；缺失保留为空；核对行数、金额与原系统对账差。'
      ]
    },
    {
      title: '经营报表与分摊引擎',
      items: [
        '按同维度对齐实际、预算及季度预估，输出收入、利润、达成率、费用率、履约率与环比差异。',
        '实现按吨、方、趟、公里和箱分摊；直接归属优先，共用池按作业量分摊。',
        '验收：共用成本池分摊前后总额可勾稽；覆盖不一致时标记待核实；检查 BD 明细重复汇总。'
      ]
    },
    {
      title: '自动化与月报交付',
      items: [
        '按月读入经授权导出的文件，生成异常、广报映射差异与一页提纲；记录批次和版本。',
        '验收：重复批次幂等，失败可重试；先形成差异报告再入库；每版可重放。',
        `当前范围待核实实际 ${issues.length} 条，未闭环 ${followups.length} 项。`,
        ...followups.map(c => `待办：${c.title}。下一步：${c.next || '待核实'}`)
      ]
    }
  ];
}

function tasks() {
  return `<div class="report-banner"><strong>${esc(`${filter.month} · 开发任务清单`)}</strong><span>Markdown 包含范围、交付要求与验收标准</span></div>
    <div class="report-grid">${taskItems().map(x => panel(x.title, '', htmlList(x.items))).join('')}</div>`;
}

const dialog = $('dialog');
if (!('closedBy' in HTMLDialogElement.prototype)) {
  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const rect = dialog.getBoundingClientRect();
    const inside = rect.top <= event.clientY && event.clientY <= rect.top + rect.height &&
      rect.left <= event.clientX && event.clientX <= rect.left + rect.width;
    if (!inside) dialog.close();
  });
}

function modal(title, body, onSubmit, submit = '保存', extraFooter = '') {
  if (dialog.open) dialog.close();
  dialog.innerHTML = `<form id="modal-form">
    <header><h2 id="dialog-title">${esc(title)}</h2><button type="button" class="icon-btn" data-action="close" aria-label="关闭">×</button></header>
    <div class="dialog-body">${body}<p class="form-error" role="alert" hidden></p></div>
    <footer>${extraFooter}${button(onSubmit ? '取消' : '关闭', 'close')}${onSubmit ? `<button class="btn primary" type="submit">${esc(submit)}</button>` : ''}</footer>
  </form>`;
  dialog.showModal();
  const form = $('modal-form');
  form.addEventListener('submit', async event => {
    event.preventDefault();
    if (!onSubmit || saving) return;
    const error = form.querySelector('.form-error');
    error.hidden = true;
    const submitButton = event.submitter || form.querySelector('[type=submit]');
    if (submitButton) submitButton.disabled = true;
    try {
      if (await onSubmit(Object.fromEntries(new FormData(form)), form, event.submitter)) {
        dialog.close();
        render();
      }
    } catch (e) {
      error.textContent = e.message;
      error.hidden = false;
    } finally {
      if (submitButton) submitButton.disabled = false;
    }
  });
}

function workerAuthModal() {
  if (storageMode === 'worker') {
    const body = `<p class="helper">已登录并连接 <strong>Cloudflare D1</strong> 数据库（当前云端版本 <code>v${revision}</code>）。每次保存经营数据、问题闭环或分摊方案都会直接写入云端，任意浏览器输入同一口令即可同步。</p>`;
    modal(
      'Cloudflare D1 云端同步',
      body,
      async () => {
        await load();
        notify('已从 Cloudflare D1 刷新最新数据');
        return true;
      },
      '立即从云端刷新',
      button('退出登录', 'worker-logout', 'danger')
    );
    return;
  }

  const body = `
    <p class="helper">首次在当前浏览器打开需输入工作台访问口令。验证通过后自动保持 30 天登录态，直接读写 Cloudflare D1 云端数据库。</p>
    <div>
      ${field('访问口令', input('password', '', 'password', 'placeholder="请输入访问口令" autocomplete="current-password" required autofocus'))}
    </div>`;
  modal('输入工作台访问口令', body, async f => {
    await loginWorker(f.password || '');
    await load();
    notify('已连接 Cloudflare D1 云端工作台');
    return true;
  }, '登录并同步云端');
}

function cloudConfigModal() {
  if (storageMode === 'worker' || storageMode === 'worker-locked') {
    workerAuthModal();
    return;
  }
  const cfg = getCloudConfig();
  const hasToken = hasCloudToken(cfg);
  const body = `
    <p class="helper">数据保存在你的 <strong>GitHub 私有仓库</strong> 中，Token 仅存储在当前浏览器本地（localStorage），绝不会写入公开代码库。</p>
    <div class="form-grid" style="margin-top:10px">
      ${field('GitHub 用户名', input('owner', cfg.owner || DEFAULT_CLOUD_CONFIG.owner, 'text', 'required'))}
      ${field('私有数据仓库名', input('repo', cfg.repo || DEFAULT_CLOUD_CONFIG.repo, 'text', 'required'))}
      ${field('数据文件路径', input('path', cfg.path || DEFAULT_CLOUD_CONFIG.path, 'text', 'required'))}
      ${field('分支', input('branch', cfg.branch || DEFAULT_CLOUD_CONFIG.branch, 'text', 'required'))}
      <label style="grid-column:1 / -1">
        <span>GitHub Token（Personal Access Token）</span>
        ${input('token', cfg.token || '', 'password', 'placeholder="粘贴 github_pat_... 或 ghp_..." autocomplete="off"')}
      </label>
    </div>
    <details class="cloud-guide">
      <summary>如何获取仅授权该私有仓库的 Fine-grained Token？</summary>
      <ol>
        <li>打开 GitHub 右上角头像 → Settings → Developer settings → Personal access tokens → Fine-grained tokens。</li>
        <li>Repository access 选择 <strong>Only select repositories</strong>，只勾选 <code>${esc(cfg.repo || 'rtmart-bd-data')}</code>。</li>
        <li>Permissions → Repository permissions → <strong>Contents</strong> 设为 <strong>Read and write</strong>，生成后粘贴到上方即可。</li>
      </ol>
    </details>`;

  const extraFooter = hasToken
    ? `${button('断开云端', 'cloud-disconnect', 'danger')}<button class="btn" type="submit" value="push">推送当前数据到云端</button>`
    : '';

  modal('GitHub 私有仓库云端同步', body, async (f, _form, submitter) => {
    const nextCfg = setCloudConfig(f);
    if (!hasCloudToken(nextCfg)) throw new Error('请填写完整的仓库信息与 GitHub Token。');
    cloudConfig = nextCfg;
    const actionType = submitter?.value || 'pull';

    if (actionType === 'push') {
      const currentRemote = await loadFromGitHub(nextCfg);
      storageMode = 'github';
      revision = currentRemote.revision ?? 0;
      remoteSha = currentRemote.sha ?? null;
      const toPush = demo ? empty() : snapshot();
      return change(toPush, '已将当前工作台推送至云端');
    }

    const remote = await loadFromGitHub(nextCfg);
    storageMode = 'github';
    revision = remote.revision ?? 0;
    remoteSha = remote.sha ?? null;
    if (remote.state) {
      state = remote.state;
      demo = false;
      filter.month = unique(state.records.map(r => r.month)).at(-1) ?? monthNow();
      updateSyncUi(`GitHub 云端已同步 (v${revision})`, 'cloud');
      notify(`已从 ${nextCfg.owner}/${nextCfg.repo} 拉取云端数据 (v${revision})`);
    } else {
      demo = true;
      state = sample();
      updateSyncUi('GitHub 云端已连接 · 演示模式', 'cloud');
      notify('已连接私有仓库（云端暂无正式数据，保存首条记录时将自动写入）');
    }
    draftPlan = defaultPlan();
    return true;
  }, hasToken ? '保存并从云端拉取' : '连接并从云端拉取', extraFooter);
}

function requireEvidence(f) {
  if (f.status === '已核实' && (!f.source?.trim() || !f.basis?.trim() || !f.proof?.trim())) {
    throw Error('标记已核实前，请填写来源、口径和证据。');
  }
}

function recordForm(index) {
  const old = state.records[index];
  const r = old ?? { month: filter.month, region: filter.region, warehouse: filter.warehouse, business: filter.business || '干仓', type: filter.type, status: '待核实' };
  const hasAudit = evidenceFields.some(k => Boolean(r[k]));
  modal(
    old ? '编辑经营数据' : '录入经营数据',
    `<p class="helper">同月、同区域、同仓、同业务、同口径唯一。成本与费用单列。</p>
    <div class="form-grid">
      ${field('月份', input('month', r.month, 'month', 'required'))}
      ${field('区域', input('region', r.region, 'text', 'required'))}
      ${field('仓库', input('warehouse', r.warehouse, 'text', 'required'))}
      ${field('业务类型', select('business', r.business, businesses))}
      ${field('数据口径', select('type', r.type, types))}
      ${field('核实状态', select('status', r.status, ['待核实', '已核实']))}
      ${moneyFields.map((k, i) => field(labels[k] + (i < 3 ? '（元）' : ''), input(k, r[k], 'number', i < 3 ? 'step="0.01" ' + (i === 0 ? 'required' : '') : 'min="0" step="1"'))).join('')}
      ${field('管报税前利润（元）', input('reportedProfit', r.reportedProfit, 'number', 'step="0.01"'))}
    </div>
    <details class="form-fold" ${hasAudit ? 'open' : ''}>
      <summary>数据来源、口径依据与核实结论（已核实必填）</summary>
      <div class="form-grid">${evidenceFields.map(k => field(labels[k], area(k, r[k]))).join('')}</div>
    </details>`,
    async f => {
      for (const k of ['region', 'warehouse', ...evidenceFields]) f[k] = (f[k] || '').trim();
      for (const k of moneyFields) f[k] = n(f[k]);
      f.recordScope = old?.recordScope || '';
      f.reportedProfit = n(f.reportedProfit);
      const issue = validateRecord(f);
      if (issue) throw Error(issue);
      requireEvidence(f);
      const next = workspaceCopy();
      if (next.records.some((other, i) => i !== index && key(other) === key(f))) throw Error('相同维度已存在，请直接编辑原记录。');
      if (old && !demo) next.records[index] = f; else next.records.push(f);
      if (!await change(next, '经营数据已保存')) return false;
      Object.assign(filter, { month: f.month, type: f.type, region: '', warehouse: '', business: '' });
      return true;
    }
  );
}

function caseForm(index, business, initial = {}) {
  const old = state.cases[index];
  const c = old ?? { month: filter.month, region: filter.region, warehouse: filter.warehouse, business: business || filter.business || 'BD', category: business ? '成本归属' : '数据核实', status: '待核实', ...initial };
  modal(
    old ? '编辑问题与闭环' : '记录问题与成本归属',
    `<div class="form-grid">
      ${field('事项标题', input('title', c.title, 'text', 'required'))}
      ${field('月份', input('month', c.month, 'month', 'required'))}
      ${field('区域', input('region', c.region))}
      ${field('仓库', input('warehouse', c.warehouse))}
      ${field('业务', select('business', c.business, businesses))}
      ${field('问题类别', select('category', c.category || '数据核实', ['数据核实', '成本归属', '内部结算', '广报映射', '流程异常']))}
      ${field('责任人', input('owner', c.owner))}
      ${field('状态', select('status', c.status, ['待核实', '进行中', '已闭环']))}
      ${field('计划完成日', input('due', c.due, 'date'))}
    </div>
    <details class="form-fold" open>
      <summary>结论、证据与下一步动作</summary>
      <div class="form-grid">${evidenceFields.map(k => field(labels[k], area(k, c[k]))).join('')}</div>
    </details>`,
    async f => {
      if (!f.title.trim()) throw Error('请填写事项标题。');
      if (f.status === '已闭环' && (!f.conclusion?.trim() || !f.proof?.trim())) throw Error('关闭问题需要当前结论及证据。');
      const next = workspaceCopy();
      f.id = old?.id && !demo ? old.id : uid();
      f.updatedAt = new Date().toISOString();
      if (old && !demo) next.cases[index] = f; else next.cases.push(f);
      if (!await change(next, '问题记录已保存')) return false;
      filter.month = f.month;
      return true;
    }
  );
}

function mappingForm(index) {
  const old = state.mappings[index];
  const m = old ?? { business: filter.business || 'BD', status: '待核实' };
  modal(
    old ? '编辑广报映射' : '新增广报映射',
    `<div class="form-grid">
      ${field('业务', select('business', m.business, businesses))}
      ${field('广报项目', input('report', m.report, 'text', 'required'))}
      ${field('广报编码', input('code', m.code))}
      ${field('核实状态', select('status', m.status, ['待核实', '已核实']))}
    </div>
    <details class="form-fold" open>
      <summary>来源、映射口径与凭证</summary>
      <div class="form-grid">${evidenceFields.map(k => field(labels[k], area(k, m[k]))).join('')}</div>
    </details>`,
    async f => {
      requireEvidence(f);
      if (!f.report.trim()) throw Error('请填写广报项目。');
      if (f.status === '已核实' && (!f.code?.trim() || f.code.trim() === '待核实')) throw Error('请填写实际广报编码。');
      const next = workspaceCopy();
      f.id = old?.id && !demo ? old.id : uid();
      if (old && !demo) next.mappings[index] = f; else next.mappings.push(f);
      return change(next, '广报映射已保存');
    }
  );
}

function fileDownload(name, text, type = 'text/markdown') {
  const url = URL.createObjectURL(new Blob([text], { type: type + '; charset=utf-8' }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function verifiedBackup(data) {
  if (!data || !['records', 'cases', 'mappings', 'plans', 'snapshots'].every(k => Array.isArray(data[k]))) throw Error('备份结构无效。');
  for (const content of [data, ...data.snapshots.map(h => h?.data)]) {
    if (!content || !['records', 'cases', 'mappings', 'plans'].every(k => Array.isArray(content[k]) && content[k].every(r => r && typeof r === 'object' && !Array.isArray(r))) || content.records.some(validateRecord) || new Set(content.records.map(key)).size !== content.records.length) {
      throw Error('备份存在无效记录或重复维度。');
    }
  }
  return data;
}

const core = s => ({ records: s.records, cases: s.cases, mappings: s.mappings, plans: s.plans });
const version = (name, data) => ({ id: uid(), name, date: new Date().toISOString(), data: core(data) });

function ingest() {
  modal('批量导入 CSV', `<p class="helper">使用 UTF-8 CSV，支持中文表头。金额为元。相同维度覆盖当前记录，旧台账将自动留存为快照。</p>${field('选择 CSV 文件', '<input name="file" type="file" accept=".csv,text/csv" required>')}`, async f => {
    const imported = importRecords(await f.file.text());
    if (!imported.length) throw Error('没有可导入的数据。');
    const next = workspaceCopy();
    if (!demo && next.records.length) next.snapshots.push(version('CSV 导入前', snapshot()));
    const recordsMap = new Map(next.records.map(r => [key(r), r]));
    imported.forEach(r => recordsMap.set(key(r), r));
    next.records = [...recordsMap.values()];
    if (!await change(next, `已导入 ${imported.length} 条数据`)) return false;
    Object.assign(filter, { month: unique(imported.map(r => r.month)).at(-1), region: '', warehouse: '', business: '', type: imported.find(r => r.type === '实际')?.type || imported[0].type });
    return true;
  }, '导入并保存');
}

function exportReport() {
  const o = outline();
  fileDownload(`${filter.month}-经营一页提纲.md`, `# ${o.title}\n\n${o.scope}\n\n## 核心经营结论\n\n${mdList(o.findings)}\n\n## 管理层可能追问\n\n${mdList(o.questions)}\n\n## 待确认的数据或决策\n\n${mdList(o.decisions)}\n`);
}

function exportTasks() {
  const scope = [filter.month, filter.region || '全部区域', filter.warehouse || '全部仓库', filter.business || '全部业务'].join(' / ');
  fileDownload(`${filter.month}-开发任务清单.md`, `# 自动化开发任务清单\n\n范围：${scope}${demo ? '（示例）' : ''}\n\n${taskItems().map(x => `## ${x.title}\n\n${mdList(x.items)}`).join('\n\n')}\n`);
}

function submitPlan(form) {
  const p = Object.fromEntries(new FormData(form));
  for (const k of ['pool', 'coldQty', 'bdQty', 'shift', 'bdBoxes', 'planRevenue', 'planDirect']) p[k] = n(p[k]);
  if ([p.pool, p.coldQty, p.bdQty, p.shift].some(v => v == null || !Number.isFinite(v)) || p.shift < 0 || p.shift > 100 || (p.bdBoxes != null && p.bdBoxes < 0) || !allocate(p.pool, p.coldQty, p.bdQty)) {
    notify('请输入有效的成本池、分摊作业量及 0–100% 的敏感度。');
    return;
  }
  draftPlan = p;
  try {
    requireEvidence(p);
    if (!p.name.trim() || !p.scope.trim()) throw Error('请填写方案及成本池名称。');
  } catch (e) {
    notify(e.message);
    return;
  }
  const next = workspaceCopy();
  next.plans.push({ ...p, id: uid(), date: new Date().toISOString() });
  change(next, '分摊方案已保存').then(ok => {
    if (ok) {
      Object.assign(filter, { month: p.month, region: '', warehouse: '', business: '' });
      render();
    }
  });
}

document.addEventListener('submit', event => {
  if (event.target.id === 'plan-form') {
    event.preventDefault();
    submitPlan(event.target);
  }
  if (event.target.id === 'filters') event.preventDefault();
});

document.addEventListener('input', event => {
  const target = event.target;
  if (target.id === 'record-search') {
    recordSearch = target.value;
    const pos = target.selectionStart;
    render();
    const nextInput = $('record-search');
    if (nextInput) {
      nextInput.focus();
      if (pos != null) nextInput.setSelectionRange(pos, pos);
    }
    return;
  }
  const form = target.closest('form');
  if (form?.id === 'plan-form') {
    draftPlan = { ...draftPlan, ...Object.fromEntries(new FormData(form)) };
    const live = $('plan-live');
    if (live) live.innerHTML = livePreviewHtml(draftPlan);
  }
});

document.addEventListener('change', event => {
  const target = event.target;
  const form = target.closest('form');
  if (form?.id === 'plan-form') {
    draftPlan = { ...draftPlan, ...Object.fromEntries(new FormData(form)) };
    const live = $('plan-live');
    if (live) live.innerHTML = livePreviewHtml(draftPlan);
    return;
  }
  if (form?.id !== 'filters') return;
  if (target.name === 'month' && !target.value) { target.value = filter.month; return; }
  filter[target.name] = target.value;
  if (target.name === 'region') filter.warehouse = '';
  if (active === 'plans' && ['month', 'region', 'warehouse'].includes(target.name)) {
    draftPlan = { ...draftPlan, [target.name]: target.value };
    if (target.name === 'region') draftPlan.warehouse = '';
  }
  render();
  $('filters')?.elements.namedItem(target.name)?.focus();
});

document.addEventListener('click', event => {
  const el = event.target.closest('[data-action]');
  if (!el) return;
  const [action, arg, extra] = el.dataset.action.split(':');
  const i = arg === undefined ? undefined : Number(arg);
  switch (action) {
    case 'close': dialog.close(); break;
    case 'goto': location.hash = arg; break;
    case 'chart': chartMetric = arg; render(); break;
    case 'ovtab': overviewTab = arg; render(); break;
    case 'reset-filter': Object.assign(filter, defaultFilter()); render(); break;
    case 'cloud-config': cloudConfigModal(); break;
    case 'worker-logout':
      logoutWorker().then(() => {
        dialog.close();
        load();
        notify('已退出登录');
      });
      break;
    case 'cloud-disconnect':
      cloudConfig = clearCloudConfig();
      storageMode = 'local';
      remoteSha = null;
      dialog.close();
      load();
      notify('已断开 GitHub 云端连接，切回本地暂存模式');
      break;
    case 'record': recordForm(i); break;
    case 'case': caseForm(undefined, arg === 'bd' ? (bdItems.includes(filter.business) ? filter.business : 'BD') : arg); break;
    case 'case-edit': caseForm(i); break;
    case 'anomaly': {
      const r = state.records[i], issue = anomalies()[Number(extra)]?.[1];
      if (r && issue) caseForm(undefined, undefined, { month: r.month, region: r.region, warehouse: r.warehouse, business: r.business, title: `${r.business} · ${issue}`, source: r.source, basis: r.basis, proof: r.proof, pending: issue, next: r.next });
      break;
    }
    case 'mapping': mappingForm(i); break;
    case 'plan-load': draftPlan = { ...state.plans[i] }; render(); window.scrollTo({ top: 0 }); break;
    case 'import': ingest(); break;
    case 'template': fileDownload('经营数据导入模板.csv', '\uFEFF' + headings.join(',') + '\n', 'text/csv'); break;
    case 'backup': fileDownload(`BD工作台-${monthNow()}.json`, JSON.stringify(state, null, 2), 'application/json'); break;
    case 'restoreFile': modal('导入备份', `<p class="helper">导入后以备份内容为当前版本，同时保留现有台账快照。</p>${field('选择备份', '<input name="file" type="file" accept=".json,application/json" required>')}`, async f => {
      const imported = verifiedBackup(JSON.parse(await f.file.text()));
      if (!demo) imported.snapshots.push(version('导入备份前', snapshot()));
      if (!await change(imported, '备份已导入')) return false;
      filter.month = unique(imported.records.map(r => r.month)).at(-1) ?? monthNow();
      return true;
    }, '恢复备份'); break;
    case 'snapshot': modal('保存历史快照', field('版本名称', input('name', `${filter.month} 经营版本`, 'text', 'required')), async f => {
      const next = workspaceCopy();
      if (!f.name.trim()) throw Error('请填写版本名称。');
      next.snapshots.push(version(f.name.trim(), next));
      return change(next, '快照已保存');
    }); break;
    case 'snapshot-view': {
      const h = state.snapshots[i];
      modal(h.name,
        panel('经营数据', '金额为万元', table([{ label: '月份' }, { label: '区域 / 仓库' }, { label: '业务' }, { label: '口径' }, { label: '收入', num: true }, { label: '利润', num: true }, { label: '状态' }], h.data.records.map(r => [esc(r.month), esc(`${r.region} / ${r.warehouse}`), esc(r.business), esc(r.type), wan(r.revenue), wan(totals([r]).profit), status(r.status)]))) +
        panel('分摊方案', '金额为元', table([{ label: '月份' }, { label: '方案' }, { label: '成本池' }, { label: '动因' }, { label: '冷链', num: true }, { label: 'BD', num: true }, { label: '状态' }], h.data.plans.map(p => {
          const a = allocate(p.pool, p.coldQty, p.bdQty);
          return [esc(p.month), esc(p.name), esc(p.scope), esc(p.driver), val(a?.cold, 2), val(a?.bd, 2), status(p.status)];
        }))) +
        panel('异常与闭环', '', table([{ label: '事项' }, { label: '业务' }, { label: '状态' }, { label: '下一步' }], h.data.cases.map(c => [esc(c.title), esc(c.business), status(c.status), formatText(c.next)]))) +
        panel('广报映射', '', table([{ label: '业务' }, { label: '项目' }, { label: '编码' }, { label: '状态' }], h.data.mappings.map(m => [esc(m.business), esc(m.report), formatText(m.code), status(m.status)])))
      );
      break;
    }
    case 'snapshot-restore': {
      const h = state.snapshots[i];
      modal('恢复历史版本', `<p>将「${esc(h.name)}」恢复为当前工作台，并自动保留恢复前的快照。</p>`, async () => {
        if (!await change({ ...structuredClone(h.data), snapshots: [...state.snapshots, version(`恢复前 · ${h.name}`, snapshot())] }, '历史版本已恢复')) return false;
        filter.month = unique(state.records.map(r => r.month)).at(-1) ?? monthNow();
        return true;
      }, '恢复该版本');
      break;
    }
    case 'blank': change(empty(), '空白工作台已就绪').then(ok => {
      if (ok) {
        Object.assign(filter, { month: monthNow(), region: '', warehouse: '', business: '', type: '实际' });
        draftPlan = defaultPlan();
        render();
      }
    }); break;
    case 'report': exportReport(); break;
    case 'tasks': exportTasks(); break;
  }
});

window.addEventListener('hashchange', () => { render(); window.scrollTo({ top: 0 }); });
render();
load();
