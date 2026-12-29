// Reads the words and their definitions, written by the user or imported from a file.

/** "Éclair" -> "ECLAIR": only capital letters without accents, so that identical letters can cross. */
export function normalizeWord(word) {
  return word
    .replace(/œ/gi, "oe")
    .replace(/æ/gi, "ae")
    .normalize("NFD")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
}

/** "Arc-en-ciel" -> "ARC-EN-CIEL": like normalizeWord, but with the spaces, hyphens and apostrophes between letters. */
function getLabel(text) {
  return text
    .replace(/[’‘`´]/g, "'")
    .replace(/[‐‑‒–—]/g, "-")
    .split(/([\s'-]+)/) // one part of two is a separator
    .map((part, i) => (i % 2 === 0 ? normalizeWord(part) : part.match(/['-]/)?.[0] ?? " "))
    .join("")
    .replace(/([ '-])[ '-]+/g, "$1") // around a part without letters
    .replace(/^[ '-]|[ '-]$/g, "");
}

/** "ARC-EN-CIEL" -> ["ARC", "EN", "CIEL"] */
export const getLabelParts = (label) => label.split(/[ '-]/);

/**
 * Read one word per line, with an optional definition: "chat : animal qui miaule".
 * A ";" or a tab (cells pasted from Excel) also separate the definition. Without definition, a line can contain
 * several words: "chat, chien". Returns [{ word, label, definition }], without duplicates: the word is for the grid
 * ("ARCENCIEL"), and its label is for the definitions ("ARC-EN-CIEL").
 */
export function parseWords(text) {
  const words = new Map();
  for (const line of text.split(/\r\n|\r|\n/)) {
    const separator = line.search(/[:;\t]/);
    const labels = (separator < 0 ? line : line.slice(0, separator)).split(",").map(getLabel);
    const definition = separator < 0 ? "" : line.slice(separator + 1).replace(/\s+/g, " ").trim();
    labels.forEach((label, i) => {
      if (!label) return;
      const word = getLabelParts(label).join("");
      const known = words.get(word) ?? { word, label, definition: "" };
      if (label.length > known.label.length) known.label = label; // the one with separators
      if (i === labels.length - 1) known.definition ||= definition;
      words.set(word, known);
    });
  }
  return [...words.values()];
}

/** Text of an imported file, with one "word : definition" per line. */
export function readWordsFile(buffer, fileName) {
  const text = decodeText(buffer);
  return /\.csv$/i.test(fileName) ? csvToLines(text) : text.trim();
}

function decodeText(buffer) {
  const [first, second] = new Uint8Array(buffer);
  if (first === 0xff && second === 0xfe) return new TextDecoder("utf-16le").decode(buffer);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(buffer);
  } catch {
    return new TextDecoder("windows-1252").decode(buffer); // CSV files of Excel on Windows
  }
}

function csvToLines(text) {
  const delimiter = getDelimiter(text);
  if (delimiter === ":") return text.trim(); // already "word : definition"

  let rows = parseCsv(text, delimiter)
    .map((row) => row.map((cell) => cell.replace(/\s+/g, " ").trim()))
    .filter((row) => row.some(Boolean));
  if (rows.length === 0) return "";
  const [title, secondTitle = ""] = rows[0].map(normalizeWord);
  if (/^(MOTS?|WORDS?)$/.test(title) && /^(DEFINITIONS?|INDICES?|CLUES?|)$/.test(secondTitle)) rows = rows.slice(1);
  // a single line separated by commas is a list of words
  if (rows.length === 1 && delimiter === ",") return rows[0].filter(Boolean).join("\n");
  return rows
    .map(([word, ...others]) => {
      const definition = others.filter(Boolean).join(`${delimiter} `);
      return definition ? `${word} : ${definition}` : word;
    })
    .join("\n");
}

/** The separator that comes first in most of the lines. */
function getDelimiter(text) {
  const counts = { ",": 0, ";": 0, "\t": 0, ":": 0 };
  for (const line of text.replace(/"[^"]*"/g, "").split(/\r\n|\r|\n/)) {
    const first = line.match(/[,;\t:]/);
    if (first) counts[first[0]]++;
  }
  return Object.keys(counts).reduce((best, delimiter) => (counts[delimiter] > counts[best] ? delimiter : best));
}

/** Cells of a CSV file. A cell between quotes can contain delimiters, line breaks and doubled quotes. */
function parseCsv(text, delimiter) {
  const rows = [[""]];
  let isQuoted = false;
  for (let i = 0; i < text.length; i++) {
    const char = text[i];
    const row = rows[rows.length - 1];
    if (isQuoted) {
      if (char !== '"') row[row.length - 1] += char;
      else if (text[i + 1] === '"') row[row.length - 1] += text[++i];
      else isQuoted = false;
    } else if (char === '"' && row[row.length - 1] === "") isQuoted = true;
    else if (char === delimiter) row.push("");
    else if (char === "\n") rows.push([""]);
    else if (char !== "\r") row[row.length - 1] += char;
  }
  return rows;
}
