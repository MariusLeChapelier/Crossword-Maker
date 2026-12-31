/*
 * Method 21: method 20, with islands made of the words of the list in both directions.
 * An island starts with a stack of 2 or 3 words of the list. Each column of the stack is then completed with another word of
 * the list if possible: whole, or by its beginning, its ending or its middle. Otherwise, it is a grey word. The words of the
 * columns are chosen when the island is placed, because they depend on the grid and on the words that are still available.
 */
const { search } = new URL(import.meta.url); // same version as this file
const { DEFAULT_OPTIONS: OPTIONS_20, DenseBoard, searchDense } = await import(`./dense.js${search}`);

export const DEFAULT_OPTIONS = {
  ...OPTIONS_20,
  coverages: [0.05, 0.1, 0.2], // part of the words that are in the stacks: the columns have many other words
  sizes: [2, 3], // words of the stacks
  maxIslands: 6000, // for each size
};
const FINISHED = 1;
const ENDING = 2; // the column grows up
const BEGINNING = 4; // the column grows down
const MAX_GROUP = 5; // letters of a group, in the index
const WORD_VALUE = 1; // a word that is only placed with one crossing brings nothing
const GREY_COST = 0.5;

const toNumber = (codes, first, end) => {
  let number = 0;
  for (let i = first; i < end; i++) number = number * 27 + codes[i];
  return number;
};

/** For each group of letters, what it can be: whole word, beginning or ending. */
function addGroups(masks, codes) {
  const { length } = codes;
  const add = (first, end, type) => {
    const number = toNumber(codes, first, end);
    masks.set(number, (masks.get(number) ?? 0) | type);
  };
  if (length <= MAX_GROUP) add(0, length, FINISHED);
  for (let n = 2; n <= Math.min(MAX_GROUP, length - 1); n++) {
    add(length - n, length, ENDING);
    add(0, n, BEGINNING);
  }
}

/** Best stacks of words: Map size -> [{ members: [{ id, line, shift }], columns, links, score }]. */
export function findListedIslands(board, { sizes, maxIslands }, endTime) {
  const codes = board.codes.slice(0, board.nbListed);
  const listed = new Map(); // group -> [word, type, word, type...]
  codes.forEach((code, id) => {
    const masks = new Map();
    addGroups(masks, code);
    for (const [number, type] of masks) {
      if (!listed.has(number)) listed.set(number, []);
      listed.get(number).push(id, type);
    }
  });
  const grey = new Map();
  for (const code of board.greyWords.codes) addGroups(grey, code);

  /** Crossings of a stack with the words of its columns, minus its number of words, or -Infinity if it is not possible. */
  const evaluate = (ids, shifts) => {
    let min = Infinity;
    let max = -Infinity;
    ids.forEach((id, line) => {
      min = Math.min(min, shifts[line]);
      max = Math.max(max, shifts[line] + codes[id].length);
    });
    const has = (line, col) => col >= shifts[line] && col < shifts[line] + codes[ids[line]].length;
    const used = new Set(ids);
    let score = -WORD_VALUE * (ids.length - 1);
    let last = 0; // direction of the previous column
    for (let col = min; col < max; col++) {
      let first = 0;
      while (!has(first, col)) if (++first === ids.length) break;
      let end = first;
      let number = 0;
      while (end < ids.length && has(end, col)) number = number * 27 + codes[ids[end]][col - shifts[end++]];
      if (end - first < 2) {
        last = 0;
        continue;
      }
      // a line that has a letter in this column, or next to it, blocks its growth
      let possible = FINISHED;
      const isFree = (line) => !has(line, col - 1) && !has(line, col) && !has(line, col + 1);
      if (last !== ENDING && (first === 0 || isFree(0))) possible |= ENDING;
      if (last !== BEGINNING && (end === ids.length || isFree(ids.length - 1))) possible |= BEGINNING;
      const list = listed.get(number) ?? [];
      let word = -1;
      let type = 0;
      for (let i = 0; i < list.length && !(type & FINISHED); i += 2) {
        if (used.has(list[i]) || !(list[i + 1] & possible)) continue;
        word = list[i];
        type = list[i + 1] & possible;
      }
      if (word >= 0) {
        used.add(word);
        score += end - first - WORD_VALUE;
      } else {
        type = (grey.get(number) ?? 0) & possible;
        if (!type) return -Infinity;
        score -= GREY_COST;
      }
      last = type & FINISHED ? 0 : type & ENDING ? ENDING : BEGINNING;
    }
    return score;
  };

  /** Add a word under each stack. */
  const extendAll = (stacks) => {
    let found = [];
    let minScore = -Infinity;
    const cut = () => {
      found.sort((a, b) => b.score - a.score);
      if (found.length <= maxIslands) return;
      found.length = maxIslands;
      minScore = found[maxIslands - 1].score;
    };
    for (const { ids, shifts } of stacks) {
      if (performance.now() > endTime) break;
      const lastShift = shifts.at(-1);
      const lastLength = codes[ids.at(-1)].length;
      for (let id = 0; id < codes.length; id++) {
        if (ids.includes(id)) continue;
        for (let shift = lastShift + 1 - codes[id].length; shift < lastShift + lastLength; shift++) {
          const newIds = [...ids, id];
          const newShifts = [...shifts, shift];
          const score = evaluate(newIds, newShifts) + 0.1 * Math.random();
          if (score > minScore && score > 0) found.push({ ids: newIds, shifts: newShifts, score });
          if (found.length > 3 * maxIslands) cut();
        }
      }
    }
    cut();
    return found;
  };

  // in a random order, in case there is not enough time for all of them
  const shuffle = (list) => list.map((item) => [Math.random(), item]).sort((a, b) => a[0] - b[0]).map(([, item]) => item);
  const islands = new Map();
  let stacks = shuffle(codes.map((_, id) => ({ ids: [id], shifts: [0] })));
  for (let size = 2; size <= Math.max(...sizes); size++) {
    stacks = extendAll(size === 2 ? stacks : stacks.slice(0, 400));
    if (stacks.length === 0) break;
    if (!sizes.includes(size)) continue;
    const list = stacks.map(({ ids, shifts, score }) => ({
      members: ids.map((id, line) => ({ id, line, shift: shifts[line] })),
      columns: null,
      links: [],
      score,
    }));
    islands.set(size, list);
  }
  return islands;
}

export class ListedBoard extends DenseBoard {
  constructor(words, dictionary, settings) {
    super(words, dictionary, settings);
    this.reserved = new Set(); // words of the stacks that are not placed yet
    this.listedGroups = new Map(); // group of 2 to 5 letters -> [word, position, word, position...]
    for (let id = 0; id < this.nbListed; id++) {
      const code = this.codes[id];
      for (let first = 0; first < code.length; first++) {
        for (let end = first + 2; end <= Math.min(code.length, first + MAX_GROUP); end++) {
          const number = toNumber(code, first, end);
          if (!this.listedGroups.has(number)) this.listedGroups.set(number, []);
          this.listedGroups.get(number).push(id, first);
        }
      }
    }
  }

  buildFromSet(set, randomness, nbTried, stats) {
    this.reserved = new Set(set.flatMap(({ members }) => members.map(({ id }) => id)));
    super.buildFromSet(set, randomness, nbTried, stats);
    this.reserved.clear();
  }

  /** Best word of the list that is not placed and contains the letters of these cells: { id, spot, nbCrosses }, or null. */
  findListedColumn(cells, orientation, excluded) {
    if (cells.length > MAX_GROUP) return null;
    const { letters, used, width, codes } = this;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const same = 1 << orientation;
    const list = this.listedGroups.get(cells.reduce((number, cell) => number * 27 + letters[cell], 0)) ?? [];
    let best = null;
    let bestScore = 0; // a column that costs more than its crossings is not useful
    for (let i = 0; i < list.length; i += 2) {
      const id = list[i];
      if (this.spots[id] >= 0 || excluded.has(id)) continue;
      const code = codes[id];
      const first = cells[0] - list[i + 1] * step;
      if (!this.canWrite(code, first, step, side)) continue;
      let nbCrosses = 0;
      let isFree = true;
      for (let j = 0, cell = first; j < code.length; j++, cell += step) {
        if (!letters[cell]) continue;
        nbCrosses++;
        if (used[cell] & same) isFree = false;
      }
      if (!isFree) continue;
      const score = nbCrosses - this.getWordCost(code.length, first * 2 + orientation) + 0.3 * Math.random();
      if (score > bestScore) {
        bestScore = score;
        best = { id, spot: first * 2 + orientation, nbCrosses };
      }
    }
    return best;
  }

  /** Like in open-islands.js, but the columns are words of the list if possible. */
  evaluatePiece(piece, spots, connection) {
    if (piece.members.length === 1) return super.evaluatePiece(piece, spots, connection);
    const { letters, used, width, codes, greyWords, linkCodes, linkScores } = this;
    let score = this.fitPiece(piece, spots);
    if (score < 0) return null;
    let isConnected = score > 0;
    const orientation = spots[0] & 1;
    const other = 1 - orientation;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const changes = [];
    const newCells = new Set(); // that were empty
    const listed = [];
    const greys = [];
    const usedCodes = new Set(this.usedLinks);

    /** Write a word. The links that become a part of it are removed from the score. */
    const write = (code, first, direction) => {
      const wordStep = direction ? width : 1;
      let oldLength = 0;
      for (let i = 0, cell = first; i <= code.length; i++, cell += wordStep) {
        if (i < code.length && letters[cell] && !newCells.has(cell)) {
          oldLength++;
          isConnected = true;
          continue;
        }
        if (direction === other) score -= linkScores[oldLength];
        oldLength = 0;
        if (i < code.length && !letters[cell]) newCells.add(cell);
      }
      this.write(code, first, direction, changes);
    };
    const writeGrey = (grey) => {
      if (!grey || usedCodes.has(greyWords.numbers[grey.word])) return false;
      usedCodes.add(greyWords.numbers[grey.word]);
      write(greyWords.codes[grey.word], grey.first, other);
      score += 0.5 * grey.nbCrosses - this.greyCost + grey.freeValue;
      greys.push(grey);
      return true;
    };
    /** Complete all the columns. Returns false if it is not possible. */
    const complete = () => {
      if (connection && !writeGrey(this.checkGrey(connection.word, connection.first, other))) return false;
      const columns = [];
      const seen = new Set();
      for (const cell of newCells) {
        if (used[cell] & (1 << other)) continue; // in the grey word of the connection
        let first = cell;
        while (letters[first - side]) first -= side;
        if (seen.has(first) || !letters[first + side]) continue;
        seen.add(first);
        const cells = [];
        for (let c = first; letters[c]; c += side) cells.push(c);
        if (cells.some((c) => used[c] & (1 << other))) return false; // a word would be longer
        columns.push(cells);
      }
      const excluded = new Set([...this.reserved, ...piece.members.map(({ id }) => id)]);
      const others = [];
      for (const cells of columns.sort(() => Math.random() - 0.5)) {
        const column = this.findListedColumn(cells, other, excluded);
        if (!column) {
          others.push(cells);
          continue;
        }
        excluded.add(column.id);
        listed.push(column);
        write(codes[column.id], column.spot >> 1, other);
        score += column.nbCrosses - this.getWordCost(codes[column.id].length, column.spot);
      }
      // the other columns are links, or need a grey word
      const unfinished = others.filter((cells) => {
        const code = cells.reduce((number, cell) => number * 27 + letters[cell], 0);
        if (cells.length > 8 || !linkCodes.has(code) || usedCodes.has(code)) return true;
        usedCodes.add(code);
        score += linkScores[cells.length];
        let oldLength = 0;
        for (const cell of [...cells, -1]) {
          if (cell >= 0 && !newCells.has(cell)) {
            oldLength++;
            isConnected = true;
          } else {
            score -= linkScores[oldLength];
            oldLength = 0;
          }
        }
        return false;
      });
      return unfinished.every((cells) => cells.length < 8 && writeGrey(this.findCompletion(cells, other, usedCodes)));
    };

    spots.forEach((spot, m) => write(codes[piece.members[m].id], spot >> 1, orientation));
    isConnected = score > 0 || !this.box;
    const isValid = complete();
    this.undo(changes);
    if (!isValid || !isConnected) return null;
    return { score: score - this.getPieceCost(piece, spots[0] >> 1, orientation), spots, greys, listed };
  }
}

/** Method 22: the end of the time is used to cross more letters with grey words, without making the grid larger. */
export const MIXED_OPTIONS = { enrichTime: 0.3 };

/** Same parameters and result as generate() of crossword.js. */
export function generate({ words, time_limit = 60, dictionary = [], options = {} }, onBetterGrid) {
  const settings = { ...DEFAULT_OPTIONS, ...options };
  const startTime = performance.now();
  const board = new ListedBoard(words, dictionary, settings);
  const islands = findListedIslands(board, settings, startTime + 100 * time_limit); // at most 10% of the time
  const timeLeft = Math.max(0, time_limit - (performance.now() - startTime) / 1000);
  return searchDense(board, islands, settings, timeLeft, onBetterGrid);
}
