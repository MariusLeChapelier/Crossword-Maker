/*
 * Method 20: same grids as method 19, but with the smallest area and the fewest empty cells instead of the most crossings.
 * Removing a word rarely removes a whole row, so the area alone doesn't show the progress. The search uses a frame, a bit
 * smaller than the grid: each letter out of the frame has a cost. When all the letters are in the frame, its side with the
 * fewest letters is removed, and the search continues.
 */
const { search } = new URL(import.meta.url); // same version as this file
const { chooseSet } = await import(`./island-sets.js${search}`);
const { DEFAULT_OPTIONS: OPTIONS_19, OpenBoard } = await import(`./open-islands.js${search}`);

export const DEFAULT_OPTIONS = {
  ...OPTIONS_19,
  sizeWeight: 0, // replaced by the frame
  growthWeight: 0,
  greyCost: 0.5,
  coverages: [0], // part of the words that are in the islands of the first grids: they are better without any island
  buildTime: 0.25,
  outsideCost: 1, // for each letter out of the frame, compared to 1 for a crossing
  newLetterValue: 0.1, // for each letter that is only in a grey word: there are less empty cells
  firstArea: 1.5, // area of the first frame, compared to the number of letters of the list
  enrichTime: 0, // part of the time to add grey words in the finished grid, without making it larger (method 22)
  nbTouching: 300, // positions of an island against the grid that are tried
};
const RANDOMNESS = 0.4;
const MIN_TIME_BETWEEN_GRIDS = 200; // milliseconds, between two grids sent to the page
const TOLERANCE = 1;
const STALE_ROUNDS_PER_WORD = 20;
const ENRICH_GREY_COST = 0.15; // there are more grey words at the end of method 22
const NB_BEST_SPOTS = 12;
const DISTANCE_COST = 0.15; // more for the letters that are far from the frame

export class DenseBoard extends OpenBoard {
  constructor(words, dictionary, settings) {
    super(words, dictionary, settings);
    this.settings = settings;
    this.nbLetters = words.reduce((total, word) => total + word.length, 0);
    this.setFirstFrame(settings.firstArea);
  }

  setFirstFrame(area) {
    const side = Math.ceil(Math.sqrt(area * this.nbLetters));
    const min = (this.width >> 1) - (side >> 1);
    this.frame = { minCol: min, minRow: min, maxCol: min + side - 1, maxRow: min + side - 1 };
  }

  /** Cost of the letters of a word that are out of the frame. */
  getWordCost(length, spot) {
    const { width, frame } = this;
    const cell = spot >> 1;
    const row = Math.floor(cell / width);
    const col = cell - row * width;
    const [line, minLine, maxLine] = spot & 1 ? [col, frame.minCol, frame.maxCol] : [row, frame.minRow, frame.maxRow];
    const [first, min, max] = spot & 1 ? [row, frame.minRow, frame.maxRow] : [col, frame.minCol, frame.maxCol];
    const lineDistance = Math.max(0, minLine - line, line - maxLine);
    const before = Math.max(0, min - first);
    const after = Math.max(0, first + length - 1 - max);
    if (lineDistance + before + after === 0) return 0;
    const nbOutside = lineDistance > 0 ? length : Math.min(length, before + after);
    return this.settings.outsideCost * (nbOutside + DISTANCE_COST * nbOutside * (lineDistance + Math.max(before, after)));
  }

  getSpotCost(id, spot) {
    return this.getWordCost(this.codes[id].length, spot);
  }

  getPieceCost(piece, origin, orientation) {
    const step = orientation ? this.width : 1;
    const side = orientation ? 1 : this.width;
    let cost = 0;
    for (const { id, line, shift } of piece.members) {
      cost += this.getWordCost(this.codes[id].length, (origin + line * side + shift * step) * 2 + orientation);
    }
    return cost;
  }

  /** The new letters of the grey words must be in the frame. */
  checkGrey(word, first, orientation) {
    const grey = super.checkGrey(word, first, orientation);
    if (!grey) return null;
    const { length } = this.greyWords.codes[word];
    return grey.nbCrosses < length && this.getWordCost(length, first * 2 + orientation) > 0 ? null : grey;
  }

  /** Without moving the grid to the middle of the board, because the frame doesn't move. */
  save() {
    const grid = {
      spots: this.spots.slice(),
      greys: this.words.slice(this.nbListed),
      nbCrosses: this.nbCrosses,
      linkScore: this.linkScore,
      box: { ...this.box },
      greyCosts: this.getGreyCosts(),
      nbGroups: this.countGroups(),
    };
    return grid;
  }

  getArea({ box }) {
    return (box.maxCol - box.minCol + 1) * (box.maxRow - box.minRow + 1);
  }

  /** Letters that are not in a word of the list, and cost of the letters out of the frame. */
  measure({ spots, greys }) {
    let nbNew = 0;
    let outsideCost = 0;
    for (let id = 0; id < spots.length; id++) {
      if (spots[id] < 0) continue;
      const length = id < this.nbListed ? this.words[id].length : greys[id - this.nbListed].length;
      outsideCost += this.getWordCost(length, spots[id]);
      if (id >= this.nbListed) nbNew += length;
    }
    return { nbNew, outsideCost };
  }

  /** Score of the search. The grid must be the one of the board, or have been saved. */
  getScore(grid) {
    const saved = grid === this ? { ...this.copy(), greyCosts: this.getGreyCosts() } : grid;
    const { outsideCost, nbNew } = this.measure(saved);
    // the crossed letters of the grey words are not new: they are counted in greyCosts
    const nbGreys = saved.greys.filter((word, slot) => saved.spots[this.nbListed + slot] >= 0).length;
    const nbCrossed = 2 * (saved.greyCosts - this.greyCost * nbGreys);
    const crossings = super.getScore(grid);
    return crossings + this.settings.newLetterValue * (nbNew - nbCrossed) - outsideCost;
  }

  /** Quality of a finished grid: the area first, then the score. */
  getFinalScore(grid) {
    const frame = this.frame;
    this.frame = grid.box;
    const score = this.getScore(grid);
    this.frame = frame;
    return score - this.getArea(grid) - 1000 * (grid.nbGroups - 1);
  }

  /** Frame around a grid, without the side that has the fewest letters. */
  shrinkFrame({ spots, greys, box }) {
    const nbCols = box.maxCol - box.minCol + 1;
    const nbRows = box.maxRow - box.minRow + 1;
    const counts = { minCol: 0, maxCol: 0, minRow: 0, maxRow: 0 };
    for (let id = 0; id < spots.length; id++) {
      if (spots[id] < 0) continue;
      const { length } = id < this.nbListed ? this.words[id] : greys[id - this.nbListed];
      for (let i = 0, cell = spots[id] >> 1; i < length; i++, cell += spots[id] & 1 ? this.width : 1) {
        const row = Math.floor(cell / this.width);
        const col = cell - row * this.width;
        if (col === box.minCol) counts.minCol++;
        if (col === box.maxCol) counts.maxCol++;
        if (row === box.minRow) counts.minRow++;
        if (row === box.maxRow) counts.maxRow++;
      }
    }
    // stay almost square
    const names = Object.keys(counts).filter((name) => (name.endsWith("Col") ? nbCols >= nbRows - 1 : nbRows >= nbCols - 1));
    const best = names.reduce((a, b) => (counts[b] < counts[a] ? b : a));
    this.frame = { ...box, [best]: box[best] + (best.startsWith("min") ? 1 : -1) };
  }

  /** Positions of an island next to a word of the grid that has the same direction. */
  findTouchingPositions(piece, onPosition) {
    const placed = [];
    this.spots.forEach((spot, id) => spot >= 0 && id < this.nbListed && placed.push(id));
    if (placed.length === 0) return;
    const lines = [piece.members[0], piece.members.at(-1)];
    const tried = new Set();
    for (let n = 0; n < this.settings.nbTouching; n++) {
      const placedId = placed[Math.floor(Math.random() * placed.length)];
      const spot = this.spots[placedId];
      const orientation = spot & 1;
      const step = orientation ? this.width : 1;
      const side = orientation ? 1 : this.width;
      const isAbove = Math.random() < 0.5;
      const { id, line, shift } = lines[isAbove ? 1 : 0];
      const { length } = this.codes[id];
      const move = 1 - length + Math.floor(Math.random() * (length + this.codes[placedId].length - 1));
      const origin = (spot >> 1) + move * step + (isAbove ? -side : side) - line * side - shift * step;
      const key = origin * 2 + orientation;
      if (tried.has(key)) continue;
      tried.add(key);
      if (this.fitPieceAt(piece, origin, orientation) >= 0 && this.canTouch(piece, origin, orientation)) {
        onPosition(origin, orientation);
      }
    }
  }

  /** Are all the groups of letters formed by a piece and the grid grey words, or parts of grey words? */
  canTouch(piece, origin, orientation) {
    const { letters, used, width, codes, greyWords, linkCodes } = this;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const otherBit = 1 << (1 - orientation);
    const changes = [];
    for (const { id, line, shift } of piece.members) this.write(codes[id], origin + line * side + shift * step, orientation, changes);
    const seen = new Set();
    let isValid = true;
    for (let i = 0; i < changes.length && isValid; i += 3) {
      if (changes[i + 1]) continue; // already in the grid
      let first = changes[i];
      while (letters[first - side]) first -= side;
      if (seen.has(first)) continue;
      seen.add(first);
      const group = [];
      let code = 0;
      for (let cell = first; letters[cell] && isValid; cell += side) {
        if (used[cell] & otherBit) isValid = false;
        group.push(letters[cell]);
        code = code * 27 + letters[cell];
      }
      if (isValid && group.length > 1) isValid = group.length <= 8 && (linkCodes.has(code) || greyWords.find(group).length > 0);
    }
    this.undo(changes);
    return isValid;
  }

  /** Same as in crossword.js, with the cost of the letters out of the frame. */
  findBestCrossing(randomness) {
    const { usefulLetters } = this;
    const candidates = [];
    for (const [id, spots] of this.crossingSpots) {
      for (const candidate of spots.values()) {
        const score = candidate.value - this.getSpotCost(id, candidate.spot) + randomness * Math.random();
        if (candidates.length === NB_BEST_SPOTS && score <= candidates[NB_BEST_SPOTS - 1].score) continue;
        let i = candidates.length;
        while (i > 0 && candidates[i - 1].score < score) i--;
        candidates.splice(i, 0, { id, spot: candidate.spot, score, candidate });
        if (candidates.length > NB_BEST_SPOTS) candidates.pop();
      }
    }
    if (candidates.length === 0) return null;
    const highestCount = Math.max(1, ...usefulLetters);
    let best = null;
    let bestScore = -Infinity;
    for (const { id, spot, score, candidate } of candidates) {
      const changes = (candidate.changes ??= this.getLetterChanges(id, spot));
      let value = 0;
      for (let j = 0; j < changes.length; j += 2) value += usefulLetters[changes[j]] * changes[j + 1];
      const total = score + 0.25 * Math.max(-1, Math.min(1, value / highestCount / 10));
      if (total <= bestScore) continue;
      bestScore = total;
      best = { id, spot };
    }
    return best;
  }

  /** Often the words that are out of the frame, with the words around one of them. */
  chooseWordsToRemove(grid, nbWords) {
    if (Math.random() < 0.5) return super.chooseWordsToRemove(grid, nbWords);
    const ids = [];
    const outside = [];
    for (let id = 0; id < this.codes.length; id++) {
      if (grid.spots[id] < 0) continue;
      ids.push(id);
      if (this.getWordCost(this.codes[id].length, grid.spots[id]) > 0) outside.push(id);
    }
    if (outside.length === 0) return super.chooseWordsToRemove(grid, nbWords);
    const getCenter = (id) => {
      const cell = grid.spots[id] >> 1;
      const row = Math.floor(cell / this.width);
      const half = (this.codes[id].length - 1) / 2;
      return grid.spots[id] & 1 ? [cell - row * this.width, row + half] : [cell - row * this.width + half, row];
    };
    const first = outside[Math.floor(Math.random() * outside.length)];
    // around this word, or around any place where there may be some room
    const [col, row] = getCenter(Math.random() < 0.5 ? first : ids[Math.floor(Math.random() * ids.length)]);
    const distances = new Map(
      ids.map((id) => {
        const [c, r] = getCenter(id);
        return [id, id === first ? -1 : Math.hypot(c - col, r - row) + 2 * Math.random()];
      })
    );
    return ids.sort((a, b) => distances.get(a) - distances.get(b)).slice(0, nbWords);
  }
}

/** Reduce the frame of a grid, as long as all its letters can be in it. */
function improve(board, startGrid, endTime, stats, best) {
  const maxStaleRounds = STALE_ROUNDS_PER_WORD * board.nbListed;
  const start = (grid) => {
    board.shrinkFrame(grid);
    return board.getScore(grid);
  };
  let current = startGrid;
  let bestScore = start(current);
  let staleRounds = 0;
  board.load(current, []);
  current = { ...current, wordCrosses: board.countCrossesOfWords() };
  while (staleRounds < maxStaleRounds && performance.now() < endTime) {
    best.sendIfNeeded();
    stats.nbRounds++;
    staleRounds++;
    const maxRemoved = 3 + Math.round((9 * (staleRounds - 1)) / maxStaleRounds);
    const nbRemoved = Math.min(2 + Math.floor(Math.random() * (maxRemoved - 1)), board.nbListed - 1);
    current.greys.forEach((word, slot) => board.setGrey(board.nbListed + slot, word));
    board.load(current, board.chooseWordsToRemove(current, nbRemoved));
    if (!board.box) continue; // all the words were removed
    board.placeRemainingWords(RANDOMNESS * Math.random());
    if (Math.random() < 0.3) board.addGreys(4);
    if (Math.random() < 0.1) board.shortenGreys();
    const score = board.getScore(board);
    if (score < bestScore - TOLERANCE) continue;
    current = { ...board.save(), wordCrosses: board.countCrossesOfWords() };
    best.update(current);
    if (score > bestScore + 1e-9) {
      bestScore = score;
      staleRounds = 0;
    }
    if (current.nbGroups === 1 && board.measure(current).outsideCost === 0) {
      stats.nbShrinks++;
      bestScore = start(current);
      staleRounds = 0;
    }
  }
}

/** Cross as many letters as possible, with more grey words, in a grid that can't become larger. Returns the best grid. */
function enrich(board, startGrid, endTime, stats, onBetterGrid) {
  board.frame = startGrid.box;
  board.greyCost = ENRICH_GREY_COST;
  board.minGreyCrosses = 2;
  board.settings = { ...board.settings, outsideCost: 100 };
  startGrid.greys.forEach((word, slot) => board.setGrey(board.nbListed + slot, word));
  board.load(startGrid, []);
  board.addGreys(20 * board.nbListed);
  const save = () => ({ ...board.save(), wordCrosses: board.countCrossesOfWords() });
  let current = save();
  let best = current;
  let bestScore = board.getScore(best);
  let lastSentTime = performance.now();
  if (onBetterGrid) onBetterGrid(board.toResult(best));
  while (performance.now() < endTime) {
    stats.nbEnrichRounds = (stats.nbEnrichRounds ?? 0) + 1;
    const nbRemoved = Math.min(2 + Math.floor(5 * Math.random()), board.nbListed - 1);
    current.greys.forEach((word, slot) => board.setGrey(board.nbListed + slot, word));
    board.load(current, board.chooseWordsToRemove(current, nbRemoved));
    if (!board.box) continue;
    board.placeRemainingWords(RANDOMNESS * Math.random());
    board.addGreys(15);
    const score = board.getScore(board);
    if (score < bestScore - TOLERANCE / 2) continue;
    current = save();
    if (score <= bestScore + 1e-9) continue;
    best = current;
    bestScore = score;
    if (!onBetterGrid || performance.now() - lastSentTime < MIN_TIME_BETWEEN_GRIDS) continue;
    onBetterGrid(board.toResult(best));
    lastSentTime = performance.now();
  }
  return best;
}

/** Same parameters and result as generate() of crossword.js. */
export function generate({ words, time_limit = 60, dictionary = [], islands = new Map(), options = {} }, onBetterGrid) {
  const settings = { ...DEFAULT_OPTIONS, ...options };
  return searchDense(new DenseBoard(words, dictionary, settings), islands, settings, time_limit, onBetterGrid);
}

/** Build grids with some islands, or none, then reduce the best ones. */
export function searchDense(board, islands, settings, time_limit, onBetterGrid) {
  const words = board.words.slice(0, board.nbListed);
  const startTime = performance.now();
  const lastTime = startTime + time_limit * 1000;
  const endTime = startTime + (1 - settings.enrichTime) * time_limit * 1000;
  const buildEndTime = startTime + settings.buildTime * (endTime - startTime);
  const stats = { nbGrids: 0, nbRounds: 0, nbShrinks: 0, nbConnected: 0, nbReplaced: 0, nbNotConnected: 0 };
  const allowedIslands = new Map([...islands].filter(([size]) => size <= settings.maxSize));
  const best = {
    grid: null,
    score: -Infinity,
    isSent: true,
    lastSentTime: -Infinity,
    update(grid) {
      const score = board.getFinalScore(grid);
      if (score <= this.score) return;
      this.score = score;
      this.grid = grid;
      this.isSent = false;
    },
    /** This changes the content of the board, so only call it before a load(). */
    sendIfNeeded() {
      if (this.isSent || !onBetterGrid || performance.now() - this.lastSentTime < MIN_TIME_BETWEEN_GRIDS) return;
      onBetterGrid(board.toResult(this.grid));
      this.isSent = true;
      this.lastSentTime = performance.now();
    },
  };
  let grids = [];
  let set = [];
  while (stats.nbGrids === 0 || performance.now() < buildEndTime) {
    const coverage = settings.coverages[(stats.nbGrids >> 1) % settings.coverages.length];
    if (coverage === 0 || allowedIslands.size === 0) set = []; // start with a single word
    else if (stats.nbGrids % 2 === 0) set = chooseSet(allowedIslands, words.length, Math.max(settings.maxSize, coverage * words.length));
    board.buildFromSet(set, RANDOMNESS * Math.random(), settings.nbTriedIslands, stats);
    board.addGreys(words.length);
    board.shortenGreys();
    const grid = { ...board.save(), coverage };
    grid.finalScore = board.getFinalScore(grid);
    stats.nbGrids++;
    best.update(grid);
    best.sendIfNeeded();
    grids.push(grid);
    grids = grids.sort((a, b) => b.finalScore - a.finalScore).slice(0, settings.nbImproved);
  }
  stats.firstArea = board.getArea(best.grid);
  stats.coverages = grids.map(({ coverage }) => coverage);
  if (words.length === 1) grids = [];
  grids.forEach((grid, i) => {
    const now = performance.now();
    improve(board, grid, now + (endTime - now) / (grids.length + 1 - i), stats, best);
  });
  while (words.length > 1 && performance.now() < endTime) improve(board, best.grid, endTime, stats, best);
  if (settings.enrichTime > 0 && words.length > 1) best.grid = enrich(board, best.grid, lastTime, stats, onBetterGrid);
  const result = board.toResult(best.grid);
  stats.nbWritten = result.nbWritten;
  stats.time = (performance.now() - startTime) / 1000;
  return { ...result, stats };
}
