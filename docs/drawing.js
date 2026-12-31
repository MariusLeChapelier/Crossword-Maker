// Draws a crossword as an image (PNG) or as pages to print (PDF).
// appearance is { colors: { across, down, both, filled, empty }, image }, with an image to draw behind the grid, or null.
// A crossword is { rows, words: [{ word, label, definition, col, row, orientation }], links }, see words.js for the labels.
// The links are the words formed by the words that touch each other, with the same properties and isLink.
import { t } from "./i18n.js";
import { PdfDocument } from "./pdf.js";
import { getLabelParts } from "./words.js";

const LINE_COLOR = "#cccccc";
const DARK_TEXT = "#1a1a1a";
const LIGHT_TEXT = "#ffffff";
const LINK_COLOR = "#71717a"; // same as --linking in style.css
const MAX_IMAGE_SIZE = 2000; // pixels, for the image behind the grid
const LINE_HEIGHT = 1.4; // times the size of the text

const IMAGE = { margin: 40, cell: 40, minWidth: 800, textSize: 18, columnWidth: 400, columnGap: 30 };
const PAGE = { margin: 36, maxCell: 28, textSize: 10, nbColumns: 2, columnGap: 20, minTextHeight: 100 };

/**
 * Give a number to each cell where a word starts, from left to right and top to bottom.
 * Returns the numbers of the cells ("row,col" -> { number, direction }), and the words across and down in the order of
 * their numbers. The direction of a number is "across", "down", "both" if two words start in the cell, or "link" if only
 * links start there.
 */
export function numberWords(words) {
  const sorted = [...words].sort((a, b) => a.row - b.row || a.col - b.col);
  const numbers = new Map();
  for (const { row, col, orientation, isLink } of sorted) {
    const key = `${row},${col}`;
    const direction = isLink ? "link" : orientation === 0 ? "across" : "down";
    const known = numbers.get(key);
    if (!known) numbers.set(key, { number: numbers.size + 1, direction });
    else if (known.direction === "link") known.direction = direction;
    else if (!isLink && known.direction !== direction) known.direction = "both";
  }
  const numbered = sorted.map((word) => ({ ...word, ...numbers.get(`${word.row},${word.col}`) }));
  const select = (idOrientation, areLinks) =>
    numbered.filter(({ orientation, isLink = false }) => orientation === idOrientation && isLink === areLinks);
  return {
    numbers,
    across: select(0, false),
    down: select(1, false),
    linksAcross: select(0, true).map((link) => ({ ...link, direction: "link" })),
    linksDown: select(1, true).map((link) => ({ ...link, direction: "link" })),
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

/** Cells that come after a space, a hyphen or an apostrophe in a word across (0) or down (1), as "row,col". */
export function getBarCells(words) {
  const barCells = [new Set(), new Set()];
  for (const { label, col, row, orientation } of words) {
    let i = 0;
    for (const part of getLabelParts(label)) {
      if (i > 0) barCells[orientation].add(orientation === 0 ? `${row},${col + i}` : `${row + i},${col}`);
      i += part.length;
    }
  }
  return barCells;
}

/** Text after the number of a word. The puzzle must not show the word itself. */
export function describeWord({ label, definition }, isSolution) {
  if (isSolution) return definition ? `${label}${t("colon")}${definition}` : label;
  return definition || t("letters", { counts: getLabelParts(label).map((part) => part.length) });
}

/** Dark or light text, depending on what is easier to read on this color (contrast ratio of the WCAG). */
export function getTextColor(background) {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const value = parseInt(background.slice(i, i + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.19 ? DARK_TEXT : LIGHT_TEXT;
}

/** Image of the crossword, in a canvas. */
export function drawImage(crossword, { isSolution, hasDefinitions, appearance }) {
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
    image(image, x, y, w, h) {
      ctx.drawImage(image, x, y, w, h);
    },
    text(text, x, y, size, isBold, color) {
      ctx.fillStyle = color;
      ctx.font = getFont(size, isBold);
      ctx.fillText(text, x, y);
    },
  };
  pen.rect(0, 0, canvas.width, canvas.height, "#ffffff");
  drawGrid(pen, crossword, isSolution, appearance, margin + (width - nbCols * cell) / 2, margin, cell);
  columns.forEach((lines, i) => {
    drawLines(pen, lines, margin + i * (textWidth + columnGap), 1.5 * margin + gridHeight, textSize, appearance.colors);
  });
  return canvas;
}

/** PDF file (A4) with the grid as large as possible on the first page, then the definitions. */
export function drawPdf(crossword, { isSolution, hasDefinitions, appearance }) {
  const { margin, maxCell, textSize, nbColumns, columnGap, minTextHeight } = PAGE;
  const nbRows = crossword.rows.length;
  const nbCols = crossword.rows[0].length;
  const [pageWidth, pageHeight] = nbCols > nbRows * 1.2 ? [842, 595] : [595, 842];
  const width = pageWidth - 2 * margin;
  const height = pageHeight - 2 * margin;
  const cell = Math.min(maxCell, width / nbCols, height / nbRows);

  const pdf = new PdfDocument(pageWidth, pageHeight);
  pdf.addPage();
  drawGrid(pdf, crossword, isSolution, appearance, margin + (width - nbCols * cell) / 2, margin, cell);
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
  sections.forEach(({ title, direction, lines }, idSection) => {
    let nbDone = 0;
    for (let i = 0; nbDone < lines.length; i++) {
      const idPage = Math.floor(i / nbColumnsPerSection);
      const nbLines = Math.floor(getHeight(idPage) / lineHeight) - 1; // without the title
      const column = [{ text: title, direction, isTitle: true }, ...lines.slice(nbDone, nbDone + nbLines)];
      (pages[idPage] ??= []).push({ column, idColumn: idSection + (i % nbColumnsPerSection) });
      nbDone += nbLines;
    }
  });
  pages.forEach((columns, idPage) => {
    if (idPage > 0) pdf.addPage();
    const top = pageHeight - margin - getHeight(idPage);
    for (const { column, idColumn } of columns) {
      drawLines(pdf, column, margin + idColumn * (textWidth + columnGap), top, textSize, appearance.colors);
    }
  });
  return pdf.toBlob();
}

function drawGrid(pen, { rows, words, links }, isSolution, { colors, image }, left, top, cell) {
  const { numbers } = numberWords([...words, ...links]);
  const [acrossCells, downCells] = getWordCells(words);
  const [linkAcrossCells, linkDownCells] = getWordCells(links);
  const letterColor = getTextColor(colors.filled);
  const gap = cell * 0.05;
  const mark = cell * 0.08;
  const width = rows[0].length * cell;
  const height = rows.length * cell;
  if (image) pen.image(cropImage(image, width / height, colors.empty), left, top, width, height);
  else pen.rect(left, top, width, height, LINE_COLOR);
  rows.forEach((row, r) => {
    [...row].forEach((letter, c) => {
      const x = left + c * cell + gap / 2;
      const y = top + r * cell + gap / 2;
      const size = cell - gap;
      const key = `${r},${c}`;
      if (letter === " ") {
        if (!image) pen.rect(x, y, size, size, colors.empty);
        return;
      }
      if (image) pen.rect(x - gap, y - gap, size + 2 * gap, size + 2 * gap, LINE_COLOR);
      pen.rect(x, y, size, size, colors.filled);
      if (linkDownCells.has(key)) pen.rect(x, y, mark, size, LINK_COLOR);
      if (linkAcrossCells.has(key)) pen.rect(x, y, size, mark, LINK_COLOR);
      if (downCells.has(key)) pen.rect(x, y, mark, size, colors.down);
      if (acrossCells.has(key)) pen.rect(x, y, size, mark, colors.across);
      if (numbers.has(key)) {
        const { number, direction } = numbers.get(key);
        pen.text(String(number), x + cell * 0.12, y + cell * 0.36, cell * 0.28, true, colors[direction] ?? LINK_COLOR);
      }
      if (isSolution) {
        const letterSize = cell * 0.52;
        const letterX = x + (size - measureText(letter, letterSize, true)) / 2;
        pen.text(letter, letterX, y + cell * 0.8, letterSize, true, letterColor);
      }
    });
  });

  // bars between the parts of a word ("LAIT FRAISE"), over the lines between the cells
  const bar = cell * 0.13;
  getBarCells(words).forEach((cells, orientation) => {
    for (const key of cells) {
      const [r, c] = key.split(",").map(Number);
      const [x, y] = [left + c * cell, top + r * cell];
      if (orientation === 0) pen.rect(x - bar / 2, y + gap / 2, bar, cell - gap, letterColor);
      else pen.rect(x + gap / 2, y - bar / 2, cell - gap, bar, letterColor);
    }
  });
}

/** Middle of the image, with the shape of the grid (like "background-size: cover" on the page). */
function cropImage(image, ratio, backgroundColor) {
  const { naturalWidth, naturalHeight } = image;
  const width = Math.min(naturalWidth, naturalHeight * ratio);
  const height = width / ratio;
  const scale = Math.min(1, MAX_IMAGE_SIZE / Math.max(width, height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(width * scale));
  canvas.height = Math.max(1, Math.round(height * scale));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = backgroundColor; // visible if the image is transparent
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  const [x, y] = [(naturalWidth - width) / 2, (naturalHeight - height) / 2];
  ctx.drawImage(image, x, y, width, height, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// ---------- Definitions ----------
/** Lines of the definitions across and down: [{ title, direction, lines }], without the empty sections. */
function getSections({ words, links }, isSolution, width, size) {
  const { across, down, linksAcross, linksDown } = numberWords([...words, ...links]);
  const indent = size * 2.2; // the text is aligned after the numbers
  const getLines = (sectionWords) =>
    sectionWords.flatMap((word) =>
      wrapText(describeWord(word, isSolution), width - indent, size).map((text, i) => ({
        text,
        indent,
        number: i === 0 ? `${word.number}.` : "",
        direction: word.direction,
      }))
    );
  return [["across", across, "linksAcross", linksAcross], ["down", down, "linksDown", linksDown]]
    .filter(([, sectionWords, , sectionLinks]) => sectionWords.length + sectionLinks.length > 0)
    .map(([direction, sectionWords, linksTitle, sectionLinks]) => {
      const lines = getLines(sectionWords);
      if (sectionLinks.length > 0) {
        if (lines.length > 0) lines.push({ text: "" });
        lines.push({ text: t(linksTitle), direction: "link", isTitle: true }, ...getLines(sectionLinks));
      }
      return { title: t(direction), direction, lines };
    });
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
  return sections.flatMap(({ title, direction, lines }) => {
    const columns = [];
    for (let i = 0; i < lines.length; i += nbLines) {
      columns.push([{ text: i === 0 ? title : "", direction, isTitle: true }, ...lines.slice(i, i + nbLines)]);
    }
    return columns;
  });
}

function drawLines(pen, lines, left, top, size, colors) {
  lines.forEach(({ text, number, direction, indent = 0, isTitle }, i) => {
    const y = top + i * size * LINE_HEIGHT + size;
    const color = colors[direction] ?? LINK_COLOR;
    if (number) pen.text(number, left, y, size, true, color);
    pen.text(text, left + indent, y, size, Boolean(isTitle), isTitle ? color : DARK_TEXT);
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
