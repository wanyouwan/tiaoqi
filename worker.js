importScripts('engine.js');
self.onmessage = function (e) {
  const p = e.data || {};
  const T = self.Tiaoqi;
  let move = null;
  try {
    move = T.chooseMove(Int8Array.from(p.board), p.player || 2, p.level || 'normal', Math.random, { history: p.history || [], timeLimit: 450 });
  } catch (err) { move = null; }
  self.postMessage({ move });
};
