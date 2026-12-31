/*
 * Method 19: like method 18, but the grey words can have letters that are not in the words of the list.
 *  1. Choose many sets of open islands (experiments/compute_open_islands.mjs), without any word of the list twice in a set.
 *  2. Build a grid from each set. An island is placed with the grey words that complete its unfinished columns.
 *     A grey word that connects the island to the grid is chosen first. The other ones are chosen for their letters, and can
 *     be replaced later to connect another island, while nothing crosses their new letters.
 *  3. Place the remaining words of the list, that can cross all the letters, and add grey words that cross several words.
 *  4. Improve the best grids by removing words of the list or grey words, and placing words again.
 *
 * There are two types of grey words: the "links" of crossword.js, only made of letters of the words of the list, and the
 * written ones. These have a slot at the end of board.words: their number and texts change for each grid.
 */
const { search } = new URL(import.meta.url); // same version as this file
const { BestGrid } = await import(`./crossword.js${search}`);
const { chooseSet } = await import(`./island-sets.js${search}`);
const { IslandBoard } = await import(`./islands.js${search}`);

export const DEFAULT_OPTIONS = {
  coverages: [0.2, 0.3, 0.4], // part of the words that are in the islands of a set
  buildTime: 0.4, // part of the time for the first grids
  nbImproved: 4, // number of grids to improve
  nbTriedIslands: 4, // islands compared at each step of the construction
  maxSize: 5, // words of the largest islands
  sizeWeight: 2, // cost of each row or column of the longest side
  growthWeight: 0.5, // importance of the grey words that can grow, to choose the position of a single word (0: they never do)
  islandRounds: 0, // part of the improvement rounds that move a whole island: they were almost never better
  greyCost: 0.5, // for each written grey word: there is a definition to find
};
const MAX_LETTERS = 8; // of a grey word
const LINK_SCORES = [0, 0, 0.25, 1, 1.5, 2, 2.5, 3, 3.5]; // same as a written grey word with all its letters crossed
const CHECKED_LETTER = 0.5; // value of a letter of the list that is also in a grey word: a crossing of two words has two of them
const FREE_LETTER = 0.08; // value of a new letter that a word can cross, for the most useful letter
const GROUP_COST = 8; // for each part of the grid that is not connected to the others
const RANDOMNESS = 0.4;
const TOLERANCE = 1;
const STALE_ROUNDS_PER_WORD = 10;
const NB_COMPLETIONS = 60; // grey words compared to complete a column
const NB_CONNECTIONS = 16; // grey words tried to connect each column of an island
const NB_GROWN_LINKS = 12; // links, and longer words for each one, tried to cross a single word
const NB_GROWN_WORDS = 12;
const NB_PAIRS = 12; // positions of the single words that are evaluated with the grey words that can grow
const NB_JOINS = 250; // grey words tried to join a column of the grid and a column of an island
const NB_EVALUATED = 14; // positions of an island that are evaluated with all their grey words

const toCodes = (word) => Uint8Array.from(word, (letter) => letter.charCodeAt(0) - 64);
const toNumber = (codes, first = 0, end = codes.length) => {
  let number = 0;
  for (let i = first; i < end; i++) number = number * 27 + codes[i];
  return number;
};

/**
 * Read the text of a file of compute_open_islands.mjs, or of compute_islands.mjs: Map size -> [{ members: [{ id, line, shift }], columns, links, score }].
 * The islands with a word that is not in the list anymore are ignored.
 */
export function readIslands(text, words) {
  const ids = new Map(words.map((word, id) => [word, id]));
  const islands = new Map();
  for (const line of text.trim().split(/\r?\n/).slice(1)) {
    const [score, size, members, greyWords] = line.split(",");
    if (greyWords === undefined) continue;
    const island = { score: Number(score), members: [], links: [], columns: null };
    for (const member of members.split(" ")) {
      const [word, shift] = member.split("@");
      if (!ids.has(word)) break;
      island.members.push({ id: ids.get(word), line: island.members.length, shift: Number(shift) });
    }
    if (island.members.length !== Number(size)) continue;
    island.links = greyWords.trim().split(" ").filter((word) => !word.includes("-")); // the finished ones
    if (!islands.has(Number(size))) islands.set(Number(size), []);
    islands.get(Number(size)).push(island);
  }
  return islands;
}

/** All the grey words, and where they contain each group of 1 to 5 letters. */
class GreyWords {
  constructor(texts) {
    this.texts = texts;
    this.codes = texts.map(toCodes);
    this.numbers = this.codes.map((codes) => toNumber(codes));
    const lists = new Map();
    this.codes.forEach((codes, word) => {
      for (let first = 0; first < codes.length; first++) {
        for (let end = first + 1; end <= Math.min(codes.length, first + 5); end++) {
          if (end - first === codes.length) continue;
          const number = toNumber(codes, first, end);
          if (!lists.has(number)) lists.set(number, []);
          lists.get(number).push(word * 8 + first);
        }
      }
    });
    this.completions = lists;
  }

  /** Words that contain these letters, longer than them: [word * 8 + position of the letters]. */
  find(letters) {
    if (letters.length <= 5) return this.completions.get(toNumber(letters)) ?? [];
    const start = this.completions.get(toNumber(letters, 0, 5)) ?? [];
    return start.filter((item) => {
      const codes = this.codes[item >> 3];
      return codes.length > letters.length && letters.every((letter, i) => codes[(item & 7) + i] === letter);
    });
  }
}

export class OpenBoard extends IslandBoard {
  constructor(words, dictionary, settings) {
    super(words, false, dictionary, [...LINK_SCORES, 0, 0, 0]);
    this.sizeWeight = settings.sizeWeight;
    this.greyCost = settings.greyCost;
    this.nbListed = words.length;
    this.growthWeight = settings.growthWeight;
    this.nbGrowths = 0;
    this.minGreyCrosses = 3; // for the grey words added in the grid by addGreys
    const listed = new Set(words);
    this.greyWords = new GreyWords(dictionary.filter((word) => !listed.has(word) && word.length <= MAX_LETTERS));
    this.nbSlots = Math.max(20, words.length);
    this.words = [...words, ...new Array(this.nbSlots).fill("")];
    this.codes = [...this.codes, ...new Array(this.nbSlots).fill(new Uint8Array(0))];
    const highest = Math.max(...this.allLetterCounts);
    this.letterValues = Float64Array.from(this.allLetterCounts, (count) => (FREE_LETTER * count) / highest);
    this.bits = new Uint8Array(this.width * this.width); // used by evaluatePiece
  }

  // ---------- Grids ----------

  setGrey(id, word) {
    if (this.words[id] === word) return;
    this.words[id] = word;
    this.codes[id] = toCodes(word);
  }

  save() {
    const grid = super.save();
    const { nbListed } = this;
    grid.greys = this.words.slice(nbListed);
    for (let id = 0; id < grid.spots.length; id++) if (this.spots[id] < 0) grid.spots[id] = -1;
    grid.greyCosts = this.getGreyCosts();
    grid.nbGroups = this.countGroups();
    return grid;
  }

  /** { spots, greys } of the board, even if some words are not placed. They can be changed and given to load(). */
  copy() {
    return { spots: this.spots.slice(), greys: this.words.slice(this.nbListed) };
  }

  fill(grid, removedWords) {
    const spots = grid.spots.slice();
    grid.greys.forEach((word, slot) => {
      const id = this.nbListed + slot;
      this.setGrey(id, spots[id] < 0 ? "" : word);
    });
    super.fill({ spots }, removedWords);
  }

  /** Restore a grid without some words. The grey words that are not valid anymore are replaced or removed. */
  load(grid, removedWords) {
    const { nbListed } = this;
    const current = { spots: Int32Array.from(grid.spots), greys: grid.greys.slice() };
    const removed = new Set();
    const remove = (id) => {
      if (id < nbListed) removed.add(id);
      current.spots[id] = -1;
    };
    removedWords.forEach(remove);
    for (;;) {
      this.fill(current, [...removed]);
      let isChanged = false;
      for (let id = nbListed; id < this.words.length; id++) {
        if (this.spots[id] >= 0 && this.countCrossesOf(id) < 2) {
          remove(id);
          isChanged = true;
        }
      }
      if (isChanged) continue;
      const wrongLink = this.readLinks();
      if (!wrongLink) break;
      if (wrongLink.id !== undefined) {
        remove(wrongLink.id); // twice the same grey word
        continue;
      }
      const { cells, orientation } = wrongLink;
      const grey = Math.random() < 0.7 ? this.findCompletion(cells, orientation) : null;
      const slot = grey ? current.spots.indexOf(-1, nbListed) : -1;
      if (slot >= 0) {
        current.greys[slot - nbListed] = this.greyWords.texts[grey.word];
        current.spots[slot] = grey.first * 2 + orientation;
      } else {
        remove(this.owners[1 - orientation][cells[Math.floor(Math.random() * cells.length)]]);
      }
    }
    if (!removed.size) return;
    for (const cell of this.filledCells) if (this.used[cell] !== 3) this.addSpotsCrossing(cell, this.used[cell] - 1);
    this.spots.forEach((spot, id) => spot >= 0 && this.addSpotsBeside(id));
  }

  readLinks() {
    this.linkScore = 0;
    this.usedLinks.clear();
    for (let id = this.nbListed; id < this.words.length; id++) {
      if (this.spots[id] < 0) continue;
      const code = toNumber(this.codes[id]);
      if (this.usedLinks.has(code)) return { id };
      this.usedLinks.add(code);
    }
    for (const link of this.findLinks()) {
      if (link.cells.length > MAX_LETTERS || !this.linkCodes.has(link.code) || this.usedLinks.has(link.code)) return link;
      this.usedLinks.add(link.code);
      this.linkScore += this.linkScores[link.cells.length];
    }
    return undefined;
  }

  countCrossesOf(id) {
    const step = this.spots[id] & 1 ? this.width : 1;
    let nb = 0;
    for (let i = 0, cell = this.spots[id] >> 1; i < this.codes[id].length; i++, cell += step) if (this.used[cell] === 3) nb++;
    return nb;
  }

  /** The crossings with a grey word count for one letter of the list instead of two, and each grey word has a cost. */
  getGreyCosts() {
    let costs = 0;
    for (let id = this.nbListed; id < this.words.length; id++) {
      if (this.spots[id] >= 0) costs += this.greyCost + CHECKED_LETTER * this.countCrossesOf(id);
    }
    return costs;
  }

  countGroups() {
    let nbUnused = 0;
    for (const spot of this.spots) if (spot < 0) nbUnused++;
    return super.countGroups() - nbUnused;
  }

  getScore(grid) {
    const isBoard = grid === this;
    const greyCosts = isBoard ? this.getGreyCosts() : grid.greyCosts;
    return super.getScore(grid) - greyCosts - GROUP_COST * ((isBoard ? this.countGroups() : grid.nbGroups) - 1);
  }

  // ---------- Grey words ----------

  /** Quick version of checkGrey: only the letters. */
  canWrite(code, first, step, side) {
    const { letters } = this;
    if (letters[first - step] || letters[first + code.length * step]) return false;
    for (let i = 0, cell = first; i < code.length; i++, cell += step) {
      if (letters[cell]) {
        if (letters[cell] !== code[i]) return false;
      } else if (letters[cell + side] || letters[cell - side]) return false;
    }
    return true;
  }

  /**
   * Can this grey word be written from this cell? Its new letters can't touch another word on their sides.
   * Returns { word, first, nbCrosses, freeValue }, or null.
   */
  checkGrey(word, first, orientation) {
    const { letters, used, width, letterValues } = this;
    const codes = this.greyWords.codes[word];
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const same = 1 << orientation;
    if (letters[first - step] || letters[first + codes.length * step]) return null;
    let nbCrosses = 0;
    let freeValue = 0;
    let distance = 2; // from the last crossed letter: the letters next to a crossed one are difficult to cross
    for (let i = 0, cell = first; i < codes.length; i++, cell += step) {
      if (letters[cell]) {
        if (letters[cell] !== codes[i] || used[cell] & same) return null;
        nbCrosses++;
        distance = 0;
      } else {
        if (letters[cell + side] || letters[cell - side]) return null;
        distance++;
        if (distance > 1 && !letters[cell + step]) freeValue += letterValues[codes[i]];
      }
    }
    return { word, first, nbCrosses, freeValue };
  }

  /** Best grey word that contains the letters of these cells, or null. */
  findCompletion(cells, orientation, usedCodes = this.usedLinks, minCrosses = 0) {
    const { letters, width, greyWords } = this;
    const step = orientation ? width : 1;
    const list = greyWords.find(cells.map((cell) => letters[cell]));
    // the words are in alphabetical order: take them everywhere in the list
    const jump = Math.max(1, list.length / NB_COMPLETIONS);
    let best = null;
    let bestScore = -Infinity;
    for (let i = Math.random() * Math.min(jump, list.length); i < list.length; i += jump) {
      const item = list[Math.floor(i)];
      const word = item >> 3;
      const grey = this.checkGrey(word, cells[0] - (item & 7) * step, orientation);
      if (!grey || grey.nbCrosses < minCrosses || usedCodes.has(greyWords.numbers[word])) continue;
      const nbNew = greyWords.codes[word].length - grey.nbCrosses;
      const score = CHECKED_LETTER * grey.nbCrosses + grey.freeValue - 0.05 * nbNew + 0.2 * Math.random();
      if (score > bestScore) {
        bestScore = score;
        best = grey;
      }
    }
    return best;
  }

  /** Write the letters of a word. cells receives [cell, old letter, old value of used...] to erase it. */
  write(codes, first, orientation, changes) {
    const step = orientation ? this.width : 1;
    for (let i = 0, cell = first; i < codes.length; i++, cell += step) {
      changes.push(cell, this.letters[cell], this.used[cell]);
      this.letters[cell] = codes[i];
      this.used[cell] |= 1 << orientation;
    }
  }

  undo(changes) {
    for (let i = changes.length - 3; i >= 0; i -= 3) {
      this.letters[changes[i]] = changes[i + 1];
      this.used[changes[i]] = changes[i + 2];
    }
  }

  // ---------- Pieces: islands or single words, placed with their grey words ----------

  /** Can the words of the piece be there, without looking at the other direction? Returns the number of crosses, or -1. */
  fitPiece(piece, spots) {
    const { letters, used, width, codes } = this;
    const orientation = spots[0] & 1;
    const step = orientation ? width : 1;
    const same = 1 << orientation;
    let nbCrosses = 0;
    for (let m = 0; m < spots.length; m++) {
      const code = codes[piece.members[m].id];
      const first = spots[m] >> 1;
      if (letters[first - step] || letters[first + step * code.length]) return -1;
      const row = Math.floor(first / width);
      const col = first - row * width;
      if (row < 12 || col < 12 || row > width - 24 || col > width - 24) return -1;
      for (let i = 0, cell = first; i < code.length; i++, cell += step) {
        if (!letters[cell]) continue;
        if (letters[cell] !== code[i] || used[cell] & same) return -1;
        nbCrosses++;
      }
    }
    return nbCrosses;
  }

  /**
   * Place a piece and complete its columns, calculate the score, then undo everything.
   * connection: { word, first } grey word to write first, or null. Returns { score, spots, greys }, or null.
   */
  evaluatePiece(piece, spots, connection) {
    const { letters, used, width, codes, linkCodes, linkScores, greyWords } = this;
    const nbCrosses = this.fitPiece(piece, spots);
    if (nbCrosses < 0) return null;
    const orientation = spots[0] & 1;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const other = 1 - orientation;
    const otherBit = 1 << other;
    const changes = [];
    const newCells = new Set();
    for (let m = 0; m < spots.length; m++) {
      const code = codes[piece.members[m].id];
      for (let i = 0, cell = spots[m] >> 1; i < code.length; i++, cell += step) if (!letters[cell]) newCells.add(cell);
    }
    spots.forEach((spot, m) => this.write(codes[piece.members[m].id], spot >> 1, orientation, changes));
    let score = nbCrosses;
    let isConnected = nbCrosses > 0;
    const usedCodes = new Set(this.usedLinks);
    const greys = [];
    const { box } = this;
    spots.forEach((spot, m) => (this.box = this.getBoxWith(codes[piece.members[m].id].length, spot)));

    const addGrey = (grey) => {
      const code = greyWords.codes[grey.word];
      if (usedCodes.has(greyWords.numbers[grey.word])) return false;
      usedCodes.add(greyWords.numbers[grey.word]);
      // links that become a part of this word
      let oldLength = 0;
      for (let i = 0, cell = grey.first; i <= code.length; i++, cell += side) {
        if (i < code.length && letters[cell] && !newCells.has(cell)) {
          oldLength++;
          isConnected = true;
        } else {
          score -= linkScores[oldLength];
          oldLength = 0;
        }
      }
      this.write(code, grey.first, other, changes);
      this.box = this.getBoxWith(code.length, grey.first * 2 + other);
      score += CHECKED_LETTER * grey.nbCrosses - this.greyCost + grey.freeValue;
      greys.push(grey);
      return true;
    };

    let isValid = true;
    if (connection) {
      const grey = this.checkGrey(connection.word, connection.first, other);
      isValid = grey !== null && addGrey(grey);
    }
    const toComplete = [];
    const seen = new Set();
    if (isValid) {
      for (const cell of newCells) {
        if (used[cell] & otherBit) continue; // in the grey word of the connection
        let first = cell;
        while (letters[first - side]) first -= side;
        if (!letters[first + side] || seen.has(first)) continue;
        seen.add(first);
        const cells = [];
        let code = 0;
        let oldLength = 0;
        let oldScore = 0;
        for (let c = first; letters[c]; c += side) {
          if (used[c] & otherBit) isValid = false; // a word would be longer
          cells.push(c);
          code = code * 27 + letters[c];
          if (newCells.has(c)) {
            oldScore += linkScores[oldLength];
            oldLength = 0;
          } else {
            oldLength++;
            isConnected = true;
          }
        }
        if (!isValid || cells.length > MAX_LETTERS) {
          isValid = false;
          break;
        }
        if (linkCodes.has(code) && !usedCodes.has(code)) {
          usedCodes.add(code);
          score += linkScores[cells.length] - oldScore - linkScores[oldLength];
        } else {
          toComplete.push({ cells, nbWords: greyWords.find(cells.map((c) => letters[c])).length });
        }
      }
    }
    if (isValid) {
      toComplete.sort((a, b) => a.nbWords - b.nbWords);
      for (const { cells, nbWords } of toComplete) {
        const grey = nbWords ? this.findCompletion(cells, other, usedCodes) : null;
        if (!grey || !addGrey(grey)) {
          isValid = false;
          break;
        }
      }
    }
    const newBox = this.box;
    this.box = box;
    this.undo(changes);
    if (!isValid || (!isConnected && box)) return null;
    return { score: score - this.getSizeCost(box, newBox) - this.getPieceCost(piece, spots[0] >> 1, orientation), spots, greys };
  }

  getSizeCost(oldBox, newBox) {
    const getSide = (b) => (b ? Math.max(b.maxCol - b.minCol, b.maxRow - b.minRow) + 1 : 0);
    return this.sizeWeight * (getSide(newBox) - getSide(oldBox));
  }

  // ---------- For method 20 ----------

  /** Cost of the position of a piece, for the cell of the first letter of its first word. */
  getPieceCost() {
    return 0;
  }

  /** Cost of the position of a single word. */
  getSpotCost() {
    return 0;
  }

  /** Positions of a piece against the grid: onPosition(origin, orientation). */
  findTouchingPositions() {}

  /** Columns of a piece: [{ letters, line, col }], where line is the first one. Only groups without a hole. */
  getColumns(piece) {
    if (piece.columns) return piece.columns;
    const byColumn = new Map();
    for (const { id, line, shift } of piece.members) {
      this.codes[id].forEach((letter, i) => {
        const col = shift + i;
        if (!byColumn.has(col)) byColumn.set(col, []);
        const groups = byColumn.get(col);
        const last = groups.at(-1);
        if (last && last.line + last.letters.length === line) last.letters.push(letter);
        else groups.push({ letters: [letter], line, col });
      });
    }
    const columns = [...byColumn.values()].flat();
    piece.columns = piece.members.length === 1 ? columns : columns.filter(({ letters }) => letters.length > 1);
    return piece.columns;
  }

  /**
   * Written grey words that can be replaced: nothing crosses their new letters, and the other letters are together.
   * Returns [{ id, cells }], where the cells are the letters to keep.
   */
  findProvisionalGreys() {
    const { used, width, nbListed, words, codes, letters } = this;
    const provisional = [];
    for (let id = nbListed; id < words.length; id++) {
      if (this.spots[id] < 0) continue;
      const step = this.spots[id] & 1 ? width : 1;
      const side = this.spots[id] & 1 ? 1 : width;
      const cells = [];
      let nbGroups = 0;
      let isFree = true;
      for (let i = 0, cell = this.spots[id] >> 1; i < codes[id].length; i++, cell += step) {
        if (used[cell] === 3) {
          if (cells.at(-1) !== cell - step) nbGroups++;
          cells.push(cell);
        } else if (letters[cell - side] || letters[cell + side]) isFree = false;
      }
      if (isFree && nbGroups === 1) provisional.push({ id, cells });
    }
    return provisional;
  }

  /** Remove the new letters of a provisional grey word during action(). */
  withoutGrey({ id, cells }, action) {
    const orientation = this.spots[id] & 1;
    const step = orientation ? this.width : 1;
    const changes = [];
    for (let i = 0, cell = this.spots[id] >> 1; i < this.codes[id].length; i++, cell += step) {
      changes.push(cell, this.letters[cell], this.used[cell]);
      if (this.used[cell] !== 3) this.letters[cell] = 0;
      this.used[cell] &= ~(1 << orientation);
    }
    const number = toNumber(this.codes[id]);
    this.usedLinks.delete(number);
    const result = action(CHECKED_LETTER * cells.length - this.greyCost);
    this.usedLinks.add(number);
    this.undo(changes);
    return result;
  }

  /** Same as fitPiece, for the cell of the first letter of the first word. */
  fitPieceAt(piece, origin, orientation) {
    const { letters, used, width, codes } = this;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const same = 1 << orientation;
    let nbCrosses = 0;
    for (const { id, line, shift } of piece.members) {
      const code = codes[id];
      const first = origin + line * side + shift * step;
      if (letters[first - step] || letters[first + step * code.length]) return -1;
      for (let i = 0, cell = first; i < code.length; i++, cell += step) {
        if (!letters[cell]) continue;
        if (letters[cell] !== code[i] || used[cell] & same) return -1;
        nbCrosses++;
      }
    }
    return nbCrosses;
  }

  /** Best way to add a piece to the grid: { score, spots, greys, replaced }, or null. */
  findBestMove(piece, randomness) {
    const { letters, used, width, codes, greyWords } = this;
    // the best positions: { estimate, origin, orientation, connection }
    const candidates = [];
    const keep = (nbCrosses, bonus, origin, orientation, word, first) => {
      const estimate = nbCrosses + bonus + Math.random() - this.getPieceCost(piece, origin, orientation);
      if (candidates.length === NB_EVALUATED && estimate <= candidates[NB_EVALUATED - 1].estimate) return;
      const connection = word < 0 ? null : { word, first };
      let i = candidates.length;
      while (i > 0 && candidates[i - 1].estimate < estimate) i--;
      candidates.splice(i, 0, { estimate, origin, orientation, connection });
      if (candidates.length > NB_EVALUATED) candidates.pop();
    };
    const freeCells = Array.from({ length: 27 }, () => []);
    for (const cell of this.filledCells) if (used[cell] !== 3) freeCells[letters[cell]].push(cell);

    // a word of the piece crosses the grid
    const tried = new Set();
    for (const { id, line, shift } of piece.members) {
      const code = codes[id];
      for (let i = 0; i < code.length; i++) {
        for (const cell of freeCells[code[i]]) {
          const orientation = used[cell] === 1 ? 1 : 0;
          const step = orientation ? width : 1;
          const side = orientation ? 1 : width;
          const origin = cell - line * side - (shift + i) * step;
          if (tried.has(origin * 2 + orientation)) continue;
          tried.add(origin * 2 + orientation);
          const nbCrosses = this.fitPieceAt(piece, origin, orientation);
          if (nbCrosses >= 0) keep(nbCrosses, 0, origin, orientation, -1, 0);
        }
      }
    }

    this.findTouchingPositions(piece, (origin, orientation) => keep(1, 0, origin, orientation, -1, 0));

    // a grey word goes from a column of the piece to a letter of the grid
    const columns = this.getColumns(piece);
    for (const { letters: columnLetters, line, col } of columns) {
      const list = greyWords.find(columnLetters);
      for (let n = 0; n < Math.min(NB_CONNECTIONS, list.length); n++) {
        const item = list[Math.floor(Math.random() * list.length)];
        const word = item >> 3;
        const position = item & 7;
        const code = greyWords.codes[word];
        for (let i = 0; i < code.length; i++) {
          if (i >= position - 1 && i <= position + columnLetters.length) continue;
          for (const cell of freeCells[code[i]]) {
            const orientation = used[cell] === 1 ? 0 : 1; // same direction as the word of the grid
            const step = orientation ? width : 1;
            const side = orientation ? 1 : width;
            const first = cell - i * side;
            // the grey word is shorter than the piece: check it first
            if (!this.canWrite(code, first, side, step)) continue;
            const origin = first + (position - line) * side - col * step;
            const nbCrosses = this.fitPieceAt(piece, origin, orientation);
            if (nbCrosses >= 0) keep(nbCrosses, 0.5 * columnLetters.length, origin, orientation, word, first);
          }
        }
      }
    }

    let best = null;
    const evaluateAll = (list, replaced, scoreChange) => {
      list.sort((a, b) => b.estimate - a.estimate);
      for (const { origin, orientation, connection } of list.slice(0, NB_EVALUATED)) {
        const move = this.evaluatePiece(piece, this.getIslandSpots(piece, origin, orientation), connection);
        if (!move) continue;
        move.score += scoreChange + randomness * Math.random();
        if (!best || move.score > best.score) best = { ...move, replaced };
      }
    };
    evaluateAll(candidates, null, 0);

    // a grey word joins a column of the piece and a column of the grid: replace a provisional word, or make a link longer
    const cores = [
      ...this.findProvisionalGreys(),
      ...this.findLinks().map(({ cells }) => ({ id: -1, cells })),
    ].sort(() => Math.random() - 0.5);
    for (const core of cores.slice(0, 12)) {
      const side = core.cells[1] - core.cells[0];
      const orientation = side === 1 ? 1 : 0; // of the piece
      const step = orientation ? width : 1;
      const list = greyWords.find(core.cells.map((cell) => letters[cell]));
      const evaluateJoins = (oldScore) => {
        const joins = [];
        const jump = Math.max(1, list.length / NB_JOINS);
        for (let n = Math.random() * Math.min(jump, list.length); n < list.length; n += jump) {
          const item = list[Math.floor(n)];
          const word = item >> 3;
          const code = greyWords.codes[word];
          const first = core.cells[0] - (item & 7) * side;
          if (!this.canWrite(code, first, side, step)) continue;
          const coreEnd = (item & 7) + core.cells.length;
          for (const { letters: columnLetters, line, col } of columns) {
            const size = columnLetters.length;
            for (let i = 0; i + size <= code.length; i++) {
              if (code[i] !== columnLetters[0]) continue;
              if (i < coreEnd + 1 && i + size > (item & 7) - 1) continue; // an empty line between them
              let j = 1;
              while (j < size && code[i + j] === columnLetters[j]) j++;
              if (j < size) continue;
              const origin = first + (i - line) * side - col * step;
              if (this.fitPieceAt(piece, origin, orientation) < 0) continue;
              joins.push({ estimate: size + Math.random(), origin, orientation, connection: { word, first } });
            }
          }
        }
        evaluateAll(joins, core.id < 0 ? null : core.id, -oldScore);
      };
      if (core.id < 0) evaluateJoins(0);
      else this.withoutGrey(core, evaluateJoins);
    }
    return best;
  }

  /** Place a piece with its grey words. remainingWords can be placed after it, one by one. */
  placeMove(piece, { spots, greys, replaced, listed = [] }, remainingWords) {
    const grid = this.copy();
    for (const { id, spot } of listed) grid.spots[id] = spot; // columns of method 21
    if (replaced !== null && replaced !== undefined) grid.spots[replaced] = -1;
    const orientation = 1 - (spots[0] & 1);
    piece.members.forEach(({ id }, m) => (grid.spots[id] = spots[m]));
    for (const { word, first } of greys) {
      const id = grid.spots.indexOf(-1, this.nbListed);
      if (id < 0) return false;
      grid.greys[id - this.nbListed] = this.greyWords.texts[word];
      grid.spots[id] = first * 2 + orientation;
    }
    this.load(grid, remainingWords.filter((id) => grid.spots[id] < 0));
    return true;
  }

  // ---------- Construction ----------

  getSingles(excluded = new Set()) {
    const ids = [];
    for (let id = 0; id < this.nbListed; id++) if (this.spots[id] < 0 && !excluded.has(id)) ids.push(id);
    return ids;
  }

  buildFromSet(set, randomness, nbTried, stats) {
    const inIslands = new Set(set.flatMap(({ members }) => members.map(({ id }) => id)));
    const middle = this.width >> 1;
    let waiting = [...set].sort(() => Math.random() - 0.5);
    this.reset([], false);
    this.words.forEach((_, id) => id >= this.nbListed && this.setGrey(id, ""));
    let isStarted = false;
    while (!isStarted && waiting.length) {
      const first = waiting.pop();
      const move = this.evaluatePiece(first, this.getIslandSpots(first, middle * this.width + middle, 0), null);
      if (!move) continue;
      isStarted = true;
      this.placeMove(first, move, []);
    }
    if (!isStarted) {
      const id = Math.floor(Math.random() * this.nbListed);
      const spots = new Int32Array(this.words.length).fill(-1);
      spots[id] = (middle * this.width + middle) * 2;
      this.load({ spots, greys: new Array(this.nbSlots).fill("") }, this.getSingles(new Set([id])));
      waiting = [];
    }
    let nbFailures = 0;
    let hasSpots = false; // the spots of the single words are only calculated when no island can be connected
    while (waiting.length && nbFailures < 2 * set.length) {
      let best = null;
      for (const island of waiting.slice(0, nbTried)) {
        const move = this.findBestMove(island, randomness);
        if (move && (!best || move.score > best.move.score)) best = { island, move };
      }
      if (best && this.placeMove(best.island, best.move, [])) {
        hasSpots = false;
        waiting = waiting.filter((island) => island !== best.island);
        stats.nbConnected++;
        if (best.move.replaced !== null) stats.nbReplaced++;
        continue;
      }
      nbFailures++;
      waiting.push(...waiting.splice(0, nbTried)); // try other islands at the next step
      if (!hasSpots) this.load(this.copy(), this.getSingles(inIslands));
      hasSpots = true;
      const single = this.findBestCrossing(randomness);
      if (!single) continue;
      if (this.evaluate(single.id, single.spot) < 0) this.crossingSpots.get(single.id).delete(single.spot);
      else this.place(single.id, single.spot);
    }
    stats.nbNotConnected += waiting.length;
    this.load(this.copy(), this.getSingles());
    this.placeRemainingWords(randomness);
  }

  placeRemainingWords(randomness) {
    while (this.crossingSpots.size) {
      const pair = this.growthWeight > 0 ? this.findBestPair(randomness) : null;
      // without any grey word, the choice of crossword.js also looks at the letters that stay free
      const best = pair?.greys.length ? pair : this.findBestCrossing(randomness);
      if (best) {
        if (this.evaluate(best.id, best.spot) < 0) this.crossingSpots.get(best.id).delete(best.spot);
        else {
          this.place(best.id, best.spot);
          for (const grey of best.greys ?? []) {
            this.placeGrey(grey, 1 - (best.spot & 1));
            this.nbGrowths++;
          }
        }
        continue;
      }
      // no word can cross: connect the longest one with a grey word, or place it alone
      let longest = -1;
      for (const id of this.crossingSpots.keys()) {
        if (longest < 0 || this.codes[id].length > this.codes[longest].length) longest = id;
      }
      const piece = { members: [{ id: longest, line: 0, shift: 0 }], columns: null };
      const move = this.findBestMove(piece, randomness);
      const others = [...this.crossingSpots.keys()].filter((id) => id !== longest);
      if (!move || !this.placeMove(piece, move, others)) this.place(longest, this.findIsolatedSpot(longest));
    }
  }

  /**
   * Grey words that can grow, or be written, to cross the letters of a word that was just written in the board.
   * They already have at least 2 letters in the grid. Returns { gain, greys }.
   */
  findGrowths(id, spot) {
    const { letters, used, width, linkScores, greyWords } = this;
    const orientation = spot & 1;
    const other = 1 - orientation;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const { length } = this.codes[id];
    const greys = [];
    const usedCodes = new Set(this.usedLinks);
    let gain = 0;
    let lastGrown = -2; // two columns side by side would touch each other
    for (let i = 0, cell = spot >> 1; i < length; i++, cell += step) {
      if (used[cell] === 3 || letters[cell - side] || letters[cell + side] || i - lastGrown < 2) continue;
      let best = null;
      let bestGain = 0;
      for (const direction of [-side, side]) {
        // nearest letters of this column: a gap of 1 to 5 cells, that touches nothing
        let gap = 1;
        while (gap <= 5 && !letters[cell + (gap + 1) * direction]) gap++;
        if (gap > 5) continue;
        const cells = [];
        for (let c = cell + (gap + 1) * direction; letters[c] && cells.length < MAX_LETTERS; c += direction) cells.push(c);
        if (cells.length < 2 || cells.length + gap + 1 > MAX_LETTERS || cells.some((c) => used[c] & (1 << other))) continue;
        let isFree = true;
        for (let g = 1; g <= gap && isFree; g++) {
          const c = cell + g * direction;
          isFree = !letters[c + step] && !letters[c - step];
        }
        if (!isFree) continue;
        if (direction < 0) cells.reverse();
        const grey = this.findGrowth(cells, cell, other, usedCodes);
        if (!grey) continue;
        const newGain = CHECKED_LETTER * grey.nbCrosses - this.greyCost - linkScores[cells.length];
        if (newGain > bestGain) {
          bestGain = newGain;
          best = grey;
        }
      }
      if (!best) continue;
      gain += bestGain;
      lastGrown = i;
      usedCodes.add(greyWords.numbers[best.word]);
      greys.push(best);
    }
    return { gain, greys };
  }

  /** Grey word that contains the letters of these cells and of another cell of the same column. */
  findGrowth(cells, cell, orientation, usedCodes) {
    const { letters, width, greyWords } = this;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const distance = (cell - cells[0]) / step;
    const letter = letters[cell];
    const list = greyWords.find(cells.map((c) => letters[c]));
    let best = null;
    const start = Math.floor(Math.random() * list.length);
    for (let n = 0; n < list.length; n++) {
      const item = list[(start + n) % list.length];
      const word = item >> 3;
      const code = greyWords.codes[word];
      if (code[(item & 7) + distance] !== letter) continue; // also when it is out of the word
      const first = cells[0] - (item & 7) * step;
      if (!this.canWrite(code, first, step, side) || usedCodes.has(greyWords.numbers[word])) continue;
      const grey = this.checkGrey(word, first, orientation);
      if (grey && (!best || grey.nbCrosses > best.nbCrosses)) best = grey;
      if (best && best.nbCrosses > cells.length + 1) break;
    }
    return best;
  }

  /** Some positions where a remaining word only crosses the new letters of grey words that would grow: [{ id, spot }]. */
  findGrownSpots() {
    const { letters, width, greyWords, crossingSpots, letterPositions } = this;
    const links = this.findLinks();
    const found = [];
    for (let n = 0; n < Math.min(NB_GROWN_LINKS, links.length); n++) {
      const { cells, orientation } = links[Math.floor(Math.random() * links.length)];
      const step = orientation ? width : 1;
      const side = orientation ? 1 : width;
      const list = greyWords.find(cells.map((cell) => letters[cell]));
      for (let k = 0; k < Math.min(NB_GROWN_WORDS, list.length); k++) {
        const item = list[Math.floor(Math.random() * list.length)];
        const code = greyWords.codes[item >> 3];
        const start = item & 7;
        const first = cells[0] - start * step;
        if (!this.canWrite(code, first, step, side)) continue;
        for (let i = 0; i < code.length; i++) {
          if (i >= start - 1 && i <= start + cells.length) continue; // too close to the link
          const cell = first + i * step;
          if (letters[cell]) continue;
          const positions = letterPositions[code[i]];
          const nbPositions = positions.length / 2;
          for (let j = 0; j < Math.min(6, nbPositions); j++) {
            const draw = 2 * Math.floor(Math.random() * nbPositions);
            const id = positions[draw];
            if (!crossingSpots.has(id)) continue;
            const spot = (cell - positions[draw + 1] * side) * 2 + 1 - orientation;
            if (this.evaluate(id, spot) >= 0) found.push({ id, spot });
          }
        }
      }
    }
    return found;
  }

  /** Best position of all the remaining words, with the grey words that grow to cross them: { id, spot, greys }, or null. */
  findBestPair(randomness) {
    const { minCol, minRow, maxCol, maxRow } = this.box;
    const currentSide = Math.max(maxCol - minCol, maxRow - minRow) + 1;
    const candidates = [];
    const keep = (id, spot, col, row, value) => {
      const last = this.codes[id].length - 1;
      const vertical = spot & 1;
      const nbCols = Math.max(maxCol, vertical ? col : col + last) - Math.min(minCol, col) + 1;
      const nbRows = Math.max(maxRow, vertical ? row + last : row) - Math.min(minRow, row) + 1;
      const sizeCost = this.sizeWeight * (Math.max(nbCols, nbRows) - currentSide) + this.getSpotCost(id, spot);
      const score = value - sizeCost + randomness * Math.random();
      if (candidates.length === NB_PAIRS && score <= candidates[NB_PAIRS - 1].score) return;
      let i = candidates.length;
      while (i > 0 && candidates[i - 1].score < score) i--;
      candidates.splice(i, 0, { id, spot, score, greys: [] });
      if (candidates.length > NB_PAIRS) candidates.pop();
    };
    for (const [id, spots] of this.crossingSpots) {
      for (const { spot, col, row, value } of spots.values()) keep(id, spot, col, row, value);
    }
    const crossing = candidates.splice(0);
    for (const { id, spot } of this.findGrownSpots()) {
      const row = Math.floor((spot >> 1) / this.width);
      keep(id, spot, (spot >> 1) - row * this.width, row, this.growthWeight * CHECKED_LETTER);
    }
    candidates.push(...crossing);
    let best = null;
    for (const candidate of candidates) {
      const { id, spot } = candidate;
      const value = this.evaluate(id, spot);
      if (value < 0) continue;
      const changes = [];
      this.write(this.codes[id], spot >> 1, spot & 1, changes);
      const { gain, greys } = this.findGrowths(id, spot);
      this.undo(changes);
      if (this.newCrosses === 0 && !this.changesLinks) {
        // only connected by the grown words, that are already counted once
        if (greys.length === 0) continue;
        candidate.score -= this.growthWeight * CHECKED_LETTER;
      }
      candidate.score += this.growthWeight * gain;
      candidate.greys = greys;
      if (!best || candidate.score > best.score) best = candidate;
    }
    return best;
  }

  /** Write a grey word in a free slot. */
  placeGrey({ word, first }, orientation) {
    const id = this.spots.indexOf(-1, this.nbListed);
    if (id < 0) return;
    this.setGrey(id, this.greyWords.texts[word]);
    this.place(id, first * 2 + orientation);
  }

  /** Add grey words that cross several letters that are not crossed yet. */
  addGreys(nbTries) {
    for (let n = 0; n < nbTries; n++) {
      const cell = this.filledCells[Math.floor(Math.random() * this.filledCells.length)];
      if (this.used[cell] === 3) continue;
      const orientation = this.used[cell] === 1 ? 1 : 0;
      const side = orientation ? this.width : 1;
      let first = cell;
      while (this.letters[first - side]) first -= side;
      const cells = [];
      for (let c = first; this.letters[c]; c += side) cells.push(c);
      if (cells.some((c) => this.used[c] & (1 << orientation))) continue;
      const grey = this.findCompletion(cells, orientation, this.usedLinks, Math.max(this.minGreyCrosses, cells.length + 1));
      if (!grey) continue;
      const grid = this.copy();
      const id = grid.spots.indexOf(-1, this.nbListed);
      if (id < 0) return;
      grid.greys[id - this.nbListed] = this.greyWords.texts[grey.word];
      grid.spots[id] = grey.first * 2 + orientation;
      this.load(grid, []);
    }
  }

  /** Remove the new letters that nothing crosses, when the other letters are already a grey word. */
  shortenGreys() {
    const grid = this.copy();
    let isChanged = false;
    for (const { id, cells } of this.findProvisionalGreys()) {
      const number = toNumber(cells.map((cell) => this.letters[cell]));
      if (cells.length < 2 || !this.linkCodes.has(number) || this.usedLinks.has(number)) continue;
      this.usedLinks.add(number);
      grid.spots[id] = -1;
      isChanged = true;
    }
    if (isChanged) this.load(grid, []);
  }

  /** Words of the list and grey words with the lowest ranks: the weakest ones, a zone, or a side of the grid. */
  chooseWordsToRemove(grid, nbWords) {
    const { width, codes } = this;
    const ids = [];
    for (let id = 0; id < codes.length; id++) if (grid.spots[id] >= 0) ids.push(id);
    const getPosition = (id) => {
      const cell = grid.spots[id] >> 1;
      const row = Math.floor(cell / width);
      const half = (codes[id].length - 1) / 2;
      return grid.spots[id] & 1 ? [cell - row * width, row + half] : [cell - row * width + half, row];
    };
    const draw = Math.random();
    let getRank = (id) => Math.random() * (0.1 + grid.wordCrosses[id] / codes[id].length);
    if (draw > 0.8) {
      const { minCol, maxCol, minRow, maxRow } = grid.box;
      const useCols = maxCol - minCol > maxRow - minRow || (maxCol - minCol === maxRow - minRow && Math.random() < 0.5);
      const sign = Math.random() < 0.5 ? 1 : -1;
      getRank = (id) => {
        const half = (codes[id].length - 1) / 2;
        return sign * getPosition(id)[useCols ? 0 : 1] - (useCols === !(grid.spots[id] & 1) ? half : 0);
      };
    } else if (draw > 0.5) {
      const [centerCol, centerRow] = getPosition(ids[Math.floor(Math.random() * ids.length)]);
      getRank = (id) => {
        const [col, row] = getPosition(id);
        return Math.hypot(col - centerCol, row - centerRow);
      };
    }
    const ranks = new Map(ids.map((id) => [id, getRank(id)]));
    return ids.sort((a, b) => ranks.get(a) - ranks.get(b)).slice(0, nbWords);
  }

  /** Letters of each word that are also in another word, grey or not. */
  countCrossesOfWords() {
    const counts = new Int32Array(this.words.length);
    this.forEachLetter((id, cell) => {
      const side = this.spots[id] & 1 ? 1 : this.width;
      if (this.letters[cell - side] || this.letters[cell + side]) counts[id]++;
    });
    return counts;
  }

  /** Same format as toResult() of crossword.js: the links are all the grey words. */
  toResult(grid) {
    this.fill(grid, []);
    const { width, letters, words, nbListed } = this;
    const { minCol, minRow, maxCol, maxRow } = grid.box;
    const toText = (cells) => cells.map((cell) => String.fromCharCode(64 + letters[cell])).join("");
    const locate = (word, cell, orientation) => {
      const row = Math.floor(cell / width);
      return { word, col: cell - row * width - minCol, row: row - minRow, orientation };
    };
    const rows = [];
    for (let row = minRow; row <= maxRow; row++) {
      let text = "";
      for (let col = minCol; col <= maxCol; col++) text += letters[row * width + col] ? toText([row * width + col]) : " ";
      rows.push(text);
    }
    const placed = words.map((word, id) => locate(word, grid.spots[id] >> 1, grid.spots[id] & 1));
    const written = placed.filter((_, id) => id >= nbListed && grid.spots[id] >= 0);
    let nbCrosses = grid.nbCrosses;
    for (let id = nbListed; id < words.length; id++) if (grid.spots[id] >= 0) nbCrosses -= this.countCrossesOf(id);
    return {
      rows,
      words: placed.slice(0, nbListed),
      nb_crosses: nbCrosses, // between two words of the list
      links: [...written, ...this.findLinks().map(({ cells, orientation }) => locate(toText(cells), cells[0], orientation))],
      nbWritten: written.length,
    };
  }
}

/** Random island, more often a good one. */
export function pickIsland(islands) {
  const lists = [...islands.values()];
  const list = lists[Math.floor(Math.random() * lists.length)];
  return list[Math.floor(list.length * Math.random() ** 2)];
}

/** Improve a grid until it doesn't get better anymore. The best result is kept in bestGrid. */
function improve(board, startGrid, endTime, stats, bestGrid, islands, islandRounds) {
  const maxStaleRounds = STALE_ROUNDS_PER_WORD * board.nbListed;
  let current = startGrid;
  let bestScore = board.getScore(current);
  let staleRounds = 0;
  board.load(current, []);
  current = { ...current, wordCrosses: board.countCrossesOfWords() };
  while (board.nbListed > 1 && staleRounds < maxStaleRounds && performance.now() < endTime) {
    bestGrid.sendIfNeeded();
    stats.nbRounds++;
    staleRounds++;
    const maxRemoved = 3 + Math.round((7 * (staleRounds - 1)) / maxStaleRounds);
    const nbRemoved = Math.min(2 + Math.floor(Math.random() * (maxRemoved - 1)), board.nbListed - 1);
    for (let slot = 0; slot < board.nbSlots; slot++) board.setGrey(board.nbListed + slot, current.greys[slot]);
    const randomness = RANDOMNESS * Math.random();
    const island = Math.random() < islandRounds ? pickIsland(islands) : null;
    if (island) {
      // remove the words of the island and a few other ones, then place the island at once with its grey words
      const ids = new Set(island.members.map(({ id }) => id));
      const others = board.chooseWordsToRemove(current, Math.min(4, nbRemoved)).filter((id) => !ids.has(id));
      board.load(current, [...ids, ...others]);
      if (!board.box) continue;
      const singles = [...board.crossingSpots.keys()].filter((id) => !ids.has(id));
      const move = board.findBestMove(island, randomness);
      if (!move || !board.placeMove(island, move, singles)) continue;
    } else {
      board.load(current, board.chooseWordsToRemove(current, nbRemoved));
      if (!board.box) continue; // all the words were removed
    }
    board.placeRemainingWords(randomness);
    if (Math.random() < 0.3) board.addGreys(4);
    if (Math.random() < 0.1) board.shortenGreys();
    const score = board.getScore(board);
    if (score < bestScore - TOLERANCE) continue;
    if (island) stats.nbIslandMoves++;
    current = { ...board.save(), wordCrosses: board.countCrossesOfWords() };
    if (score > bestScore + 1e-9) {
      bestScore = score;
      staleRounds = 0;
      bestGrid.update(current);
    }
  }
}

class BestOpenGrid extends BestGrid {
  getResult() {
    return this.board.toResult(this.grid);
  }
}

/** Same parameters and result as generate() of crossword.js, with the islands of readIslands(). */
export function generate({ words, time_limit = 60, dictionary, islands, options = {} }, onBetterGrid) {
  const settings = { ...DEFAULT_OPTIONS, ...options };
  const startTime = performance.now();
  const endTime = startTime + time_limit * 1000;
  const buildEndTime = startTime + settings.buildTime * time_limit * 1000;
  const stats = { nbGrids: 0, nbRounds: 0, nbConnected: 0, nbReplaced: 0, nbNotConnected: 0, nbIslandMoves: 0 };
  const allowedIslands = new Map([...islands].filter(([size]) => size <= settings.maxSize));
  const board = new OpenBoard(words, dictionary, settings);
  const best = new BestOpenGrid(board, onBetterGrid);
  let grids = [];
  let set = [];
  while (stats.nbGrids === 0 || performance.now() < buildEndTime) {
    const coverage = settings.coverages[(stats.nbGrids >> 1) % settings.coverages.length];
    // each set is used twice, with a different order of the islands
    if (stats.nbGrids % 2 === 0) set = chooseSet(allowedIslands, words.length, Math.max(5, coverage * words.length));
    board.buildFromSet(set, RANDOMNESS * Math.random(), settings.nbTriedIslands, stats);
    board.addGreys(words.length);
    board.shortenGreys();
    const grid = { ...board.save(), coverage };
    stats.nbGrids++;
    best.update(grid);
    best.sendIfNeeded();
    grids.push(grid);
    grids = grids.sort((a, b) => board.getScore(b) - board.getScore(a)).slice(0, settings.nbImproved);
  }
  stats.firstScore = board.getScore(grids[0]);
  stats.coverages = grids.map(({ coverage }) => coverage);
  grids.forEach((grid, i) => {
    const now = performance.now();
    improve(board, grid, now + (endTime - now) / (grids.length + 1 - i), stats, best, allowedIslands, settings.islandRounds);
  });
  while (words.length > 1 && performance.now() < endTime) improve(board, best.grid, endTime, stats, best, allowedIslands, settings.islandRounds);
  stats.nbGrowths = board.nbGrowths;
  stats.finalScore = board.getScore(best.grid);
  const result = board.toResult(best.grid);
  stats.nbWritten = result.nbWritten;
  stats.time = (performance.now() - startTime) / 1000;
  return { ...result, stats };
}
