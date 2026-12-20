import test from "node:test";
import assert from "node:assert/strict";
import { START, moves, apply, bestMove, moveName } from "../src/checkers.js";

const board = (pieces) => { const b = Array(64).fill("."); for (const [i, p] of pieces) b[i] = p; return b.join(""); };

test("the opening has seven moves and twelve men a side", () => {
  assert.equal(moves(START, "x").length, 7);
  assert.equal([...START].filter((c) => c === "b").length, 12);
  assert.equal([...START].filter((c) => c === "w").length, 12);
});

test("a capture must be taken, keeps going, and crowns at the far side", () => {
  const b = board([[53, "b"], [44, "w"], [26, "w"], [55, "b"]]);
  const list = moves(b, "x");
  assert.deepEqual(list, [[53, 35, 17]]);
  assert.equal(moveName(list[0]), "f2xd4xb6");
  assert.equal(apply(b, list[0]), board([[17, "b"], [55, "b"]]));
  assert.equal(apply(board([[10, "b"]]), [10, 1])[1], "B");
});

test("AIME plays herself to the end with legal moves", () => {
  let b = START, side = "x", quiet = 0, n = 0;
  for (; n < 250 && moves(b, side).length && quiet < 80; n++) {
    const m = bestMove(b, side, Math.random, 2);
    assert.ok(moves(b, side).some((x) => String(x) === String(m)));
    quiet = b[m[0]] === "b" || b[m[0]] === "w" || Math.abs(m[1] - m[0]) > 9 ? 0 : quiet + 1;
    b = apply(b, m); side = side === "x" ? "o" : "x";
  }
  assert.ok(n < 250);
});
