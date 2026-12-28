/*
 * Crossword generator: same algorithm as method 15 of app/crossword_maker_light.py.
 * It builds several grids that grow around their words, then improves the best ones by removing
 * a few words and placing them again, and starts again until the time limit.
 *
 * Words must only contain the letters A to Z. A cell is a number: row * width + col, on a board much larger
 * than the grids. A spot (position of a word) is: first cell * 2 + orientation (0 = horizontal, 1 = vertical).
 */

// score of a grid = nb crosses - SIZE_WEIGHT * longest side
const SIZE_WEIGHT = 0.15;
const RANDOMNESS = 0.4; // maximum random bonus of a spot, so that the grids are different
const NB_FIRST_GRIDS = 30;
const NB_IMPROVED_GRIDS = 3;
const MIN_REMOVED = 3; // words removed at each round
const MAX_REMOVED = 10;
const TOLERANCE = 1; // accept a grid if its score is not lower than the best one by more than this
const STALE_ROUNDS_PER_WORD = 10; // stop after this number of rounds (x number of words) without improvement
const LETTER_WEIGHT = 0.25; // maximum bonus for the letters kept free
const LETTER_VALUE_FOR_MAX_BONUS = 10;
const MIN_TIME_BETWEEN_GRIDS = 200; // milliseconds, between two grids sent to the page

const longestSide = (box) => Math.max(box.maxCol - box.minCol, box.maxRow - box.minRow) + 1;
const getScore = (grid) => grid.nbCrosses - SIZE_WEIGHT * longestSide(grid.box);

/** The board is reused for all the grids: a finished grid is saved with save(), and restored with load(). */
export class Board {
  constructor(words, allowTouching) {
    this.words = words;
    this.apart = !allowTouching;
    this.codes = words.map((word) => Uint8Array.from(word, (letter) => letter.charCodeAt(0) - 64)); // A = 1
    const nbLetters = words.reduce((total, word) => total + word.length, 0);
    const longestWord = Math.max(...words.map((word) => word.length));
    this.width = 64 + 4 * longestWord + 16 * Math.ceil(Math.sqrt(nbLetters));
    this.letters = new Uint8Array(this.width * this.width); // 0 = empty
    this.used = new Uint8Array(this.width * this.width); // 1 = horizontal word, 2 = vertical word, 3 = crossed
    this.filledCells = [];
    this.allLetterCounts = new Int32Array(27);
    for (const code of this.codes) for (const letter of code) this.allLetterCounts[letter]++;
    // buffers of findBestCrossing
    this.scores = [];
    this.areas = [];
    this.candidates = [];
    this.candidateWords = [];
  }

  /** Empty board, with these words to place. */
  reset(remainingWords, onlyRemainingLetters) {
    for (const cell of this.filledCells) this.letters[cell] = this.used[cell] = 0;
    this.filledCells.length = 0;
    this.spots = new Int32Array(this.words.length).fill(-1);
    this.nbCrosses = 0;
    this.box = null;
    this.onlyRemainingLetters = onlyRemainingLetters;
    this.usefulLetters = this.allLetterCounts.slice();
    // word -> Map of its possible crossing spots: spot -> { spot, nbCrosses, changes }
    this.crossingSpots = new Map(remainingWords.map((id) => [id, new Map()]));
    this.letterPositions = Array.from({ length: 27 }, () => []); // letter -> [word, position, word, position...]
    for (const id of remainingWords) {
      this.codes[id].forEach((letter, position) => this.letterPositions[letter].push(id, position));
    }
  }

  build(firstWord, randomness) {
    this.reset(this.words.map((_, id) => id), true);
    const middle = this.width >> 1;
    this.place(firstWord, (middle * this.width + middle) * 2);
    this.placeRemainingWords(randomness);
  }

  /** Copy of the current grid, moved to the middle of the board: otherwise it could slowly drift out of it. */
  save() {
    const { minCol, minRow, maxCol, maxRow } = this.box;
    const middle = this.width >> 1;
    const colShift = middle - ((minCol + maxCol) >> 1);
    const rowShift = middle - ((minRow + maxRow) >> 1);
    return {
      spots: this.spots.map((spot) => spot + (rowShift * this.width + colShift) * 2),
      nbCrosses: this.nbCrosses,
      box: {
        minCol: minCol + colShift,
        minRow: minRow + rowShift,
        maxCol: maxCol + colShift,
        maxRow: maxRow + rowShift,
      },
    };
  }

  /** Restore a saved grid without some words, that become words to place. */
  load(grid, removedWords) {
    // any word can be moved later, so all the letters are useful
    this.reset(removedWords, false);
    const { letters, used } = this;
    let nbLetters = 0;
    for (let id = 0; id < this.words.length; id++) {
      const spot = grid.spots[id];
      if (spot < 0 || this.crossingSpots.has(id)) continue;
      const code = this.codes[id];
      const step = spot & 1 ? this.width : 1;
      let cell = spot >> 1;
      for (let i = 0; i < code.length; i++, cell += step) {
        if (!letters[cell]) this.filledCells.push(cell);
        letters[cell] = code[i];
        used[cell] |= 1 << (spot & 1);
      }
      this.spots[id] = spot;
      this.box = this.getBoxWith(code.length, spot);
      nbLetters += code.length;
    }
    this.nbCrosses = nbLetters - this.filledCells.length; // a crossed cell is shared by 2 words
    for (const cell of this.filledCells) if (used[cell] !== 3) this.addSpotsCrossing(cell, used[cell] - 1);
  }

  getBoxWith(length, spot) {
    const cell = spot >> 1;
    const row = Math.floor(cell / this.width);
    const col = cell - row * this.width;
    const lastCol = spot & 1 ? col : col + length - 1;
    const lastRow = spot & 1 ? row + length - 1 : row;
    const box = this.box;
    if (!box) return { minCol: col, minRow: row, maxCol: lastCol, maxRow: lastRow };
    return {
      minCol: Math.min(box.minCol, col),
      minRow: Math.min(box.minRow, row),
      maxCol: Math.max(box.maxCol, lastCol),
      maxRow: Math.max(box.maxRow, lastRow),
    };
  }

  /** Number of crosses of the word at this spot, or -1 if it can't go there. */
  countCrosses(id, spot) {
    const { letters, used, width, apart } = this;
    const code = this.codes[id];
    const length = code.length;
    const orientation = spot & 1;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    let cell = spot >> 1;
    if (apart && (letters[cell - step] || letters[cell + step * length])) return -1;
    const sameOrientation = 1 << orientation;
    let nbCrosses = 0;
    for (let i = 0; i < length; i++, cell += step) {
      const letter = letters[cell];
      if (letter) {
        if (letter !== code[i] || used[cell] & sameOrientation) return -1;
        nbCrosses++;
      } else if (apart && (letters[cell + side] || letters[cell - side])) {
        return -1;
      }
    }
    return nbCrosses;
  }

  place(id, spot) {
    const { letters, used, width } = this;
    const code = this.codes[id];
    const orientation = spot & 1;
    const step = orientation ? width : 1;
    this.nbCrosses += this.countCrosses(id, spot);
    this.box = this.getBoxWith(code.length, spot);
    this.spots[id] = spot;
    const newCells = [];
    let cell = spot >> 1;
    for (let i = 0; i < code.length; i++, cell += step) {
      if (!letters[cell]) {
        letters[cell] = code[i];
        newCells.push(cell);
        this.filledCells.push(cell);
      }
      used[cell] |= 1 << orientation;
      if (this.onlyRemainingLetters) this.usefulLetters[code[i]]--;
    }
    this.crossingSpots.delete(id);

    // what was known about the spots close to the new word may have changed
    const firstRow = Math.floor((spot >> 1) / width);
    const firstCol = (spot >> 1) - firstRow * width;
    const lastCol = orientation ? firstCol : firstCol + code.length - 1;
    const lastRow = orientation ? firstRow + code.length - 1 : firstRow;
    for (const [otherId, spots] of this.crossingSpots) {
      const last = this.codes[otherId].length - 1;
      for (const candidate of spots.values()) {
        const { col, row } = candidate;
        const vertical = candidate.spot & 1;
        const distance = Math.max(
          col - lastCol,
          firstCol - (vertical ? col : col + last),
          row - lastRow,
          firstRow - (vertical ? row + last : row)
        );
        if (distance > 3) continue;
        candidate.changes = null;
        if (distance > 1) continue;
        const nbCrosses = this.countCrosses(otherId, candidate.spot);
        if (nbCrosses < 0) spots.delete(candidate.spot);
        else candidate.nbCrosses = nbCrosses;
      }
    }
    for (const newCell of newCells) this.addSpotsCrossing(newCell, orientation);
  }

  /** Add the possible spots of the remaining words that cross this letter, used by a word of this orientation. */
  addSpotsCrossing(cell, orientation) {
    const { width } = this;
    const step = orientation ? 1 : width; // the crossing words have the other orientation
    const cellRow = Math.floor(cell / width);
    const cellCol = cell - cellRow * width;
    const positions = this.letterPositions[this.letters[cell]];
    for (let i = 0; i < positions.length; i += 2) {
      const id = positions[i];
      const position = positions[i + 1];
      const spots = this.crossingSpots.get(id);
      if (!spots) continue;
      const row = orientation ? cellRow : cellRow - position;
      const col = orientation ? cellCol - position : cellCol;
      // never go out of the board (it is so large that it should not happen)
      const end = (orientation ? col : row) + this.codes[id].length;
      if (row < 4 || col < 4 || end > width - 4) continue;
      const spot = (cell - position * step) * 2 + (1 - orientation);
      if (spots.has(spot)) continue;
      const nbCrosses = this.countCrosses(id, spot);
      if (nbCrosses >= 0) spots.set(spot, { spot, col, row, nbCrosses, changes: null });
    }
  }

  /** Best { id, spot } of all the remaining words, or null if none of them can cross. */
  findBestCrossing(randomness) {
    const { scores, areas, candidates, candidateWords, usefulLetters } = this;
    const { minCol, minRow, maxCol, maxRow } = this.box;
    const currentSide = longestSide(this.box);
    let nb = 0;
    let maxScore = -Infinity;
    for (const [id, spots] of this.crossingSpots) {
      const last = this.codes[id].length - 1;
      for (const candidate of spots.values()) {
        const { col, row } = candidate;
        const vertical = candidate.spot & 1;
        const nbCols = Math.max(maxCol, vertical ? col : col + last) - Math.min(minCol, col) + 1;
        const nbRows = Math.max(maxRow, vertical ? row + last : row) - Math.min(minRow, row) + 1;
        const score = candidate.nbCrosses - SIZE_WEIGHT * (Math.max(nbCols, nbRows) - currentSide);
        if (score > maxScore) maxScore = score;
        scores[nb] = score;
        areas[nb] = nbCols * nbRows;
        candidates[nb] = candidate;
        candidateWords[nb++] = id;
      }
    }
    if (nb === 0) return null;

    // the letter bonus is slow to calculate: skip the spots that can't win, even with the maximum bonus
    const minScore = maxScore - randomness - 2 * LETTER_WEIGHT;
    let highestCount = 1;
    for (const count of usefulLetters) if (count > highestCount) highestCount = count;
    let best = -1;
    let bestScore = -Infinity;
    for (let i = 0; i < nb; i++) {
      if (scores[i] < minScore) continue;
      const candidate = candidates[i];
      const changes = (candidate.changes ??= this.getLetterChanges(candidateWords[i], candidate.spot));
      let value = 0;
      for (let j = 0; j < changes.length; j += 2) value += usefulLetters[changes[j]] * changes[j + 1];
      value /= highestCount;
      const bonus = LETTER_WEIGHT * Math.max(-1, Math.min(1, value / LETTER_VALUE_FOR_MAX_BONUS));
      const score = scores[i] + bonus + randomness * Math.random();
      // same score: smallest area
      if (score > bestScore || (score === bestScore && areas[i] < areas[best])) {
        best = i;
        bestScore = score;
      }
    }
    return { id: candidateWords[best], spot: candidates[best].spot };
  }

  /** Can a word cross this letter in the direction of side, without touching another word? */
  isSideOpen(cell, along, side) {
    const { letters } = this;
    return !letters[cell + side] && !letters[cell + side - along] && !letters[cell + side + along];
  }

  /**
   * Letters that can be crossed later that this spot would add (> 0), or use and block (< 0):
   * [letter, change, letter, change...]. A letter counts for 0.5 for each side where a crossing word can continue.
   */
  getLetterChanges(id, spot) {
    const { letters, used, width } = this;
    const code = this.codes[id];
    const length = code.length;
    const step = spot & 1 ? width : 1;
    const side = spot & 1 ? 1 : width;
    const first = spot >> 1;
    const changes = [];
    for (let i = 0, cell = first; i < length; i++, cell += step) {
      const isCrossed = letters[cell] !== 0;
      if (!this.apart) {
        changes.push(code[i], isCrossed ? -1 : 1);
        continue;
      }
      // a crossed letter could only be crossed in the direction of the new word
      const along = isCrossed ? side : step;
      const across = isCrossed ? step : side;
      const nbOpenSides = this.isSideOpen(cell, along, across) + this.isSideOpen(cell, along, -across);
      if (nbOpenSides) changes.push(code[i], (isCrossed ? -0.5 : 0.5) * nbOpenSides);
    }
    if (!this.apart) return changes;

    // letters of the other words that the new word would block
    const last = first + (length - 1) * step;
    const isNew = (cell) => cell >= first && cell <= last && (cell - first) % step === 0;
    for (let i = -1; i <= length; i++) {
      for (let shift = -side; shift <= side; shift += 2 * side) {
        const cell = first + i * step + shift;
        if (!letters[cell] || used[cell] === 3) continue;
        const along = used[cell] === 1 ? 1 : width;
        const across = used[cell] === 1 ? width : 1;
        for (let direction = -across; direction <= across; direction += 2 * across) {
          const next = cell + direction;
          if ((isNew(next) || isNew(next - along) || isNew(next + along)) && this.isSideOpen(cell, along, direction)) {
            changes.push(letters[cell], -0.5);
          }
        }
      }
    }
    return changes;
  }

  /** Spot without any cross that increases the size the least. */
  findIsolatedSpot(id) {
    const length = this.codes[id].length;
    const { minCol, minRow, maxCol, maxRow } = this.box;
    let best = -1;
    let bestSide = Infinity;
    let bestArea = Infinity;
    for (let orientation = 0; orientation < 2; orientation++) {
      const nbWordCols = orientation ? 1 : length;
      const nbWordRows = orientation ? length : 1;
      for (let col = minCol - nbWordCols - 1; col < maxCol + 3; col++) {
        for (let row = minRow - nbWordRows - 1; row < maxRow + 3; row++) {
          const nbCols = Math.max(maxCol, col + nbWordCols - 1) - Math.min(minCol, col) + 1;
          const nbRows = Math.max(maxRow, row + nbWordRows - 1) - Math.min(minRow, row) + 1;
          const longest = Math.max(nbCols, nbRows);
          const area = nbCols * nbRows;
          if (longest > bestSide || (longest === bestSide && area >= bestArea)) continue;
          const spot = (row * this.width + col) * 2 + orientation;
          if (this.countCrosses(id, spot) === 0) {
            best = spot;
            bestSide = longest;
            bestArea = area;
          }
        }
      }
    }
    return best;
  }

  placeRemainingWords(randomness) {
    while (this.crossingSpots.size) {
      const best = this.findBestCrossing(randomness);
      if (best) {
        this.place(best.id, best.spot);
        continue;
      }
      // no word can cross: place the longest one alone, the others may cross it
      let longest = -1;
      for (const id of this.crossingSpots.keys()) {
        if (longest < 0 || this.codes[id].length > this.codes[longest].length) longest = id;
      }
      this.place(longest, this.findIsolatedSpot(longest));
    }
  }

  /** Call callback(id, cell) for each letter of each placed word. */
  forEachLetter(callback) {
    this.spots.forEach((spot, id) => {
      const step = spot & 1 ? this.width : 1;
      for (let i = 0, cell = spot >> 1; i < this.codes[id].length; i++, cell += step) callback(id, cell);
    });
  }

  /** Number of groups of words that are not connected to each other. */
  countGroups() {
    const group = this.words.map((_, id) => id);
    const find = (id) => {
      while (group[id] !== id) id = group[id];
      return id;
    };
    const wordOfCell = new Map();
    this.forEachLetter((id, cell) => {
      if (this.used[cell] !== 3) return;
      if (wordOfCell.has(cell)) group[find(id)] = find(wordOfCell.get(cell));
      else wordOfCell.set(cell, id);
    });
    return group.filter((parent, id) => parent === id).length;
  }

  countCrossesOfWords() {
    const counts = new Int32Array(this.words.length);
    this.forEachLetter((id, cell) => {
      if (this.used[cell] === 3) counts[id]++;
    });
    return counts;
  }
}

// ---------- Choice of the words to remove: the words with the lowest ranks ----------

/** Random, but words with few crosses for their length are more likely to be chosen. */
function rankWeakWords(board, grid) {
  return board.codes.map((code, id) => Math.random() * (0.1 + grid.wordCrosses[id] / code.length));
}

/** The words closest to a random word. */
function rankAreaWords(board, grid) {
  const centers = board.codes.map((code, id) => {
    const cell = grid.spots[id] >> 1;
    const row = Math.floor(cell / board.width);
    const col = cell - row * board.width;
    const half = (code.length - 1) / 2;
    return grid.spots[id] & 1 ? [col, row + half] : [col + half, row];
  });
  const [centerCol, centerRow] = centers[Math.floor(Math.random() * centers.length)];
  return centers.map(([col, row]) => Math.hypot(col - centerCol, row - centerRow));
}

/** The words closest to one end of the longest side. */
function rankBorderWords(board, grid) {
  const { minCol, minRow, maxCol, maxRow } = grid.box;
  const difference = maxCol - minCol - (maxRow - minRow);
  const useCols = difference > 0 || (difference === 0 && Math.random() < 0.5);
  const fromStart = Math.random() < 0.5;
  return board.codes.map((code, id) => {
    const vertical = grid.spots[id] & 1;
    const cell = grid.spots[id] >> 1;
    const row = Math.floor(cell / board.width);
    const first = useCols ? cell - row * board.width : row;
    const last = first + (useCols === !vertical ? code.length - 1 : 0);
    if (fromStart) return first - (useCols ? minCol : minRow);
    return (useCols ? maxCol : maxRow) - last;
  });
}

function chooseWordsToRemove(board, grid, nbWords) {
  const draw = Math.random();
  const rank = draw < 0.5 ? rankWeakWords : draw < 0.8 ? rankAreaWords : rankBorderWords;
  const ranks = rank(board, grid);
  return ranks
    .map((_, id) => id)
    .sort((a, b) => ranks[a] - ranks[b])
    .slice(0, nbWords);
}

/** Improve a grid until it doesn't get better anymore. The best result is kept in bestGrid. */
function improve(board, startGrid, endTime, stats, bestGrid) {
  const nbWords = board.words.length;
  const maxStaleRounds = STALE_ROUNDS_PER_WORD * nbWords;
  board.load(startGrid, []);
  let current = { ...startGrid, wordCrosses: board.countCrossesOfWords() };
  let nbGroups = board.countGroups();
  let bestScore = getScore(current);
  let staleRounds = 0;
  while (nbWords > 1 && staleRounds < maxStaleRounds && performance.now() < endTime) {
    bestGrid.sendIfNeeded();
    stats.nbRounds++;
    staleRounds++;
    // small changes first, bigger ones when the score doesn't improve anymore
    const maxRemoved = MIN_REMOVED + Math.round(((MAX_REMOVED - MIN_REMOVED) * (staleRounds - 1)) / maxStaleRounds);
    const nbRemoved = Math.min(2 + Math.floor(Math.random() * (maxRemoved - 1)), nbWords - 1);
    board.load(current, chooseWordsToRemove(board, current, nbRemoved));
    board.placeRemainingWords(RANDOMNESS * Math.random());

    const score = getScore(board);
    if (score < bestScore - TOLERANCE) continue;
    const newNbGroups = board.countGroups();
    if (newNbGroups > nbGroups) continue;
    current = { ...board.save(), wordCrosses: board.countCrossesOfWords() };
    nbGroups = newNbGroups;
    if (score > bestScore + 1e-9) {
      bestScore = score;
      staleRounds = 0;
      bestGrid.update(current);
    }
  }
}

/** Keeps the best grid of the whole search, and sends it to onBetterGrid (not too often). */
class BestGrid {
  constructor(board, onBetterGrid) {
    this.board = board;
    this.onBetterGrid = onBetterGrid;
    this.grid = null;
    this.isSent = true;
    this.lastSentTime = -Infinity;
  }

  update(grid) {
    if (this.grid && getScore(grid) <= getScore(this.grid) + 1e-9) return;
    this.grid = grid;
    this.isSent = false;
  }

  /** This changes the content of the board, so only call it before a load() or a build(). */
  sendIfNeeded() {
    if (this.isSent || !this.onBetterGrid || performance.now() - this.lastSentTime < MIN_TIME_BETWEEN_GRIDS) return;
    this.onBetterGrid(toResult(this.board, this.grid));
    this.isSent = true;
    this.lastSentTime = performance.now();
  }
}

/** Search during time_limit seconds, and return the best grid. onBetterGrid receives the best grids found so far. */
export function generate({ words, allow_touching = false, time_limit = 10 }, onBetterGrid) {
  const startTime = performance.now();
  const endTime = startTime + time_limit * 1000;
  const stats = { nbSearches: 0, nbGrids: 0, nbRounds: 0 };
  const board = new Board(words, allow_touching);
  const best = new BestGrid(board, onBetterGrid);
  do {
    searchOnce(board, best, endTime, stats);
    stats.nbSearches++;
  } while (words.length > 1 && performance.now() < endTime);
  stats.time = (performance.now() - startTime) / 1000;
  return { ...toResult(board, best.grid), stats };
}

/** Build several grids and improve the best ones, until they don't get better anymore. */
function searchOnce(board, best, endTime, stats) {
  const { words } = board;
  // keep at least half of the time to improve the grids
  const buildEndTime = (performance.now() + endTime) / 2;
  const grids = [];
  for (let idTry = 0; idTry < NB_FIRST_GRIDS; idTry++) {
    if (idTry > 0 && performance.now() > buildEndTime) break;
    if (idTry === 0 && stats.nbSearches === 0) {
      const longest = Math.max(...words.map((word) => word.length));
      board.build(words.findIndex((word) => word.length === longest), 0);
    } else {
      board.build(Math.floor(Math.random() * words.length), RANDOMNESS * Math.random());
    }
    grids.push(board.save());
    stats.nbGrids++;
    best.update(grids[idTry]);
    best.sendIfNeeded();
  }
  grids.sort((a, b) => getScore(b) - getScore(a));

  const starts = grids.slice(0, NB_IMPROVED_GRIDS);
  starts.forEach((grid, idStart) => {
    // share the remaining time between the remaining grids
    const now = performance.now();
    improve(board, grid, now + (endTime - now) / (starts.length - idStart), stats, best);
  });
}

export function toResult(board, grid) {
  board.load(grid, []);
  const { minCol, minRow, maxCol, maxRow } = grid.box;
  const rows = [];
  for (let row = minRow; row <= maxRow; row++) {
    let text = "";
    for (let col = minCol; col <= maxCol; col++) {
      const letter = board.letters[row * board.width + col];
      text += letter ? String.fromCharCode(64 + letter) : " ";
    }
    rows.push(text);
  }
  return {
    rows,
    words: board.words.map((word, id) => {
      const cell = grid.spots[id] >> 1;
      const row = Math.floor(cell / board.width);
      return { word, col: cell - row * board.width - minCol, row: row - minRow, orientation: grid.spots[id] & 1 };
    }),
    nb_crosses: grid.nbCrosses,
  };
}
