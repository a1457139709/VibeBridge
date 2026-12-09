const params = new URLSearchParams(location.search);
const state = {
  marks: ['A', 'B', 'C'].includes(params.get('marks')) ? params.get('marks') : 'A',
  colors: ['1', '2'].includes(params.get('colors')) ? params.get('colors') : '1',
  menu: ['1', '2', '3'].includes(params.get('menu')) ? params.get('menu') : '1',
  theme: params.get('theme') === 'dark' ? 'dark' : 'light',
  first: params.get('first') === 'none' ? 'none' : 'error',
  level: 'targets',
  commandIndex: 0,
  cursorKey: 'new copilot',
  inverting: false,
  lastTargets: { 'grill-with-docs': 'new copilot', wayfinder: 'new antigravity' },
  log: [],
};
const statusOf = panel => (panel.status === 'FIRST' ? (state.first === 'error' ? 'error' : undefined) : panel.status);
const titleOf = panel => panel.title ?? '未命名任务';

const statusIcon = s => {
  if (!s) return '';
  const ring = '<circle cx="10" cy="10" r="7"/>';
  const shape = {
    ready: ring,
    busy: '<circle cx="10" cy="10" r="7" opacity=".3"/><path d="M10 3a7 7 0 0 1 7 7"/>',
    'needs-input': ring + '<path d="M10 6.5v4M10 13.5h.01"/>',
    done: ring + '<path d="m7 10.2 2 2 4-4.2"/>',
    error: ring + '<path d="m7.5 7.5 5 5m0-5-5 5"/>',
  }[s];
  return `<span class="processing-status processing-${s}" role="img" aria-label="${statusText[s]}" data-hint="${statusText[s]}"><svg viewBox="0 0 20 20" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round">${shape}</svg></span>`;
};
const agentMark = (type, extra = '') => `<span class="agent-mark ${extra}" aria-hidden="true">${mark(type)}</span>`;

function picker() {
  return `<div class="agent-picker static-picker">${panelKinds.map(t => `<button class="agent-option ${t}">${agentMark(t)}${names[t]}</button>`).join('')}<button class="picker-close">×</button></div>`;
}
function setup() {
  const cells = panelKinds
    .map((t, i) => {
      const col = i % 3,
        row = Math.floor(i / 3);
      return `<div class="preview-panel ${t}" style="left:${col * 33.33}%;top:${row * 33.33}%;width:33.33%;height:33.33%">${agentMark(t)}<span>${names[t]}</span><small>${i + 1}</small></div>`;
    })
    .join('');
  const rows = panelKinds
    .map(
      t =>
        `<div class="quantity-row ${t}"><span>${agentMark(t)}${names[t]}</span><span style="color:var(--muted)">− 1 ＋</span></div>`,
    )
    .join('');
  return `<div class="setup-preview">${cells}</div>${rows}`;
}
function settings() {
  return panelKinds
    .map(
      t =>
        `<section class="agent-settings ${t}" style="padding:10px 0;margin:0"><div class="settings-row-heading"><h2 style="margin:0;font-size:15px">${agentMark(t)}${names[t]}</h2><button type="button">检查命令</button></div></section>`,
    )
    .join('');
}
function tray() {
  return `<div class="tray-strip"><div class="panel-tray">${panels.map((p, i) => `<button class="tray-card ${p.type}" aria-pressed="${i === 4}" data-hint="${titleOf(p)}"><span class="tray-card-symbols">${statusIcon(statusOf(p))}${agentMark(p.type)}</span><span class="session-title">${titleOf(p)}</span></button>`).join('')}</div></div>`;
}
function nav() {
  return `<div class="nav-box"><div class="nav-project">VibeBridge</div><div class="project-panels">${panels.map((p, i) => `<button class="panel-link ${p.type} ${i === 4 ? 'selected' : ''}"><span class="agent-symbols">${statusIcon(statusOf(p))}${agentMark(p.type)}</span><span class="session-title">${titleOf(p)}</span></button>`).join('')}</div></div>`;
}
function summary() {
  return `<div class="summary-box"><div class="summary-list"><header><strong>全部面板 · 6</strong><button>×</button></header><ul>${panels
    .filter(p => p.type !== 'terminal')
    .map(
      p =>
        `<li><button class="summary-panel ${p.type}">${agentMark(p.type)}<span class="session-title">${titleOf(p)}</span><small>${names[p.type]}</small></button></li>`,
    )
    .join('')}</ul></div></div>`;
}
function records() {
  const rows = ['刚刚', '2 分钟前', '5 分钟前', '1 小时前', '昨天', '3 天前']
    .map((when, i) => {
      const t = types[(i + 3) % 6];
      return `<li class="dispatch-record"><span class="dispatch-record-when">${when}</span><span class="agent-mark ${t}" role="img" aria-label="${names[t]}">${mark(t)}</span><button class="dispatch-skill">/${commands[i].skill}</button><button class="dispatch-session-id">a1b2c3d${i}</button></li>`;
    })
    .join('');
  return `<div class="records-box dispatch-records"><header><button class="dispatch-records-toggle">派发记录 ▾</button></header><ul>${rows}</ul></div>`;
}
const copilotTerminal = `<b>GitHub Copilot</b> v1.0.123
Describe a task to get started.

 ● Logged in as you
 ● Model: claude-sonnet-4.5

<span style="color:inherit">&gt; </span>▌`;
function panelHeaders() {
  const big = [panels[4], panels[3], panels[5], panels[6]]
    .map(
      (p, i) => `
    <section class="agent-panel ${p.type} ${i === 0 ? 'focused' : ''}">
      <header class="panel-header"><span class="agent-title" data-hint="${titleOf(p)}"><span class="agent-symbols">${statusIcon(statusOf(p))}${agentMark(p.type)}</span><span class="session-title">${titleOf(p)}</span></span><span class="panel-actions"><button>⋯</button><button>×</button></span></header>
      <div class="fake-terminal">${p.type === 'copilot' ? copilotTerminal : p.type === 'terminal' ? 'red@Mac VibeBridge % git status\nOn branch main\nred@Mac VibeBridge % ▌' : '…'}</div>
    </section>`,
    )
    .join('');
  const tiny = panels
    .map(
      p =>
        `<section class="agent-panel ${p.type}" data-tiny="true" data-compact-layout="stacked"><header class="panel-header"><span class="agent-title"><span class="agent-symbols">${statusIcon(statusOf(p))}${agentMark(p.type)}</span><span class="session-title">${titleOf(p)}</span></span></header></section>`,
    )
    .join('');
  const strip = panels
    .map(
      p =>
        `<section class="agent-panel ${p.type}" data-tiny="true" data-compact-layout="strip"><header class="panel-header"><span class="agent-title"><span class="agent-symbols">${statusIcon(statusOf(p))}${agentMark(p.type)}</span><span class="session-title">${titleOf(p)}</span></span></header></section>`,
    )
    .join('');
  return `<div class="panels-row">${big}</div><div class="tiny-row">${tiny}</div><div class="strip-row">${strip}</div>
    <p class="intro" style="margin:8px 0 0">左边是刚提交到新面板之前的 GitHub Copilot 面板（还没有任何事件）。底部「第一次提交前」可以对比显示「异常」和不显示状态。</p>`;
}

const shownDelivery = c => (state.inverting ? (c.delivery === 'fill' ? 'submit' : 'fill') : c.delivery);
const allTargets = () => [
  ...types.map(t => ({ key: `new ${t}`, type: t })),
  ...panels.filter(p => p.type !== 'terminal').map(p => ({ key: `panel ${p.id}`, type: p.type, panel: p })),
];
const unavailable = (target, c) => !target.panel && noFillIntoNew.has(target.type) && shownDelivery(c) === 'fill';
const listedTargets = c => allTargets().filter(t => !(state.menu === '3' && unavailable(t, c)));
const stoppable = (t, c) => state.menu === '2' || !unavailable(t, c);
function shownCursor(c) {
  const list = listedTargets(c);
  let index = list.findIndex(t => t.key === state.cursorKey);
  if (index < 0) index = allTargets().findIndex(t => t.key === state.cursorKey);
  index = Math.max(0, Math.min(list.length - 1, index));
  if (stoppable(list[index], c)) return list[index];
  for (let d = 1; d < list.length; d++)
    for (const j of [index + d, index - d]) if (list[j] && stoppable(list[j], c)) return list[j];
}
function moveCursor(by) {
  const c = commands[state.commandIndex],
    list = listedTargets(c);
  let i = list.indexOf(shownCursor(c));
  for (let j = i + by; j >= 0 && j < list.length; j += by)
    if (stoppable(list[j], c)) {
      i = j;
      break;
    }
  state.cursorKey = list[i].key;
}
function dispatchTo(target, altKey) {
  const c = commands[state.commandIndex];
  const delivery = altKey !== state.inverting ? (c.delivery === 'fill' ? 'submit' : 'fill') : c.delivery;
  if (!target.panel && noFillIntoNew.has(target.type) && delivery === 'fill') {
    state.log.unshift(`× 未派发：${reason(target.type)}`);
    renderMenu(true);
    return;
  }
  state.log.unshift(
    `✓ ${c.skill} → ${target.panel ? titleOf(target.panel) : '新建 · ' + names[target.type]}（${delivery === 'fill' ? '只填入' : '提交'}）`,
  );
  state.lastTargets[c.skill] = target.key;
  renderMenu();
}
function renderMenu(bump = false) {
  const stage = document.getElementById('menu-stage');
  if (!stage) return;
  const c = commands[state.commandIndex];
  const expanded = state.level === 'targets';
  const cursor = expanded && shownCursor(c);
  const list = listedTargets(c);
  const hidden = allTargets().filter(t => unavailable(t, c) && state.menu === '3');
  let targetsHtml = '';
  if (expanded) {
    const rows = list
      .map((t, i) => {
        const off = unavailable(t, c);
        const sep = i > 0 && !list[i - 1].panel && t.panel ? '<hr/>' : '';
        const note =
          state.menu === '3' && i > 0 && !list[i - 1].panel && t.panel && hidden.length
            ? `<p class="unavailable-note">${hidden.map(h => names[h.type]).join('、')} 不支持填入到新面板，请用提交，或派发到已有面板。</p>`
            : '';
        const last = state.lastTargets[c.skill] === t.key ? '<span class="dispatch-last">上次</span>' : '';
        const body = t.panel
          ? `<span class="agent-mark ${t.type}" role="img" aria-label="${names[t.type]}">${mark(t.type)}</span>${statusIcon(statusOf(t.panel))}<span class="dispatch-title">${titleOf(t.panel)}</span><small>${statusOf(t.panel) ? `<span>${statusText[statusOf(t.panel)]}</span> · ` : ''}<span>${t.panel.resident ? '常驻' : '临时'}</span></small>`
          : `<span class="agent-mark ${t.type}" aria-hidden="true">${mark(t.type)}</span>新建 · ${names[t.type]}<small>${off ? '不支持填入' : '临时'}</small>`;
        const reasonLine = off && state.menu === '1' ? `<p class="unavailable-reason">${reason(t.type)}</p>` : '';
        return `${note}${sep}<button role="menuitem" tabindex="-1" data-key="${t.key}" class="${cursor && cursor.key === t.key ? 'cursor' : ''} ${off ? 'unavailable' : ''}" ${off && state.menu === '1' ? 'aria-disabled="true"' : ''}>${body}${last}</button>${reasonLine}`;
      })
      .join('');
    let preview = '';
    if (cursor) {
      const text = unavailable(cursor, c)
        ? `<code class="reason">${reason(cursor.type)}</code><span>不可用：Space / 点击不会派发</span>`
        : `<code>${invocation[cursor.type](c.skill, (c.args ?? '{url}').replace('{url}', `…#${issue.number}`))}</code><span>${shownDelivery(c) === 'fill' ? '只填入' : '提交'}${state.inverting ? ' （⌥ 反转）' : ''}</span>`;
      preview = `<div class="dispatch-preview">${text}</div>`;
    }
    targetsHtml = `<div class="dispatch-targets ${bump ? 'bump' : ''}" role="menu" style="top:0">${rows}${preview}</div>`;
  }
  const commandsHtml = commands
    .map(
      (item, i) =>
        `${item.sep ? '<hr/>' : ''}<button role="menuitem" tabindex="-1" data-command="${i}" class="${i === state.commandIndex ? 'cursor' : ''} ${expanded && i === state.commandIndex ? 'expanded' : ''}"><span class="dispatch-caret">‹</span><code>${item.skill}</code><small class="dispatch-delivery ${shownDelivery(item)}">${shownDelivery(item) === 'fill' ? '只填入' : '提交'}</small></button>`,
    )
    .join('');
  const hadFocus = stage.contains(document.activeElement);
  stage.innerHTML = `<div class="dispatch"><button class="dispatch-button">派发<span aria-hidden="true"> ▾</span></button></div>
    <div class="dispatch-menu" role="menu" tabindex="-1" id="menu">${commandsHtml}${targetsHtml}<p class="dispatch-keys">↑↓ 移动 · ← 进入 · → 退回 · Space 执行 · ⌥ 反转 · Esc 关闭</p></div>
    <div class="menu-log">菜单状态：level=${state.level} · 指令=${c.skill} · 设置=${c.delivery} · 显示=${shownDelivery(c)} · ⌥=${state.inverting} · 记住的光标=${state.cursorKey} · 显示的光标=${cursor ? cursor.key : '—'}
${state.log.slice(0, 4).join('\n')}</div>`;
  const menu = stage.querySelector('#menu');
  const expandedButton = menu.querySelector('[data-command].expanded');
  const targets = menu.querySelector('.dispatch-targets');
  if (targets && expandedButton) targets.style.top = `${Math.max(0, expandedButton.offsetTop - 4)}px`;
  if (hadFocus) menu.focus();
  menu.addEventListener('keydown', menuKeydown);
  menu.addEventListener('mousedown', e => e.preventDefault());
  menu.querySelectorAll('[data-command]').forEach(b => {
    const open = () => {
      const i = +b.dataset.command;
      if (state.level === 'targets' && i === state.commandIndex) return;
      state.commandIndex = i;
      state.level = 'targets';
      state.cursorKey = state.lastTargets[commands[i].skill] ?? 'new claude';
      renderMenu();
      menu.focus();
    };
    b.addEventListener('mouseenter', open);
    b.addEventListener('click', open);
  });
  menu.querySelectorAll('[data-key]').forEach(b => {
    const t = allTargets().find(x => x.key === b.dataset.key);
    b.addEventListener('mouseenter', () => {
      if (stoppable(t, c) && state.cursorKey !== t.key) {
        state.cursorKey = t.key;
        renderMenu();
      }
    });
    b.addEventListener('click', e => dispatchTo(t, e.altKey));
  });
}
function menuKeydown(e) {
  e.stopPropagation();
  const c = commands[state.commandIndex];
  if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
    const by = e.key === 'ArrowDown' ? 1 : -1;
    if (state.level === 'commands')
      state.commandIndex = Math.max(0, Math.min(commands.length - 1, state.commandIndex + by));
    else moveCursor(by);
  } else if (e.key === 'ArrowLeft') {
    if (state.level === 'commands') {
      state.level = 'targets';
      state.cursorKey = state.lastTargets[c.skill] ?? 'new claude';
    }
  } else if (e.key === 'ArrowRight') state.level = 'commands';
  else if (e.code === 'Space') {
    if (state.level === 'commands') {
      state.level = 'targets';
      state.cursorKey = state.lastTargets[c.skill] ?? 'new claude';
    } else {
      e.preventDefault();
      return dispatchTo(shownCursor(c), e.altKey);
    }
  } else return;
  e.preventDefault();
  renderMenu();
}
const trackAlt = e => {
  if (state.inverting !== e.altKey) {
    state.inverting = e.altKey;
    renderMenu();
  }
};
addEventListener('keydown', trackAlt, true);
addEventListener('keyup', trackAlt, true);

function render() {
  const root = document.documentElement;
  root.dataset.theme = state.theme;
  root.dataset.colors = state.colors;
  document.getElementById('stations').innerHTML = `
    <div class="station"><h3>派发菜单（可操作；菜单 ${state.menu}：${menuNames[state.menu]}）</h3><div class="menu-stage" id="menu-stage"></div></div>
    <div class="station"><h3>面板标题 · tiny（stacked）· tiny（strip）</h3>${panelHeaders()}</div>
    <div class="station"><h3>托盘</h3>${tray()}<h3 style="margin-top:14px">侧栏</h3>${nav()}</div>
    <div class="station"><h3>项目汇总</h3>${summary()}</div>
    <div class="station"><h3>派发记录</h3>${records()}</div>
    <div class="station"><h3>选择器</h3>${picker()}</div>
    <div class="station"><h3>项目创建引导</h3>${setup()}</div>
    <div class="station"><h3>设置</h3>${settings()}</div>
    <div class="station wide"><h3>图标来源（标记 A）</h3>${iconSources()}</div>`;
  renderMenu();
  renderBar();
  const p = new URLSearchParams({
    marks: state.marks,
    colors: state.colors,
    menu: state.menu,
    theme: state.theme,
    first: state.first,
  });
  history.replaceState(null, '', `?${p}`);
}
const cycle = (list, value, by) => list[(list.indexOf(value) + by + list.length) % list.length];
const axes = {
  marks: { list: ['A', 'B', 'C'], label: v => `标记 ${v}（${markNames[v]}）` },
  colors: { list: ['1', '2'], label: v => `颜色 ${v}` },
  menu: { list: ['1', '2', '3'], label: v => `菜单 ${v}（${menuNames[v]}）` },
  theme: { list: ['light', 'dark'], label: v => (v === 'light' ? '浅色' : '深色') },
  first: { list: ['error', 'none'], label: v => `第一次提交前：${v === 'error' ? '异常' : '无状态'}` },
};
function renderBar() {
  const bar = document.getElementById('bar');
  bar.innerHTML =
    Object.entries(axes)
      .map(
        ([axis, { label }]) =>
          `<span class="group"><button data-axis="${axis}" data-by="-1">‹</button><span class="label">${label(state[axis])}</span><button data-axis="${axis}" data-by="1">›</button></span>`,
      )
      .join('') + '<span class="k">PROTOTYPE</span>';
  bar.querySelectorAll('button').forEach(b =>
    b.addEventListener('click', () => {
      const { list } = axes[b.dataset.axis];
      state[b.dataset.axis] = cycle(list, state[b.dataset.axis], +b.dataset.by);
      render();
    }),
  );
}
addEventListener('keydown', e => {
  if (e.target.closest && e.target.closest('input, textarea, [contenteditable], .dispatch-menu')) return;
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  state.marks = cycle(axes.marks.list, state.marks, e.key === 'ArrowRight' ? 1 : -1);
  render();
});
render();
function iconSources() {
  const rows = [
    [
      'opencode',
      'OpenCode',
      'anomalyco/opencode 品牌素材 opencode-logo-light-square.svg',
      'https://github.com/anomalyco/opencode/blob/c617e0993708983edb469fef5508c0d023507d25/services/site/public/brand/files/opencode-logo-light-square.svg',
      '原图是深色外框加浅灰内块；这里外框用类型色，内块用类型色 30% 不透明度。',
    ],
    [
      'copilot',
      'GitHub Copilot',
      '@primer/octicons-react 19.42.0 的 CopilotIcon（仓库已有依赖）',
      'https://github.com/primer/octicons/blob/9a274e212ee25c400ff666ce25a57866b7eacc25/icons/copilot-16.svg',
      '原样使用。',
    ],
    [
      'antigravity',
      'Antigravity',
      'antigravity.google 官网 favicon.svg（2026-12-09 取得，sha256 de7911c3…）',
      'https://antigravity.google/favicon.svg',
      '取拱形轮廓路径；原图里面是 Google 多色渐变，这里改用类型色单色，和 Codex 用单色 OpenAI 标志一致。官网文件没有版本号，只能记录取得日期和哈希。',
    ],
  ];
  return `<table style="width:100%;border-collapse:collapse;font-size:12px">${rows
    .map(
      ([t, name, source, url, note]) =>
        `<tr class="${t}" style="border-top:1px solid var(--line)"><td style="padding:8px;width:40px"><span class="agent-mark" style="width:28px;font-size:28px">${candidateMarks.A[t]}</span></td><td style="padding:8px;width:120px">${name}</td><td style="padding:8px"><a href="${url}" target="_blank">${source}</a><br><span style="color:var(--muted)">${note}</span></td></tr>`,
    )
    .join('')}</table>`;
}
