// 跳棋规则引擎和电脑：纯逻辑，浏览器、Worker、Node 都能用
(function (root) {
  'use strict';
  const DIRS = [[1, 0], [1, -1], [0, -1], [-1, 0], [-1, 1], [0, 1]];
  const cells = [];
  for (let q = -12; q <= 12; q++) for (let r = -12; r <= 12; r++) {
    const s = -q - r;
    const inHex = Math.max(Math.abs(q), Math.abs(r), Math.abs(s)) <= 4;
    const out = (a, b, c) => a <= -5 && a >= -8 && b >= 1 && c >= 1 && b <= 4 && c <= 4;
    const pts = out(r, q, s) || out(-r, -q, -s) || out(q, r, s) || out(-q, -r, -s) || out(s, q, r) || out(-s, -q, -r);
    if (inHex || pts) cells.push({ q, r });
  }
  cells.sort((a, b) => a.r - b.r || a.q - b.q);
  const N = cells.length;
  const index = new Map(cells.map((c, i) => [c.q + ',' + c.r, i]));
  const NB = cells.map(c => DIRS.map(([dq, dr]) => { const k = index.get((c.q + dq) + ',' + (c.r + dr)); return k === undefined ? -1 : k; }));
  const JP = cells.map(c => DIRS.map(([dq, dr]) => { const k = index.get((c.q + 2 * dq) + ',' + (c.r + 2 * dr)); return k === undefined ? -1 : k; }));

  const TOP = [], BOTTOM = [];
  cells.forEach((c, i) => { if (c.r <= -5) TOP.push(i); if (c.r >= 5) BOTTOM.push(i); });
  // 孩子（1）在下方，目标是上方三角；电脑（2）相反
  const TARGET = { 1: TOP, 2: BOTTOM };
  const HOME = { 1: BOTTOM, 2: TOP };
  const inTarget = { 1: new Uint8Array(N), 2: new Uint8Array(N) };
  const inHome = { 1: new Uint8Array(N), 2: new Uint8Array(N) };
  TOP.forEach(i => { inTarget[1][i] = 1; inHome[2][i] = 1; });
  BOTTOM.forEach(i => { inTarget[2][i] = 1; inHome[1][i] = 1; });

  function hexDist(a, b) {
    const dq = cells[a].q - cells[b].q, dr = cells[a].r - cells[b].r;
    return (Math.abs(dq) + Math.abs(dr) + Math.abs(dq + dr)) / 2;
  }
  // 到目标营地的距离：营地里为 0
  const DIST = { 1: new Int16Array(N), 2: new Int16Array(N) };
  for (const p of [1, 2]) for (let i = 0; i < N; i++) {
    let m = 99;
    for (const t of TARGET[p]) m = Math.min(m, hexDist(i, t));
    DIST[p][i] = m;
  }
  // 前进程度：沿上下方向，越大越接近目标
  const ADV = { 1: new Int16Array(N), 2: new Int16Array(N) };
  for (let i = 0; i < N; i++) { ADV[1][i] = -cells[i].r; ADV[2][i] = cells[i].r; }

  function initialBoard() {
    const b = new Int8Array(N);
    BOTTOM.forEach(i => b[i] = 1);
    TOP.forEach(i => b[i] = 2);
    return b;
  }

  // 某个棋子一步能到的所有走法（含连跳的中间落点）
  function movesFrom(b, from) {
    const res = [];
    if (!b[from]) return res;
    for (let d = 0; d < 6; d++) {
      const n = NB[from][d];
      if (n >= 0 && !b[n]) res.push({ from, to: n, path: [from, n], jump: false });
    }
    const seen = new Set([from]);
    const stack = [[from, [from]]];
    while (stack.length) {
      const [cur, path] = stack.pop();
      for (let d = 0; d < 6; d++) {
        const mid = NB[cur][d], land = JP[cur][d];
        if (mid < 0 || land < 0) continue;
        const midOcc = mid === from ? false : !!b[mid];
        const landEmpty = land === from ? true : !b[land];
        if (midOcc && landEmpty && !seen.has(land)) {
          seen.add(land);
          const np = path.concat([land]);
          res.push({ from, to: land, path: np, jump: true });
          stack.push([land, np]);
        }
      }
    }
    return res;
  }

  // 连跳途中，从当前位置还能继续跳到哪里
  function jumpsFrom(b, origin, cur, visited) {
    const res = [];
    for (let d = 0; d < 6; d++) {
      const mid = NB[cur][d], land = JP[cur][d];
      if (mid < 0 || land < 0) continue;
      const midOcc = mid === origin ? false : !!b[mid];
      const landEmpty = land === origin ? true : !b[land];
      if (midOcc && landEmpty && !visited.includes(land)) res.push(land);
    }
    return res;
  }

  function allMoves(b, player) {
    const res = [];
    for (let i = 0; i < N; i++) if (b[i] === player) for (const m of movesFrom(b, i)) res.push(m);
    return res;
  }

  function applyMove(b, m) {
    const nb = Int8Array.from(b);
    nb[m.to] = nb[m.from];
    nb[m.from] = 0;
    return nb;
  }

  // 获胜：目标营地每一格都有棋子，且至少有一颗是自己的
  // （对方留在营地里的棋子占着的格子算已填满，避免卡死）
  function hasWon(b, player) {
    let mine = 0;
    for (const t of TARGET[player]) {
      if (!b[t]) return false;
      if (b[t] === player) mine++;
    }
    return mine > 0;
  }

  function piecesOf(b, player) { const r = []; for (let i = 0; i < N; i++) if (b[i] === player) r.push(i); return r; }

  function boardKey(b, turn) { return turn + ':' + Array.from(b).join(''); }

  // ---------- 评估 ----------
  function sideScore(b, p, level) {
    const ps = piecesOf(b, p);
    const ds = ps.map(i => DIST[p][i]).sort((a, c) => c - a);
    let sum = 0;
    for (const d of ds) sum += d;
    let s = -sum * 10;
    // 落后的棋子
    s -= ds[0] * 6;
    if (ds.length > 1) s -= ds[1] * 3;
    // 还留在自己大本营的棋子
    let home = 0, inT = 0;
    for (const i of ps) { if (inHome[p][i]) home++; if (inTarget[p][i]) inT++; }
    s -= home * 8;
    s += inT * 4;
    // 目标营地被对方棋子占着时，自己的棋子不必全进去
    return s;
  }
  function evaluate(b, p) {
    return sideScore(b, p) - sideScore(b, 3 - p) * 1.05;
  }

  function progress(b, p, m) {
    return (DIST[p][m.from] - DIST[p][m.to]) * 10 + (ADV[p][m.to] - ADV[p][m.from]);
  }

  // ---------- 电脑 ----------
  function chooseEasy(b, p, rnd) {
    const moves = allMoves(b, p);
    if (!moves.length) return null;
    // 偏向前进：按前进多少加权随机，后退的走法权重很低
    const weights = moves.map(m => {
      const g = progress(b, p, m);
      let w = g > 0 ? 3 + g * 2 : g === 0 ? 1.2 : 0.25;
      if (inTarget[p][m.from] && !inTarget[p][m.to]) w *= 0.1;
      return w;
    });
    let tot = weights.reduce((a, c) => a + c, 0);
    let x = rnd() * tot;
    for (let i = 0; i < moves.length; i++) { x -= weights[i]; if (x <= 0) return moves[i]; }
    return moves[moves.length - 1];
  }

  function chooseNormal(b, p, rnd) {
    const moves = allMoves(b, p);
    if (!moves.length) return null;
    let best = -Infinity, ties = [];
    for (const m of moves) {
      const nb = applyMove(b, m);
      let s = sideScore(nb, p) - sideScore(b, p);
      // 稍微看看自己走完后的局面总分，避免给对方搭桥太多：只做很小的修正
      s += (evaluate(nb, p) - evaluate(b, p)) * 0.15;
      if (hasWon(nb, p)) s += 10000;
      if (s > best + 1e-9) { best = s; ties = [m]; }
      else if (Math.abs(s - best) <= 1e-9) ties.push(m);
    }
    return ties[Math.floor(rnd() * ties.length)];
  }

  function chooseHard(b, p, rnd, opts) {
    opts = opts || {};
    const timeLimit = opts.timeLimit || 450;
    const maxDepth = opts.maxDepth || 6;
    const history = opts.history || [];
    const t0 = Date.now();
    let moves = allMoves(b, p);
    if (!moves.length) return null;
    for (const m of moves) if (hasWon(applyMove(b, m), p)) return m;

    const order = (b, p, ms) => ms.map(m => ({ m, s: progress(b, p, m) + (inTarget[p][m.to] ? 3 : 0) - (inTarget[p][m.from] && !inTarget[p][m.to] ? 20 : 0) }))
      .sort((a, c) => c.s - a.s).map(x => x.m);

    let nodes = 0, aborted = false;
    function search(b, turn, depth, alpha, beta, me) {
      if ((++nodes & 255) === 0 && Date.now() - t0 > timeLimit) aborted = true;
      if (aborted) return 0;
      if (hasWon(b, 1) || hasWon(b, 2)) {
        const w = hasWon(b, me) ? 1 : -1;
        return w * (100000 + depth * 100);
      }
      if (depth === 0) return evaluate(b, me);
      let ms = allMoves(b, turn);
      if (!ms.length) return search(b, 3 - turn, depth - 1, alpha, beta, me);
      ms = order(b, turn, ms);
      if (turn === me) {
        let v = -Infinity;
        for (const m of ms) {
          v = Math.max(v, search(applyMove(b, m), 3 - turn, depth - 1, alpha, beta, me));
          alpha = Math.max(alpha, v);
          if (alpha >= beta || aborted) break;
        }
        return v;
      } else {
        let v = Infinity;
        for (const m of ms) {
          v = Math.min(v, search(applyMove(b, m), 3 - turn, depth - 1, alpha, beta, me));
          beta = Math.min(beta, v);
          if (alpha >= beta || aborted) break;
        }
        return v;
      }
    }

    moves = order(b, p, moves);
    let bestMove = moves[0];
    for (let depth = 2; depth <= maxDepth; depth++) {
      let best = -Infinity, ties = [];
      let alpha = -Infinity;
      for (const m of moves) {
        const nb = applyMove(b, m);
        let v = search(nb, 3 - p, depth - 1, alpha, Infinity, p);
        if (aborted) break;
        // 避免重复局面来回走
        if (history.includes(boardKey(nb, 3 - p))) v -= 60;
        if (v > best + 1e-9) { best = v; ties = [m]; }
        else if (Math.abs(v - best) <= 1e-9) ties.push(m);
        alpha = Math.max(alpha, best - 0.5);
      }
      if (aborted) break;
      bestMove = ties[Math.floor(rnd() * ties.length)];
      // 把最好的放前面，下一层剪枝更快
      moves = [bestMove].concat(moves.filter(m => m !== bestMove));
      if (best > 90000) break;
      if (Date.now() - t0 > timeLimit * 0.45) break;
    }
    return bestMove;
  }

  function chooseMove(b, p, level, rnd, opts) {
    rnd = rnd || Math.random;
    if (level === 'easy') return chooseEasy(b, p, rnd);
    if (level === 'hard') return chooseHard(b, p, rnd, opts);
    return chooseNormal(b, p, rnd);
  }

  // 给孩子的提示：用困难档的思路找一步好棋
  function hintMove(b, p, opts) {
    return chooseHard(b, p, Math.random, Object.assign({ timeLimit: 300, maxDepth: 4 }, opts || {}));
  }

  root.Tiaoqi = {
    N, cells, NB, JP, TOP, BOTTOM, TARGET, HOME, DIST, DIRS,
    initialBoard, movesFrom, jumpsFrom, allMoves, applyMove, hasWon, piecesOf, boardKey,
    chooseMove, hintMove, evaluate, progress
  };
})(typeof self !== 'undefined' ? self : globalThis);
