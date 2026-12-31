/*
 * Compares the methods on a list of words, and checks the grids:
 *   node experiments/compare_methods.mjs <words.txt> <islands.csv> <method,method...> <seconds,seconds...> [output.json]
 * Methods: none, few, many (choices of the page: "many" is method 17), and 18 to 22
 * (19 needs the file of compute_open_islands.mjs instead of compute_islands.mjs). The output file receives the best grid.
 * CLEAN=1 uses the grey words of method 19 for all the methods.
 */
import fs from "node:fs";
import { generate as generateClassic } from "../docs/crossword.js";
import { generate as generate18, readIslands } from "../docs/island-sets.js";
import { generate as generate20 } from "../docs/dense.js";
import { generate as generate21, MIXED_OPTIONS } from "../docs/dense-islands.js";
import { generate as generateIslands } from "../docs/islands.js";
import { generate as generate19, readIslands as readOpenIslands } from "../docs/open-islands.js";
import { parseWords } from "../docs/words.js";

const [, , wordsFile, islandsFile, methods, times, outputFile] = process.argv;
const inputs = parseWords(fs.readFileSync(wordsFile, "utf8"));
const words = inputs.map(({ word }) => word);
const links = fs.readFileSync(new URL("../docs/links.txt", import.meta.url), "utf8").trim().split(/\s+/);
const greyWords = fs.readFileSync(new URL("../docs/grey-words.txt", import.meta.url), "utf8").trim().split(/\s+/);
const options = JSON.parse(process.env.OPTIONS ?? "{}");

/** Read all the groups of letters of the grid again: they must be the words of the list, once, or different grey words. */
function isValid({ rows, words: placed, links: greyWords }, dictionary) {
  const found = [];
  const read = (text, getSpot) => {
    for (const match of text.matchAll(/[A-Z]{2,}/g)) found.push([match[0], ...getSpot(match.index)].join());
  };
  rows.forEach((row, r) => read(row, (c) => [c, r, 0]));
  for (let c = 0; c < rows[0].length; c++) read(rows.map((row) => row[c]).join(""), (r) => [c, r, 1]);
  const expected = [...placed, ...greyWords].map(({ word, col, row, orientation }) => [word, col, row, orientation].join());
  const greys = greyWords.map(({ word }) => word);
  return (
    found.sort().join("|") === expected.sort().join("|") &&
    placed.map(({ word }) => word).sort().join() === [...words].sort().join() &&
    new Set([...greys, ...words]).size === greys.length + words.length &&
    greys.every((word) => dictionary.has(word))
  );
}

/** Percentage of the letters of the list that are also in another word, grey or not. */
function getChecked({ rows, words: placed }) {
  const has = (r, c) => (rows[r]?.[c] ?? " ") !== " ";
  let nbLetters = 0;
  let nbChecked = 0;
  for (const { word, col, row, orientation } of placed) {
    for (let i = 0; i < word.length; i++) {
      const [r, c] = orientation ? [row + i, col] : [row, col + i];
      nbLetters++;
      if (orientation ? has(r, c - 1) || has(r, c + 1) : has(r - 1, c) || has(r + 1, c)) nbChecked++;
    }
  }
  return Math.round((100 * nbChecked) / nbLetters);
}

/** Number of parts of the grid that don't touch each other. */
function countParts({ rows }) {
  const cells = new Set(rows.flatMap((row, r) => [...row].flatMap((letter, c) => (letter === " " ? [] : [`${r},${c}`]))));
  let nbParts = 0;
  while (cells.size) {
    nbParts++;
    const [first] = cells;
    const queue = [first];
    cells.delete(first);
    while (queue.length) {
      const [r, c] = queue.pop().split(",").map(Number);
      for (const next of [`${r + 1},${c}`, `${r - 1},${c}`, `${r},${c + 1}`, `${r},${c - 1}`]) {
        if (cells.delete(next)) queue.push(next);
      }
    }
  }
  return nbParts;
}

for (const method of methods.split(",")) {
  const islandsText = ["18", "19"].includes(method) ? fs.readFileSync(islandsFile, "utf8") : "";
  const islands =
    method === "18" ? readIslands(islandsText, words, process.env.CLEAN ? greyWords : links) : method === "19" ? readOpenIslands(islandsText, words) : null;
  const dictionary = method === "none" ? [] : Number(method) >= 19 || process.env.CLEAN ? greyWords : links;
  for (const seconds of times.split(",").map(Number)) {
    const generate = { none: generateClassic, few: generateClassic, many: generateIslands, 18: generate18, 19: generate19, 20: generate20, 21: generate21, 22: generate21 }[method];
    const startTime = performance.now();
    const result = generate({ words, dictionary, time_limit: seconds, islands: islands ?? undefined, options: method === "22" ? { ...MIXED_OPTIONS, ...options } : options });
    const nbLetters = result.rows.join("").replaceAll(" ", "").length;
    const [width, height] = [result.rows[0].length, result.rows.length];
    console.log(
      JSON.stringify({
        method,
        seconds: Number(((performance.now() - startTime) / 1000).toFixed(1)),
        crossings: result.nb_crosses,
        checked: `${getChecked(result)}%`,
        grey: result.links.length,
        grey3: result.links.filter(({ word }) => word.length > 2).length,
        size: `${width}x${height}`,
        area: width * height,
        filled: Math.round((100 * nbLetters) / (width * height)),
        parts: countParts(result),
        valid: isValid(result, new Set(dictionary)),
        ...(process.env.STATS ? { stats: result.stats } : {}),
      })
    );
    if (outputFile) fs.writeFileSync(outputFile, JSON.stringify({ inputs, ...result }));
  }
}
