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
const SUB_COLS = [['endpoint','Адрес устройства'],['userId','ID сотрудника'],['token','Хэш ключа входа'],['last','Показано событий'],['origin','Адрес приложения']];
const DATES = ['createdAt','closedAt','updatedAt','at'];
const FIELDS = ['code','name','supplier','prodDate','shelf','qty','place','status','comment'];
const SESSION_DAYS = 30;

function doPost(e) {
  let lock, req, result;
  try {
    req = JSON.parse(e.postData.contents);
    lock = LockService.getScriptLock();
    lock.waitLock(20000);
    result = handle(req);
  } catch (err) {
    return json(err.user ? { error: err.message, code: err.code } : { error: 'Ошибка таблицы: ' + err });
  } finally {
    if (lock) lock.releaseLock();
  }
  // рассылаем уже после снятия блокировки, чтобы не задерживать остальных
  if (req.notify) try { sendPushes(); } catch (err) { console.error('Уведомления: ' + err); }
  return json(result);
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
  if (req.op === 'pushLatest') return pushLatest(req, sessions);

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
  if (req.op === 'pushKey') return { key: vapid().pub };
  if (req.op === 'pushSubscribe') return pushSubscribe(req, me, token);
  if (req.op === 'pushUnsubscribe') return pushForget([String(req.endpoint)]);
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
  if (apply(items, events, req.events || [], me, full, req)) board(items.rows);
  return {
    me: publicUser(me),
    items: items.rows.map(r => pick(r, ITEM_COLS)),
    events: events.rows.slice(-1000).map(r => ({ id: r.eventId, at: r.at, user: r.user, action: r.action, note: r.note, item: pick(r, ITEM_COLS) }))
  };
}

// Кто сделал действие, определяет сервер по ключу входа, а не телефон
function apply(items, events, incoming, me, full, req) {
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
    if (!imported && NOTIFY[action]) req.notify = true;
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

/* ---------- push-уведомления (Web Push, ключи VAPID) ---------- */
const NOTIFY = { 'Поставлен в карантин': 'Добавлен в карантин', 'Снят с карантина': 'Снят с карантина' };
const PUSH_HOSTS = /^https:\/\/(web\.push\.apple\.com|fcm\.googleapis\.com|updates\.push\.services\.mozilla\.com|[a-z0-9-]+\.notify\.windows\.com)\//;

// Запустите один раз из редактора: Google спросит разрешение на внешние запросы
function allowPush() {
  UrlFetchApp.fetch('https://web.push.apple.com', { muteHttpExceptions: true });
  vapid();
  console.log('Готово: уведомления разрешены');
}

function eventRows() { return read('История', EVENT_COLS).rows; }

function pushSubscribe(req, me, token) {
  const endpoint = String(req.endpoint || '');
  if (!PUSH_HOSTS.test(endpoint) || endpoint.length > 1000) fail('Это устройство не поддерживается');
  const table = read('Подписки', SUB_COLS);
  let row = table.rows.filter(r => r.endpoint === endpoint)[0];
  if (!row) { row = { endpoint: endpoint, last: String(eventRows().length) }; table.rows.push(row); }
  Object.assign(row, { userId: me.id, token: token, origin: String(req.origin || '').slice(0, 200) });
  save(table, SUB_COLS);
  return { ok: true };
}

function pushForget(endpoints) {
  const table = read('Подписки', SUB_COLS);
  table.rows = table.rows.filter(r => endpoints.indexOf(r.endpoint) < 0);
  save(table, SUB_COLS);
  return { ok: true };
}

// Телефон получил сигнал и спрашивает, что показать. Адрес подписки знает только он сам
function pushLatest(req, sessions) {
  const table = read('Подписки', SUB_COLS);
  const row = table.rows.filter(r => r.endpoint === String(req.endpoint) && sessions.rows.some(s => s.token === r.token))[0];
  if (!row) return { messages: [] };
  const rows = eventRows();
  const news = list => list.filter(e => NOTIFY[e.action]);
  let found = news(rows.slice(Number(row.last) || 0));
  if (!found.length) found = news(rows).slice(-1);
  row.last = String(rows.length);
  save(table, SUB_COLS);
  return { messages: found.slice(-3).map(e => ({ id: e.eventId, title: NOTIFY[e.action], body: [e.name, e.qty, e.place].filter(String).join(' · ') + '\n' + e.user })) };
}

// Сигнал без текста: сам текст телефон забирает из таблицы (pushLatest)
function sendPushes() {
  const live = {};
  read('Сессии', SESSION_COLS).rows.forEach(s => { if (Number(s.expires) > Date.now()) live[s.token] = true; });
  const subs = read('Подписки', SUB_COLS).rows.filter(r => live[r.token] && PUSH_HOSTS.test(r.endpoint));
  if (!subs.length) return;
  const keys = vapid(), auth = {};
  const responses = UrlFetchApp.fetchAll(subs.map(r => {
    const aud = r.endpoint.match(/^https:\/\/[^\/]+/)[0];
    if (!auth[aud]) auth[aud] = 'vapid t=' + jwt(aud, r.origin, keys.d) + ', k=' + keys.pub;
    return { url: r.endpoint, method: 'post', headers: { Authorization: auth[aud], TTL: '86400', Urgency: 'high' }, muteHttpExceptions: true };
  }));
  const gone = [];
  responses.forEach((res, i) => {
    const code = res.getResponseCode();
    if (code === 404 || code === 410) gone.push(subs[i].endpoint);
    else if (code >= 300) console.error('Уведомление не принято: ' + code + ' ' + res.getContentText());
  });
  if (!gone.length) return;
  const lock = LockService.getScriptLock();
  lock.waitLock(20000);
  try { pushForget(gone); } finally { lock.releaseLock(); }
}

// Подпись ES256 (кривая P-256): в Apps Script такой функции нет, поэтому считаем сами
const big = h => BigInt('0x' + h);
const P = big('ffffffff00000001000000000000000000000000ffffffffffffffffffffffff');
const N = big('ffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551');
const GX = big('6b17d1f2e12c4247f8bce6e563a440f277037d812deb33a0f4a13945d898c296');
const GY = big('4fe342e2fe1a7f9b8ee7eb4a7c0f9e162bce33576b315ececbb6406837bf51f5');
const B0 = BigInt(0), B1 = BigInt(1), B2 = BigInt(2), B3 = BigInt(3), B4 = BigInt(4), B8 = BigInt(8);

const mod = (a, m) => { const r = a % m; return r < B0 ? r + m : r; };
function inverse(a, m) {
  let r = mod(a, m), nr = m, x = B1, nx = B0;
  while (nr !== B0) {
    const q = r / nr;
    [r, nr] = [nr, r - q * nr];
    [x, nx] = [nx, x - q * nx];
  }
  return mod(x, m);
}
// Точки в координатах Якоби; null — бесконечно удалённая
function twice(p) {
  if (!p) return null;
  const X = p[0], Y = p[1], Z = p[2];
  const d = mod(Z * Z, P), g = mod(Y * Y, P), b = mod(X * g, P);
  const a = mod(B3 * (X - d) * (X + d), P);
  const x = mod(a * a - B8 * b, P);
  return [x, mod(a * (B4 * b - x) - B8 * g * g, P), mod((Y + Z) * (Y + Z) - g - d, P)];
}
function plusG(p) {
  if (!p) return [GX, GY, B1];
  const X = p[0], Y = p[1], Z = p[2];
  const zz = mod(Z * Z, P), h = mod(GX * zz - X, P), r = mod(GY * zz * Z - Y, P);
  if (h === B0) return r === B0 ? twice(p) : null;
  const hh = mod(h * h, P), hhh = mod(h * hh, P), v = mod(X * hh, P);
  const x = mod(r * r - hhh - B2 * v, P);
  return [x, mod(r * (v - x) - Y * hhh, P), mod(Z * h, P)];
}
function timesG(k) {
  let p = null;
  const bits = k.toString(2);
  for (let i = 0; i < bits.length; i++) {
    p = twice(p);
    if (bits[i] === '1') p = plusG(p);
  }
  const zi = inverse(p[2], P), zz = mod(zi * zi, P);
  return [mod(p[0] * zz, P), mod(p[1] * zz * zi, P)];
}

const toBig = bytes => big(bytes.map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join(''));
const toBytes = n => n.toString(16).padStart(64, '0').match(/../g).map(h => (parseInt(h, 16) << 24) >> 24);
const b64 = data => Utilities.base64EncodeWebSafe(data).replace(/=+$/, '');
const sha256 = text => Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text, Utilities.Charset.UTF_8);

// Ключ приложения создаётся один раз и хранится в свойствах скрипта
function vapid() {
  const store = PropertiesService.getScriptProperties();
  let hex = store.getProperty('vapid');
  if (!hex) {
    hex = (mod(toBig(sha256(Utilities.getUuid() + Utilities.getUuid() + Utilities.getUuid())), N - B1) + B1).toString(16);
    store.setProperty('vapid', hex);
  }
  let pub = store.getProperty('vapidPub');
  const d = big(hex);
  if (!pub) {
    const q = timesG(d);
    pub = b64([4].concat(toBytes(q[0]), toBytes(q[1])));
    store.setProperty('vapidPub', pub);
  }
  return { d: d, pub: pub };
}

function jwt(aud, origin, d) {
  const part = o => b64(Utilities.newBlob(JSON.stringify(o)).getBytes());
  const sub = /^https:\/\//.test(origin) ? origin : 'https://github.com';
  const text = part({ typ: 'JWT', alg: 'ES256' }) + '.' + part({ aud: aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: sub });
  const hash = sha256(text), h = toBig(hash);
  // число k выводится из секрета и текста (HMAC), поэтому не повторяется для разных сообщений
  const k = mod(toBig(Utilities.computeHmacSha256Signature(hash, toBytes(d))), N - B1) + B1;
  const r = mod(timesG(k)[0], N);
  const s = mod(inverse(k, N) * (h + r * d), N);
  return text + '.' + b64(toBytes(r).concat(toBytes(s)));
}
