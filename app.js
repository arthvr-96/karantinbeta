'use strict';
const STATUSES = ['Карантин', 'Возврат', 'Брак', 'Претензия', 'Излишки', 'Образцы'];
const FIELDS = ['code', 'name', 'supplier', 'prodDate', 'shelf', 'qty', 'place', 'status', 'comment'];
const ROLES = ['Менеджер Зоны Приёмки', 'Администратор', 'Оператор', 'Кладовщик'];
const FULL = ['Менеджер Зоны Приёмки', 'Администратор'];
// у беты свои ключи: она живёт на том же адресе github.io, что и основная версия
const KEY = 'beta-quarantine-db-v1';
const isFull = () => FULL.includes(db.user?.role);
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];

let db = load();
let filter = 'Все';

function load() {
  const empty = { user: null, token: '', items: [], events: [], outbox: [], schedules: {} };
  try {
    const raw = localStorage.getItem(KEY);
    return raw ? { ...empty, ...JSON.parse(raw) } : empty;
  } catch (e) {
    // не затираем повреждённую базу: откладываем копию
    try { localStorage.setItem(KEY + '-broken-' + Date.now(), localStorage.getItem(KEY)); } catch (_) {}
    return empty;
  }
}
// Перед каждым изменением перечитываем базу: приложение может быть открыто в двух вкладках.
function commit(change) {
  const next = load();
  change(next);
  try { localStorage.setItem(KEY, JSON.stringify(next)); }
  catch (e) { toast('Не удалось сохранить: нет места в памяти'); return false; }
  db = next;
  render();
  return true;
}

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const fmt = iso => new Date(iso).toLocaleString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const days = iso => Math.max(0, Math.floor((Date.now() - new Date(iso)) / 86400000));
const person = u => `${u.name} (${u.role})`;
const ruDate = d => d.toLocaleDateString('ru-RU');

// Годен до: дата производства + N месяцев (31 января + 1 мес. = последний день февраля)
function expiry(i) {
  const [y, m, d] = String(i.prodDate || '').split('-').map(Number);
  const [, num, unit] = String(i.shelf || '').match(/^(\d+)\s*(мес|сут)?$/) || [];
  const n = Number(num);
  if (!y || !m || !d || !n) return null;
  // без единицы — старые записи, там срок был в месяцах
  const date = unit === 'сут' ? new Date(y, m - 1, d + n)
    : new Date(y, m - 1 + n, Math.min(d, new Date(y, m + n, 0).getDate()));
  const now = new Date();
  const left = Math.round((date - new Date(now.getFullYear(), now.getMonth(), now.getDate())) / 86400000);
  return { date, left, urgent: left < 30, text: left < 0 ? `просрочен на ${-left} дн.` : `${left} дн.` };
}

function el(tag, cls, ...kids) {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  n.append(...kids.filter(k => k !== null && k !== ''));
  return n;
}
function button(cls, text, onclick) {
  const b = el('button', cls, text);
  b.type = 'button';
  b.onclick = onclick;
  return b;
}
function toast(text) {
  const t = $('#toast');
  t.textContent = text;
  t.hidden = false;
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => (t.hidden = true), 2600);
}

/* ---------- отрисовка ---------- */
function render() {
  $('#login').hidden = !!db.user;
  $('#force').hidden = !db.user?.mustChange;
  $('#app').hidden = !db.user || db.user.mustChange;
  if (!db.user) { closeSheet(); $('#drawer').hidden = true; return; }
  $('#drawerName').textContent = db.user.name;
  $('#drawerRole').textContent = db.user.role;
  $('#who').textContent = `${db.user.name} · ${db.user.role}`;
  const active = db.items.filter(i => !i.closedAt);
  $('#count').textContent = active.length || '';
  $('#suppliers').replaceChildren(...[...new Set(db.items.map(i => i.supplier))].map(s => new Option(s)));
  renderList(active);
  renderStatus();
  renderHistory();
  renderSchedule();
}

const byDate = (a, b) => a.createdAt.localeCompare(b.createdAt);
const byText = key => (a, b) => String(a[key]).localeCompare(String(b[key]), 'ru', { sensitivity: 'base' }) || byDate(a, b);
const left = i => expiry(i)?.left ?? Infinity; // без срока — в конец
const SORTS = {
  old: byDate,
  new: (a, b) => byDate(b, a),
  supplier: byText('supplier'),
  author: byText('author'),
  expiry: (a, b) => (left(a) === left(b) ? byDate(a, b) : left(a) - left(b))
};

const matches = (query, ...fields) => fields.join(' ').toLowerCase().includes(query.trim().toLowerCase());

function renderList(active) {
  $('#chips').replaceChildren(...['Все', ...STATUSES].map(s => {
    const n = s === 'Все' ? active.length : active.filter(i => i.status === s).length;
    return button(s === filter ? 'on' : '', `${s} ${n}`, () => { filter = s; render(); });
  }));
  const q = $('#search').value;
  const rows = active
    .filter(i => (filter === 'Все' || i.status === filter) && matches(q, i.code, i.name, i.supplier, i.place, i.author))
    .sort(SORTS[$('#sort').value] || SORTS.old);
  $('#list').replaceChildren(...(rows.length ? rows.map(i => {
    const d = days(i.createdAt);
    const x = expiry(i);
    return card(() => openItem(i.id),
      el('span', 'top', el('strong', '', i.name), el('span', 'badge s-' + i.status, i.status)),
      el('div', 'meta', `${i.code ? 'Код ' + i.code + ' · ' : ''}${i.supplier} · кол-во: ${i.qty} · место: ${i.place}`),
      el('div', 'meta', `Поставил: ${i.author} · `, el('span', d >= 7 ? 'old' : '', d ? `${d} дн. в карантине` : 'сегодня')),
      x ? el('div', 'meta', `Годен до ${ruDate(x.date)} · `, el('span', x.urgent ? 'old' : '', x.left < 0 ? x.text : `осталось ${x.text}`)) : null,
      i.comment ? el('div', 'meta', '💬 ' + i.comment) : null
    );
  }) : [el('div', 'empty', active.length ? 'Ничего не найдено' : 'В карантине пусто')]));
}
function card(onclick, ...kids) {
  const b = button('item glass', '', onclick);
  b.append(...kids.filter(Boolean));
  return b;
}

function renderHistory() {
  const q = $('#hsearch').value;
  const rows = db.events
    .filter(e => matches(q, e.action, e.user, e.item.code, e.item.name, e.item.supplier, e.item.place))
    .sort((a, b) => b.at.localeCompare(a.at));
  const out = [];
  let last = '';
  for (const e of rows) {
    const day = new Date(e.at).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' });
    if (day !== last) out.push(el('div', 'day', (last = day)));
    out.push(card(() => openEvent(e),
      el('span', 'top', el('strong', '', e.item.name), el('span', 'badge s-' + e.item.status, e.item.status)),
      el('div', 'meta', `${e.action} · ${fmt(e.at).slice(-5)}`),
      el('div', 'meta', e.user)
    ));
  }
  $('#history').replaceChildren(...(out.length ? out : [el('div', 'empty', 'Записей пока нет')]));
}

/* ---------- окно с подробностями ---------- */
function openSheet(title, ...nodes) {
  $('#sheetBody').replaceChildren(el('h2', '', title), ...nodes.filter(Boolean));
  $('#sheet').hidden = false;
  $('.sheet-box').scrollTop = 0;
  document.body.style.overflow = 'hidden';
}
function closeSheet() { $('#sheet').hidden = true; document.body.style.overflow = ''; }

function details(rows) {
  return el('dl', '', ...rows.filter(r => r[1]).map(([k, v, cls]) => el('div', '', el('dt', '', k), el('dd', cls || '', String(v)))));
}
const expiryRows = i => {
  const x = expiry(i);
  return x ? [['Годен до', ruDate(x.date)], ['Осталось срока', x.text, x.urgent ? 'old' : '']] : [['Срок годности', 'не указан']];
};
const itemRows = i => [
  ['Код товара', i.code], ['Поставщик', i.supplier],
  ['Дата производства', i.prodDate && shortDate(i.prodDate)], ['Срок годности', /^\d+$/.test(i.shelf) ? i.shelf + ' мес' : i.shelf], ...expiryRows(i),
  ['Количество', i.qty], ['Место хранения', i.place],
  ['Статус', i.status], ['Комментарий', i.comment],
  ['Поставил в карантин', i.author], ['Дата постановки', fmt(i.createdAt)],
  ['Снял с карантина', i.closedBy], ['Дата снятия', i.closedAt && fmt(i.closedAt)]
];

function openEvent(e) {
  const current = db.items.find(i => i.id === e.item.id);
  openSheet(e.item.name,
    details([['Действие', e.action], ['Кто', e.user], ['Когда', fmt(e.at)], ['Изменения', e.note]]),
    details(itemRows(e.item)),
    current ? button('btn', 'Открыть текущую карточку', () => openItem(current.id)) : null);
}

function addEvent(d, action, item, note, changes) {
  const e = { id: uid(), uid: d.user.id, at: new Date().toISOString(), user: person(d.user), action, note: note || '', item: { ...item }, changes };
  d.events.push(e);
  d.outbox.push(e.id);
}

function openItem(id) {
  const i = db.items.find(x => x.id === id);
  if (!i) return;
  openSheet(i.name, details(itemRows(i)), i.closedAt ? null : el('div', 'stack',
    button('btn primary', 'Изменить', () => editItem(i)),
    button('btn', 'Снять с карантина', () => closeItem(i))));
}

function editItem(i) {
  const form = $('#addForm').cloneNode(true);
  form.removeAttribute('id');
  form.className = 'compact';
  form.reset();
  setupForm(form);
  fillForm(form, i);
  form.querySelector('.btn').textContent = 'Сохранить изменения';
  form.onsubmit = ev => {
    ev.preventDefault();
    const data = readForm(form);
    if (!data) return;
    const labels = { code: 'Код', prodDate: 'Дата производства', shelf: 'Срок, мес.', name: 'Наименование', supplier: 'Поставщик', qty: 'Количество', place: 'Место', status: 'Статус', comment: 'Комментарий' };
    const ok = commit(d => {
      const item = d.items.find(x => x.id === i.id);
      if (!item || item.closedAt) return;
      const changed = Object.keys(labels).filter(k => data[k] !== (i[k] || '') && data[k] !== (item[k] || ''));
      const note = changed.map(k => `${labels[k]}: ${item[k] || '—'} → ${data[k] || '—'}`).join('\n');
      if (!note) return;
      const changes = Object.fromEntries(changed.map(k => [k, data[k]]));
      Object.assign(item, changes, { updatedAt: new Date().toISOString() });
      addEvent(d, 'Изменение', item, note, changes);
    });
    if (ok) { closeSheet(); toast('Сохранено'); sync(); }
  };
  openSheet('Изменить запись', form);
  form.elements.comment.oninput(); // подогнать высоту под текст
}

function closeItem(i) {
  const note = el('textarea');
  note.rows = 3;
  note.maxLength = 1000;
  note.placeholder = 'Например: пришло задание, принят на склад';
  openSheet('Снять с карантина?',
    el('label', '', 'Что сделали с товаром', note),
    el('div', 'stack',
      button('btn primary', 'Снять с карантина', () => {
        const ok = commit(d => {
          const item = d.items.find(x => x.id === i.id);
          if (!item || item.closedAt) return;
          const now = new Date().toISOString();
          Object.assign(item, { closedAt: now, closedBy: person(d.user), updatedAt: now });
          addEvent(d, 'Снят с карантина', item, note.value.trim());
        });
        if (ok) { closeSheet(); toast('Товар снят с карантина'); sync(); }
      }),
      button('btn', 'Отмена', () => openItem(i.id))));
}

const ZONES = ['5А', '4А'];
const OTHER = 'Другой МХ';

// «010226» → «01.02.26»
const shortDate = iso => iso.replace(/^\d\d(\d\d)-(\d\d)-(\d\d)$/, '$3.$2.$1');
const maskDate = v => [v.slice(0, 2), v.slice(2, 4), v.slice(4, 6)].filter(Boolean).join('.');
function isoDate(v) {
  const [, d, m, y] = v.match(/^(\d{2})\.(\d{2})\.(\d{2})$/) || [];
  const year = `20${y}`;
  const date = new Date(year, m - 1, d);
  return y && date.getDate() === Number(d) && date.getMonth() === m - 1 && date <= new Date() ? `${year}-${m}-${d}` : '';
}

function showPlace(form) {
  const zone = form.elements.zone.value;
  const fixed = ZONES.includes(zone);
  form.querySelector('.cell').hidden = !fixed;
  form.querySelector('.cell b').textContent = zone;
  form.elements.p1.required = form.elements.p2.required = fixed;
  form.elements.placeFree.hidden = zone !== OTHER;
  form.elements.placeFree.required = zone === OTHER;
}

function setupForm(form) {
  const { prodDate, shelfNum, zone, p1, p2 } = form.elements;
  prodDate.oninput = () => (prodDate.value = maskDate(prodDate.value.replace(/\D/g, '')));
  shelfNum.oninput = () => (shelfNum.value = shelfNum.value.replace(/\D/g, ''));
  for (const p of [p1, p2]) p.oninput = () => {
    p.value = p.value.replace(/\D/g, '');
    if (p === p1 && p.value.length === 2) p2.focus();
  };
  // комментарий растёт вместе с текстом
  const { comment } = form.elements;
  comment.oninput = () => { comment.style.height = 'auto'; if (comment.value) comment.style.height = comment.scrollHeight + 2 + 'px'; else comment.style.height = ''; };
  zone.onchange = () => showPlace(form);
  showPlace(form);
}

function fillForm(form, i) {
  const f = form.elements;
  for (const k of ['code', 'name', 'supplier', 'status', 'comment']) f[k].value = i[k] || '';
  f.prodDate.value = i.prodDate ? shortDate(i.prodDate) : '';
  const [, shelf, shelfUnit] = String(i.shelf || '').match(/^(\d+)\s*(мес|сут)?$/) || [];
  f.shelfNum.value = shelf || '';
  f.shelfUnit.value = shelfUnit || 'мес';
  const [, qty, qtyUnit] = String(i.qty || '').match(/^(.*?)\s+(Кор\(удал\)|Кг|Паллет)$/) || [];
  f.qtyNum.value = qty || i.qty || '';
  f.qtyUnit.value = qtyUnit || ''; // у старой записи формат выбирает сотрудник
  const [, z, a, b] = String(i.place || '').match(/^(5А|4А)-(\d{2})-(\d{2})$/) || [];
  f.zone.value = z || (i.place ? OTHER : '');
  f.p1.value = a || '';
  f.p2.value = b || '';
  f.placeFree.value = z ? '' : i.place || '';
  showPlace(form);
}

function readForm(form) {
  const v = name => form.elements[name].value.trim();
  const fail = text => { toast(text); return null; };
  const data = { code: v('code'), name: v('name'), supplier: v('supplier'), status: v('status'), comment: v('comment') };
  if (!data.code || !data.name || !data.supplier) return fail('Заполните все обязательные поля');
  data.prodDate = isoDate(v('prodDate'));
  if (!data.prodDate) return fail('Проверьте дату производства: ДД.ММ.ГГ, не позже сегодня');
  if (!(Number(v('shelfNum')) > 0)) return fail('Укажите срок годности');
  data.shelf = `${Number(v('shelfNum'))} ${v('shelfUnit')}`;
  if (!v('qtyNum') || !v('qtyUnit')) return fail('Укажите количество и формат');
  data.qty = `${v('qtyNum')} ${v('qtyUnit')}`;
  if (ZONES.includes(v('zone'))) {
    if (!v('p1') || !v('p2')) return fail('Заполните место хранения');
    data.place = `${v('zone')}-${v('p1').padStart(2, '0')}-${v('p2').padStart(2, '0')}`;
  } else data.place = v('zone') === OTHER ? v('placeFree') : '';
  if (!data.place) return fail('Заполните место хранения');
  return data;
}

/* ---------- Excel ---------- */
const ITEM_COLS = [['id', 'ID', 18], ['code', 'Код товара', 16], ['name', 'Наименование', 32], ['supplier', 'Поставщик', 24], ['prodDate', 'Дата производства', 18], ['shelf', 'Срок годности', 18], ['qty', 'Количество', 12], ['place', 'Место хранения', 18], ['status', 'Статус', 14], ['comment', 'Комментарий', 36], ['author', 'Поставил', 26], ['createdAt', 'Дата постановки', 20], ['closedBy', 'Снял', 26], ['closedAt', 'Дата снятия', 20], ['updatedAt', 'Изменён', 20]];
const EVENT_COLS = [['eventId', 'ID события', 18], ['at', 'Когда', 20], ['user', 'Кто', 26], ['action', 'Действие', 18], ['note', 'Изменения / примечание', 40], ...ITEM_COLS];
const DATES = ['createdAt', 'closedAt', 'updatedAt', 'at'];

function addSheet(wb, title, cols, rows) {
  const ws = wb.addWorksheet(title, { views: [{ state: 'frozen', ySplit: 1 }] });
  cols = [...cols, ['expires', 'Годен до', 14]];
  rows = rows.map(r => { const x = expiry(r); return { ...r, expires: x ? ruDate(x.date) : '' }; });
  ws.columns = cols.map(([key, header, width]) => ({ key, header, width, hidden: key === 'id' || key === 'eventId', style: DATES.includes(key) ? { numFmt: 'dd.mm.yyyy hh:mm' } : { numFmt: '@' } }));
  // Excel хранит время без часового пояса, поэтому пишем местное
  const local = iso => { const d = new Date(iso); return new Date(d.getTime() - d.getTimezoneOffset() * 60000); };
  rows.forEach(r => ws.addRow(Object.fromEntries(cols.map(([k]) => [k, DATES.includes(k) ? (r[k] ? local(r[k]) : null) : (r[k] || '')]))));
  ws.getRow(1).eachCell(c => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F6FE0' } };
  });
  ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: cols.length } };
}

async function buildWorkbook() {
  const wb = new ExcelJS.Workbook();
  addSheet(wb, 'Карантин', ITEM_COLS, db.items.filter(i => !i.closedAt));
  addSheet(wb, 'Все товары', ITEM_COLS, db.items);
  addSheet(wb, 'История', EVENT_COLS, db.events.map(e => ({ ...e.item, eventId: e.id, at: e.at, user: e.user, action: e.action, note: e.note })));
  return wb.xlsx.writeBuffer();
}

async function exportExcel() {
  try {
    const name = `karantin_${new Date().toLocaleDateString('sv')}.xlsx`;
    const type = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
    const file = new File([await buildWorkbook()], name, { type });
    const download = () => {
      const a = el('a');
      a.href = URL.createObjectURL(file);
      a.download = name;
      document.body.append(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    };
    // iPhone: «Поделиться» открывается только по прямому нажатию, поэтому даём отдельную кнопку
    if (navigator.canShare && navigator.canShare({ files: [file] })) {
      openSheet('Файл Excel готов', el('div', 'stack',
        button('btn primary', 'Сохранить / отправить', () => navigator.share({ files: [file] }).catch(e => { if (e.name !== 'AbortError') download(); })),
        button('btn', 'Скачать', download)));
    } else download();
  } catch (e) {
    console.error(e);
    toast('Не удалось создать файл');
  }
}

function readRows(ws, cols) {
  if (!ws) return [];
  const header = {};
  ws.getRow(1).eachCell((c, n) => (header[String(c.value).trim()] = n));
  const rows = [];
  ws.eachRow((row, n) => {
    if (n === 1) return;
    const r = {};
    for (const [key, title] of cols) {
      const column = header[title] || (key === 'shelf' && header['Срок годности, мес.']); // старые выгрузки
      const cell = column ? row.getCell(column) : null;
      const v = cell ? cell.value : null;
      if (DATES.includes(key)) {
        r[key] = v instanceof Date ? new Date(v.getTime() + new Date(v).getTimezoneOffset() * 60000).toISOString() : '';
      } else r[key] = v === null ? '' : String(cell.text).trim();
    }
    rows.push(r);
  });
  return rows;
}

const pickItem = r => Object.fromEntries(ITEM_COLS.map(([k]) => [k, r[k] || '']));

async function importExcel(file) {
  try {
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(await file.arrayBuffer());
    if (!wb.getWorksheet('Все товары') || !wb.getWorksheet('История')) return toast('Это не файл из приложения');
    const items = readRows(wb.getWorksheet('Все товары'), ITEM_COLS).filter(r => r.id && r.name && r.createdAt && STATUSES.includes(r.status));
    const events = readRows(wb.getWorksheet('История'), EVENT_COLS).filter(r => r.eventId && r.id && r.at);
    let added = 0;
    const ok = commit(d => {
      for (const r of items) {
        const old = d.items.find(x => x.id === r.id);
        const next = pickItem(r);
        if (!old) { d.items.push(next); added++; continue; }
        // снятие с карантина не отменяется; иначе побеждает более свежая правка
        const newer = (next.updatedAt || '') > (old.updatedAt || '');
        if (old.closedAt && !next.closedAt) continue;
        if (newer || (next.closedAt && !old.closedAt)) Object.assign(old, next);
      }
      const known = new Set(d.events.map(e => e.id));
      for (const r of events) if (!known.has(r.eventId)) {
        d.events.push({ id: r.eventId, uid: d.user.id, imported: true, at: r.at, user: r.user, action: r.action, note: r.note, item: pickItem(r) });
        d.outbox.push(r.eventId);
      }
    });
    if (ok) { closeSheet(); toast(`Загружено. Новых товаров: ${added}`); sync(); }
  } catch (e) {
    console.error(e);
    toast('Не удалось прочитать файл');
  }
}

/* ---------- сервер ---------- */
let syncing = false, again = false, lastSync = '', syncError = '';

function renderStatus() {
  const n = db.outbox.length;
  $('#sync').textContent = syncError ? `⚠︎ ${syncError}${n ? ' · ждут отправки: ' + n : ''}`
    : n ? `Ждут отправки: ${n}` : lastSync ? `✓ Общая база · ${lastSync}` : 'Подключение…';
}

async function request(op, body = {}) {
  if (!SERVER_URL) throw Object.assign(new Error('В config.js не вставлена ссылка'), { code: 'server' });
  let data;
  try {
    // text/plain — чтобы Apps Script принял запрос без предварительной проверки CORS
    const res = await fetch(SERVER_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify({ op, token: db.token, ...body }), signal: AbortSignal.timeout(45000) });
    data = await res.json();
  } catch (e) {
    throw Object.assign(new Error('Нет связи'), { code: 'offline' });
  }
  if (data.error) throw Object.assign(new Error(data.error), { code: data.code || 'server' });
  return data;
}

// Выход: чужие записи на телефоне не оставляем, неотправленные ждут своего автора
function signOut() {
  commit(d => {
    d.user = null;
    d.token = '';
    d.items = [];
    d.schedules = {};
    d.events = d.events.filter(e => d.outbox.includes(e.id));
  });
  lastSync = syncError = '';
  $('#loginForm').reset();
}

// Накладываем на ответ сервера то, что ещё не успели отправить
function replay(d, e) {
  const item = d.items.find(x => x.id === e.item.id);
  if (!item) d.items.push({ ...e.item });
  else if (!item.closedAt && e.action === 'Изменение') Object.assign(item, e.changes || e.item, { updatedAt: e.at });
  else if (!item.closedAt && e.action === 'Снят с карантина') Object.assign(item, { closedAt: e.item.closedAt, closedBy: e.item.closedBy });
}

async function sync() {
  db = load();
  if (!db.user || db.user.mustChange) return;
  if (syncing) { again = true; return; }
  syncing = true;
  const token = db.token;
  const mine = db.events.filter(e => e.uid === db.user.id && db.outbox.includes(e.id));
  const sent = new Set(mine.map(e => e.id));
  try {
    const data = await request('sync', { events: mine });
    if (load().token === token) {
      commit(d => {
        d.outbox = d.outbox.filter(id => !sent.has(id));
        const pending = d.events.filter(e => d.outbox.includes(e.id));
        d.user = data.me; // роль могли изменить
        d.items = data.items;
        d.events = data.events;
        pending.forEach(e => { if (e.uid === d.user.id) replay(d, e); d.events.push(e); });
      });
      lastSync = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
      syncError = '';
      rebindPush().catch(e => console.warn(e));
    }
  } catch (e) {
    console.warn(e);
    if (e.code === 'auth' && load().token === token) { signOut(); toast('Войдите заново'); }
    else syncError = e.message;
  }
  syncing = false;
  if (db.user) renderStatus();
  if (again) { again = false; sync(); }
}

const stack = (...kids) => el('div', 'stack', ...kids.filter(Boolean));

function field(title, type = 'text', value = '') {
  const input = el('input');
  input.type = type;
  input.value = value;
  input.autocapitalize = type === 'text' ? 'words' : 'off';
  input.spellcheck = false;
  return [el('label', '', title, input), input];
}

// Кнопка с запросом к серверу: не даём нажать дважды, показываем ошибку
function action(cls, text, run) {
  const b = button(cls, text, async () => {
    b.disabled = true;
    try { await run(); }
    catch (e) {
      if (e.code === 'auth') { signOut(); toast('Войдите заново'); }
      else toast(e.message);
    }
    b.disabled = false;
  });
  return b;
}

/* ---------- профиль, настройки, сотрудники ---------- */
function profileSheet() {
  openSheet('Профиль',
    details([['Имя', db.user.name], ['Роль', db.user.role], ['Логин', db.user.login]]),
    stack(button('btn', 'Выйти из аккаунта', () => {
      request('logout').catch(() => {});
      signOut();
    })));
}

function settingsSheet() {
  openSheet('Настройки', stack(
    button('btn primary', 'Обновить сейчас', () => { closeSheet(); sync(); }),
    pushButton(),
    button('btn', 'Обновления', openUpdates),
    isFull() ? button('btn', 'Сотрудники', () => usersSheet()) : null,
    isFull() ? button('btn', 'Логин и пароль', accountSheet) : null,
    isFull() ? button('btn', 'Выгрузить в Excel', exportExcel) : null,
    isFull() ? button('btn', 'Загрузить из Excel', () => $('#file').click()) : null));
}

function accountSheet() {
  const [l1, login] = field('Логин', 'text', db.user.login);
  login.autocapitalize = 'off';
  const [l2, old] = field('Текущий пароль', 'password');
  const [l3, password] = field('Новый пароль (от 6 символов)', 'password');
  const [l4, repeat] = field('Повторите новый пароль', 'password');
  openSheet('Логин и пароль', stack(l1, l2, l3, l4, action('btn primary', 'Сохранить', async () => {
    if (password.value !== repeat.value) return toast('Пароли не совпадают');
    const data = await request('account', { login: login.value, oldPassword: old.value, password: password.value });
    commit(d => (d.user = data.me));
    closeSheet();
    toast('Сохранено');
  })));
}

async function usersSheet(list) {
  if (!list) {
    openSheet('Сотрудники', el('p', 'muted', 'Загрузка…'));
    try { list = (await request('users')).users; }
    catch (e) { closeSheet(); return toast(e.message); }
  }
  openSheet('Сотрудники', stack(
    button('btn primary', 'Добавить сотрудника', () => userForm()),
    ...list.map(u => card(() => userForm(u),
      el('span', 'top', el('strong', '', u.name)),
      el('div', 'meta', `${u.role} · логин: ${u.login}`)))));
}

function userForm(u) {
  const self = u?.id === db.user.id;
  const [l1, name] = field('Имя и фамилия', 'text', u?.name || '');
  const [l2, login] = field('Логин', 'text', u?.login || '');
  login.autocapitalize = 'off';
  const [l3, password] = field(u ? 'Новый пароль (пусто — не менять)' : 'Пароль (от 6 символов)', 'text');
  password.autocapitalize = 'off';
  const role = el('select');
  role.append(new Option('Выберите', ''), ...ROLES.map(r => new Option(r)));
  role.value = u?.role || '';
  role.disabled = self;
  l3.hidden = self;
  openSheet(u ? 'Сотрудник' : 'Новый сотрудник', stack(l1, l2, l3, el('label', '', 'Роль', role),
    action('btn primary', u ? 'Сохранить' : 'Создать аккаунт', async () => {
      const data = await request('userSave', { user: { id: u?.id, name: name.value, login: login.value, password: password.value, role: role.value } });
      toast(u ? 'Сохранено' : 'Аккаунт создан');
      usersSheet(data.users);
    }),
    u && !self ? button('btn', 'Удалить аккаунт', () => openSheet('Удалить аккаунт?',
      el('p', 'muted', `${u.name} больше не сможет войти. Его записи останутся в истории.`),
      stack(
        action('btn primary', 'Удалить', async () => usersSheet((await request('userDelete', { id: u.id })).users)),
        button('btn', 'Отмена', () => userForm(u))))) : null,
    button('btn', 'Назад к списку', () => usersSheet())));
}

/* ---------- уведомления ---------- */
let pushKey = '', pushReg = null, pushBound = '';
const canPush = () => 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
const keyBytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));
const bindPush = s => request('pushSubscribe', { endpoint: s.endpoint, origin: location.origin });

// после входа привязываем телефон к тому, кто вошёл
async function rebindPush() {
  if (!canPush() || Notification.permission !== 'granted' || pushBound === db.token) return;
  const s = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (s) await bindPush(s);
  pushBound = db.token;
}

function pushButton() {
  if (!canPush()) return button('btn', 'Включить уведомления', () => toast('Откройте приложение с экрана «Домой» (iOS 16.4 и новее)'));
  let current = null;
  const b = button('btn', 'Включить уведомления', async () => {
    if (current) {
      const endpoint = current.endpoint;
      await current.unsubscribe();
      current = null;
      b.textContent = 'Включить уведомления';
      request('pushUnsubscribe', { endpoint }).catch(() => {});
      return toast('Уведомления отключены');
    }
    if (Notification.permission === 'denied') return toast('Разрешите уведомления в настройках iPhone');
    if (!pushReg || !pushKey) return toast('Нет связи с сервером. Откройте настройки ещё раз');
    try {
      // без await перед subscribe: iPhone спрашивает разрешение только по прямому нажатию
      current = await pushReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(pushKey) });
      await bindPush(current);
      b.textContent = 'Отключить уведомления';
      toast('Уведомления включены');
    } catch (e) {
      console.warn(e);
      if (current) { await current.unsubscribe(); current = null; }
      toast('Не удалось включить уведомления');
    }
  });
  navigator.serviceWorker.ready.then(async reg => {
    pushReg = reg;
    current = await reg.pushManager.getSubscription();
    if (current) b.textContent = 'Отключить уведомления';
    if (!pushKey) pushKey = (await request('pushKey')).key;
  }).catch(e => console.warn(e));
  return b;
}
if ('serviceWorker' in navigator) navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'sync') sync(); });

/* ---------- обновления ---------- */
const SEEN = 'beta-karantin-seen-version';
const versionCard = x => el('div', 'item glass',
  el('span', 'top', el('strong', '', x.title), el('span', 'badge', 'v' + x.v)),
  el('ul', 'changes', ...x.items.map(t => el('li', '', t))));

function openUpdates() {
  closeSheet();
  $('#updates').replaceChildren(...VERSIONS.map(versionCard));
  $$('[data-page]').forEach(p => (p.hidden = p.dataset.page !== 'updates'));
  $$('nav button').forEach(b => b.classList.remove('on'));
  $('#title').textContent = 'Обновления';
  $('main').scrollTop = 0;
}

// Один раз после новой сборки: ждём конца загрузочного экрана и входа
function whatsNew() {
  const latest = VERSIONS[0];
  try { if (localStorage.getItem(SEEN) === latest.v) return; } catch (_) { return; }
  const timer = setInterval(() => {
    if (document.getElementById('obo') || $('#app').hidden || !$('#sheet').hidden) return;
    clearInterval(timer);
    openSheet('Обновление ' + latest.v, versionCard(latest), button('btn primary', 'Понятно', closeSheet));
    try { localStorage.setItem(SEEN, latest.v); } catch (_) {}
  }, 300);
}

/* ---------- события ---------- */
$$('select[name=status]').forEach(s => s.append(...STATUSES.map(v => new Option(v))));

$('#loginForm').onsubmit = async e => {
  e.preventDefault();
  const btn = e.target.querySelector('.btn');
  btn.disabled = true;
  $('#loginError').textContent = '';
  try {
    const data = await request('login', { login: $('#userLogin').value.trim(), password: $('#userPass').value });
    // пароль для принудительной смены держим только в памяти
    firstPassword = data.me.mustChange ? $('#userPass').value : '';
    commit(d => { d.user = data.me; d.token = data.token; });
    e.target.reset();
    navigator.storage?.persist?.();
    sync();
  } catch (err) {
    $('#loginError').textContent = err.message;
  }
  btn.disabled = false;
};

let firstPassword = '';
$('#forceForm').onsubmit = async e => {
  e.preventDefault();
  const f = e.target.elements;
  if (f.password.value !== f.repeat.value) return toast('Пароли не совпадают');
  if (!firstPassword) { signOut(); return toast('Войдите ещё раз'); } // приложение перезапускали
  try {
    const data = await request('account', { login: f.login.value, oldPassword: firstPassword, password: f.password.value });
    firstPassword = '';
    commit(d => (d.user = data.me));
    e.target.reset();
    sync();
  } catch (err) {
    toast(err.message);
  }
};

$('#addForm').onsubmit = e => {
  e.preventDefault();
  const data = readForm(e.target);
  if (!data) return;
  const ok = commit(d => {
    const now = new Date().toISOString();
    const item = { id: uid(), ...data, author: person(d.user), createdAt: now, updatedAt: now, closedAt: '', closedBy: '' };
    d.items.push(item);
    addEvent(d, 'Поставлен в карантин', item);
  });
  if (ok) { e.target.reset(); showPlace(e.target); e.target.elements.comment.style.height = ''; document.activeElement.blur(); toast('Добавлено в карантин'); sync(); }
};

$$('nav button').forEach(b => (b.onclick = () => {
  $$('nav button').forEach(x => x.classList.toggle('on', x === b));
  $$('[data-page]').forEach(p => (p.hidden = p.dataset.page !== b.dataset.tab));
  $('#title').textContent = { add: 'Новая запись', list: 'В карантине', history: 'История' }[b.dataset.tab];
  render();
  $('main').scrollTop = 0;
}));

$('#menuBtn').onclick = () => ($('#drawer').hidden = false);
$('#drawer').onclick = e => { if (e.target.id === 'drawer') $('#drawer').hidden = true; };
$('#scheduleBtn').onclick = () => { $('#drawer').hidden = true; openSchedule(); };
$('#profileBtn').onclick = () => { $('#drawer').hidden = true; profileSheet(); };
$('#settingsBtn').onclick = () => { $('#drawer').hidden = true; settingsSheet(); };
$('#file').onchange = e => { const f = e.target.files[0]; e.target.value = ''; if (f) importExcel(f); };
$('#search').oninput = $('#hsearch').oninput = render;
setupForm($('#addForm'));
try { $('#sort').value = localStorage.getItem('beta-quarantine-sort') || 'old'; } catch (_) {}
$('#sort').onchange = () => { try { localStorage.setItem('beta-quarantine-sort', $('#sort').value); } catch (_) {} render(); };
$('#closeSheet').onclick = closeSheet;
$('#sheet').onclick = e => { if (e.target.id === 'sheet') closeSheet(); };
addEventListener('storage', () => { db = load(); render(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden) { render(); sync(); } });
addEventListener('online', sync);
setInterval(() => { if (!document.hidden) sync(); }, 30000);

render();
sync();
whatsNew();
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });

// iPhone не всегда слушает настройки масштаба — отменяем жесты увеличения напрямую
for (const type of ['gesturestart', 'gesturechange', 'dblclick']) document.addEventListener(type, e => e.preventDefault(), { passive: false });
