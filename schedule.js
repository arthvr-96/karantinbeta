'use strict';
/* График работы на месяц. Смотрят все, меняют роли с полным доступом. */
const SHIFTS = { Д: 'Рабочая смена', О: 'Отпуск', Б: 'Больничный', П: 'Прогул', '.': 'Выходной' };
const PATTERNS = { '2/2': 'XX..', '3/3': 'XXX...', '4/4': 'XXXX....', '5/2 (пн–пт)': '' };
const sch = { month: new Date().toLocaleDateString('sv').slice(0, 7), day: new Date().getDate(), view: 'day', editing: false, brush: 'Д', draft: {}, error: '', loading: false };

const dim = m => new Date(+m.slice(0, 4), +m.slice(5), 0).getDate();
const dateOf = (m, d) => new Date(+m.slice(0, 4), +m.slice(5) - 1, d);
const weekday = (m, d) => dateOf(m, d).toLocaleDateString('ru-RU', { weekday: 'short' });
const isWeekend = (m, d) => [0, 6].includes(dateOf(m, d).getDay());
const isToday = (m, d) => dateOf(m, d).toDateString() === new Date().toDateString();
const monthTitle = m => { const t = dateOf(m, 1).toLocaleDateString('ru-RU', { month: 'long', year: 'numeric' }).replace(' г.', ''); return t[0].toUpperCase() + t.slice(1); };
const shortName = n => { const [a, b] = n.split(/\s+/); return b ? `${a} ${b[0]}.` : a; };
const dirty = () => Object.keys(sch.draft).length > 0;
const data = () => db.schedules?.[sch.month]; // последняя загрузка, видна и без связи
// «Д» в таблице означает рабочий день и показывается буквой «Р»
const mark = code => (code === 'Д' ? 'Р' : code);
const codeOf = (id, d) => {
  const code = sch.draft[id]?.[d] || data()?.days[id]?.[d - 1];
  return code in SHIFTS ? code : '.';
};

async function loadSchedule() {
  const month = sch.month;
  sch.loading = true;
  sch.error = '';
  renderSchedule();
  try {
    const res = await request('schedule', { month });
    commit(d => (d.schedules = { ...d.schedules, [month]: { staff: res.staff, days: res.days, codes: res.codes } }));
  } catch (e) {
    if (e.code === 'auth') { signOut(); return toast('Войдите заново'); }
    sch.error = /Недостаточно прав|Неизвестный запрос/.test(e.message) ? 'Обновите Code.gs в таблице' : e.message;
  }
  sch.loading = false;
  renderSchedule();
}

function openSchedule() {
  $$('nav button').forEach(x => x.classList.remove('on'));
  $$('[data-page]').forEach(p => (p.hidden = p.dataset.page !== 'schedule'));
  $('#title').textContent = 'График работы';
  $('main').scrollTop = 0;
  loadSchedule();
}

function shiftMonth(step) {
  if (dirty() && !confirm('Несохранённые изменения пропадут. Перейти?')) return;
  sch.month = dateOf(sch.month, 1 + (step > 0 ? 32 : -1)).toLocaleDateString('sv').slice(0, 7);
  sch.day = sch.month === new Date().toLocaleDateString('sv').slice(0, 7) ? new Date().getDate() : 1;
  sch.editing = false;
  sch.draft = {};
  loadSchedule();
}

function renderSchedule() {
  const box = $('#schedule');
  if (!db.user || box.closest('[data-page]').hidden) return;
  const oldWrap = box.querySelector('.table-wrap');
  const oldStrip = box.querySelector('.strip');
  const pos = { x: oldWrap?.scrollLeft, s: oldStrip?.scrollLeft, month: box.dataset.month };
  box.dataset.month = sch.month;
  if (!isFull()) { sch.editing = false; sch.draft = {}; }
  const d = data();

  const head = el('div', 'month',
    button('glass round', '‹', () => shiftMonth(-1)),
    el('strong', '', monthTitle(sch.month)),
    button('glass round', '›', () => shiftMonth(1)));
  const tabs = el('div', 'seg', ...[['day', 'По дням'], ['month', 'Месяц']].map(([v, t]) =>
    button(sch.view === v ? 'on' : '', t, () => { sch.view = v; renderSchedule(); })));
  const body = d ? (sch.view === 'day' ? dayView(d) : monthView(d))
    : [el('div', 'empty', sch.loading ? 'Загрузка…' : sch.error || 'Нет данных')];
  box.replaceChildren(head, tabs, ...(d && sch.error ? [el('p', 'muted', '⚠︎ ' + sch.error + '. Показана последняя загрузка.')] : []), ...body);

  // после перерисовки остаёмся там же; при первом показе прокручиваем к выбранному дню
  const same = pos.month === sch.month;
  const wrap = box.querySelector('.table-wrap');
  const strip = box.querySelector('.strip');
  if (wrap) wrap.scrollLeft = same && pos.x !== undefined ? pos.x : Math.max(0, (sch.day - 2) * 34);
  if (strip) strip.scrollLeft = same && pos.s !== undefined ? pos.s : Math.max(0, (sch.day - 3) * 52);
}

function dayView(d) {
  const strip = el('div', 'strip', ...Array.from({ length: dim(sch.month) }, (_, n) => {
    const day = n + 1;
    const b = button([day === sch.day ? 'on' : '', isToday(sch.month, day) ? 'today' : '', isWeekend(sch.month, day) ? 'we' : ''].join(' '), '', () => { sch.day = day; renderSchedule(); });
    b.append(el('small', '', weekday(sch.month, day)), el('b', '', String(day)));
    return b;
  }));
  const groups = Object.keys(SHIFTS).map(code => {
    const people = d.staff.filter(p => codeOf(p.id, sch.day) === code);
    if (!people.length) return null;
    return el('div', 'glass group',
      el('h3', '', el('i', 'sh sh-' + code, code === '.' ? '–' : mark(code)), `${SHIFTS[code]} · ${people.length}`),
      ...people.map(p => {
        const row = button(p.id === db.user.id ? 'person me' : 'person', '', () => personSheet(p));
        row.append(el('span', '', p.name), el('span', 'muted', p.role));
        return row;
      }));
  }).filter(Boolean);
  return [myNext(d), strip, ...groups].filter(Boolean);
}

// Подсказка сотруднику: когда ему на смену
function myNext(d) {
  const now = new Date();
  if (sch.month !== now.toLocaleDateString('sv').slice(0, 7) || !d.staff.some(p => p.id === db.user.id)) return null;
  for (let day = now.getDate(); day <= dim(sch.month); day++) {
    const code = codeOf(db.user.id, day);
    if (code !== 'Д') continue;
    const when = day === now.getDate() ? 'сегодня' : `${dateOf(sch.month, day).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })}, ${weekday(sch.month, day)}`;
    return el('div', 'glass mine', el('span', 'muted', 'Ваша ближайшая смена'), el('b', '', when));
  }
  return null;
}

const count = (id, code) => Array.from({ length: dim(sch.month) }, (_, n) => codeOf(id, n + 1)).filter(c => c === code).length;

// Квадратный календарь сотрудника за выбранный месяц
function personSheet(p) {
  const blanks = (dateOf(sch.month, 1).getDay() + 6) % 7; // неделя с понедельника
  const grid = el('div', 'cal',
    ...['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map(t => el('small', '', t)),
    ...Array.from({ length: blanks }, () => el('span')),
    ...Array.from({ length: dim(sch.month) }, (_, n) => {
      const code = codeOf(p.id, n + 1);
      return el('div', `day-cell sh-${code}${isToday(sch.month, n + 1) ? ' today' : ''}`,
        el('b', '', String(n + 1)), el('i', '', code === '.' ? '' : mark(code)));
    }));
  const totals = el('dl', '', ...Object.entries(SHIFTS).map(([code, title]) =>
    el('div', '', el('dt', '', el('i', 'sh sh-' + code, code === '.' ? '–' : mark(code)), ' ' + (code === 'Д' ? 'Рабочих смен' : title)), el('dd', '', String(count(p.id, code))))));
  openSheet(p.name, el('p', 'muted', `${p.role} · ${monthTitle(sch.month)}`), grid, totals);
}

function monthView(d) {
  const days = Array.from({ length: dim(sch.month) }, (_, n) => n + 1);
  const cls = day => [isWeekend(sch.month, day) ? 'we' : '', isToday(sch.month, day) ? 'today' : ''].join(' ');
  const table = el('table', '',
    el('tr', '', el('th', 'name', 'Имя · смен'), ...days.map(day => el('th', cls(day), String(day), el('small', '', weekday(sch.month, day))))),
    ...d.staff.map(p => {
      const name = el('th', 'name tap', el('div', '', el('span', '', shortName(p.name)), el('em', '', String(count(p.id, 'Д')))));
      name.onclick = () => (sch.editing ? patternForm(p) : personSheet(p));
      return el('tr', p.id === db.user.id ? 'me' : '', name, ...days.map(day => {
        const code = codeOf(p.id, day);
        const td = el('td', cls(day), el('i', 'sh sh-' + code, code === '.' ? '' : mark(code)));
        if (sch.editing) td.onclick = () => { (sch.draft[p.id] ||= {})[day] = sch.brush; renderSchedule(); };
        return td;
      }));
    }),
    // сколько человек в смене в каждый день
    el('tr', 'total', el('th', 'name', 'В смене'), ...days.map(day => el('td', cls(day), String(d.staff.filter(p => codeOf(p.id, day) === 'Д').length)))));

  const legend = el('div', 'legend', ...Object.entries(SHIFTS).map(([code, title]) => {
    const b = button(sch.editing && sch.brush === code ? 'on' : '', '', () => { if (sch.editing) { sch.brush = code; renderSchedule(); } });
    b.append(el('i', 'sh sh-' + code, code === '.' ? '–' : mark(code)), title);
    return b;
  }));

  const controls = !isFull() ? null : !sch.editing
    ? button('btn primary', 'Редактировать график', () => { sch.editing = true; renderSchedule(); })
    : el('div', 'row',
      button('btn', 'Отмена', () => { sch.editing = false; sch.draft = {}; renderSchedule(); }),
      action('btn primary', 'Сохранить', saveSchedule));
  const hint = sch.editing ? el('p', 'muted', 'Выберите смену и нажимайте на дни. Нажмите на имя, чтобы заполнить месяц по шаблону.') : null;
  return [legend, hint, el('div', 'glass table-wrap', table), controls].filter(Boolean);
}

async function saveSchedule() {
  if (dirty()) {
    // старый скрипт молча потерял бы прогулы
    if (!data()?.codes?.includes('П') && Object.values(sch.draft).some(row => Object.values(row).includes('П'))) return toast('Обновите Code.gs в таблице');
    const month = sch.month;
    const res = await request('scheduleSave', { month, changes: sch.draft });
    commit(d => (d.schedules = { ...d.schedules, [month]: { staff: res.staff, days: res.days, codes: res.codes } }));
    toast('График сохранён');
  }
  sch.editing = false;
  sch.draft = {};
  renderSchedule();
}

function patternForm(p) {
  const select = options => { const s = el('select'); s.append(...options.map(([v, t]) => new Option(t, v))); return s; };
  const pattern = select(Object.keys(PATTERNS).map(k => [k, k]));
  const start = select(Array.from({ length: dim(sch.month) }, (_, n) => [n + 1, `${n + 1}, ${weekday(sch.month, n + 1)}`]));
  openSheet(p.name, stack(
    el('label', '', 'Шаблон', pattern),
    el('label', '', 'Первый рабочий день', start),
    button('btn primary', 'Заполнить', () => {
      const cycle = PATTERNS[pattern.value];
      const first = Number(start.value);
      const row = (sch.draft[p.id] ||= {});
      for (let day = first; day <= dim(sch.month); day++) {
        const c = cycle ? cycle[(day - first) % cycle.length] : isWeekend(sch.month, day) ? '.' : 'X';
        row[day] = c === 'X' ? 'Д' : c;
      }
      closeSheet();
      renderSchedule();
    })));
}
