// БЕТА «Карантин склада»: сотрудники, роли, общая база.
// Вставлять только в НОВУЮ таблицу: Расширения → Apps Script.
const ROLES = ['Менеджер Зоны Приёмки', 'Администратор', 'Оператор', 'Кладовщик'];
const FULL = ['Менеджер Зоны Приёмки', 'Администратор'];
const STATUSES = ['Карантин', 'Возврат', 'Брак', 'Претензия', 'Излишки', 'Образцы'];
const ITEM_COLS = [['id','ID'],['name','Наименование'],['supplier','Поставщик'],['qty','Количество'],['place','Место хранения'],['status','Статус'],['comment','Комментарий'],['author','Поставил'],['createdAt','Дата постановки'],['closedBy','Снял'],['closedAt','Дата снятия'],['updatedAt','Изменён'],['code','Код товара'],['prodDate','Дата производства'],['shelf','Срок годности']];
const EVENT_COLS = [['eventId','ID события'],['at','Когда'],['user','Кто'],['action','Действие'],['note','Изменения / примечание']].concat(ITEM_COLS);
const USER_COLS = [['id','ID'],['login','Логин'],['name','Имя'],['role','Роль'],['salt','Соль'],['hash','Хэш пароля'],['mustChange','Сменить пароль']];
const SESSION_COLS = [['token','Хэш ключа'],['userId','ID сотрудника'],['expires','Действует до']];
const SHIFT_COLS = [['month','Месяц'],['userId','ID сотрудника'],['name','Имя'],['days','Смены по дням']];
const DATES = ['createdAt','closedAt','updatedAt','at'];
const FIELDS = ['code','name','supplier','prodDate','shelf','qty','place','status','comment'];
const SESSION_DAYS = 30;

function doPost(e) {
  let lock;
  try {
    const req = JSON.parse(e.postData.contents);
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    return json(handle(req));
  } catch (err) {
    return json(err.user ? { error: err.message, code: err.code } : { error: 'Ошибка таблицы: ' + err });
  } finally {
    if (lock) lock.releaseLock();
  }
}

function fail(message, code) {
  const e = new Error(message);
  e.user = true;
  e.code = code || '';
  throw e;
}

function handle(req) {
  const users = read('Сотрудники', USER_COLS);
  if (!users.rows.length) {
    // первый запуск: admin / admin, пароль придётся сменить сразу
    users.rows.push(Object.assign({ id: Utilities.getUuid(), login: 'admin', name: 'Администратор', role: 'Администратор', mustChange: 'да' }, secret('admin')));
    save(users, USER_COLS);
  }
  const sessions = read('Сессии', SESSION_COLS);
  sessions.rows = sessions.rows.filter(s => Number(s.expires) > Date.now());
  if (req.op === 'login') return login(req, users, sessions);

  const token = digest(String(req.token || ''));
  const session = sessions.rows.filter(s => s.token === token)[0];
  const me = session && users.rows.filter(u => u.id === session.userId)[0];
  if (!me) fail('Войдите заново', 'auth');
  const full = FULL.indexOf(me.role) >= 0;

  if (req.op === 'logout') {
    sessions.rows = sessions.rows.filter(s => s.token !== token);
    save(sessions, SESSION_COLS);
    return { ok: true };
  }
  if (req.op === 'account') return account(req, users, sessions, me, full, token);
  if (me.mustChange) fail('Сначала смените пароль', 'mustChange');
  if (req.op === 'sync') return sync(req, me, full);
  if (req.op === 'schedule') return schedule(req, users);

  if (!full) fail('Недостаточно прав', 'forbidden');
  if (req.op === 'scheduleSave') return scheduleSave(req, users);
  if (req.op === 'userSave') userSave(req.user || {}, users, sessions, me);
  else if (req.op === 'userDelete') {
    if (req.id === me.id) fail('Нельзя удалить свой аккаунт');
    users.rows = users.rows.filter(u => u.id !== req.id);
    sessions.rows = sessions.rows.filter(s => s.userId !== req.id);
    save(users, USER_COLS);
    save(sessions, SESSION_COLS);
  } else if (req.op !== 'users') fail('Неизвестный запрос');
  return { users: users.rows.map(publicUser) };
}

const publicUser = u => ({ id: u.id, login: u.login, name: u.name, role: u.role, mustChange: !!u.mustChange });

function login(req, users, sessions) {
  const name = String(req.login || '').trim().toLowerCase();
  const cache = CacheService.getScriptCache();
  const fails = Number(cache.get('fail:' + name) || 0);
  if (fails >= 5) fail('Слишком много попыток. Подождите 15 минут');
  const user = users.rows.filter(u => u.login.toLowerCase() === name)[0];
  if (!user || digestPassword(String(req.password || ''), user.salt) !== user.hash) {
    cache.put('fail:' + name, String(fails + 1), 900);
    fail('Неверный логин или пароль');
  }
  cache.remove('fail:' + name);
  const token = Utilities.getUuid() + Utilities.getUuid();
  sessions.rows.push({ token: digest(token), userId: user.id, expires: String(Date.now() + SESSION_DAYS * 86400000) });
  save(sessions, SESSION_COLS);
  return { token: token, me: publicUser(user) };
}

function checkLogin(value, users, id) {
  const login = String(value || '').trim();
  if (!/^[A-Za-zА-Яа-яЁё0-9._-]{3,32}$/.test(login)) fail('Логин: 3–32 символа без пробелов');
  if (users.rows.some(u => u.id !== id && u.login.toLowerCase() === login.toLowerCase())) fail('Такой логин уже занят');
  return login;
}

function checkPassword(value) {
  const p = String(value || '');
  if (p.length < 6) fail('Пароль: не меньше 6 символов');
  return p;
}

// Свои логин и пароль меняют только роли с полным доступом
function account(req, users, sessions, me, full, token) {
  if (!full) fail('Недостаточно прав', 'forbidden');
  if (digestPassword(String(req.oldPassword || ''), me.salt) !== me.hash) fail('Неверный текущий пароль');
  me.login = checkLogin(req.login, users, me.id);
  Object.assign(me, secret(checkPassword(req.password)), { mustChange: '' });
  save(users, USER_COLS);
  sessions.rows = sessions.rows.filter(s => s.userId !== me.id || s.token === token);
  save(sessions, SESSION_COLS);
  return { me: publicUser(me) };
}

function userSave(data, users, sessions, me) {
  let user = users.rows.filter(u => u.id === data.id)[0];
  if (data.id && !user) fail('Сотрудник уже удалён');
  const name = String(data.name || '').trim().slice(0, 60);
  if (!name) fail('Введите имя и фамилию');
  if (ROLES.indexOf(data.role) < 0) fail('Выберите роль');
  if (user && user.id === me.id && (data.password || data.role !== user.role)) fail('Свою роль здесь не меняют, а пароль — в «Логин и пароль»');
  const login = checkLogin(data.login, users, data.id);
  const password = !user || data.password ? checkPassword(data.password) : '';
  if (!user) {
    user = { id: Utilities.getUuid(), mustChange: '' };
    users.rows.push(user);
  } else if (password) {
    sessions.rows = sessions.rows.filter(s => s.userId !== user.id);
    save(sessions, SESSION_COLS);
    user.mustChange = '';
  }
  Object.assign(user, { name: name, login: login, role: data.role }, password ? secret(password) : {});
  save(users, USER_COLS);
}

// График: одна строка на сотрудника в месяц, по символу на день («.» — выходной)
function monthOf(req) {
  const month = String(req.month || '');
  if (!/^20\d{2}-(0[1-9]|1[0-2])$/.test(month)) fail('Неверный месяц');
  return month;
}

function schedule(req, users, table) {
  const month = monthOf(req);
  const days = {};
  (table || read('График', SHIFT_COLS)).rows.forEach(r => { if (r.month === month) days[r.userId] = r.days; });
  return { staff: users.rows.map(u => ({ id: u.id, name: u.name, role: u.role })), days: days, codes: 'ДОБП.' };
}

// Меняем только отмеченные дни, чтобы два редактора не затёрли друг друга
function scheduleSave(req, users) {
  const month = monthOf(req);
  const table = read('График', SHIFT_COLS);
  const changes = req.changes || {};
  users.rows.forEach(u => {
    if (!changes[u.id]) return;
    let row = table.rows.filter(r => r.month === month && r.userId === u.id)[0];
    if (!row) { row = { month: month, userId: u.id, days: '' }; table.rows.push(row); }
    const list = (row.days + '...............................').slice(0, 31).split('');
    Object.keys(changes[u.id]).forEach(d => {
      const code = String(changes[u.id][d]);
      if (d >= 1 && d <= 31 && ['Д', 'О', 'Б', 'П', '.'].indexOf(code) >= 0) list[d - 1] = code;
    });
    row.days = list.join('');
    row.name = u.name;
  });
  save(table, SHIFT_COLS);
  return schedule(req, users, table);
}

function sync(req, me, full) {
  const items = read('Товары', ITEM_COLS), events = read('История', EVENT_COLS);
  if (apply(items, events, req.events || [], me, full)) board(items.rows);
  return {
    me: publicUser(me),
    items: items.rows.map(r => pick(r, ITEM_COLS)),
    events: events.rows.slice(-1000).map(r => ({ id: r.eventId, at: r.at, user: r.user, action: r.action, note: r.note, item: pick(r, ITEM_COLS) }))
  };
}

// Кто сделал действие, определяет сервер по ключу входа, а не телефон
function apply(items, events, incoming, me, full) {
  const who = me.name + ' (' + me.role + ')';
  const byId = new Map(items.rows.map(r => [r.id, r]));
  const seen = new Set(events.rows.map(r => r.eventId));
  let changed = false;
  incoming.sort((a, b) => String(a.at).localeCompare(String(b.at))).forEach(ev => {
    if (!ev.id || !ev.item || !ev.item.id || seen.has(ev.id)) return;
    const imported = full && ev.imported;
    const at = isNaN(Date.parse(ev.at)) ? new Date().toISOString() : ev.at;
    let item = byId.get(ev.item.id), action = String(ev.action);
    if (!item) {
      if (!imported && action !== 'Поставлен в карантин') return;
      item = pick(ev.item, ITEM_COLS);
      FIELDS.forEach(f => (item[f] = String(item[f]).slice(0, 1000)));
      if (STATUSES.indexOf(item.status) < 0) item.status = STATUSES[0];
      if (!imported) Object.assign(item, { author: who, createdAt: at, updatedAt: at, closedAt: '', closedBy: '' });
      byId.set(item.id, item);
      write(items, ITEM_COLS, item);
    } else if (action === 'Снят с карантина' || action === 'Изменение') {
      if (item.closedAt) action = 'Не применено: уже снят';
      else {
        if (action === 'Изменение') {
          const changes = ev.changes || ev.item;
          FIELDS.forEach(f => {
            if (f in changes && (f !== 'status' || STATUSES.indexOf(changes[f]) >= 0)) item[f] = String(changes[f]).slice(0, 1000);
          });
        } else Object.assign(item, { closedAt: at, closedBy: who });
        item.updatedAt = at;
        write(items, ITEM_COLS, item);
      }
    } else if (!imported) return;
    write(events, EVENT_COLS, Object.assign(pick(item, ITEM_COLS), { eventId: ev.id, at: at, user: imported ? ev.user : who, action: action, note: String(ev.note || '').slice(0, 2000) }));
    seen.add(ev.id);
    changed = true;
  });
  return changed;
}

function digest(text) {
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8));
}
function digestPassword(password, salt) {
  let h = salt;
  for (let i = 0; i < 500; i++) h = digest(h + password);
  return h;
}
function secret(password) {
  const salt = Utilities.getUuid();
  return { salt: salt, hash: digestPassword(password, salt) };
}

function pick(r, cols) {
  const o = {};
  cols.forEach(c => (o[c[0]] = r[c[0]] || ''));
  return o;
}

function sheet(title, cols) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(title);
  if (!sh) sh = ss.insertSheet(title);
  if (sh.getLastRow() === 0) {
    sh.getRange(1, 1, 1, cols.length).setValues([cols.map(c => c[1])]).setFontWeight('bold').setBackground('#1f6fe0').setFontColor('#ffffff');
    sh.setFrozenRows(1);
  }
  return sh;
}

function read(title, cols) {
  const sh = sheet(title, cols);
  const rows = sh.getDataRange().getValues().slice(1).map((v, n) => {
    const r = { row: n + 2 };
    cols.forEach((c, i) => (r[c[0]] = v[i] instanceof Date ? v[i].toISOString() : String(v[i])));
    return r;
  }).filter(r => r[cols[0][0]]);
  return { sheet: sh, rows: rows };
}

// Апостроф не даёт тексту стать формулой или потерять нули в начале
function cell(key, value) {
  if (!value) return '';
  return DATES.indexOf(key) >= 0 ? new Date(value) : "'" + value;
}

function write(table, cols, r) {
  if (!r.row) { table.rows.push(r); r.row = table.rows.length + 1; }
  table.sheet.getRange(r.row, 1, 1, cols.length).setValues([cols.map(c => cell(c[0], r[c[0]]))]);
}

// Переписать лист целиком (сотрудники и сессии)
function save(table, cols) {
  const sh = table.sheet;
  if (sh.getLastRow() > 1) sh.getRange(2, 1, sh.getLastRow() - 1, cols.length).clearContent();
  if (table.rows.length) sh.getRange(2, 1, table.rows.length, cols.length).setValues(table.rows.map(r => cols.map(c => cell(c[0], r[c[0]]))));
}

// Лист «Карантин»: только то, что лежит сейчас
function board(rows) {
  save({ sheet: sheet('Карантин', ITEM_COLS), rows: rows.filter(r => !r.closedAt) }, ITEM_COLS);
}

function json(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
