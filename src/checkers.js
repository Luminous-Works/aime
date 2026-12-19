// American checkers. The board is 64 characters, row 0 at the top: "." empty, b/B dark
// (the X seat, starts at the bottom, moves first), w/W light (the O seat). Capitals are
// kings. A move is the list of squares the piece lands on, starting where it stands.
export const START = Array.from({ length: 64 }, (_, i) => { const r = Math.floor(i / 8); return (r + i % 8) % 2 === 0 ? "." : r < 3 ? "w" : r > 4 ? "b" : "."; }).join("");
const sideOf = (p) => (p === "." ? "" : p.toLowerCase() === "b" ? "x" : "o");
const dirs = (p) => (p === "b" ? [[-1, -1], [-1, 1]] : p === "w" ? [[1, -1], [1, 1]] : [[-1, -1], [-1, 1], [1, -1], [1, 1]]);
const at = (r, c) => (r < 0 || r > 7 || c < 0 || c > 7 ? -1 : r * 8 + c);
const set = (b, i, v) => b.slice(0, i) + v + b.slice(i + 1);
const crown = (p, i) => (p === "b" && i < 8 ? "B" : p === "w" && i >= 56 ? "W" : p);

// Every way to keep jumping from a square. A new king's turn ends there.
function jumps(board, from, piece) {
  const out = [], r = Math.floor(from / 8), c = from % 8;
  for (const [dr, dc] of dirs(piece)) {
    const over = at(r + dr, c + dc), land = at(r + 2 * dr, c + 2 * dc);
    if (land < 0 || board[land] !== "." || board[over] === "." || sideOf(board[over]) === sideOf(piece)) continue;
    const next = set(set(set(board, from, "."), over, "."), land, crown(piece, land));
    const more = crown(piece, land) === piece ? jumps(next, land, piece) : [];
    if (more.length) out.push(...more.map((path) => [from, ...path]));
    else out.push([from, land]);
  }
  return out;
}

/** The legal moves for "x" or "o". A capture, when there is one, must be taken. */
export function moves(board, side) {
  const caps = [], steps = [];
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (sideOf(p) !== side) continue;
    caps.push(...jumps(board, i, p));
    for (const [dr, dc] of dirs(p)) { const to = at(Math.floor(i / 8) + dr, (i % 8) + dc); if (to >= 0 && board[to] === ".") steps.push([i, to]); }
  }
  return caps.length ? caps : steps;
}
export const isJump = (path) => Math.abs(path[1] - path[0]) > 9;

export function apply(board, path) {
  let b = board, piece = b[path[0]];
  b = set(b, path[0], ".");
  for (let k = 1; k < path.length; k++) {
    if (Math.abs(path[k] - path[k - 1]) > 9) b = set(b, (path[k] + path[k - 1]) / 2, ".");
    piece = crown(piece, path[k]);
  }
  return set(b, path[path.length - 1], piece);
}

export const squareName = (i) => "abcdefgh"[i % 8] + (8 - Math.floor(i / 8));
export const moveName = (path) => path.map(squareName).join(isJump(path) ? "x" : "-");
export function diagram(board) {
  return [0, 1, 2, 3, 4, 5, 6, 7].map((r) => 8 - r + "  " + [...board.slice(r * 8, r * 8 + 8)].join(" ")).join("\n") + "\n   a b c d e f g h";
}

// ---------- AIME's own play: a few moves ahead, on this computer ----------
const other = (s) => (s === "x" ? "o" : "x");
function score(board, side) {
  let n = 0;
  for (let i = 0; i < 64; i++) {
    const p = board[i];
    if (p === ".") continue;
    const worth = p === "B" || p === "W" ? 170 : 100 + 3 * (p === "b" ? 7 - Math.floor(i / 8) : Math.floor(i / 8));
    n += sideOf(p) === side ? worth : -worth;
  }
  return n;
}
function search(board, side, depth, alpha, beta) {
  const list = moves(board, side);
  if (!list.length) return -10000 - depth;
  // Keep looking while there is a capture: stopping halfway through a trade misleads.
  if (depth <= 0 && !(isJump(list[0]) && depth > -6)) return score(board, side);
  for (const m of list) {
    alpha = Math.max(alpha, -search(apply(board, m), other(side), depth - 1, -beta, -alpha));
    if (alpha >= beta) break;
  }
  return alpha;
}
export function bestMove(board, side, rnd = Math.random, depth = 4) {
  const list = moves(board, side);
  if (list.length < 2) return list[0];
  if (rnd() < 0.1) return list[Math.floor(rnd() * list.length)]; // now and then, a careless one
  const rated = list.map((m) => [m, -search(apply(board, m), other(side), depth - 1, -100000, 100000) + rnd()]);
  return rated.sort((a, b) => b[1] - a[1])[0][0];
}
