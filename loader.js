/* Экран загрузки «РЦ4» — Обонато, карантин товаров.
   Подключение: тег script с src="loader.js" сразу после открывающего body.
   Когда данные загружены, вызовите:  OboLoader.done();            */
(function () {
  // ===== Настройки =====
  var SUBTITLE = 'Обонато · РЦ4 · карантин товаров';
  var SPEED = 1.8;        // скорость анимации
  var AUTO_HIDE = true;   // true — исчезает сам после анимации; false — ждёт OboLoader.done()
  var MAX_WAIT = 13000;   // страховка: спрятать через 15 с, даже если done() не вызван

  var INK = '#1f3a5f';
  var css =
  '#obo{position:fixed;inset:0;z-index:99999;display:flex;flex-direction:column;align-items:center;justify-content:center;overflow:hidden;' +
    'background:linear-gradient(160deg,rgba(203,214,228,.94),rgba(150,168,192,.94) 55%,rgba(112,132,162,.96));' +
    '-webkit-backdrop-filter:blur(18px);backdrop-filter:blur(18px);transition:opacity .5s;font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}' +
  '#obo.hide{opacity:0;pointer-events:none}' +
  '#obo .bg{position:absolute;inset:-40px;filter:blur(22px);-webkit-filter:blur(22px);opacity:.55}' +
  '#obo .bg i{position:absolute;border-radius:12px}' +
  '#obo .scene{position:relative;width:min(100%,560px);height:auto;max-height:70%}' +
  '#obo .txt{position:relative;color:' + INK + ';font-size:15px;font-weight:600;letter-spacing:.04em;margin-top:8px;text-align:center}' +
  '#obo .bar{position:relative;width:180px;height:6px;border-radius:6px;margin-top:14px;background:rgba(255,255,255,.45);overflow:hidden}' +
  '#obo .bar b{display:block;height:100%;width:100%;background:' + INK + ';transform-origin:0 50%;transform:scaleX(0)}' +
  '#obo.wait .bar b{animation:obop 1.1s ease-in-out infinite alternate}@keyframes obop{to{opacity:.35}}';

  // ===== Объёмные контурные буквы =====
  var DX = 11, DY = -9; // глубина 3D
  // координаты: x от -34 до 34, y от -104 (верх) до -12 (низ, стоит на поддоне)
  var LETTERS = {
    'Р': [[[-30,-104],[10,-104],[26,-96],[32,-82],[32,-70],[26,-56],[10,-48],[-8,-48],[-8,-12],[-30,-12]],
          [[-8,-86],[-8,-66],[6,-66],[11,-70],[11,-82],[6,-86]]],
    'Ц': [[[-34,-104],[-13,-104],[-13,-31],[7,-31],[7,-104],[28,-104],[28,-31],[36,-31],[36,-12],[24,-12],[24,-14],[24,-12],[-34,-12]]],
    '4': [[[3,-104],[26,-104],[26,-52],[35,-52],[35,-34],[26,-34],[26,-12],[5,-12],[5,-34],[-34,-34],[-34,-50]],
          [[5,-75],[-12,-52],[5,-52]]]
  };
  // убрать дубли точек у «Ц»
  LETTERS['Ц'][0] = [[-34,-104],[-13,-104],[-13,-31],[7,-31],[7,-104],[28,-104],[28,-31],[36,-31],[36,-12],[-34,-12]];

  function pts(a) { return a.map(function (p) { return p[0] + ',' + p[1]; }).join(' '); }
  function area(p) { for (var s = 0, i = 0; i < p.length; i++) { var q = p[(i + 1) % p.length]; s += p[i][0] * q[1] - q[0] * p[i][1]; } return s; }

  function extrude(rings, front, top, side) {
    var faces = [];
    rings.forEach(function (r, n) {
      var sign = (area(r) > 0 ? 1 : -1) * (n ? -1 : 1);
      r.forEach(function (a, i) {
        var b = r[(i + 1) % r.length];
        var nx = sign * (b[1] - a[1]), ny = -sign * (b[0] - a[0]); // наружная нормаль
        if (nx * DX + ny * DY <= 0) return;                       // грань не видна
        faces.push({
          k: (a[0] + b[0]) * DX + (a[1] + b[1]) * DY,
          s: '<polygon points="' + pts([a, b, [b[0] + DX, b[1] + DY], [a[0] + DX, a[1] + DY]]) +
             '" fill="' + (Math.abs(ny) > Math.abs(nx) ? top : side) + '"/>'
        });
      });
    });
    faces.sort(function (a, b) { return a.k - b.k; });
    var d = rings.map(function (r) { return 'M' + r.map(function (p) { return p.join(' '); }).join('L') + 'Z'; }).join('');
    return faces.map(function (f) { return f.s; }).join('') + '<path d="' + d + '" fill="' + front + '" fill-rule="evenodd"/>';
  }
  function box(x1, y1, x2, y2, front, top, side) {
    return extrude([[[x1, y1], [x2, y1], [x2, y2], [x1, y2]]], front, top || front, side || front);
  }
  function load(ch) { // поддон + буква
    return box(-38, -5, 38, 0, '#b9c8dc', '#d5dfec', '#93a8c4') +
      box(-36, -9, -27, -5, '#93a8c4') + box(-5, -9, 5, -5, '#93a8c4') + box(27, -9, 36, -5, '#93a8c4') +
      box(-38, -12, 38, -9, '#b9c8dc', '#d5dfec', '#93a8c4') +
      '<g stroke-width="2.6">' + extrude(LETTERS[ch], '#f4f8fd', '#cfdcee', '#8ea6c6') + '</g>';
  }

  // ===== Стеллаж =====
  var SHELF = 165, FLOOR = 285;
  function rack() {
    var s = '<g opacity=".95">';
    [80, 372].forEach(function (x) { s += box(x, 40, x + 7, FLOOR, '#a9bcd5', '#dbe5f2', '#7f98ba'); });
    [48, SHELF].forEach(function (y) { s += box(80, y, 379, y + 9, '#c3d2e6', '#e4ecf6', '#8ea6c6'); });
    return s + '</g>';
  }

  // ===== Погрузчик (x — положение мачты, fy — высота вил) =====
  function wheel(x, a) {
    return '<g transform="translate(' + x + ',270)"><circle r="15" fill="#5b7194"/><circle r="6" fill="#e4ecf6"/>' +
      '<path d="M-6 0H6M0-6V6" transform="rotate(' + a + ')"/></g>';
  }
  function truck(x, fy) {
    var a = (x * 4) % 360;
    return '<g transform="translate(' + x + ',0)">' +
      '<path d="M-74 227V180H-22L-12 227" fill="none" stroke-width="3"/>' +
      '<circle cx="-49" cy="199" r="7" fill="#f4f8fd"/><path d="M-57 227Q-56 209 -45 209L-30 216" fill="none"/>' +
      box(-92, 227, -10, 268, '#f4f8fd', '#dbe5f2', '#a9bcd5') +
      '<path d="M-84 237H-62M-84 245H-62"/>' +
      box(-7, 108, -1, 278, '#a9bcd5', '#dbe5f2', '#7f98ba') +
      box(-1, fy - 38, 3, fy + 4, '#7f98ba') +
      box(-1, fy, 82, fy + 4, '#7f98ba', '#dbe5f2') +
      wheel(-70, a) + wheel(-20, a) + '</g>';
  }

  // ===== Сценарий: сначала дальняя ячейка (4), затем Ц и Р =====
  var JOBS = [['4', 325], ['Ц', 230], ['Р', 135]];
  var T = 2.3, LOW = 270, TOTAL = T * JOBS.length;
  var TIMES = [0, .55, .9, 1.2, 1.35, 1.7, 1.9, T];
  function track(t, v) {
    for (var i = 1; i < TIMES.length; i++) if (t <= TIMES[i]) {
      var k = (t - TIMES[i - 1]) / (TIMES[i] - TIMES[i - 1]);
      k = k * k * (3 - 2 * k);
      return v[i - 1] + (v[i] - v[i - 1]) * k;
    }
    return v[v.length - 1];
  }

  var root, svgDyn, bar, loads, ready = AUTO_HIDE, clock = 0, last = null, closed = false;

  function frame(t) {
    var html = '', job = Math.floor(t / T), lt = t - job * T;
    JOBS.forEach(function (j, i) {
      if (i < job || (i === job && lt >= 1.35))
        html += '<g transform="translate(' + j[1] + ',' + SHELF + ')">' + loads[i] + '</g>';
    });
    if (job < JOBS.length) {
      var cx = JOBS[job][1], at = cx - 44, back = at - 86, out = -100;
      var x = track(lt, [out, back, back, at, at, back, back, out]);
      var y = track(lt, [LOW, LOW, 152, 152, SHELF, SHELF, LOW, LOW]);
      if (lt < 1.35) html += '<g transform="translate(' + (x + 44) + ',' + y + ')">' + loads[job] + '</g>';
      html += truck(x, y);
    }
    svgDyn.innerHTML = html;
    bar.style.transform = 'scaleX(' + Math.min(t / TOTAL, 1) + ')';
  }

  function close() {
    if (closed || !root) return;
    closed = true;
    root.classList.add('hide');
    setTimeout(function () { root.remove(); }, 600);
  }

  function tick(now) {
    if (closed) return;
    if (last !== null) clock += Math.min(now - last, 50) / 1000 * SPEED * (ready && !AUTO_HIDE ? 1.8 : 1);
    last = now;
    frame(Math.min(clock, TOTAL));
    if (clock < TOTAL) return requestAnimationFrame(tick);
    finish();
  }
  var finished = false;
  function finish() {
    finished = true;
    if (ready) setTimeout(close, 700); else root.classList.add('wait');
  }

  function start() {
    var style = document.createElement('style');
    style.textContent = css;
    document.head.appendChild(style);

    var blobs = [[4,8,26,16,'#6f89ad'],[68,5,30,22,'#f0f5fb'],[8,68,34,18,'#e3ebf6'],[62,62,28,26,'#4f6a91'],
                 [36,30,18,30,'#aabdd8'],[82,40,20,14,'#dfe8f4'],[-4,40,18,14,'#5d779e']]
      .map(function (b) { return '<i style="left:' + b[0] + '%;top:' + b[1] + '%;width:' + b[2] + '%;height:' + b[3] + '%;background:' + b[4] + '"></i>'; }).join('');

    root = document.createElement('div');
    root.id = 'obo';
    root.setAttribute('role', 'status');
    root.innerHTML = '<div class="bg">' + blobs + '</div>' +
      '<svg class="scene" viewBox="0 20 400 285" stroke="' + INK + '" stroke-width="1.8" stroke-linejoin="round" stroke-linecap="round" aria-label="РЦ4">' +
      '<path d="M0 ' + FLOOR + 'H400" opacity=".5"/>' + rack() + '<g class="dyn"></g></svg>' +
      '<div class="txt">' + SUBTITLE + '</div><div class="bar"><b></b></div>';
    document.body.appendChild(root);

    svgDyn = root.querySelector('.dyn');
    bar = root.querySelector('.bar b');
    loads = JOBS.map(function (j) { return load(j[0]); });
    setTimeout(close, MAX_WAIT);

    if (window.matchMedia && matchMedia('(prefers-reduced-motion: reduce)').matches) {
      clock = TOTAL; frame(TOTAL); finish();
    } else requestAnimationFrame(tick);
  }

  window.OboLoader = {
    done: function () { ready = true; if (finished) setTimeout(close, 300); }
  };

  if (document.body) start(); else document.addEventListener('DOMContentLoaded', start);
})();
