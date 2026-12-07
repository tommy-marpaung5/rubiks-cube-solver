// Rubik's Cube solver for make.fun's rubiks-cube-solver-01-run-20261206 bounty.
//
// A two-phase solver (Kociemba's algorithm) written from scratch in this file:
// phase 1 drives a scrambled cube into the subgroup <U, D, R2, F2, L2, B2> by
// orienting every corner and edge and putting the four slice edges in the
// slice, then phase 2 solves inside that subgroup. Coordinates and pruning
// tables are built at startup from the cube's own move definitions, and the
// search is bounded by a fixed node count per cube, never by the clock, so
// two runs on the same set write the same bytes.
//
// The search first secures a solution of at most 22 moves (the house
// baseline's length), then keeps searching for a shorter one within its node
// budget, stopping early once a solution of 19 moves or fewer is found.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- the cube

const FACES = 'URFDLB';

// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR. A face turn is a cubie permutation plus an
// orientation change for the cubies it moves, in the order U R F D L B.
const BASIC = [
  { cp: [3, 0, 1, 2, 4, 5, 6, 7], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [4, 1, 2, 0, 7, 5, 6, 3], co: [2, 0, 0, 1, 1, 0, 0, 2], ep: [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [1, 5, 2, 3, 0, 4, 6, 7], co: [1, 2, 0, 0, 2, 1, 0, 0], ep: [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], eo: [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0] },
  { cp: [0, 1, 2, 3, 5, 6, 7, 4], co: [0, 0, 0, 0, 0, 0, 0, 0], ep: [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 2, 6, 3, 4, 1, 5, 7], co: [0, 1, 2, 0, 0, 2, 1, 0], ep: [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
  { cp: [0, 1, 3, 7, 4, 5, 2, 6], co: [0, 0, 1, 2, 0, 0, 2, 1], ep: [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], eo: [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1] },
];

type Move = { cp: number[]; co: number[]; ep: number[]; eo: number[] };

// A cube in cubie form: cp/co are its 8 corners, ep/eo its 12 edges.
class Cube {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
  constructor() {
    this.cp = [0, 1, 2, 3, 4, 5, 6, 7];
    this.co = [0, 0, 0, 0, 0, 0, 0, 0];
    this.ep = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
    this.eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
  }
  // This cube times a face turn, corners only.
  cornerMultiply(m: Move): Cube {
    const cp = new Array<number>(8);
    const co = new Array<number>(8);
    for (let to = 0; to < 8; to++) {
      const from = m.cp[to];
      cp[to] = this.cp[from];
      co[to] = (this.co[from] + m.co[to]) % 3;
    }
    this.cp = cp;
    this.co = co;
    return this;
  }
  // This cube times a face turn, edges only.
  edgeMultiply(m: Move): Cube {
    const ep = new Array<number>(12);
    const eo = new Array<number>(12);
    for (let to = 0; to < 12; to++) {
      const from = m.ep[to];
      ep[to] = this.ep[from];
      eo[to] = (this.eo[from] + m.eo[to]) % 2;
    }
    this.ep = ep;
    this.eo = eo;
    return this;
  }
  // Move number m: face * 3 + power, power 0 a quarter turn, 1 a half turn,
  // 2 a counter-quarter turn. Applying the face turn power + 1 times.
  turn(m: number): Cube {
    const face = BASIC[(m / 3) | 0];
    for (let k = 0; k <= m % 3; k++) this.cornerMultiply(face).edgeMultiply(face);
    return this;
  }
  isSolved(): boolean {
    for (let i = 0; i < 8; i++) if (this.cp[i] !== i || this.co[i] !== 0) return false;
    for (let i = 0; i < 12; i++) if (this.ep[i] !== i || this.eo[i] !== 0) return false;
    return true;
  }
}

const moveName = (m: number): string => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// The facelet positions of each corner and edge, in Kociemba's 54-letter
// order (faces U, R, F, D, L, B, nine facelets each, row by row).
const faceletIndex = (face: string, n: number): number => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [faceletIndex('U', 9), faceletIndex('R', 1), faceletIndex('F', 3)],
  [faceletIndex('U', 7), faceletIndex('F', 1), faceletIndex('L', 3)],
  [faceletIndex('U', 1), faceletIndex('L', 1), faceletIndex('B', 3)],
  [faceletIndex('U', 3), faceletIndex('B', 1), faceletIndex('R', 3)],
  [faceletIndex('D', 3), faceletIndex('F', 9), faceletIndex('R', 7)],
  [faceletIndex('D', 1), faceletIndex('L', 9), faceletIndex('F', 7)],
  [faceletIndex('D', 7), faceletIndex('B', 9), faceletIndex('L', 7)],
  [faceletIndex('D', 9), faceletIndex('R', 9), faceletIndex('B', 7)],
];
const EDGE_FACELET = [
  [faceletIndex('U', 6), faceletIndex('R', 2)],
  [faceletIndex('U', 8), faceletIndex('F', 2)],
  [faceletIndex('U', 4), faceletIndex('L', 2)],
  [faceletIndex('U', 2), faceletIndex('B', 2)],
  [faceletIndex('D', 6), faceletIndex('R', 8)],
  [faceletIndex('D', 2), faceletIndex('F', 8)],
  [faceletIndex('D', 4), faceletIndex('L', 8)],
  [faceletIndex('D', 8), faceletIndex('B', 8)],
  [faceletIndex('F', 6), faceletIndex('R', 4)],
  [faceletIndex('F', 4), faceletIndex('L', 6)],
  [faceletIndex('B', 6), faceletIndex('L', 4)],
  [faceletIndex('B', 4), faceletIndex('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

// The cube a 54-letter facelet string names, or null when it names no cube.
function cubeFromFacelets(s: string): Cube | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const c = new Cube();
  const seenC = new Set<number>();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2);
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    c.cp[i] = j;
    c.co[i] = ori;
  }
  const seenE = new Set<number>();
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
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- coordinates
//
// A cube's state is tracked as small numbers: the corner twist (2187 values),
// the edge flip (2048), and the positions of a few cubies at a time
// (URFtoDLF 20160, URtoDF 20160, URtoUL 1320, UBtoDF 1320, FRtoBR 11880).
// Each is ranked by combinadics: a combination part (which places hold the
// cubies) times a factorial part (their order among themselves).

function choose(n: number, k: number): number {
  if (n < k) return 0;
  if (k > n / 2) k = n - k;
  let s = 1;
  for (let i = n, j = 1; i !== n - k; i--, j++) {
    s *= i;
    s /= j;
  }
  return s;
}

function factorial(n: number): number {
  let r = 1;
  for (let i = 2; i <= n; i++) r *= i;
  return r;
}

function rotateLeft(a: number[], l: number, r: number): void {
  const t = a[l];
  for (let i = l; i < r; i++) a[i] = a[i + 1];
  a[r] = t;
}

function rotateRight(a: number[], l: number, r: number): void {
  const t = a[r];
  for (let i = r; i > l; i--) a[i] = a[i - 1];
  a[l] = t;
}

type Coord = {
  get: (cube: Cube) => number;
  set: (cube: Cube, index: number) => Cube;
};

// Rank / unrank the permutation of the cubies `start..end` (corners when
// `corners` is true, edges otherwise) among their places. `fromEnd` ranks
// from the far end, which is how the slice-edge coordinate is defined.
function permutationCoord(corners: boolean, start: number, end: number, fromEnd = false): Coord {
  const count = end - start;
  const maxB = factorial(count + 1);
  const last = corners ? 7 : 11;
  const field = corners ? 'cp' : 'ep';
  const ours = new Array<number>(count + 1).fill(0);
  return {
    set(cube: Cube, index: number): Cube {
      for (let i = 0; i <= count; i++) ours[i] = i + start;
      let b = index % maxB;
      let a = (index / maxB) | 0;
      const perm = cube[field];
      for (let i = 0; i <= last; i++) perm[i] = -1;
      for (let j = 1; j <= count; j++) {
        let k = b % (j + 1);
        b = (b / (j + 1)) | 0;
        while (k > 0) {
          rotateRight(ours, 0, j);
          k--;
        }
      }
      let x = count;
      if (fromEnd) {
        for (let j = 0; j <= last; j++) {
          const c = choose(last - j, x + 1);
          if (a - c >= 0) {
            perm[j] = ours[count - x];
            a -= c;
            x--;
          }
        }
      } else {
        for (let j = last; j >= 0; j--) {
          const c = choose(j, x + 1);
          if (a - c >= 0) {
            perm[j] = ours[x];
            a -= c;
            x--;
          }
        }
      }
      return cube;
    },
    get(cube: Cube): number {
      const perm = cube[field];
      for (let i = 0; i <= count; i++) ours[i] = -1;
      let a = 0;
      let b = 0;
      let x = 0;
      if (fromEnd) {
        for (let j = last; j >= 0; j--) {
          if (start <= perm[j] && perm[j] <= end) {
            a += choose(last - j, x + 1);
            ours[count - x] = perm[j];
            x++;
          }
        }
      } else {
        for (let j = 0; j <= last; j++) {
          if (start <= perm[j] && perm[j] <= end) {
            a += choose(j, x + 1);
            ours[x] = perm[j];
            x++;
          }
        }
      }
      for (let j = count; j >= 0; j--) {
        let k = 0;
        while (ours[j] !== start + j) {
          rotateLeft(ours, 0, j);
          k++;
        }
        b = (j + 1) * b + k;
      }
      return a * maxB + b;
    },
  };
}

const COORDS: Record<string, Coord> = {
  twist: {
    set(cube: Cube, twist: number): Cube {
      let parity = 0;
      for (let i = 6; i >= 0; i--) {
        const ori = twist % 3;
        twist = (twist / 3) | 0;
        cube.co[i] = ori;
        parity += ori;
      }
      cube.co[7] = (3 - (parity % 3)) % 3;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 6; i++) v = 3 * v + cube.co[i];
      return v;
    },
  },
  flip: {
    set(cube: Cube, flip: number): Cube {
      let parity = 0;
      for (let i = 10; i >= 0; i--) {
        const ori = flip % 2;
        flip = (flip / 2) | 0;
        cube.eo[i] = ori;
        parity += ori;
      }
      cube.eo[11] = (2 - (parity % 2)) % 2;
      return cube;
    },
    get(cube: Cube): number {
      let v = 0;
      for (let i = 0; i <= 10; i++) v = 2 * v + cube.eo[i];
      return v;
    },
  },
  URFtoDLF: permutationCoord(true, 0, 5),
  URtoUL: permutationCoord(false, 0, 2),
  UBtoDF: permutationCoord(false, 3, 5),
  URtoDF: permutationCoord(false, 0, 5),
  FRtoBR: permutationCoord(false, 8, 11, true),
};

function cornerParity(cube: Cube): number {
  let s = 0;
  for (let i = 7; i >= 1; i--) for (let j = i - 1; j >= 0; j--) if (cube.cp[j] > cube.cp[i]) s++;
  return s % 2;
}

// ---------------------------------------------------------------- tables

const N_TWIST = 2187;
const N_FLIP = 2048;
const N_FRTOBR = 11880;
const N_SLICE_POS = 495;
const N_SLICE_PERM = 24;
const N_URFTODLF = 20160;
const N_URTODF = 20160;
const N_URTOUL = 1320;
const N_UBTODF = 1320;

// A quarter turn flips corner parity; a half turn does not. Phase 2's move
// list is indexed by move number, so this table is read by move number.
const PARITY_MOVE = [
  [1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1, 1, 0, 1],
  [0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0],
];

// Phase 2's moves: U, U2, U', R2, F2, D, D2, D', L2, B2.
const MOVES2 = [0, 1, 2, 4, 7, 9, 10, 11, 13, 16];
const IN_MOVES2 = new Uint8Array(18);
for (const m of MOVES2) IN_MOVES2[m] = 1;

// The moves allowed after a move of face `last` (6 means none yet): never
// the same face twice running, and opposite faces only in the order
// U then D, R then L, F then B.
function allowedAfter(last: number, moves: number[]): Int8Array {
  const out: number[] = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    if (last === 6 || (face !== last && face !== last - 3)) out.push(m);
  }
  return Int8Array.from(out);
}
const ALL_MOVES = Array.from({ length: 18 }, (_, m) => m);
const NEXT1 = Array.from({ length: 7 }, (_, last) => allowedAfter(last, ALL_MOVES));
const NEXT2 = Array.from({ length: 7 }, (_, last) => allowedAfter(last, MOVES2));

type Tables = {
  twist: Int32Array;
  flip: Int32Array;
  FRtoBR: Int32Array;
  URFtoDLF: Int32Array;
  URtoDF: Int32Array;
  URtoUL: Int32Array;
  UBtoDF: Int32Array;
  merge: Int32Array;
  sliceTwist: Uint8Array;
  sliceFlip: Uint8Array;
  sliceURFtoDLFParity: Uint8Array;
  sliceURtoDFParity: Uint8Array;
};

let TABLES: Tables | null = null;

// The move table of one coordinate: for every value of the coordinate and
// every move, the coordinate after the move. Built by setting a cube to the
// coordinate, turning it, and reading the coordinate back.
function buildMoveTable(corners: boolean, name: string, size: number): Int32Array {
  const table = new Int32Array(size * 18);
  const cube = new Cube();
  const apply = corners ? 'cornerMultiply' : 'edgeMultiply';
  for (let i = 0; i < size; i++) {
    COORDS[name].set(cube, i);
    for (let j = 0; j < 6; j++) {
      for (let k = 0; k < 3; k++) {
        cube[apply](BASIC[j]);
        table[i * 18 + j * 3 + k] = COORDS[name].get(cube);
      }
      cube[apply](BASIC[j]);
    }
  }
  return table;
}

// A pruning table: for every value of a combined coordinate, the fewest
// moves that drive it to zero, found by breadth-first search from zero.
function buildPruningTable(size: number, moves: number[], next: (i: number, m: number) => number): Uint8Array {
  const table = new Uint8Array(size).fill(255);
  table[0] = 0;
  let done = 1;
  for (let depth = 0; done < size; depth++) {
    for (let i = 0; i < size; i++) {
      if (table[i] !== depth) continue;
      for (const m of moves) {
        const j = next(i, m);
        if (table[j] === 255) {
          table[j] = depth + 1;
          done++;
        }
      }
    }
  }
  return table;
}

function buildTables(): Tables {
  if (TABLES !== null) return TABLES;
  const twist = buildMoveTable(true, 'twist', N_TWIST);
  const flip = buildMoveTable(false, 'flip', N_FLIP);
  const FRtoBR = buildMoveTable(false, 'FRtoBR', N_FRTOBR);
  const URFtoDLF = buildMoveTable(true, 'URFtoDLF', N_URFTODLF);
  const URtoDF = buildMoveTable(false, 'URtoDF', N_URTODF);
  const URtoUL = buildMoveTable(false, 'URtoUL', N_URTOUL);
  const UBtoDF = buildMoveTable(false, 'UBtoDF', N_UBTODF);
  // Merging the UR..UL and UB..DF coordinates gives the UR..DF coordinate:
  // the two halves name disjoint edges, so together they name all six.
  const merge = new Int32Array(336 * 336);
  const a = new Cube();
  const b = new Cube();
  for (let x = 0; x < 336; x++) {
    for (let y = 0; y < 336; y++) {
      COORDS.URtoUL.set(a, x);
      COORDS.UBtoDF.set(b, y);
      let bad = false;
      for (let i = 0; i < 8; i++) {
        if (a.ep[i] !== -1) {
          if (b.ep[i] !== -1) {
            bad = true;
            break;
          }
          b.ep[i] = a.ep[i];
        }
      }
      merge[x * 336 + y] = bad ? -1 : COORDS.URtoDF.get(b);
    }
  }
  const sliceTwist = buildPruningTable(N_SLICE_POS * N_TWIST, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE_POS;
    const tw = (i / N_SLICE_POS) | 0;
    return twist[tw * 18 + m] * N_SLICE_POS + ((FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  const sliceFlip = buildPruningTable(N_SLICE_POS * N_FLIP, ALL_MOVES, (i, m) => {
    const slice = i % N_SLICE_POS;
    const fl = (i / N_SLICE_POS) | 0;
    return flip[fl * 18 + m] * N_SLICE_POS + ((FRtoBR[slice * 24 * 18 + m] / 24) | 0);
  });
  // Inside phase 2 the slice edges stay in the slice, so the FRtoBR
  // coordinate stays below 24 (its combination part is zero) and the
  // pruning tables only need that part of it.
  const sliceURFtoDLFParity = buildPruningTable(N_SLICE_PERM * N_URFTODLF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    return (URFtoDLF[c * 18 + m] * N_SLICE_PERM + FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  const sliceURtoDFParity = buildPruningTable(N_SLICE_PERM * N_URTODF * 2, MOVES2, (i, m) => {
    const parity = i % 2;
    const slice = ((i / 2) | 0) % N_SLICE_PERM;
    const c = (i / 2 / N_SLICE_PERM) | 0;
    return (URtoDF[c * 18 + m] * N_SLICE_PERM + FRtoBR[slice * 18 + m]) * 2 + PARITY_MOVE[parity][m];
  });
  TABLES = { twist, flip, FRtoBR, URFtoDLF, URtoDF, URtoUL, UBtoDF, merge, sliceTwist, sliceFlip, sliceURFtoDLFParity, sliceURtoDFParity };
  return TABLES;
}

// ---------------------------------------------------------------- the search

const NODES_PER_CUBE = 20000000;
const EARLY_STOP_LEN = 19;
const MAX_LEN = 22;

// Solves one cube. Returns the move numbers of the shortest solution found,
// or null when none fits in MAX_LEN moves. Deterministic: the search counts
// nodes, never the clock, and visits moves in a fixed order.
function solveCube(cube: Cube): number[] | null {
  const T = buildTables();
  const flip0 = COORDS.flip.get(cube);
  const twist0 = COORDS.twist.get(cube);
  const frtobr0 = COORDS.FRtoBR.get(cube);
  const slice0 = (frtobr0 / 24) | 0;
  const parity0 = cornerParity(cube);
  const urftodlf0 = COORDS.URFtoDLF.get(cube);
  const urtoul0 = COORDS.URtoUL.get(cube);
  const ubtodf0 = COORDS.UBtoDF.get(cube);

  const path = new Int8Array(64);
  let best: number[] | null = null;
  let bestLen = MAX_LEN + 1;
  let spent = 0;
  let stop = false;

  // Fewest moves left to reach the phase-1 subgroup, from the pruning tables.
  const dist1 = (flip: number, twist: number, slice: number): number =>
    Math.max(T.sliceFlip[N_SLICE_POS * flip + slice], T.sliceTwist[N_SLICE_POS * twist + slice]);
  // Fewest moves left to solve from inside the subgroup.
  const dist2 = (urtodf: number, urftodlf: number, frtobr: number, parity: number): number =>
    Math.max(
      T.sliceURtoDFParity[(N_SLICE_PERM * urtodf + frtobr) * 2 + parity],
      T.sliceURFtoDLFParity[(N_SLICE_PERM * urftodlf + frtobr) * 2 + parity],
    );

  function phase2(depth: number, togo: number, urtodf: number, urftodlf: number, frtobr: number, parity: number, last: number): boolean {
    if (++spent > NODES_PER_CUBE) {
      stop = true;
      return false;
    }
    if (togo === 0) return dist2(urtodf, urftodlf, frtobr, parity) === 0;
    if (dist2(urtodf, urftodlf, frtobr, parity) > togo) return false;
    const next = NEXT2[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      if (
        phase2(
          depth + 1,
          togo - 1,
          T.URtoDF[urtodf * 18 + m],
          T.URFtoDLF[urftodlf * 18 + m],
          T.FRtoBR[frtobr * 18 + m],
          PARITY_MOVE[parity][m],
          (m / 3) | 0,
        )
      ) {
        return true;
      }
      if (stop) return false;
    }
    return false;
  }

  // From a phase-1 solution of length d1, try phase 2 in increasing length
  // while the total stays under the best solution so far.
  function startPhase2(d1: number, first: boolean): void {
    let urftodlf = urftodlf0;
    let frtobr = frtobr0;
    let parity = parity0;
    let urtoul = urtoul0;
    let ubtodf = ubtodf0;
    for (let i = 0; i < d1; i++) {
      const m = path[i];
      urftodlf = T.URFtoDLF[urftodlf * 18 + m];
      frtobr = T.FRtoBR[frtobr * 18 + m];
      parity = PARITY_MOVE[parity][m];
      urtoul = T.URtoUL[urtoul * 18 + m];
      ubtodf = T.UBtoDF[ubtodf * 18 + m];
    }
    const urtodf = T.merge[urtoul * 336 + ubtodf];
    if (urtodf < 0) return;
    const last = d1 === 0 ? 6 : (path[d1 - 1] / 3) | 0;
    const d2min = dist2(urtodf, urftodlf, frtobr, parity);
    for (let d2 = d2min; d1 + d2 < bestLen; d2++) {
      if (phase2(d1, d2, urtodf, urftodlf, frtobr, parity, last)) {
        best = Array.from(path.subarray(0, d1 + d2));
        bestLen = d1 + d2;
        if (first) stop = true;
        return;
      }
      if (stop) return;
    }
  }

  // Iterative deepening over phase-1 length. `first` stops at the first
  // solution found; otherwise the search goes on for shorter ones.
  function phase1(depth: number, togo: number, flip: number, twist: number, slice: number, last: number, first: boolean): void {
    if (++spent > NODES_PER_CUBE) {
      stop = true;
      return;
    }
    if (togo === 0) {
      if (dist1(flip, twist, slice) === 0 && (depth === 0 || !IN_MOVES2[path[depth - 1]])) startPhase2(depth, first);
      return;
    }
    if (dist1(flip, twist, slice) > togo) return;
    const next = NEXT1[last];
    for (let k = 0; k < next.length; k++) {
      const m = next[k];
      path[depth] = m;
      phase1(
        depth + 1,
        togo - 1,
        T.flip[flip * 18 + m],
        T.twist[twist * 18 + m],
        (T.FRtoBR[slice * 24 * 18 + m] / 24) | 0,
        (m / 3) | 0,
        first,
      );
      if (stop) return;
    }
  }

  // One full search: phase-1 length 0, 1, 2, ... while the total can still
  // beat the best solution so far. The shared node counter caps the work at
  // NODES_PER_CUBE nodes per pass; the counter is reset between passes.
  function run(first: boolean): void {
    spent = 0;
    stop = false;
    for (let d1 = 0; d1 < bestLen && !stop; d1++) {
      phase1(0, d1, flip0, twist0, slice0, 6, first);
    }
  }

  // Pass 1: secure a first solution of at most 22 moves, as the baseline
  // does, so every cube is answered even if the improvement pass finds
  // nothing shorter. It stops at the first solution, well inside the cap.
  run(true);
  if (best === null) {
    // Extremely unlikely: the first pass spent its nodes before reaching a
    // phase-1 solution. Try again with a fresh search.
    bestLen = MAX_LEN + 1;
    run(true);
  }
  // Pass 2: keep searching for a shorter solution within the node budget,
  // stopping early once a solution of 19 moves or fewer is in hand.
  if (best !== null && bestLen > EARLY_STOP_LEN) {
    run(false);
  }
  return best;
}

// ---------------------------------------------------------------- the driver

const INPUT_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUTPUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

buildTables();
for (const id of readdirSync(INPUT_DIR).sort()) {
  const cube = cubeFromFacelets(readFileSync(join(INPUT_DIR, id, 'cube.txt'), 'utf8').trim());
  if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
  const moves = solveCube(cube);
  mkdirSync(join(OUTPUT_DIR, id), { recursive: true });
  writeFileSync(join(OUTPUT_DIR, id, 'solution.txt'), (moves ?? []).map(moveName).join(' ') + '\n');
}
