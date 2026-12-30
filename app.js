// 跳棋界面
(function () {
  'use strict';
  const T = window.Tiaoqi;
  const KEY = 'tiaoqi_v1';
  const LEVELS = { easy: '简单', normal: '普通', hard: '困难' };
  const $ = (s) => document.querySelector(s);

  const boardSvg = $('#board');
  const NS = 'http://www.w3.org/2000/svg';

  // ---------- 坐标 ----------
  const SIZE = 15.2;
  const pts = T.cells.map(c => ({
    x: Math.sqrt(3) * SIZE * (c.q + c.r / 2),
    y: 1.5 * SIZE * c.r
  }));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
  const PAD = SIZE * 1.9;
  const VB = { x: minX - PAD, y: minY - PAD, w: maxX - minX + PAD * 2, h: maxY - minY + PAD * 2 };
  boardSvg.setAttribute('viewBox', [VB.x, VB.y, VB.w, VB.h].join(' '));

  // ---------- 状态 ----------
  const state = {
    screen: 'home',
    level: 'easy',
    board: Array.from(T.initialBoard()),
    turn: 1,
    over: null, // null | 1 | 2
    history: [], // 每次孩子走棋前的局面
    keys: [],
    stats: { easy: { win: 0, loss: 0 }, normal: { win: 0, loss: 0 }, hard: { win: 0, loss: 0 } },
    recorded: false,
    hasGame: false
  };
  let selected = -1;
  let targets = []; // 当前可选落点 [{to, path, jump}]
  let chain = null; // {origin, cur, visited, path}
  let busy = false;
  let hint = null;
  let worker = null;

  function b8() { return Int8Array.from(state.board); }

  // ---------- 存档 ----------
  function save() {
    const data = {
      v: 1,
      screen: state.screen,
      level: state.level,
      board: state.board,
      turn: state.turn,
      over: state.over,
      history: state.history,
      stats: state.stats,
      recorded: state.recorded,
      hasGame: state.hasGame,
      chain: chain ? { origin: chain.origin, cur: chain.cur, visited: chain.visited, path: chain.path } : null
    };
    try { localStorage.setItem(KEY, JSON.stringify(data)); } catch (e) {}
  }

  function validBoard(b) {
    if (!Array.isArray(b) || b.length !== T.N) return false;
    let c1 = 0, c2 = 0;
    for (const v of b) { if (v === 1) c1++; else if (v === 2) c2++; else if (v !== 0) return false; }
    return c1 === 10 && c2 === 10;
  }
  function cleanStats(s) {
    const out = { easy: { win: 0, loss: 0 }, normal: { win: 0, loss: 0 }, hard: { win: 0, loss: 0 } };
    if (s && typeof s === 'object') for (const k of Object.keys(out)) {
      if (s[k]) { out[k].win = Number(s[k].win) || 0; out[k].loss = Number(s[k].loss) || 0; }
    }
    return out;
  }

  function load() {
    let raw = null;
    try { raw = localStorage.getItem(KEY); } catch (e) {}
    if (!raw) return;
    let d;
    try { d = JSON.parse(raw); } catch (e) { return; }
    if (!d || typeof d !== 'object') return;
    state.stats = cleanStats(d.stats);
    if (LEVELS[d.level]) state.level = d.level;
    if (validBoard(d.board)) {
      state.board = d.board.map(Number);
      state.turn = d.turn === 2 ? 2 : 1;
      state.over = d.over === 1 || d.over === 2 ? d.over : null;
      state.history = Array.isArray(d.history) ? d.history.filter(h => h && validBoard(h.board)).map(h => ({ board: h.board.map(Number), turn: h.turn === 2 ? 2 : 1 })) : [];
      state.recorded = !!d.recorded;
      state.hasGame = d.hasGame !== false;
      state.screen = d.screen === 'game' ? 'game' : 'home';
      if (d.chain && Number.isInteger(d.chain.cur) && state.board[d.chain.cur] === 1 && state.turn === 1 && !state.over) {
        chain = { origin: d.chain.origin, cur: d.chain.cur, visited: d.chain.visited || [d.chain.cur], path: d.chain.path || [d.chain.cur] };
      }
    }
  }

  // ---------- 画棋盘 ----------
  const holeEls = [];
  const pieceLayer = document.createElementNS(NS, 'g');
  const markLayer = document.createElementNS(NS, 'g');
  let pieceEls = {}; // index -> element

  function el(name, attrs) {
    const e = document.createElementNS(NS, name);
    for (const k in attrs) e.setAttribute(k, attrs[k]);
    return e;
  }

  function buildBoard() {
    // 底板按每个格子画一个六边形，拼出六角星的外形
    const plate = el('g');
    const hexPts = (x, y, rad) => {
      const a = [];
      for (let k = 0; k < 6; k++) { const ang = Math.PI / 180 * (60 * k - 30); a.push((x + rad * Math.cos(ang)) + ',' + (y + rad * Math.sin(ang))); }
      return a.join(' ');
    };
    pts.forEach(p => plate.appendChild(el('polygon', { points: hexPts(p.x, p.y, SIZE * 1.02), fill: '#6D4BE8', stroke: '#6D4BE8', 'stroke-width': SIZE * 0.75, 'stroke-linejoin': 'round' })));
    pts.forEach(p => plate.appendChild(el('polygon', { points: hexPts(p.x, p.y, SIZE * 1.0), fill: '#8E6BFF', stroke: '#8E6BFF', 'stroke-width': SIZE * 0.35, 'stroke-linejoin': 'round' })));
    boardSvg.appendChild(plate);
    // 两个大本营底色
    const camp = (ids, color) => {
      const g = el('g');
      ids.forEach(i => g.appendChild(el('circle', { cx: pts[i].x, cy: pts[i].y, r: SIZE * 0.98, fill: color, opacity: 0.55 })));
      boardSvg.appendChild(g);
    };
    camp(T.TOP, '#BFE0FF');
    camp(T.BOTTOM, '#FFD9B8');
    const holes = el('g');
    T.cells.forEach((c, i) => {
      const h = el('circle', { cx: pts[i].x, cy: pts[i].y, r: SIZE * 0.62, fill: '#FFF6DE', stroke: '#E2C27E', 'stroke-width': 1.2, class: 'hole', 'data-i': i });
      holes.appendChild(h);
      holeEls[i] = h;
    });
    boardSvg.appendChild(holes);
    boardSvg.appendChild(markLayer);
    boardSvg.appendChild(pieceLayer);
  }

  function pieceColor(p) { return p === 1 ? '#FF8A3D' : '#2F80FF'; }
  function pieceEdge(p) { return p === 1 ? '#D9601A' : '#1B57C4'; }

  function makePiece(i, p) {
    const g = el('g', { class: 'piece piece-' + (p === 1 ? 'child' : 'ai'), 'data-i': i, 'data-p': p });
    g.appendChild(el('circle', { cx: 0, cy: SIZE * 0.12, r: SIZE * 0.8, fill: pieceEdge(p) }));
    g.appendChild(el('circle', { cx: 0, cy: 0, r: SIZE * 0.8, fill: pieceColor(p) }));
    g.appendChild(el('circle', { cx: -SIZE * 0.25, cy: -SIZE * 0.28, r: SIZE * 0.22, fill: '#FFFFFF', opacity: 0.55 }));
    g.setAttribute('transform', 'translate(' + pts[i].x + ' ' + pts[i].y + ')');
    return g;
  }

  function renderPieces() {
    pieceLayer.textContent = '';
    pieceEls = {};
    state.board.forEach((v, i) => {
      if (!v) return;
      const g = makePiece(i, v);
      pieceLayer.appendChild(g);
      pieceEls[i] = g;
    });
    if (selected >= 0 && pieceEls[selected]) pieceEls[selected].classList.add('selected');
    if (chain && pieceEls[chain.cur]) pieceEls[chain.cur].classList.add('selected');
  }

  function renderMarks() {
    markLayer.textContent = '';
    targets.forEach(t => {
      markLayer.appendChild(el('circle', { cx: pts[t.to].x, cy: pts[t.to].y, r: SIZE * 0.5, fill: '#3DDC97', stroke: '#159E6C', 'stroke-width': 2, class: 'target', 'data-i': t.to }));
    });
    if (selected >= 0) {
      markLayer.appendChild(el('circle', { cx: pts[selected].x, cy: pts[selected].y, r: SIZE * 1.02, fill: 'none', stroke: '#FFE14D', 'stroke-width': 3.5, class: 'sel-ring' }));
    }
    if (chain) {
      markLayer.appendChild(el('circle', { cx: pts[chain.cur].x, cy: pts[chain.cur].y, r: SIZE * 1.02, fill: 'none', stroke: '#FFE14D', 'stroke-width': 3.5, class: 'sel-ring' }));
    }
    if (hint) {
      const a = pts[hint.from], b = pts[hint.to];
      markLayer.appendChild(el('circle', { cx: a.x, cy: a.y, r: SIZE * 1.05, fill: 'none', stroke: '#FF4FA3', 'stroke-width': 4, 'stroke-dasharray': '5 4', class: 'hint-from' }));
      markLayer.appendChild(el('circle', { cx: b.x, cy: b.y, r: SIZE * 0.62, fill: 'none', stroke: '#FF4FA3', 'stroke-width': 4, class: 'hint-to', 'data-i': hint.to }));
    }
  }

  function render() {
    renderPieces();
    renderMarks();
    renderText();
  }

  function renderText() {
    document.body.classList.toggle('playing', state.screen === 'game');
    document.body.classList.toggle('home', state.screen === 'home');
    $('#levelPill').textContent = LEVELS[state.level];
    const dot = $('#turnDot');
    dot.className = 'turn-dot' + (state.over ? ' win' : state.turn === 2 ? ' ai' : '');
    let msg;
    if (state.screen === 'home') msg = '选一个难度开始玩';
    else if (state.over === 1) msg = '你赢了！';
    else if (state.over === 2) msg = '电脑赢了，再来一局吧';
    else if (chain) msg = '可以接着跳，也可以点“走完”';
    else if (busy || state.turn === 2) msg = '电脑在想…';
    else if (selected >= 0) msg = targets.length ? '点一个亮起来的格子' : '这颗棋子走不了，换一颗';
    else msg = '轮到你了，点一颗橙色棋子';
    $('#statusText').textContent = msg;

    const canAct = state.screen === 'game' && !busy && !state.over && state.turn === 1;
    $('#btnUndo').disabled = !(state.screen === 'game' && !busy && (state.history.length > 0 || chain));
    $('#btnHint').disabled = !canAct || !!chain;
    $('#btnDone').hidden = !chain;
    $('#btnRestart').disabled = busy;
    document.querySelectorAll('.level').forEach(b => b.classList.toggle('current', b.dataset.level === state.level));
    const cont = $('#btnContinue');
    cont.classList.toggle('hidden', !(state.hasGame && !state.over));
    const st = $('#stats');
    st.innerHTML = ['easy', 'normal', 'hard'].map(k => '<div class="stat-row"><b>' + LEVELS[k] + '</b><span>赢 ' + state.stats[k].win + ' 局　输 ' + state.stats[k].loss + ' 局</span></div>').join('');

    const cel = $('#celebrate');
    if (state.screen === 'game' && state.over) {
      cel.classList.remove('hidden');
      const win = state.over === 1;
      $('#celebrateEmoji').textContent = win ? '🎉' : '💪';
      $('#celebrateTitle').textContent = win ? '你赢了！' : '电脑赢了';
      $('#celebrateSub').textContent = win ? '真棒，全部跳到对面啦' : '没关系，再试一次！';
    } else cel.classList.add('hidden');
  }

  // ---------- 动画 ----------
  function animate(piece, path, done) {
    if (!piece || path.length < 2) { done(); return; }
    const seg = 170;
    let k = 0;
    const step = () => {
      if (k >= path.length - 1) { done(); return; }
      const a = pts[path[k]], b = pts[path[k + 1]];
      const t0 = performance.now();
      const hop = path.length > 2 ? SIZE * 0.9 : 0;
      const frame = (now) => {
        let t = Math.min(1, (now - t0) / seg);
        const e = t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2;
        const x = a.x + (b.x - a.x) * e;
        const y = a.y + (b.y - a.y) * e - Math.sin(Math.PI * t) * hop;
        piece.setAttribute('transform', 'translate(' + x + ' ' + y + ')');
        if (t < 1) requestAnimationFrame(frame);
        else { k++; step(); }
      };
      requestAnimationFrame(frame);
    };
    step();
  }

  // ---------- 规则辅助 ----------
  function childTargets(from) {
    return T.movesFrom(b8(), from).map(m => ({ to: m.to, path: m.path, jump: m.jump }));
  }

  function clearSelection() { selected = -1; targets = []; hint = null; }

  function selectPiece(i) {
    selected = i;
    targets = childTargets(i);
    hint = null;
    render();
  }

  function finishChildTurn() {
    chain = null;
    clearSelection();
    if (T.hasWon(b8(), 1)) { endGame(1); return; }
    state.turn = 2;
    busy = true;
    save();
    render();
    computerMove();
  }

  function endGame(winner) {
    state.over = winner;
    busy = false;
    chain = null;
    clearSelection();
    if (!state.recorded) {
      if (winner === 1) state.stats[state.level].win++;
      else state.stats[state.level].loss++;
      state.recorded = true;
    }
    save();
    render();
    if (winner === 1) burst();
  }

  function burst() {
    const box = $('#confetti');
    box.innerHTML = '';
    const colors = ['#FF5FA2', '#FFC93C', '#2EC4A6', '#2F80FF', '#FF8A3D', '#7B5CFF'];
    for (let i = 0; i < 36; i++) {
      const s = document.createElement('i');
      s.style.left = (Math.random() * 100) + '%';
      s.style.background = colors[i % colors.length];
      s.style.animationDelay = (Math.random() * 0.6) + 's';
      box.appendChild(s);
    }
  }

  function moveChild(t) {
    const from = chain ? chain.cur : selected;
    const piece = pieceEls[from];
    busy = true;
    targets = [];
    hint = null;
    renderMarks();
    const path = t.path;
    animate(piece, path, () => {
      state.board[t.to] = 1;
      state.board[from] = 0;
      if (t.jump) {
        if (!chain) chain = { origin: selected, cur: from, visited: [selected], path: [selected] };
        chain.cur = t.to;
        chain.visited.push(t.to);
        chain.path = chain.path.concat(path.slice(1));
        const more = T.jumpsFrom(b8(), chain.origin, chain.cur, chain.visited);
        busy = false;
        if (more.length) {
          selected = -1;
          targets = more.map(to => ({ to, path: [chain.cur, to], jump: true }));
          save();
          render();
          return;
        }
        finishChildTurn();
        return;
      }
      busy = false;
      finishChildTurn();
    });
  }

  // ---------- 电脑 ----------
  function getWorker() {
    if (worker !== null) return worker;
    try { worker = new Worker('worker.js'); } catch (e) { worker = false; }
    return worker;
  }

  function askComputer(cb) {
    const payload = { board: state.board, player: 2, level: state.level, history: state.keys.slice(-12) };
    const w = getWorker();
    if (w) {
      const onMsg = (e) => { w.removeEventListener('message', onMsg); cb(e.data && e.data.move); };
      w.addEventListener('message', onMsg);
      w.addEventListener('error', () => { worker = false; setTimeout(() => cb(localMove(payload)), 30); }, { once: true });
      w.postMessage(payload);
    } else {
      setTimeout(() => cb(localMove(payload)), 30);
    }
  }
  function localMove(p) {
    return T.chooseMove(Int8Array.from(p.board), p.player, p.level, Math.random, { history: p.history, timeLimit: 450 });
  }

  function computerMove() {
    if (state.over || state.turn !== 2) { busy = false; render(); return; }
    busy = true;
    render();
    const snapshot = state.board.join('');
    askComputer((m) => {
      if (state.board.join('') !== snapshot || state.turn !== 2) return; // 期间悔棋或重开
      if (!m) { // 没棋可走就让孩子走
        state.turn = 1; busy = false; save(); render(); return;
      }
      const piece = pieceEls[m.from];
      animate(piece, m.path, () => {
        state.board[m.to] = 2;
        state.board[m.from] = 0;
        state.keys.push(T.boardKey(b8(), 1));
        if (T.hasWon(b8(), 2)) { endGame(2); return; }
        state.turn = 1;
        busy = false;
        // 孩子如果无棋可走，跳过
        if (!T.allMoves(b8(), 1).length) { state.turn = 2; save(); render(); computerMove(); return; }
        save();
        render();
      });
    });
  }

  // ---------- 点击 ----------
  function nearestCell(evt) {
    const rect = boardSvg.getBoundingClientRect();
    const x = VB.x + (evt.clientX - rect.left) / rect.width * VB.w;
    const y = VB.y + (evt.clientY - rect.top) / rect.height * VB.h;
    let best = -1, bd = Infinity;
    pts.forEach((p, i) => { const d = (p.x - x) ** 2 + (p.y - y) ** 2; if (d < bd) { bd = d; best = i; } });
    const pxPerUnit = rect.width / VB.w;
    if (Math.sqrt(bd) * pxPerUnit > SIZE * 1.35 * pxPerUnit) return -1;
    return best;
  }

  boardSvg.addEventListener('click', (evt) => {
    if (state.screen !== 'game' || busy || state.over) return;
    if (state.turn !== 1) return;
    const i = nearestCell(evt);
    if (i < 0) return;
    if (chain) {
      if (i === chain.cur) { finishChildTurn(); return; }
      const t = targets.find(x => x.to === i);
      if (t) moveChild(t);
      return;
    }
    const t = targets.find(x => x.to === i);
    if (t && selected >= 0) { moveChild(t); return; }
    if (state.board[i] === 1) {
      if (selected === i) { clearSelection(); render(); return; }
      selectPiece(i);
      return;
    }
    clearSelection();
    render();
  });

  // ---------- 按钮 ----------
  function newGame(level) {
    state.level = level;
    state.board = Array.from(T.initialBoard());
    state.turn = 1;
    state.over = null;
    state.history = [];
    state.keys = [];
    state.recorded = false;
    state.hasGame = true;
    state.screen = 'game';
    chain = null;
    busy = false;
    clearSelection();
    save();
    render();
  }

  document.querySelectorAll('.level').forEach(btn => {
    btn.addEventListener('click', () => newGame(btn.dataset.level));
  });
  $('#btnContinue').addEventListener('click', () => {
    state.screen = 'game';
    save();
    render();
    if (state.turn === 2 && !state.over) computerMove();
  });

  // 在孩子走之前记录局面，用于悔棋
  const origMoveChild = moveChild;
  moveChild = function (t) {
    if (!chain) state.history.push({ board: state.board.slice(), turn: 1 });
    origMoveChild(t);
  };

  $('#btnDone').addEventListener('click', () => {
    if (chain && !busy) finishChildTurn();
  });

  $('#btnUndo').addEventListener('click', () => {
    if (busy) return;
    if (chain) {
      // 连跳途中悔棋：回到这一步开始前
      const prev = state.history.pop();
      if (prev) state.board = prev.board.slice();
      chain = null;
      clearSelection();
      save(); render();
      return;
    }
    if (!state.history.length) return;
    if (state.over && state.recorded) {
      if (state.over === 1) state.stats[state.level].win = Math.max(0, state.stats[state.level].win - 1);
      else state.stats[state.level].loss = Math.max(0, state.stats[state.level].loss - 1);
      state.recorded = false;
    }
    const prev = state.history.pop();
    state.board = prev.board.slice();
    state.turn = 1;
    state.over = null;
    clearSelection();
    save();
    render();
  });

  $('#btnHint').addEventListener('click', () => {
    if (busy || state.over || state.turn !== 1 || chain) return;
    const m = T.hintMove(b8(), 1, { timeLimit: 250, maxDepth: 4 });
    if (!m) return;
    selected = m.from;
    targets = childTargets(m.from);
    hint = { from: m.from, to: m.to };
    render();
  });

  function askRestart() {
    $('#dialog').classList.remove('hidden');
  }
  $('#btnRestart').addEventListener('click', () => {
    if (state.screen !== 'game') return;
    askRestart();
  });
  $('#dialogNo').addEventListener('click', () => $('#dialog').classList.add('hidden'));
  $('#dialogYes').addEventListener('click', () => {
    $('#dialog').classList.add('hidden');
    newGame(state.level);
  });
  $('#btnAgain').addEventListener('click', () => newGame(state.level));
  $('#btnHome').addEventListener('click', () => {
    state.screen = 'home';
    save();
    render();
  });

  // ---------- 启动 ----------
  buildBoard();
  load();
  render();
  if (state.screen === 'game' && chain) {
    const more = T.jumpsFrom(b8(), chain.origin, chain.cur, chain.visited);
    targets = more.map(to => ({ to, path: [chain.cur, to], jump: true }));
    if (!more.length) { chain = null; }
    render();
  }
  if (state.screen === 'game' && state.turn === 2 && !state.over) computerMove();

  if ('serviceWorker' in navigator) {
    window.addEventListener('load', () => { navigator.serviceWorker.register('sw.js').catch(() => {}); });
  }

  // 给检查用的只读状态
  window.__tiaoqi = {
    state, get chain() { return chain; }, get selected() { return selected; }, get targets() { return targets; },
    cellPoint(i) {
      const rect = boardSvg.getBoundingClientRect();
      return { x: rect.left + (pts[i].x - VB.x) / VB.w * rect.width, y: rect.top + (pts[i].y - VB.y) / VB.h * rect.height };
    }
  };
})();
