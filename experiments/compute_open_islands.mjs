/*
 * Finds the open islands of a list of words, and saves the best ones for method 19:
 *   node experiments/compute_open_islands.mjs my_lists/words.txt my_lists/open_islands.csv [number of threads]
 * An island is a stack of 2 to 5 words. Each column is a grey word, or the beginning ("PAR-") or ending ("-ENT") of longer
 * grey words, that will be chosen while the grid is built. Two columns side by side can't grow in the same direction.
 * All the islands of 2 and 3 words are tried. For 4 and 5 words, the best islands with one word less are extended.
 */
import fs from "node:fs";
import os from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { parseWords } from "../docs/words.js";

const MAX_SIZE = 5;
const MAX_LETTERS = 8; // of a grey word
const FREE_LETTER_VALUE = 0.12; // letters that another word can still cross
const WORD_COST = 0.4;
const OPEN_COST = 0.15; // for each unfinished column
const MAX_ISLANDS = 200000; // for each size, shared between the words so that they are all in many islands
const NB_EXTENDED_PER_WORD = 300; // islands of 3 and 4 words that are extended
const FINISHED = 1;
const ENDING = 2; // the column grows up
const BEGINNING = 4; // the column grows down
const WIDTH = 64;

const wordsFile = workerData?.wordsFile ?? process.argv[2];
const words = parseWords(fs.readFileSync(wordsFile, "utf8")).map(({ word }) => word);
const codes = words.map((word) => Uint8Array.from(word, (letter) => letter.charCodeAt(0) - 64));
const maxPerWord = Math.ceil(MAX_ISLANDS / words.length);
const toCode = (text) => [...text].reduce((code, letter) => code * 27 + letter.charCodeAt(0) - 64, 0);
const toText = (code) => (code ? toText(Math.floor(code / 27)) + String.fromCharCode(64 + (code % 27)) : "");

/** For each group of letters: what it can be, and the chances to complete it (from 0 to 255). */
function buildTables() {
  const size = 27 ** MAX_SIZE;
  const create = () => new Uint8Array(new SharedArrayBuffer(size));
  const tables = { masks: create(), endings: create(), beginnings: create() };
  const nbEndings = new Uint16Array(size);
  const nbBeginnings = new Uint16Array(size);
  const listWords = new Set(words);
  const greyWords = fs.readFileSync(new URL("../docs/grey-words.txt", import.meta.url), "utf8").trim().split(/\s+/);
  for (const word of greyWords) {
    if (listWords.has(word) || word.length > MAX_LETTERS) continue;
    if (word.length <= MAX_SIZE) tables.masks[toCode(word)] |= FINISHED;
    for (let n = 2; n <= Math.min(MAX_SIZE, word.length - 1); n++) {
      nbEndings[toCode(word.slice(-n))]++;
      nbBeginnings[toCode(word.slice(0, n))]++;
    }
  }
  const getChances = (nb) => Math.round(255 * Math.min(1, Math.log2(1 + nb) / 8));
  for (let code = 0; code < size; code++) {
    if (nbEndings[code]) tables.masks[code] |= ENDING;
    if (nbBeginnings[code]) tables.masks[code] |= BEGINNING;
    tables.endings[code] = getChances(nbEndings[code]);
    tables.beginnings[code] = getChances(nbBeginnings[code]);
  }
  return tables;
}

/** Keeps the best islands of each word. */
class BestOfEachWord {
  constructor(max) {
    this.max = max;
    this.lists = words.map(() => []);
    this.minScores = new Float64Array(words.length).fill(-Infinity);
  }

  isUseful(score, ids) {
    for (const id of ids) if (score > this.minScores[id]) return true;
    return false;
  }

  add(island) {
    for (const id of island.ids) {
      if (island.score <= this.minScores[id]) continue;
      this.lists[id].push(island);
      if (this.lists[id].length >= 2 * this.max) this.cut(id);
    }
  }

  cut(id) {
    const list = this.lists[id].sort((a, b) => b.score - a.score);
    if (list.length <= this.max) return;
    list.length = this.max;
    this.minScores[id] = list[this.max - 1].score;
  }

  getAll() {
    this.lists.forEach((_, id) => this.cut(id));
    return [...new Set(this.lists.flat())];
  }
}

function createEvaluator({ masks, endings, beginnings }) {
  const lines = Array.from({ length: MAX_SIZE }, () => new Uint8Array(WIDTH + 2));
  const seen = [];

  /** Is there a letter of these lines in a column, or next to it? Then the column can't grow there. */
  const isBlocked = (first, end, x) => {
    for (let y = first; y < end; y++) if (lines[y][x - 1] || lines[y][x] || lines[y][x + 1]) return true;
    return false;
  };

  /** Score of the lines from column minX to maxX, or -Infinity. columns receives the text of the grey words. */
  function evaluate(nbLines, minX, maxX, columns) {
    let score = -WORD_COST * nbLines;
    // best scores when the previous column doesn't grow, grows up or grows down
    let none = 0;
    let up = -Infinity;
    let down = -Infinity;
    seen.length = 0;
    const steps = columns && [];
    for (let x = minX; x <= maxX; x++) {
      let finishedValue = 0;
      let upValue = -Infinity;
      let downValue = -Infinity;
      let nbRuns = 0;
      let text = 0;
      for (let y = 0; y < nbLines; ) {
        if (!lines[y][x]) {
          y++;
          continue;
        }
        const first = y;
        let code = 0;
        while (y < nbLines && lines[y][x]) code = code * 27 + lines[y++][x];
        const length = y - first;
        if (length === 1) {
          score += FREE_LETTER_VALUE;
          continue;
        }
        const mask = masks[code];
        if (!mask) return -Infinity;
        // a stack of 5 lines can have two grey words in a column: they must be finished
        if (nbRuns++ && (!(mask & FINISHED) || finishedValue === -Infinity)) return -Infinity;
        text = code;
        if (mask & FINISHED && !seen.includes(code)) {
          finishedValue += length === 2 ? 0.25 : 0.5 * length - 0.5;
          seen.push(code);
        } else finishedValue = -Infinity;
        const value = 0.5 * length - 0.5;
        upValue = nbRuns === 1 && mask & ENDING && !isBlocked(0, first, x) ? (value * endings[code]) / 255 - OPEN_COST : -Infinity;
        downValue =
          nbRuns === 1 && mask & BEGINNING && !isBlocked(y, nbLines, x) ? (value * beginnings[code]) / 255 - OPEN_COST : -Infinity;
      }
      if (nbRuns > 1) upValue = downValue = -Infinity;
      const newNone = Math.max(none, up, down) + finishedValue;
      const newUp = Math.max(none, down) + upValue;
      const newDown = Math.max(none, up) + downValue;
      if (steps) steps.push({ text, none: newNone, up: newUp, down: newDown });
      none = newNone;
      up = newUp;
      down = newDown;
      if (none === -Infinity && up === -Infinity && down === -Infinity) return -Infinity;
    }
    if (steps) {
      // read the choices again from the last column
      let allowed = ["none", "up", "down"];
      for (const step of steps.reverse()) {
        const choice = allowed.reduce((best, name) => (step[name] > step[best] ? name : best));
        allowed = choice === "none" ? ["none", "up", "down"] : ["none", choice === "up" ? "down" : "up"];
        if (step.text) columns.push(choice === "none" ? toText(step.text) : choice === "up" ? `-${toText(step.text)}` : `${toText(step.text)}-`);
      }
      columns.reverse();
    }
    return score + Math.max(none, up, down);
  }

  const write = (y, id, x) => lines[y].set(codes[id], x);
  const erase = (y, id, x) => lines[y].fill(0, x, x + codes[id].length);
  return { evaluate, write, erase };
}

/** Try all the words under a stack: onIsland(ids, shifts, score). The positions are relative to the first word. */
function extend(evaluator, ids, shifts, onIsland) {
  const { evaluate, write, erase } = evaluator;
  const nb = ids.length;
  const origin = WIDTH >> 1;
  let minX = Infinity;
  let maxX = 0;
  ids.forEach((id, y) => {
    write(y, id, origin + shifts[y]);
    minX = Math.min(minX, origin + shifts[y]);
    maxX = Math.max(maxX, origin + shifts[y] + codes[id].length - 1);
  });
  const lastX = origin + shifts[nb - 1];
  const lastLength = codes[ids[nb - 1]].length;
  const newIds = [...ids, 0];
  const newShifts = [...shifts, 0];
  for (let id = 0; id < words.length; id++) {
    if (ids.includes(id)) continue;
    const { length } = codes[id];
    newIds[nb] = id;
    for (let x = Math.max(1, lastX - length + 1); x < Math.min(lastX + lastLength, WIDTH - length); x++) {
      write(nb, id, x);
      newShifts[nb] = x - origin;
      const score = evaluate(nb + 1, Math.min(minX, x), Math.max(maxX, x + length - 1), null);
      if (score > -Infinity) onIsland(newIds, newShifts, score);
      erase(nb, id, x);
    }
  }
  ids.forEach((id, y) => erase(y, id, origin + shifts[y]));
}

if (isMainThread) {
  const startTime = performance.now();
  const getSeconds = () => ((performance.now() - startTime) / 1000).toFixed(0);
  const nbThreads = Number(process.argv[4] ?? Math.max(1, os.cpus().length - 4));
  const tables = buildTables();
  const threads = Array.from({ length: nbThreads }, () => new Worker(new URL(import.meta.url), { workerData: { wordsFile, tables } }));
  /** Share the tasks between the threads. */
  const runAll = (tasks, onAnswer) =>
    Promise.all(
      threads.map(
        (thread) =>
          new Promise((resolve, reject) => {
            const sendNext = () => (tasks.length ? thread.postMessage(tasks.pop()) : resolve());
            thread.removeAllListeners();
            thread.on("error", reject);
            thread.on("message", (answer) => {
              onAnswer(answer);
              sendNext();
            });
            sendNext();
          })
      )
    );
  const evaluator = createEvaluator(tables);
  const rows = ["score,nb_words,words (with their shift),grey words"];
  let toExtend = words.map((_, id) => ({ ids: [id], shifts: [0] }));
  const save = (size, best, nbFound) => {
    const islands = best.getAll().sort((a, b) => b.score - a.score).slice(0, MAX_ISLANDS);
    for (const { ids, shifts, score } of islands) {
      const xs = shifts.map((shift) => (WIDTH >> 1) + shift);
      ids.forEach((id, y) => evaluator.write(y, id, xs[y]));
      const columns = [];
      evaluator.evaluate(size, Math.min(...xs), Math.max(...ids.map((id, y) => xs[y] + codes[id].length - 1)), columns);
      ids.forEach((id, y) => evaluator.erase(y, id, xs[y]));
      rows.push(`${score.toFixed(2)},${size},${ids.map((id, y) => `${words[id]}@${shifts[y]}`).join(" ")},${columns.join(" ")}`);
    }
    console.log(`${size} words: ${nbFound.toLocaleString("en")} islands found, ${islands.length} saved, ${getSeconds()} s`);
  };
  // 2 and 3 words together: a task for each first word
  let bests = [2, 3].map(() => new BestOfEachWord(maxPerWord));
  let counts = [0, 0];
  await runAll(toExtend.map((stack) => ({ stacks: [stack], isDouble: true })), ({ islands, nbIslands }) => {
    for (const island of islands) bests[island.ids.length - 2].add(island);
    counts = counts.map((count, i) => count + nbIslands[i]);
  });
  save(2, bests[0], counts[0]);
  save(3, bests[1], counts[1]);
  let best = bests[1];
  for (let size = 4; size <= MAX_SIZE; size++) {
    // the best islands of each word
    const extended = new Set(best.lists.flatMap((list) => list.sort((a, b) => b.score - a.score).slice(0, NB_EXTENDED_PER_WORD)));
    const stacks = [...extended];
    const tasks = [];
    while (stacks.length) tasks.push({ stacks: stacks.splice(-200), isDouble: false });
    best = new BestOfEachWord(maxPerWord);
    let count = 0;
    await runAll(tasks, ({ islands, nbIslands }) => {
      for (const island of islands) best.add(island);
      count += nbIslands[1];
    });
    save(size, best, count);
  }
  threads.forEach((thread) => thread.terminate());
  fs.writeFileSync(process.argv[3], rows.join("\n") + "\n");
  console.log(`Done in ${getSeconds()} s with ${nbThreads} threads`);
} else {
  const evaluator = createEvaluator(workerData.tables);
  parentPort.on("message", ({ stacks, isDouble }) => {
    const best = [new BestOfEachWord(maxPerWord), new BestOfEachWord(maxPerWord)];
    const nbIslands = [0, 0];
    const keep = (kind, ids, shifts, score) => {
      nbIslands[kind]++;
      if (best[kind].isUseful(score, ids)) best[kind].add({ ids: ids.slice(), shifts: shifts.slice(), score });
    };
    for (const { ids, shifts } of stacks) {
      if (!isDouble) {
        extend(evaluator, ids, shifts, (...island) => keep(1, ...island));
        continue;
      }
      // the pairs that are not islands can become islands with a third word: try them all
      for (let id = 0; id < words.length; id++) {
        if (id === ids[0]) continue;
        for (let shift = 1 - codes[id].length; shift < codes[ids[0]].length; shift++) {
          extend(evaluator, [ids[0], id], [0, shift], (...island) => keep(1, ...island));
        }
      }
      extend(evaluator, ids, shifts, (...island) => keep(0, ...island));
    }
    parentPort.postMessage({ islands: best.flatMap((list) => list.getAll()), nbIslands });
  });
}
