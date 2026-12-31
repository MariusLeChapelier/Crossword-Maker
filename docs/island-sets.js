/*
 * Method 18: uses the islands calculated by experiments/compute_islands.mjs.
 *  1. Choose many sets of good islands, without any word of the list or grey word twice in a set.
 *  2. Build a grid from each set: the islands are connected by touching each other (which makes their grey words longer
 *     or forms new ones) or by crossing. When no island can be connected, a single word is placed to help.
 *  3. Place the remaining words of the list, to cross as many letters as possible.
 *  4. Improve the best grids by removing some words and placing them again, like the other methods.
 * All the words must be connected: a grid in several parts has a much lower score.
 */
const { search } = new URL(import.meta.url); // same version as this file
const { BestGrid, toResult } = await import(`./crossword.js${search}`);
const { IslandBoard, improve } = await import(`./islands.js${search}`);

export const DEFAULT_OPTIONS = {
  linkScores: [0, 0, 0.25, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5, 5], // length of a grey word -> score, compared to 1 for a crossing
  coverages: [0.2, 0.3, 0.4], // part of the words that are in the islands of a set
  buildTime: 0.4, // part of the time for the first grids
  nbImproved: 4, // number of grids to improve
  sizeWeight: 2, // cost of each row or column of the longest side
  islandRounds: 0, // part of the improvement rounds that place an island: they were almost never better
  nbTriedIslands: 4, // islands compared at each step of the construction
};
const RANDOMNESS = 0.4;
const NB_SET_MOVES = 40000;
const GROUP_COST = 8; // for each part of the grid that is not connected to the others

/**
 * Read the text of a file of compute_islands.mjs: Map size -> [{ members: [{ id, line, shift }], links, score }].
 * The islands with a word that is not in the list anymore, or with a grey word that is not allowed, are ignored.
 */
export function readIslands(text, words, dictionary) {
  const ids = new Map(words.map((word, id) => [word, id]));
  const allowedLinks = new Set(dictionary.filter((word) => !ids.has(word)));
  const islands = new Map();
  for (const line of text.trim().split(/\r?\n/).slice(1)) {
    const [score, size, members, linkTexts] = line.split(",");
    if (!linkTexts) continue;
    const links = linkTexts.trim().split(" ");
    if (!links.every((link) => allowedLinks.has(link))) continue;
    const island = { score: Number(score), links, members: [] };
    for (const member of members.split(" ")) {
      const [word, shift] = member.split("@");
      if (!ids.has(word)) break;
      island.members.push({ id: ids.get(word), line: island.members.length, shift: Number(shift) });
    }
    if (island.members.length !== Number(size)) continue;
    if (!islands.has(island.members.length)) islands.set(island.members.length, []);
    islands.get(island.members.length).push(island);
  }
  return islands;
}

/** Set of islands with a high total score (simulated annealing), with at most maxWords words. */
export function chooseSet(islands, nbWords, maxWords) {
  const owners = new Array(nbWords).fill(null); // word -> island of the set
  const linkOwners = new Map(); // grey word -> island of the set
  let nbUsed = 0;
  const remove = (island) => {
    for (const { id } of island.members) owners[id] = null;
    for (const link of island.links) linkOwners.delete(link);
    nbUsed -= island.members.length;
  };
  const lists = [...islands.values()];
  for (let i = 0; i < NB_SET_MOVES; i++) {
    const list = lists[Math.floor(Math.random() * lists.length)];
    const island = list[Math.floor(list.length * Math.random() ** 2)];
    const conflicts = new Set();
    for (const { id } of island.members) if (owners[id]) conflicts.add(owners[id]);
    for (const link of island.links) if (linkOwners.has(link)) conflicts.add(linkOwners.get(link));
    if (conflicts.has(island)) continue;
    let gain = island.score;
    let nbNew = island.members.length;
    for (const other of conflicts) {
      gain -= other.score;
      nbNew -= other.members.length;
    }
    if (nbUsed + nbNew > maxWords) continue;
    const temperature = 1 - i / NB_SET_MOVES + 0.01;
    if (gain < 0 && Math.random() > Math.exp(gain / temperature)) continue;
    conflicts.forEach(remove);
    for (const { id } of island.members) owners[id] = island;
    for (const link of island.links) linkOwners.set(link, island);
    nbUsed += island.members.length;
  }
  return [...new Set(owners.filter(Boolean))];
}

class ConnectedBoard extends IslandBoard {
  save() {
    return { ...super.save(), nbGroups: this.countGroups() };
  }

  getScore(grid) {
    return super.getScore(grid) - GROUP_COST * ((grid === this ? this.countGroups() : grid.nbGroups) - 1);
  }

  /** Letters of each word that are also in another word, grey or not: the words with few of them are moved first. */
  countCrossesOfWords() {
    const counts = new Int32Array(this.words.length);
    this.forEachLetter((id, cell) => {
      const side = this.spots[id] & 1 ? 1 : this.width;
      if (this.letters[cell - side] || this.letters[cell + side]) counts[id]++;
    });
    return counts;
  }

  /** Score of the crosses and grey words of an island at these spots, or -Infinity if it can't go there. */
  scoreIsland(island, spots) {
    const { letters, used, width, codes, linkCodes, usedLinks, linkScores } = this;
    const orientation = spots[0] & 1;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const same = 1 << orientation;
    let score = 0;
    for (let m = 0; m < spots.length; m++) {
      const code = codes[island.members[m].id];
      const first = spots[m] >> 1;
      if (letters[first - step] || letters[first + step * code.length]) return -Infinity;
      for (let i = 0, cell = first; i < code.length; i++, cell += step) {
        if (!letters[cell]) continue;
        if (letters[cell] !== code[i] || used[cell] & same) return -Infinity;
        score++;
      }
    }
    let isConnected = score > 0;

    // write the letters to read what they form in the other direction, then remove them
    const newCells = [];
    for (let m = 0; m < spots.length; m++) {
      const code = codes[island.members[m].id];
      for (let i = 0, cell = spots[m] >> 1; i < code.length; i++, cell += step) {
        if (letters[cell]) continue;
        letters[cell] = code[i];
        newCells.push(cell);
      }
    }
    const newCodes = new Map(); // code -> first cell
    const isValid = newCells.every((cell) => {
      let first = cell;
      while (letters[first - side]) first -= side;
      if (!letters[first + side]) return true;
      let code = 0;
      let length = 0;
      let oldLength = 0;
      let oldScore = 0;
      for (let c = first; letters[c]; c += side) {
        code = code * 27 + letters[c];
        length++;
        if (!used[c]) {
          oldScore += linkScores[oldLength];
          oldLength = 0;
          continue;
        }
        if (used[c] & (3 - same)) return false; // a word of the list would be longer
        isConnected = true;
        oldLength++;
      }
      if (newCodes.get(code) === first) return true;
      if (!linkCodes.has(code) || usedLinks.has(code) || newCodes.has(code)) return false;
      newCodes.set(code, first);
      score += linkScores[length] - oldScore - linkScores[oldLength];
      return true;
    });
    for (const cell of newCells) letters[cell] = 0;
    return isValid && isConnected ? score : -Infinity;
  }

  /** Best spots for an island that crosses or touches the grid: { spots, score }, or null. */
  findBestIslandSpots(island, randomness) {
    const { letters, used, width, codes, box } = this;
    const { members } = island;
    const byLetter = Array.from({ length: 27 }, () => []);
    for (const { id, line, shift } of members) codes[id].forEach((l, i) => byLetter[l].push(line, shift + i));
    const currentSide = Math.max(box.maxCol - box.minCol, box.maxRow - box.minRow) + 1;
    const tried = new Set();
    let best = null;
    const tryOrigin = (origin, orientation) => {
      const key = origin * 2 + orientation;
      if (tried.has(key)) return;
      tried.add(key);
      const spots = this.getIslandSpots(island, origin, orientation);
      const islandScore = this.scoreIsland(island, spots);
      if (islandScore === -Infinity) return;
      spots.forEach((spot, m) => (this.box = this.getBoxWith(codes[members[m].id].length, spot)));
      const newSide = Math.max(this.box.maxCol - this.box.minCol, this.box.maxRow - this.box.minRow) + 1;
      this.box = box;
      const score = islandScore - this.sizeWeight * (newSide - currentSide) + randomness * Math.random();
      if (!best || score > best.score) best = { spots, score };
    };
    // the island crosses a word
    for (const cell of this.filledCells) {
      if (used[cell] === 3) continue;
      const orientation = used[cell] === 1 ? 1 : 0;
      const step = orientation ? width : 1;
      const side = orientation ? 1 : width;
      const positions = byLetter[letters[cell]];
      for (let i = 0; i < positions.length; i += 2) {
        tryOrigin(cell - positions[i] * side - positions[i + 1] * step, orientation);
      }
    }
    // the island touches a word that has the same direction: the first or last line is next to it, or any other one
    this.spots.forEach((spot, placedId) => {
      if (spot < 0) return;
      const orientation = spot & 1;
      const step = orientation ? width : 1;
      const side = orientation ? 1 : width;
      for (const { id, line, shift } of members) {
        for (let move = 1 - codes[id].length; move < codes[placedId].length; move++) {
          for (const direction of [-1, 1]) {
            tryOrigin((spot >> 1) + move * step + (direction - line) * side - shift * step, orientation);
          }
        }
      }
    });
    return best;
  }

  findIslandSpots(island, randomness) {
    return this.findBestIslandSpots(island, randomness)?.spots ?? null;
  }

  buildFromSet(set, randomness, nbTried, stats) {
    const inIslands = new Set(set.flatMap(({ members }) => members.map(({ id }) => id)));
    const getSingles = () => this.words.map((_, id) => id).filter((id) => this.spots[id] < 0 && !inIslands.has(id));
    const middle = this.width >> 1;
    let waiting = [...set].sort(() => Math.random() - 0.5);
    this.reset([], false);
    const first = waiting.pop();
    this.placeIsland(first, this.getIslandSpots(first, middle * this.width + middle, 0), getSingles());
    while (waiting.length) {
      let best = null;
      for (const island of waiting.slice(0, nbTried)) {
        const spots = this.findBestIslandSpots(island, randomness);
        if (spots && (!best || spots.score > best.score)) best = { island, ...spots };
      }
      if (best) {
        this.placeIsland(best.island, best.spots, getSingles());
        waiting = waiting.filter((island) => island !== best.island);
        stats.nbConnected++;
        continue;
      }
      waiting.push(...waiting.splice(0, nbTried)); // try other islands at the next step
      const single = this.findBestCrossing(randomness);
      if (!single) break;
      if (this.evaluate(single.id, single.spot) < 0) this.crossingSpots.get(single.id).delete(single.spot);
      else this.place(single.id, single.spot);
    }
    stats.nbNotConnected += waiting.length;
    // the words of the islands that couldn't be connected become single words
    const missing = this.words.map((_, id) => id).filter((id) => this.spots[id] < 0);
    if (missing.length) this.load({ spots: this.spots.slice() }, missing);
    this.placeRemainingWords(randomness);
  }
}

/** Same parameters and result as generate() of docs/crossword.js, with the islands of readIslands(). */
export function generate({ words, time_limit = 60, dictionary, islands, options = {} }, onBetterGrid) {
  const settings = { ...DEFAULT_OPTIONS, ...options };
  const startTime = performance.now();
  const endTime = startTime + time_limit * 1000;
  const buildEndTime = startTime + settings.buildTime * time_limit * 1000;
  const stats = { nbGrids: 0, nbRounds: 0, nbIslandMoves: 0, nbConnected: 0, nbNotConnected: 0, setTime: 0 };
  const board = new ConnectedBoard(words, false, dictionary, settings.linkScores);
  board.sizeWeight = settings.sizeWeight;
  const best = new BestGrid(board, onBetterGrid);
  let grids = [];
  if (islands.size === 0) throw new Error("no island for these words");
  while (stats.nbGrids === 0 || performance.now() < buildEndTime) {
    const coverage = settings.coverages[stats.nbGrids % settings.coverages.length];
    const setStart = performance.now();
    const set = chooseSet(islands, words.length, Math.max(5, coverage * words.length));
    stats.setTime += (performance.now() - setStart) / 1000;
    if (set.length === 0) board.build(0, RANDOMNESS * Math.random());
    else board.buildFromSet(set, RANDOMNESS * Math.random(), settings.nbTriedIslands, stats);
    const grid = { ...board.save(), coverage };
    stats.nbGrids++;
    best.update(grid);
    best.sendIfNeeded();
    grids.push(grid);
    grids = grids.sort((a, b) => board.getScore(b) - board.getScore(a)).slice(0, settings.nbImproved);
  }
  stats.firstScore = board.getScore(grids[0]);
  stats.coverages = grids.map(({ coverage }) => coverage);
  // improve the best grids, then the best one again while there is time
  grids.forEach((grid, i) => {
    const now = performance.now();
    improve(board, grid, now + (endTime - now) / (grids.length + 1 - i), stats, best, islands, settings.islandRounds);
  });
  while (performance.now() < endTime) improve(board, best.grid, endTime, stats, best, islands, settings.islandRounds);
  stats.finalScore = board.getScore(best.grid);
  stats.nbGroups = best.grid.nbGroups;
  stats.time = (performance.now() - startTime) / 1000;
  return { ...toResult(board, best.grid), stats };
}
