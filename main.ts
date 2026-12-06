// Rubik's Cube solver — two-phase IDA* (Kociemba), written from scratch.
// Pure Node built-ins only. Deterministic: fixed node budgets, no wall clock.
// Usage: MAKEFUN_INPUT_DIR=<dir> MAKEFUN_OUTPUT_DIR=<dir> node main.ts
import { chmodSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const FACES = 'URFDLB';

// The six face turns as cubie permutations / orientation changes.
// Corners URF,UFL,ULB,UBR,DFR,DLF,DBL,DRB; edges UR,UF,UL,UB,DR,DF,DL,DB,FR,FL,BL,BR.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // U
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // R
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] }, // F
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // D
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] }, // L
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] }, // B
];

const f = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [f('U', 9), f('R', 1), f('F', 3)], [f('U', 7), f('F', 1), f('L', 3)],
  [f('U', 1), f('L', 1), f('B', 3)], [f('U', 3), f('B', 1), f('R', 3)],
  [f('D', 3), f('F', 9), f('R', 7)], [f('D', 1), f('L', 9), f('F', 7)],
  [f('D', 7), f('B', 9), f('L', 7)], [f('D', 9), f('R', 9), f('B', 7)],
];
const EDGE_FACELET = [
  [f('U', 6), f('R', 2)], [f('U', 8), f('F', 2)], [f('U', 4), f('L', 2)], [f('U', 2), f('B', 2)],
  [f('D', 6), f('R', 8)], [f('D', 2), f('F', 8)], [f('D', 4), f('L', 8)], [f('D', 8), f('B', 8)],
  [f('F', 6), f('R', 4)], [f('F', 4), f('L', 6)], [f('B', 6), f('L', 4)], [f('B', 4), f('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];
const invertMove = (m) => (m % 3 === 1 ? m : m + (m % 3 === 0 ? 2 : -2));

// ---------- cubie helpers ----------
function parseFacelets(s, loose) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  if (!loose) for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j; co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j; eo[i] = o;
  }
  if (!loose && toFacelets({ cp, co, ep, eo }) !== s) return null;
  return { cp, co, ep, eo };
}

function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++) out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++) out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
  return out.join('');
}

function inverseCube(c) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) { cp[c.cp[i]] = i; co[c.cp[i]] = (3 - c.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { ep[c.ep[i]] = i; eo[c.ep[i]] = c.eo[i]; }
  return { cp, co, ep, eo };
}

function applyBasic(cp, co, ep, eo, face) {
  const m = BASIC[face];
  const ncp = new Array(8); const nco = new Array(8);
  const nep = new Array(12); const neo = new Array(12);
  for (let i = 0; i < 8; i++) { ncp[i] = cp[m.cp[i]]; nco[i] = (co[m.cp[i]] + m.co[i]) % 3; }
  for (let i = 0; i < 12; i++) { nep[i] = ep[m.ep[i]]; neo[i] = (eo[m.ep[i]] + m.eo[i]) % 2; }
  return { cp: ncp, co: nco, ep: nep, eo: neo };
}

// Apply move number m (face*3 + power) to a cubie, returning a new cubie.
function applyMove(c, m) {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  let cur = c;
  for (let k = 0; k < times; k++) cur = applyBasic(cur.cp, cur.co, cur.ep, cur.eo, face);
  return cur;
}

function applyMoves(c, moves) {
  let cur = c;
  for (const m of moves) cur = applyMove(cur, m);
  return cur;
}

function isSolved(c) {
  for (let i = 0; i < 8; i++) if (c.cp[i] !== i || c.co[i] !== 0) return false;
  for (let i = 0; i < 12; i++) if (c.ep[i] !== i || c.eo[i] !== 0) return false;
  return true;
}

const SOLVED = { cp: [0, 1, 2, 3, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };

// ---------- coordinates ----------
// factorials and binomials
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
const CNK = [];
for (let n = 0; n <= 12; n++) {
  CNK[n] = new Array(13).fill(0);
  CNK[n][0] = 1;
  for (let k = 1; k <= n; k++) CNK[n][k] = CNK[n - 1][k - 1] + CNK[n - 1][k];
}
const cNK = (n, k) => (k < 0 || k > n || n < 0 ? 0 : CNK[n][k]);

// Lehmer code of a permutation (values 0..n-1).
function lehmerEncode(p) {
  const n = p.length;
  let code = 0;
  for (let i = 0; i < n; i++) {
    let smaller = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) smaller++;
    code += smaller * FACT[n - 1 - i];
  }
  return code;
}
function lehmerDecode(code, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const idx = (code / f) | 0;
    code -= idx * f;
    p[i] = avail.splice(idx, 1)[0];
  }
  return p;
}

const twistOf = (co) => { let t = 0; for (let i = 6; i >= 0; i--) t = t * 3 + co[i]; return t; };
function twistToCo(t) {
  const co = new Array(8).fill(0);
  let sum = 0;
  for (let i = 0; i < 7; i++) { co[i] = t % 3; t = (t / 3) | 0; sum += co[i]; }
  co[7] = (3 - (sum % 3)) % 3;
  return co;
}
const flipOf = (eo) => { let f = 0; for (let i = 10; i >= 0; i--) f = f * 2 + eo[i]; return f; };
function flipToEo(f) {
  const eo = new Array(12).fill(0);
  let sum = 0;
  for (let i = 0; i < 11; i++) { eo[i] = f & 1; f >>= 1; sum += eo[i]; }
  eo[11] = sum % 2;
  return eo;
}
// UD-slice coordinate 0..494: positions of the 4 slice edges only (their permutation
// is a phase-2 coordinate). Ranked so the solved positions {8,9,10,11} map to 0.
function sliceOf(ep) {
  const pos = [];
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) pos.push(i);
  let comb = 0;
  for (let k = 0; k < 4; k++) comb += cNK(pos[k], k + 1);
  return 494 - comb;
}
function sliceToEp(s) {
  let comb = 494 - s;
  const pos = new Array(4);
  for (let k = 3; k >= 0; k--) {
    let v = k;
    while (cNK(v + 1, k + 1) <= comb) v++;
    pos[k] = v;
    comb -= cNK(v, k + 1);
  }
  const ep = new Array(12).fill(-1);
  const rest = [0, 1, 2, 3, 4, 5, 6, 7];
  let ri = 0;
  for (let k = 0; k < 4; k++) ep[pos[k]] = 8 + k;
  for (let i = 0; i < 12; i++) if (ep[i] < 0) ep[i] = rest[ri++];
  return ep;
}
const cpOf = (cp) => lehmerEncode(cp);
const cpToCp = (c) => lehmerDecode(c, 8);
const epOf = (ep) => lehmerEncode(ep.slice(0, 8));
function epToEp(e) {
  const p = lehmerDecode(e, 8);
  return [...p, 8, 9, 10, 11];
}
const slicePermOf = (ep) => lehmerEncode(ep.slice(8, 12).map((x) => x - 8));
function slicePermToEp(p) {
  const perm = lehmerDecode(p, 4);
  return [0, 1, 2, 3, 4, 5, 6, 7, ...perm.map((x) => x + 8)];
}

// ---------- move tables ----------
function buildCoordMoveTable(size, decode, encode, moves) {
  const n = moves.length;
  const tab = new Int32Array(size * n);
  for (let v = 0; v < size; v++) {
    const c = decode(v);
    for (let mi = 0; mi < n; mi++) {
      let cur = c;
      const m = moves[mi];
      const face = (m / 3) | 0;
      const times = (m % 3) + 1;
      for (let k = 0; k < times; k++) cur = applyBasic(cur.cp, cur.co, cur.ep, cur.eo, face);
      tab[v * n + mi] = encode(cur);
    }
  }
  return tab;
}

const ALL18 = [];
for (let m = 0; m < 18; m++) ALL18.push(m);
// Phase-2 moves: U,U2,U',D,D2,D',R2,L2,F2,B2
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];

let TW_MV, FL_MV, SL_MV, CP_MV, EP_MV, SP_MV;
let TW_PR, FL_PR, SL_PR, TWFL_PR, TWSL_PR, FLSL_PR;
let CP_PR, EP_PR, SP_PR, CPSL_PR, EPSL_PR;

function buildPrune(size, moveTable, nMoves) {
  const dist = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  dist[0] = 0; q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const v = q[head++];
    const d = dist[v];
    const base = v * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nv = moveTable[base + m];
      if (dist[nv] === 255) { dist[nv] = d + 1; q[tail++] = nv; }
    }
  }
  return dist;
}

// Combined (a,b) pruning BFS without a combined move table.
function buildPrune2(sizeA, sizeB, tabA, tabB, nMoves) {
  const size = sizeA * sizeB;
  const dist = new Uint8Array(size).fill(255);
  const q = new Int32Array(size);
  dist[0] = 0; q[0] = 0;
  let head = 0, tail = 1;
  while (head < tail) {
    const idx = q[head++];
    const d = dist[idx];
    const a = (idx / sizeB) | 0;
    const b = idx % sizeB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const nv = tabA[baseA + m] * sizeB + tabB[baseB + m];
      if (dist[nv] === 255) { dist[nv] = d + 1; q[tail++] = nv; }
    }
  }
  return dist;
}

function buildTables() {
  TW_MV = buildCoordMoveTable(2187, (t) => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: twistToCo(t), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) }), (c) => twistOf(c.co), ALL18);
  FL_MV = buildCoordMoveTable(2048, (f) => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: flipToEo(f) }), (c) => flipOf(c.eo), ALL18);
  SL_MV = buildCoordMoveTable(495, (s) => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: sliceToEp(s), eo: new Array(12).fill(0) }), (c) => sliceOf(c.ep), ALL18);
  CP_MV = buildCoordMoveTable(40320, (c) => ({ cp: cpToCp(c), co: new Array(8).fill(0), ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], eo: new Array(12).fill(0) }), (c) => cpOf(c.cp), P2);
  EP_MV = buildCoordMoveTable(40320, (e) => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: epToEp(e), eo: new Array(12).fill(0) }), (c) => epOf(c.ep), P2);
  SP_MV = buildCoordMoveTable(24, (p) => ({ cp: [0, 1, 2, 3, 4, 5, 6, 7], co: new Array(8).fill(0), ep: slicePermToEp(p), eo: new Array(12).fill(0) }), (c) => slicePermOf(c.ep), P2);

  TW_PR = buildPrune(2187, TW_MV, 18);
  FL_PR = buildPrune(2048, FL_MV, 18);
  SL_PR = buildPrune(495, SL_MV, 18);
  TWFL_PR = buildPrune2(2187, 2048, TW_MV, FL_MV, 18);
  TWSL_PR = buildPrune2(2187, 495, TW_MV, SL_MV, 18);
  FLSL_PR = buildPrune2(2048, 495, FL_MV, SL_MV, 18);

  CP_PR = buildPrune(40320, CP_MV, 10);
  EP_PR = buildPrune(40320, EP_MV, 10);
  SP_PR = buildPrune(24, SP_MV, 10);
  CPSL_PR = buildPrune2(40320, 24, CP_MV, SP_MV, 10);
  EPSL_PR = buildPrune2(40320, 24, EP_MV, SP_MV, 10);
}

// ---------- search ----------
// Node budgets (deterministic, no wall clock). A phase-1 depth-12 search needs
// ~4-5M nodes, so the per-probe budget must cover that; smaller budgets made
// probes abort and fall back to 21-move rescue solutions.
const BUDGET_D20 = 6000000;   // per probe at depth 20
const BUDGET_LOW = 6000000;    // per improvement probe (depth < best)
const BUDGET_RESCUE = 1200000;

const ABORT = { abort: true };
const P2_ABORT = { p2abort: true };
const P2_CALL_BUDGET = 8000; // nodes allowed for one phase-2 attempt; a failed
// attempt is abandoned and the next phase-1 prefix is tried instead.
const seq = new Int8Array(48); // phase-1 moves, then phase-2 moves
let nodeCount = 0;
let nodeBudget = 0;
let p2Start = 0;
let curP1 = 0;                 // phase-1 depth of the current phase-2 call
let probeSolution = null;      // Int8Array copy of the found solution

const opposite = (a, b) => Math.abs(a - b) === 3;

function dfs2(depth, cp, ep, sp, prevFace, maxD2) {
  if (++nodeCount > nodeBudget) throw ABORT;
  if (nodeCount - p2Start > P2_CALL_BUDGET) throw P2_ABORT;
  let h = CPSL_PR[cp * 24 + sp];
  const h2 = EPSL_PR[ep * 24 + sp];
  if (h2 > h) h = h2;
  if (depth + h > maxD2) return false;
  if (cp === 0 && ep === 0 && sp === 0) {
    probeSolution = Int8Array.from(seq.subarray(0, curP1 + depth));
    return true;
  }
  for (let mi = 0; mi < 10; mi++) {
    const m = P2[mi];
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && opposite(face, prevFace) && face > prevFace) continue;
    seq[curP1 + depth] = m;
    if (dfs2(depth + 1, CP_MV[cp * 10 + mi], EP_MV[ep * 10 + mi], SP_MV[sp * 10 + mi], face, maxD2)) return true;
  }
  return false;
}

// Phase 2, dive-first: a single DFS with limit maxD2. (Iterative deepening
// here proved far too costly: every phase-1 prefix paid for the failing
// shallower depths before reaching the depth that succeeds.)
function dfs2Call(cp, ep, sp, maxD2, prevFace) {
  p2Start = nodeCount;
  return dfs2(0, cp, ep, sp, prevFace, maxD2);
}

// Phase-1 DFS limited to depth maxD1; phase-1 solutions are accepted only at
// exactly maxD1 (shorter ones were already tried in earlier d1 iterations).
function dfs1(depth, tw, fl, sl, prevFace, maxD1, totalD, startCp, startEp) {
  if (++nodeCount > nodeBudget) throw ABORT;
  let h = TWFL_PR[tw * 2048 + fl];
  const h2 = TWSL_PR[tw * 495 + sl];
  if (h2 > h) h = h2;
  const h3 = FLSL_PR[fl * 495 + sl];
  if (h3 > h) h = h3;
  if (depth + h > maxD1) return false;
  if (tw === 0 && fl === 0 && sl === 0 && depth === maxD1) {
    // Phase 1 solved: replay the phase-1 moves to get phase-2 coordinates.
    let cur = { cp: startCp.slice(), co: [0, 0, 0, 0, 0, 0, 0, 0], ep: startEp.slice(), eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] };
    for (let i = 0; i < depth; i++) cur = applyMove(cur, seq[i]);
    curP1 = depth;
    try {
      if (dfs2Call(cpOf(cur.cp), epOf(cur.ep), slicePermOf(cur.ep), totalD - depth, prevFace)) return true;
    } catch (e) {
      if (e === P2_ABORT) {
        // This prefix's phase-2 attempt ran out of its call budget: try the
        // next phase-1 prefix instead of burning the whole probe budget here.
      } else throw e;
    }
    // Phase 2 failed for this phase-1 prefix: keep looking for other prefixes.
  }
  for (let m = 0; m < 18; m++) {
    const face = (m / 3) | 0;
    if (face === prevFace) continue;
    if (prevFace >= 0 && opposite(face, prevFace) && face > prevFace) continue;
    seq[depth] = m;
    if (dfs1(depth + 1, TW_MV[tw * 18 + m], FL_MV[fl * 18 + m], SL_MV[sl * 18 + m], face, maxD1, totalD, startCp, startEp)) return true;
  }
  return false;
}

// One probe: find any solution of length <= maxD for the view cube. Phase-1
// depth is iterated from its lower bound up to 13, so short phase-1 prefixes
// (leaving room for phase 2) are tried first. d1Cap optionally caps the
// phase-1 depth: d1=12 costs ~5M nodes per probe, so improvement probes
// usually cap it at 11 and only spend on 12 where it pays. Returns move
// numbers (in the view's frame) or null. Deterministic for a fixed budget.
let lastProbeNodes = 0;
function probe(viewCube, maxD, budget, d1Cap) {
  nodeCount = 0;
  nodeBudget = budget;
  probeSolution = null;
  const tw0 = twistOf(viewCube.co);
  const fl0 = flipOf(viewCube.eo);
  const sl0 = sliceOf(viewCube.ep);
  let h1 = TWFL_PR[tw0 * 2048 + fl0];
  const h2 = TWSL_PR[tw0 * 495 + sl0];
  if (h2 > h1) h1 = h2;
  const h3 = FLSL_PR[fl0 * 495 + sl0];
  if (h3 > h1) h1 = h3;
  const d1max = Math.min(d1Cap === undefined ? 13 : d1Cap, maxD);
  try {
    for (let d1 = h1; d1 <= d1max; d1++) {
      if (probeSolution) break;
      dfs1(0, tw0, fl0, sl0, -1, d1, maxD, viewCube.cp, viewCube.ep);
    }
  } catch (e) {
    if (e !== ABORT) throw e;
  }
  lastProbeNodes = nodeCount;
  return probeSolution;
}

// ---------- views: 3 axes x (normal, inverse) ----------
// A whole-cube rotation permutes facelet POSITIONS (colours stay on their
// stickers). Geometry: x = R, y = U, z = F. faceletGeom gives the 3D position
// and outward normal of facelet (face, row, col) as seen from outside the
// face with U up (F at the bottom of U's picture, F at the top of D's).
function faceletGeom(face, r, c) {
  switch (face) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] };   // U
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] };   // R
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] };   // F
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] }; // D
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }; // L
    default: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] }; // B
  }
}
function geomToIndex(p, n) {
  let face;
  if (n[1] === 1) face = 0; else if (n[0] === 1) face = 1; else if (n[2] === 1) face = 2;
  else if (n[1] === -1) face = 3; else if (n[0] === -1) face = 4; else face = 5;
  let r, c;
  switch (face) {
    case 0: c = p[0] + 1; r = p[2] + 1; break;
    case 1: r = 1 - p[1]; c = 1 - p[2]; break;
    case 2: c = p[0] + 1; r = 1 - p[1]; break;
    case 3: c = p[0] + 1; r = 1 - p[2]; break;
    case 4: r = 1 - p[1]; c = p[2] + 1; break;
    default: c = 1 - p[0]; r = 1 - p[1]; break;
  }
  return face * 9 + r * 3 + c;
}
// Rotations as 3D maps, sigma = the face permutation they induce
// (sigma[oldFace] = newFace), and invSigma for mapping solutions back.
// A view is built as: rotate the facelet POSITIONS by the 3D rotation, then
// rename the LETTERS by sigma. Position rotation alone leaves the centres
// permuted (not a cube-group element); the letter rename restores standard
// centres, giving the cube with faces relabelled by sigma — a group
// automorphism, so solving it and mapping moves back through invSigma solves
// the original cube with phase-1 axis sigma^-1(U).
const ROTATIONS = [
  { rot: (v) => [v[0], v[1], v[2]], sigma: [0, 1, 2, 3, 4, 5], invSigma: [0, 1, 2, 3, 4, 5] }, // identity: axis U
  { rot: (v) => [-v[1], v[0], v[2]], sigma: [4, 0, 2, 1, 3, 5], invSigma: [1, 3, 2, 4, 0, 5] }, // about +z: R -> U
  { rot: (v) => [v[0], v[2], -v[1]], sigma: [5, 1, 0, 2, 4, 3], invSigma: [2, 1, 3, 5, 4, 0] }, // about +x: F -> U
];

function rotateFacelets(s, rotFn) {
  const out = new Array(54);
  for (let face = 0; face < 6; face++) {
    for (let r = 0; r < 3; r++) {
      for (let c = 0; c < 3; c++) {
        const g = faceletGeom(face, r, c);
        const j = geomToIndex(rotFn(g.p), rotFn(g.n));
        out[j] = s[face * 9 + r * 3 + c];
      }
    }
  }
  return out.join('');
}

function relabelLetters(s, sigma) {
  let out = '';
  for (let i = 0; i < 54; i++) out += FACES[sigma[FACES.indexOf(s[i])]];
  return out;
}

function buildViews(facelets, cube) {
  const views = [];
  const invCube = inverseCube(cube);
  const invFacelets = toFacelets(invCube);
  for (const rot of ROTATIONS) {
    const inv = rot.invSigma;
    const mapBack = (moves) => moves.map((m) => inv[(m / 3) | 0] * 3 + (m % 3));
    // Normal view.
    const vc = parseFacelets(relabelLetters(rotateFacelets(facelets, rot.rot), rot.sigma));
    if (vc) views.push({ cube: vc, mapBack });
    // Inverse view: solve the inverse, then invert the mapped-back solution.
    const vic = parseFacelets(relabelLetters(rotateFacelets(invFacelets, rot.rot), rot.sigma));
    if (vic) {
      views.push({
        cube: vic,
        mapBack: (moves) => {
          const back = mapBack(moves);
          const out = new Array(back.length);
          for (let i = 0; i < back.length; i++) out[i] = invertMove(back[back.length - 1 - i]);
          return out;
        },
      });
    }
  }
  return views;
}

function verifySolution(cube, moves) {
  return isSolved(applyMoves(cube, moves));
}

function solveCube(facelets) {
  const cube = parseFacelets(facelets);
  if (!cube) return [];
  const views = buildViews(facelets, cube);
  let best = null;
  const tryProbe = (view, D, budget, d1Cap) => {
    const sol = probe(view.cube, D, budget, d1Cap);
    if (sol) {
      const moves = view.mapBack(Array.from(sol));
      if (verifySolution(cube, moves) && (!best || moves.length < best.length)) best = moves;
    }
  };
  // Pass 1: depth-20 probes across views until a good baseline exists.
  // 19 moves is close to the two-phase optimum for these cubes, so stop
  // once it is reached instead of paying for the remaining hard views.
  // viewCost records each view's pass-1 node cost (Infinity if unprobed)
  // so pass 2 can try the cheapest views first.
  const viewCost = new Array(views.length).fill(Infinity);
  for (let vi = 0; vi < views.length; vi++) {
    const v = views[vi];
    if (best && best.length <= 19) break;
    tryProbe(v, 20, BUDGET_D20);
    viewCost[vi] = lastProbeNodes;
  }
  // Pass 2: improvement probes at shorter depths, down to D=16. Two tiers:
  // Tier A caps phase-1 depth at 11 (cheap, ~0.7M nodes per probe) across
  // all views, cheapest first. Tier B allows d1=12 on the primary axis
  // view first (it holds the known d1=12 18/19s) plus the 2 cheapest
  // others; after a success, later depths try the primary view only.
  // A tier that fails completely at depth D cannot succeed at any deeper
  // depth (same phase-1 trees, smaller phase-2 allowance), so it dies
  // instead of re-paying the expensive d1=12 tree per level.
  if (best) {
    const order = views.map((_, i) => i).sort((a, b) => viewCost[a] - viewCost[b]);
    let tierAAlive = true, tierBAlive = true, tierBFirst = true;
    for (let D = Math.min(best.length - 1, 19); D >= 16; D--) {
      if (best.length <= D) continue;
      if (tierAAlive) {
        for (const vi of order) {
          if (best.length <= D) break;
          tryProbe(views[vi], D, BUDGET_LOW, 11);
        }
        if (best.length > D) tierAAlive = false;
      }
      if (best.length > D && tierBAlive) {
        const bViews = tierBFirst
          ? [0, ...order.filter((vi) => vi !== 0).slice(0, 2)]
          : [0];
        tierBFirst = false;
        for (const vi of bViews) {
          if (best.length <= D) break;
          tryProbe(views[vi], D, BUDGET_LOW, 12);
        }
        if (best.length > D) tierBAlive = false;
      }
    }
  }
  // Pass 3: rescue — no solution yet, escalate depth with bigger budgets.
  if (!best) {
    for (const v of views) { tryProbe(v, 21, 800000); if (best) break; }
    if (!best) for (const v of views) { tryProbe(v, 22, BUDGET_RESCUE); if (best) break; }
    if (!best) tryProbe(views[0], 24, 3000000);
  }
  return best || [];
}

// ---------- main ----------
const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(IN_DIR).sort()) {
  const s = readFileSync(join(IN_DIR, id, 'cube.txt'), 'utf8').trim();
  const moves = solveCube(s);
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  const outPath = join(OUT_DIR, id, 'solution.txt');
  writeFileSync(outPath, moves.map(moveName).join(' ') + '\n');
  chmodSync(outPath, 0o644);
}
