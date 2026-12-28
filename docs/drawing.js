// Draws a crossword as an image (PNG) or as pages to print (PDF).
// A crossword is { rows, words: [{ word, definition, col, row, orientation }] }.
import { PdfDocument } from "./pdf.js";

const COLORS = { across: "#dc2626", down: "#2563eb", empty: "#1a1a1a", filled: "#ffffff", line: "#cccccc", text: "#1a1a1a" };
const LINE_HEIGHT = 1.4; // times the size of the text

const IMAGE = { margin: 40, cell: 40, minWidth: 800, textSize: 18, columnWidth: 400, columnGap: 30 };
const PAGE = { margin: 36, maxCell: 28, textSize: 10, nbColumns: 2, columnGap: 20, minTextHeight: 100 };

/**
 * Give a number to each cell where a word starts, from left to right and top to bottom.
 * Returns the number of the cells ("row,col" -> number), and the words across and down in the order of their numbers.
 */
export function numberWords(words) {
  const sorted = [...words].sort((a, b) => a.row - b.row || a.col - b.col);
  const numbers = new Map();
  for (const { row, col } of sorted) {
    if (!numbers.has(`${row},${col}`)) numbers.set(`${row},${col}`, numbers.size + 1);
  }
  const numbered = sorted.map((word) => ({ ...word, number: numbers.get(`${word.row},${word.col}`) }));
  return {
    numbers,
    across: numbered.filter((word) => word.orientation === 0),
    down: numbered.filter((word) => word.orientation === 1),
  };
}

/** Cells of the words across (0) and down (1), as "row,col". */
export function getWordCells(words) {
  const wordCells = [new Set(), new Set()];
  for (const { word, col, row, orientation } of words) {
    for (let i = 0; i < word.length; i++) {
      wordCells[orientation].add(orientation === 0 ? `${row},${col + i}` : `${row + i},${col}`);
    }
  }
  return wordCells;
}

/** Text after the number of a word. The puzzle must not show the word itself. */
export function describeWord({ word, definition }, isSolution) {
  if (isSolution) return definition ? `${word} : ${definition}` : word;
  return definition || `(${word.length} letters)`;
}

/** Image of the crossword, in a canvas. */
export function drawImage(crossword, { isSolution, hasDefinitions }) {
  const { margin, cell, minWidth, textSize, columnWidth, columnGap } = IMAGE;
  const nbCols = crossword.rows[0].length;
  const gridHeight = crossword.rows.length * cell;
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");

  const width = Math.max(nbCols * cell, hasDefinitions ? minWidth : 0);
  let columns = [];
  let textWidth = 0;
  if (hasDefinitions) {
    const nbColumns = Math.max(2, Math.floor((width + columnGap) / (columnWidth + columnGap)));
    textWidth = (width - (nbColumns - 1) * columnGap) / nbColumns;
    columns = shareColumns(getSections(crossword, isSolution, textWidth, textSize), nbColumns);
  }
  const textHeight = Math.max(0, ...columns.map((lines) => lines.length)) * textSize * LINE_HEIGHT;

  canvas.width = Math.ceil(width + 2 * margin);
  canvas.height = Math.ceil(gridHeight + 2 * margin + (textHeight && textHeight + margin / 2));
  const pen = {
    rect(x, y, w, h, color) {
      ctx.fillStyle = color;
      ctx.fillRect(x, y, w, h);
    },
    text(text, x, y, size, isBold) {
      ctx.fillStyle = COLORS.text;
      ctx.font = getFont(size, isBold);
      ctx.fillText(text, x, y);
    },
  };
  pen.rect(0, 0, canvas.width, canvas.height, "#ffffff");
  drawGrid(pen, crossword, isSolution, margin + (width - nbCols * cell) / 2, margin, cell);
  columns.forEach((lines, i) => {
    drawLines(pen, lines, margin + i * (textWidth + columnGap), 1.5 * margin + gridHeight, textSize);
  });
  return canvas;
}

/** PDF file (A4) with the grid as large as possible on the first page, then the definitions. */
export function drawPdf(crossword, { isSolution, hasDefinitions }) {
  const { margin, maxCell, textSize, nbColumns, columnGap, minTextHeight } = PAGE;
  const nbRows = crossword.rows.length;
  const nbCols = crossword.rows[0].length;
  const [pageWidth, pageHeight] = nbCols > nbRows * 1.2 ? [842, 595] : [595, 842];
  const width = pageWidth - 2 * margin;
  const height = pageHeight - 2 * margin;
  const cell = Math.min(maxCell, width / nbCols, height / nbRows);

  const pdf = new PdfDocument(pageWidth, pageHeight);
  pdf.addPage();
  drawGrid(pdf, crossword, isSolution, margin + (width - nbCols * cell) / 2, margin, cell);
  if (!hasDefinitions) return pdf.toBlob();

  // the definitions start under the grid if there is enough space
  const lineHeight = textSize * LINE_HEIGHT;
  const spaceUnderGrid = height - nbRows * cell - margin / 2;
  const heights = spaceUnderGrid >= minTextHeight ? [spaceUnderGrid] : [];
  if (heights.length === 0) pdf.addPage();
  const getHeight = (idPage) => heights[idPage] ?? height;
  const textWidth = (width - (nbColumns - 1) * columnGap) / nbColumns;
  const sections = getSections(crossword, isSolution, textWidth, textSize);

  // one column across and one down on each page, or both columns if there is only one direction
  const nbColumnsPerSection = nbColumns / sections.length;
  const pages = [];
  sections.forEach(({ title, lines }, idSection) => {
    let nbDone = 0;
    for (let i = 0; nbDone < lines.length; i++) {
      const idPage = Math.floor(i / nbColumnsPerSection);
      const nbLines = Math.floor(getHeight(idPage) / lineHeight) - 1; // without the title
      const column = [{ text: title, isTitle: true }, ...lines.slice(nbDone, nbDone + nbLines)];
      (pages[idPage] ??= []).push({ column, idColumn: idSection + (i % nbColumnsPerSection) });
      nbDone += nbLines;
    }
  });
  pages.forEach((columns, idPage) => {
    if (idPage > 0) pdf.addPage();
    const top = pageHeight - margin - getHeight(idPage);
    for (const { column, idColumn } of columns) {
      drawLines(pdf, column, margin + idColumn * (textWidth + columnGap), top, textSize);
    }
  });
  return pdf.toBlob();
}

function drawGrid(pen, { rows, words }, isSolution, left, top, cell) {
  const { numbers } = numberWords(words);
  const [acrossCells, downCells] = getWordCells(words);
  const gap = cell * 0.05;
  const mark = cell * 0.08;
  pen.rect(left, top, rows[0].length * cell, rows.length * cell, COLORS.line);
  rows.forEach((row, r) => {
    [...row].forEach((letter, c) => {
      const x = left + c * cell + gap / 2;
      const y = top + r * cell + gap / 2;
      const size = cell - gap;
      const key = `${r},${c}`;
      pen.rect(x, y, size, size, letter === " " ? COLORS.empty : COLORS.filled);
      if (letter === " ") return;
      if (downCells.has(key)) pen.rect(x, y, mark, size, COLORS.down);
      if (acrossCells.has(key)) pen.rect(x, y, size, mark, COLORS.across);
      if (numbers.has(key)) pen.text(String(numbers.get(key)), x + cell * 0.12, y + cell * 0.36, cell * 0.28, false);
      if (isSolution) {
        const letterSize = cell * 0.52;
        pen.text(letter, x + (size - measureText(letter, letterSize, true)) / 2, y + cell * 0.8, letterSize, true);
      }
    });
  });
}

// ---------- Definitions ----------
/** Lines of the definitions across and down: [{ title, lines }], without the empty sections. */
function getSections({ words }, isSolution, width, size) {
  const { across, down } = numberWords(words);
  const indent = size * 2.2; // the text is aligned after the numbers
  return [["Across", across], ["Down", down]]
    .filter(([, sectionWords]) => sectionWords.length > 0)
    .map(([title, sectionWords]) => ({
      title,
      lines: sectionWords.flatMap((word) =>
        wrapText(describeWord(word, isSolution), width - indent, size).map((text, i) => ({
          text,
          indent,
          number: i === 0 ? `${word.number}.` : "",
        }))
      ),
    }));
}

function wrapText(text, width, size) {
  const lines = [""];
  for (const word of text.split(" ")) {
    const last = lines[lines.length - 1];
    if (measureText(last ? `${last} ${word}` : word, size) <= width) {
      lines[lines.length - 1] = last ? `${last} ${word}` : word;
      continue;
    }
    if (last) lines.push("");
    for (const char of word) {
      // a word longer than the line is cut
      if (measureText(lines[lines.length - 1] + char, size) > width) lines.push("");
      lines[lines.length - 1] += char;
    }
  }
  return lines;
}

/** Share the columns between the sections, so that each one starts at the top, and the text is as short as possible. */
function shareColumns(sections, nbColumns) {
  const countColumns = (nbLines) => sections.reduce((sum, { lines }) => sum + Math.ceil(lines.length / nbLines), 0);
  let nbLines = 1;
  while (countColumns(nbLines) > nbColumns) nbLines++;
  return sections.flatMap(({ title, lines }) => {
    const columns = [];
    for (let i = 0; i < lines.length; i += nbLines) {
      columns.push([{ text: i === 0 ? title : "", isTitle: true }, ...lines.slice(i, i + nbLines)]);
    }
    return columns;
  });
}

function drawLines(pen, lines, left, top, size) {
  lines.forEach(({ text, number, indent = 0, isTitle }, i) => {
    const y = top + i * size * LINE_HEIGHT + size;
    if (number) pen.text(number, left, y, size, true);
    pen.text(text, left + indent, y, size, Boolean(isTitle));
  });
}

// ---------- Text ----------
const getFont = (size, isBold) => `${isBold ? "bold " : ""}${size}px Helvetica, Arial, sans-serif`;
let measureCtx = null;

function measureText(text, size, isBold = false) {
  measureCtx ??= document.createElement("canvas").getContext("2d");
  measureCtx.font = getFont(100, isBold);
  return (measureCtx.measureText(text).width * size) / 100;
}
