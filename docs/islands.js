/*
 * Method 17: first finds islands (3 to 5 words of the list stacked in the same direction, that form words of the
 * dictionary in the other direction), then connects them with the method of crossword.js, word by word.
 * An island is placed at once, so it can form a link of 3 letters without a valid link of 2 letters before.
 * The improvement also moves whole islands.
 */
const { search } = new URL(import.meta.url); // same version as this file
const { BestGrid, Board, chooseWordsToRemove, toResult } = await import(`./crossword.js${search}`);

export const DEFAULT_OPTIONS = {
  linkScores: [0, 0, 0.25, 1, 2, 3, 4, 5, 6, 7, 8, 9], // length of a link -> score, compared to 1 for a crossing
  sizes: [3, 4, 5], // numbers of words of the islands
  islandTime: 0.3, // maximum part of the time used to find the islands
  beamWidth: 60, // stacks kept at each step
  maxIslands: 1500, // islands kept for each size
  islandWords: 0.35, // part of the words that are in islands in the first grids
  islandRounds: 0.35, // part of the improvement rounds that move an island
};
const FREE_LETTER_SCORE = 0.03; // for the letters of an island that another word can cross
const WORD_COST = 0.5; // for each word of an island
const RANDOMNESS = 0.4;
const NB_FIRST_GRIDS = 30;
const NB_IMPROVED_GRIDS = 3;
const TOLERANCE = 1;
const STALE_ROUNDS_PER_WORD = 10;

// ---------- Step 1: islands ----------

/** Tree of the letters of the words: node -> child for each letter (A = 1), and isWord. */
function buildTree(words) {
  const root = { children: new Array(27).fill(null), isWord: false };
  for (const word of words) {
    let node = root;
    for (const char of word) {
      const letter = char.charCodeAt(0) - 64;
      node = node.children[letter] ??= { children: new Array(27).fill(null), isWord: false };
    }
    node.isWord = true;
  }
  return root;
}

/**
 * A stack is { members: [{ id, line, shift }], columns: Map column -> { node, text } of the last line, links, score }.
 * The columns can be the beginning of a word while there are lines to add.
 */
function startStack(root, code, id) {
  const columns = new Map();
  code.forEach((letter, i) => columns.set(i, { node: root.children[letter], text: String.fromCharCode(64 + letter) }));
  return { members: [{ id, line: 0, shift: 0 }], columns, links: [] };
}

/** Add a word under a stack, or return null if it is not possible. */
function extendStack(stack, root, code, id, shift, linkScores) {
  const columns = new Map();
  for (let i = 0; i < code.length; i++) {
    const above = stack.columns.get(shift + i);
    const node = (above ? above.node : root)?.children[code[i]];
    if (above && !node) return null;
    columns.set(shift + i, { node, text: (above ? above.text : "") + String.fromCharCode(64 + code[i]) });
  }
  // the columns that are not continued must be finished
  const links = stack.links.slice();
  for (const [column, { node, text }] of stack.columns) {
    if (columns.has(column) || text.length === 1) continue;
    if (!node.isWord || links.includes(text)) return null;
    links.push(text);
  }
  const { line } = stack.members[stack.members.length - 1];
  let score = Math.random() * 0.3;
  for (const text of links) score += linkScores[text.length];
  for (const { text } of columns.values()) score += linkScores[text.length];
  return { members: [...stack.members, { id, line: line + 1, shift }], columns, links, score };
}

/** Island for a stack without other lines, or null if it forms something that is not a word. */
function finishStack(stack, linkScores) {
  const links = stack.links.slice();
  let nbFree = 0;
  for (const { node, text } of stack.columns.values()) {
    if (text.length === 1) {
      nbFree++;
      continue;
    }
    if (!node.isWord || links.includes(text)) return null;
    links.push(text);
  }
  let score = FREE_LETTER_SCORE * nbFree - WORD_COST * stack.members.length;
  for (const text of links) score += linkScores[text.length];
  return { members: stack.members, links, score };
}

/** Best islands found with each word at the top once, or before endTime: size -> islands, from the best to the worst. */
export function findIslands(board, dictionary, endTime, { sizes, beamWidth, maxIslands, linkScores }) {
  const { codes, words } = board;
  const listWords = new Set(words);
  const root = buildTree(dictionary.filter((word) => word.length > 1 && !listWords.has(word)));
  const found = new Map(sizes.map((size) => [size, new Map()]));
  const maxSize = Math.min(Math.max(...sizes), words.length);
  const order = words.map((_, id) => id).sort(() => Math.random() - 0.5);
  let nbStarts = 0;
  for (const firstWord of order) {
    if (performance.now() > endTime) break;
    nbStarts++;
    let beam = [startStack(root, codes[firstWord], firstWord)];
    for (let size = 2; size <= maxSize && beam.length; size++) {
      const next = [];
      for (const stack of beam) {
        const { shift: lastShift, id: lastId } = stack.members[stack.members.length - 1];
        for (let id = 0; id < codes.length; id++) {
          if (stack.members.some((member) => member.id === id)) continue;
          for (let shift = lastShift - codes[id].length + 1; shift < lastShift + codes[lastId].length; shift++) {
            const extended = extendStack(stack, root, codes[id], id, shift, linkScores);
            if (!extended) continue;
            next.push(extended);
            const island = finishStack(extended, linkScores);
            extended.isFinished = island !== null;
            if (island && found.has(size)) found.get(size).set(island.members.map((m) => `${m.id},${m.shift}`).join(";"), island);
          }
        }
        if (performance.now() > endTime) break;
      }
      // half of the stacks are already islands, otherwise most of them would never be finished
      next.sort((a, b) => b.score - a.score);
      const finished = next.filter(({ isFinished }) => isFinished).slice(0, beamWidth / 2);
      beam = [...finished, ...next.filter(({ isFinished }) => !isFinished).slice(0, beamWidth - finished.length)];
    }
  }
  for (const [size, islands] of found) {
    found.set(size, [...islands.values()].sort((a, b) => b.score - a.score).slice(0, maxIslands));
  }
  return { islands: found, nbStarts };
}

/** Random island, more often one of the best ones. The size is chosen first, so that all the sizes are tried. */
function pickIsland(islands, isAllowed = () => true) {
  const sizes = [...islands.values()].filter((list) => list.length > 0);
  if (sizes.length === 0) return null;
  for (let i = 0; i < 40; i++) {
    const list = sizes[Math.floor(Math.random() * sizes.length)];
    const island = list[Math.floor(list.length * Math.random() ** 2)];
    if (isAllowed(island)) return island;
  }
  return null;
}

// ---------- Step 2: connection ----------

export class IslandBoard extends Board {
  /** Spots of the words of an island, for the cell of its first letter. */
  getIslandSpots(island, cell, orientation) {
    const step = orientation ? this.width : 1;
    const side = orientation ? 1 : this.width;
    return island.members.map(({ line, shift }) => (cell + line * side + shift * step) * 2 + orientation);
  }

  /** Number of crosses of an island at these spots, or -1 if it can't go there. */
  evaluateIsland(island, spots) {
    const { letters, used, width, codes } = this;
    const orientation = spots[0] & 1;
    const step = orientation ? width : 1;
    const side = orientation ? 1 : width;
    const same = 1 << orientation;
    let nbCrosses = 0;
    for (let m = 0; m < spots.length; m++) {
      const code = codes[island.members[m].id];
      const first = spots[m] >> 1;
      const row = Math.floor(first / width);
      const col = first - row * width;
      if (row < 4 || col < 4 || (orientation ? row : col) + code.length > width - 4) return -1;
      if (letters[first - step] || letters[first + step * code.length]) return -1;
      for (let i = 0, cell = first; i < code.length; i++, cell += step) {
        if (!letters[cell]) continue;
        if (letters[cell] !== code[i] || used[cell] & same) return -1;
        nbCrosses++;
      }
    }
    if (nbCrosses === 0) return -1;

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
    const isValid = this.areNewLinksValid(newCells, side, 2 - orientation);
    for (const cell of newCells) letters[cell] = 0;
    return isValid ? nbCrosses : -1;
  }

  areNewLinksValid(newCells, side, otherOrientation) {
    const { letters, used, usedLinks, linkCodes } = this;
    const newCodes = new Map(); // code -> first cell
    for (const cell of newCells) {
      let first = cell;
      while (letters[first - side]) first -= side;
      if (!letters[first + side]) continue;
      let code = 0;
      for (let c = first; letters[c]; c += side) {
        if (used[c] & otherOrientation) return false; // a word of the list would be longer
        code = code * 27 + letters[c];
      }
      if (!linkCodes.has(code) || usedLinks.has(code) || (newCodes.has(code) && newCodes.get(code) !== first)) return false;
      newCodes.set(code, first);
    }
    return true;
  }

  /** Best spots for an island that crosses the grid, or null. */
  findIslandSpots(island, randomness) {
    const { letters, used, width, codes } = this;
    const byLetter = Array.from({ length: 27 }, () => []);
    for (const { id, line, shift } of island.members) codes[id].forEach((l, i) => byLetter[l].push(line, shift + i));
    const tried = new Set();
    let best = null;
    let bestScore = -Infinity;
    const { box } = this;
    const currentSide = Math.max(box.maxCol - box.minCol, box.maxRow - box.minRow) + 1;
    for (const cell of this.filledCells) {
      if (used[cell] === 3) continue;
      const orientation = used[cell] === 1 ? 1 : 0;
      const step = orientation ? width : 1;
      const side = orientation ? 1 : width;
      const positions = byLetter[letters[cell]];
      for (let i = 0; i < positions.length; i += 2) {
        const origin = cell - positions[i] * side - positions[i + 1] * step;
        const key = origin * 2 + orientation;
        if (tried.has(key)) continue;
        tried.add(key);
        const spots = this.getIslandSpots(island, origin, orientation);
        const nbCrosses = this.evaluateIsland(island, spots);
        if (nbCrosses < 0) continue;
        this.box = box;
        spots.forEach((spot, m) => (this.box = this.getBoxWith(codes[island.members[m].id].length, spot)));
        const newSide = Math.max(this.box.maxCol - this.box.minCol, this.box.maxRow - this.box.minRow) + 1;
        this.box = box;
        const score = nbCrosses - this.sizeWeight * (newSide - currentSide) + randomness * Math.random();
        if (score > bestScore) {
          best = spots;
          bestScore = score;
        }
      }
    }
    return best;
  }

  /** Write an island in the grid. remainingWords are the words that can be placed after it, one by one. */
  placeIsland(island, spots, remainingWords) {
    const allSpots = this.spots.slice();
    island.members.forEach(({ id }, m) => (allSpots[id] = spots[m]));
    this.load({ spots: allSpots }, remainingWords);
  }

  /** First grid: an island, then the others as soon as they can cross the grid, with single words between them. */
  buildWithIslands(islands, islandWords, randomness) {
    const nbWords = this.words.length;
    const chosen = [];
    const inIslands = new Set();
    const isFree = (island) =>
      island.members.every(({ id }) => !inIslands.has(id)) &&
      island.links.every((link) => chosen.every(({ links }) => !links.includes(link)));
    while (inIslands.size < islandWords * nbWords) {
      const island = pickIsland(islands, isFree);
      if (!island) break;
      chosen.push(island);
      for (const { id } of island.members) inIslands.add(id);
    }
    if (chosen.length === 0) {
      this.build(Math.floor(Math.random() * nbWords), randomness);
      return;
    }
    const middle = this.width >> 1;
    const getSingles = () => this.words.map((_, id) => id).filter((id) => this.spots[id] < 0 && !inIslands.has(id));
    this.reset([], false);
    this.placeIsland(chosen[0], this.getIslandSpots(chosen[0], middle * this.width + middle, 0), getSingles());
    let waiting = chosen.slice(1);
    while (waiting.length && this.crossingSpots.size) {
      const best = this.findBestCrossing(randomness);
      if (!best) break;
      if (this.evaluate(best.id, best.spot) < 0) {
        this.crossingSpots.get(best.id).delete(best.spot);
        continue;
      }
      this.place(best.id, best.spot);
      for (const island of waiting) {
        const spots = this.findIslandSpots(island, randomness);
        if (!spots) continue;
        this.placeIsland(island, spots, getSingles());
        waiting = waiting.filter((other) => other !== island);
        break;
      }
    }
    // the words of the islands that couldn't be placed become single words
    const missing = this.words.map((_, id) => id).filter((id) => this.spots[id] < 0);
    if (missing.length) this.load({ spots: this.spots.slice() }, missing);
    this.placeRemainingWords(randomness);
  }
}

/** Same as improve() of crossword.js, but some rounds move all the words of an island at once. */
export function improve(board, startGrid, endTime, stats, bestGrid, islands, islandRounds) {
  const nbWords = board.words.length;
  const maxStaleRounds = STALE_ROUNDS_PER_WORD * nbWords;
  board.load(startGrid, []);
  let current = { ...startGrid, wordCrosses: board.countCrossesOfWords() };
  let nbGroups = board.countGroups();
  let bestScore = board.getScore(current);
  let staleRounds = 0;
  while (staleRounds < maxStaleRounds && performance.now() < endTime) {
    bestGrid.sendIfNeeded();
    stats.nbRounds++;
    staleRounds++;
    const randomness = RANDOMNESS * Math.random();
    const island = Math.random() < islandRounds ? pickIsland(islands) : null;
    const maxRemoved = 3 + Math.round((7 * (staleRounds - 1)) / maxStaleRounds);
    const nbRemoved = Math.min(2 + Math.floor(Math.random() * (maxRemoved - 1)), nbWords - 1);
    let removed = chooseWordsToRemove(board, current, island ? Math.min(nbRemoved, 4) : nbRemoved);
    if (island) {
      removed = [...new Set([...removed, ...island.members.map(({ id }) => id)])];
      if (removed.length >= nbWords) continue;
      board.load(current, removed);
      const spots = board.findIslandSpots(island, randomness);
      if (!spots) continue;
      const placed = new Set(island.members.map(({ id }) => id));
      board.placeIsland(island, spots, [...board.crossingSpots.keys()].filter((id) => !placed.has(id)));
    } else {
      board.load(current, removed);
    }
    board.placeRemainingWords(randomness);

    const score = board.getScore(board);
    if (score < bestScore - TOLERANCE) continue;
    const newNbGroups = board.countGroups();
    if (newNbGroups > nbGroups) continue;
    if (island) stats.nbIslandMoves++;
    current = { ...board.save(), wordCrosses: board.countCrossesOfWords() };
    nbGroups = newNbGroups;
    if (score > bestScore + 1e-9) {
      bestScore = score;
      staleRounds = 0;
      bestGrid.update(current);
    }
  }
}

/** Same parameters and result as generate() of crossword.js. */
export function generate({ words, time_limit = 10, dictionary = [], options = {} }, onBetterGrid) {
  const settings = { ...DEFAULT_OPTIONS, ...options };
  const startTime = performance.now();
  const endTime = startTime + time_limit * 1000;
  const board = new IslandBoard(words, false, dictionary, settings.linkScores);
  const best = new BestGrid(board, onBetterGrid);
  // a first grid without islands, to have a result if the search is stopped early
  board.build(0, 0);
  best.update(board.save());
  best.sendIfNeeded();
  const { islands, nbStarts } = findIslands(board, dictionary, startTime + settings.islandTime * time_limit * 1000, settings);
  const stats = { nbSearches: 0, nbRounds: 0, nbIslandMoves: 0, nbStarts, bestIslands: {} };
  for (const [size, list] of islands) stats.bestIslands[size] = [list.length, list[0]?.links.join(" ")];
  do {
    stats.nbSearches++;
    const buildEndTime = (performance.now() + endTime) / 2;
    const grids = [];
    for (let i = 0; i < NB_FIRST_GRIDS && (i === 0 || performance.now() < buildEndTime); i++) {
      board.buildWithIslands(islands, settings.islandWords, RANDOMNESS * Math.random());
      grids.push(board.save());
      best.update(grids[i]);
      best.sendIfNeeded();
    }
    grids.sort((a, b) => board.getScore(b) - board.getScore(a));
    const starts = grids.slice(0, NB_IMPROVED_GRIDS);
    starts.forEach((grid, i) => {
      const now = performance.now();
      improve(board, grid, now + (endTime - now) / (starts.length - i), stats, best, islands, settings.islandRounds);
    });
  } while (words.length > 1 && performance.now() < endTime);
  return { ...toResult(board, best.grid), stats };
}
