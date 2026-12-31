/*
 * Finds the islands of a list of words and saves the best ones in a CSV file, to use them with method 18 (docs/island-sets.js):
 *   node experiments/compute_islands.mjs my_lists/words.txt my_lists/islands.csv [number of threads] [size]
 * An island is a stack of 3 to 5 words of the list, that form words of docs/links.txt (grey words) in the other direction.
 * All the islands are tried up to this size (4 by default, 3 is much faster for more than 200 words). There are too many
 * larger islands: only the best stacks are extended.
 * The stacks that end with a frequent beginning of French words are extended first.
 */
import fs from "node:fs";
import os from "node:os";
import { isMainThread, parentPort, Worker, workerData } from "node:worker_threads";
import { parseWords } from "../docs/words.js";

const LINK_VALUES = [0, 0, 0.25, 1, 2, 2.5, 3]; // by number of letters
const RARE_LINK = 0.5; // part of the value of the rare words
const FREE_LETTER_VALUE = 0.12; // letters that another word can still cross
const WORD_COST = 0.4;
const MAX_ISLANDS = 400000; // for each size, shared between the words so that they are all in many islands
const MAX_STACKS_PER_WORD = 200; // stacks that are extended for each first word

const { wordsFile, common, completeSize } = workerData ?? {
  wordsFile: process.argv[2],
  common: null,
  completeSize: Number(process.argv[5] ?? 4),
};
const words = parseWords(fs.readFileSync(wordsFile, "utf8")).map(({ word }) => word);
const maxIslandsPerWord = Math.ceil(MAX_ISLANDS / words.length);
const codes = words.map((word) => Uint8Array.from(word, (letter) => letter.charCodeAt(0) - 64));

/** Tree of the grey words. Node 0 is the root, and each letter has a node. */
function buildTree(commonWords) {
  const listWords = new Set(words);
  const links = fs.readFileSync(new URL("../docs/links.txt", import.meta.url), "utf8").trim().split(/\s+/);
  const children = new Int32Array(27 * (2 + links.join("").length));
  const values = new Float64Array(children.length / 27).fill(-1); // -1: not a word
  const nbWords = new Int32Array(values.length); // that begin with these letters
  const texts = [""];
  const addChild = (node, letter) => {
    const key = node * 27 + letter;
    if (!children[key]) {
      children[key] = texts.length;
      texts.push(texts[node] + String.fromCharCode(64 + letter));
    }
    return children[key];
  };
  for (let letter = 1; letter < 27; letter++) addChild(0, letter);
  for (const link of links) {
    if (listWords.has(link)) continue;
    let node = 0;
    for (const char of link) {
      node = addChild(node, char.charCodeAt(0) - 64);
      nbWords[node]++;
    }
    values[node] = LINK_VALUES[link.length] * (commonWords.has(link) ? 1 : RARE_LINK);
  }
  // value of an unfinished column: higher for a frequent beginning
  const hopes = values.map((value, node) => Math.max(0, value, 0.15 * Math.log2(1 + nbWords[node])));
  return { children, values, hopes, texts };
}

/** Keeps the best items of each word. */
class BestOfEachWord {
  constructor(maxPerWord) {
    this.max = maxPerWord;
    this.lists = words.map(() => []);
    this.minScores = new Float64Array(words.length).fill(-Infinity);
  }

  isUseful(score, ids) {
    for (const id of ids) if (score > this.minScores[id]) return true;
    return false;
  }

  add(item) {
    for (const id of item.ids) {
      if (item.score <= this.minScores[id]) continue;
      const list = this.lists[id];
      list.push(item);
      if (list.length >= 2 * this.max) this.cut(id);
    }
  }

  cut(id) {
    const list = this.lists[id].sort((a, b) => b.score - a.score);
    if (list.length > this.max) {
      list.length = this.max;
      this.minScores[id] = list[this.max - 1].score;
    }
  }

  getAll() {
    this.lists.forEach((_, id) => this.cut(id));
    return [...new Set(this.lists.flat())];
  }
}

function createSearch(tree) {
  const { children, values, hopes, texts } = tree;
  // words that can follow another one: the letters above each other must be somewhere in a grey word
  const pairs = new Set();
  for (const text of texts) if (text.length > 1) pairs.add(text.slice(-2));
  const next = codes.map((above, idAbove) => {
    const list = [];
    codes.forEach((code, id) => {
      if (id === idAbove) return;
      for (let shift = 1 - code.length; shift < above.length; shift++) {
        let isPossible = true;
        for (let i = Math.max(0, shift); i < Math.min(above.length, shift + code.length) && isPossible; i++) {
          isPossible = pairs.has(words[idAbove][i] + words[id][i - shift]);
        }
        if (isPossible) list.push(id, shift);
      }
    });
    return Int32Array.from(list);
  });

  /** A stack: { ids, shifts (from the first word), nodes and depths of the last line, value of the finished columns, done }. */
  const start = (id) => ({
    ids: [id],
    shifts: [0],
    nodes: Int32Array.from(codes[id], (letter) => children[letter]),
    depths: new Uint8Array(codes[id].length).fill(1),
    value: -WORD_COST,
    done: [],
  });

  /** Call onStack(stack, islandScore or -Infinity, hope) for each word added under a stack. The stack is reused. */
  function extend(stack, onStack) {
    const { ids, shifts, nodes, depths } = stack;
    const last = ids.length - 1;
    const nbAbove = nodes.length;
    const candidates = next[ids[last]];
    const child = {
      ids: [...ids, 0], shifts: [...shifts, 0], nodes: null, depths: null, value: 0, done: null,
    };
    nextCandidate: for (let k = 0; k < candidates.length; k += 2) {
      const id = candidates[k];
      const shift = candidates[k + 1];
      const code = codes[id];
      const first = shift > 0 ? shift : 0;
      const end = Math.min(nbAbove, shift + code.length);
      for (let i = first; i < end; i++) if (!children[nodes[i] * 27 + code[i - shift]]) continue nextCandidate;
      for (let i = 0; i < first; i++) if (depths[i] > 1 && values[nodes[i]] < 0) continue nextCandidate;
      for (let i = end; i < nbAbove; i++) if (depths[i] > 1 && values[nodes[i]] < 0) continue nextCandidate;
      if (ids.includes(id)) continue;

      let value = stack.value - WORD_COST;
      const done = stack.done.slice();
      for (let i = 0; i < nbAbove; i++) {
        if (i >= first && i < end) continue;
        if (depths[i] === 1) value += FREE_LETTER_VALUE;
        else {
          if (done.includes(nodes[i])) continue nextCandidate;
          value += values[nodes[i]];
          done.push(nodes[i]);
        }
      }
      const newNodes = new Int32Array(code.length);
      const newDepths = new Uint8Array(code.length);
      let score = value;
      let hope = value;
      let isIsland = true;
      for (let i = 0; i < code.length; i++) {
        const above = i + shift;
        const isUnder = above >= 0 && above < nbAbove;
        const node = children[(isUnder ? nodes[above] : 0) * 27 + code[i]];
        newNodes[i] = node;
        newDepths[i] = isUnder ? depths[above] + 1 : 1;
        if (newDepths[i] === 1) {
          score += FREE_LETTER_VALUE;
          hope += FREE_LETTER_VALUE;
          continue;
        }
        hope += hopes[node];
        if (values[node] < 0 || done.includes(node) || newNodes.indexOf(node) < i) isIsland = false;
        else score += values[node];
      }
      child.ids[last + 1] = id;
      child.shifts[last + 1] = shifts[last] + shift;
      child.nodes = newNodes;
      child.depths = newDepths;
      child.value = value;
      child.done = done;
      onStack(child, isIsland ? score : -Infinity, hope);
    }
  }
  return { start, extend };
}

const copyStack = (stack) => ({ ...stack, ids: stack.ids.slice(), shifts: stack.shifts.slice() });

if (isMainThread) {
  const startTime = performance.now();
  const outputFile = process.argv[3];
  const nbThreads = Number(process.argv[4] ?? Math.max(1, os.cpus().length - 3));
  // the common words are the ones of the frequency list if it exists, otherwise all of them
  const commonWords = getCommonWords();
  const best = new Map([3, 4, 5].map((size) => [size, new BestOfEachWord(maxIslandsPerWord)]));
  const counts = { 3: 0, 4: 0, 5: 0 };
  // long words first: they have more positions
  const queue = words.map((_, id) => id).sort((a, b) => words[b].length - words[a].length);
  let nbDone = 0;
  await Promise.all(
    Array.from({ length: nbThreads }, () => new Promise((resolve, reject) => {
      const worker = new Worker(new URL(import.meta.url), { workerData: { wordsFile, common: commonWords, completeSize } });
      const sendNext = () => worker.postMessage(queue.length ? queue.shift() : null);
      worker.on("error", reject);
      worker.on("message", ({ islands, nbIslands }) => {
        for (const island of islands) best.get(island.ids.length).add(island);
        for (const size in nbIslands) counts[size] += nbIslands[size];
        if (islands.length === 0 && !nbIslands) {
          worker.terminate();
          resolve();
          return;
        }
        nbDone++;
        if (nbDone % 20 === 0) console.log(`${nbDone}/${words.length} words, ${getSeconds(startTime)} s`);
        sendNext();
      });
      sendNext();
    }))
  );
  const { texts } = buildTree(new Set(commonWords));
  const lines = ["score,nb_words,words (with their shift),grey words"];
  for (const size of [3, 4, 5]) {
    const islands = best.get(size).getAll().sort((a, b) => b.score - a.score);
    for (const { score, ids, shifts, links } of islands) {
      const members = ids.map((id, i) => `${words[id]}@${shifts[i]}`).join(" ");
      lines.push(`${score.toFixed(2)},${size},${members},${links.map((node) => texts[node]).join(" ")}`);
    }
    console.log(`${size} words: ${counts[size].toLocaleString("en")} islands found, ${islands.length} saved`);
  }
  fs.writeFileSync(outputFile, lines.join("\n") + "\n");
  console.log(`Done in ${getSeconds(startTime)} s with ${nbThreads} threads`);
} else {
  const { start, extend } = createSearch(buildTree(new Set(common)));
  parentPort.on("message", (firstWord) => {
    if (firstWord === null) {
      parentPort.postMessage({ islands: [] });
      return;
    }
    const best = new Map([3, 4, 5].map((size) => [size, new BestOfEachWord(maxIslandsPerWord)]));
    const bestTriples = new BestOfEachWord(MAX_STACKS_PER_WORD);
    const bestStacks = new BestOfEachWord(MAX_STACKS_PER_WORD);
    const nbIslands = { 3: 0, 4: 0, 5: 0 };
    const keep = (stack, score) => {
      const { ids, shifts, nodes, depths, done } = stack;
      nbIslands[ids.length]++;
      const list = best.get(ids.length);
      if (!list.isUseful(score, ids)) return;
      const links = [...done, ...nodes.filter((_, i) => depths[i] > 1)];
      list.add({ score, ids: ids.slice(), shifts: shifts.slice(), links });
    };
    const extendTriple = (triple) => {
      extend(triple, (stack, score, hope) => {
        if (score > -Infinity) keep(stack, score);
        if (bestStacks.isUseful(hope, stack.ids)) bestStacks.add({ ...copyStack(stack), score: hope });
      });
    };
    extend(start(firstWord), (pair) => {
      extend(copyStack(pair), (triple, score, hope) => {
        if (score > -Infinity) keep(triple, score);
        if (completeSize >= 4) extendTriple(copyStack(triple));
        else if (bestTriples.isUseful(hope, triple.ids)) bestTriples.add({ ...copyStack(triple), score: hope });
      });
    });
    bestTriples.getAll().forEach(extendTriple);
    for (const stack of bestStacks.getAll()) {
      extend(stack, (big, score5) => {
        if (score5 > -Infinity) keep(big, score5);
      });
    }
    parentPort.postMessage({ islands: [...best.values()].flatMap((list) => list.getAll()), nbIslands });
  });
}

function getSeconds(startTime) {
  return ((performance.now() - startTime) / 1000).toFixed(0);
}

/** Words of Lexique that are not rare: at least 2 occurrences per million in films and books. */
function getCommonWords() {
  const [header, ...rows] = fs.readFileSync(new URL("../data/Lexique383.tsv", import.meta.url), "utf8").split(/\r?\n/);
  const columns = header.split("\t");
  const [films, books] = [columns.indexOf("freqfilms2"), columns.indexOf("freqlivres")];
  const frequencies = new Map();
  for (const row of rows) {
    const cells = row.split("\t");
    if (cells[0].length > 7) continue;
    const word = cells[0].replace(/œ/g, "oe").replace(/æ/g, "ae").normalize("NFD").toUpperCase().replace(/[^A-Z]/g, "");
    frequencies.set(word, (frequencies.get(word) ?? 0) + Number(cells[films]) + Number(cells[books]));
  }
  return [...frequencies].filter(([, frequency]) => frequency >= 2).map(([word]) => word);
}
