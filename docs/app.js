import { describeWord, drawImage, drawPdf, getWordCells, numberWords } from "./drawing.js";
import { parseWords, readWordsFile } from "./words.js";

const MAX_WORDS = 100;

const byId = (id) => document.getElementById(id);
const generateBtn = byId("generate-btn");
const stopBtn = byId("stop-btn");
const importFile = byId("import-file");
const puzzleBtn = byId("puzzle-btn");
const solutionBtn = byId("solution-btn");
const definitionsBtn = byId("definitions-btn");
const separateBtn = byId("separate-btn");
const randomBtn = byId("random-btn");
const wordsInput = byId("words");
const maxTimeInput = byId("max-time");
const totalWordsInput = byId("total-words");
const statusEl = byId("status");
const resultControls = byId("result-controls");
const gridContainer = byId("grid-container");
const definitionsEl = byId("definitions");

let crossword = null; // { rows, words: [{ word, definition, col, row, orientation }] } on the page
let search = null; // { startTime, maxTime, timer, summary, definitions } of the current search
let randomWords = []; // [{ word, definition }]

// ---------- Loading ----------
let worker = null;
startWorker();
fetch("definitions.txt")
  .then((response) => {
    if (!response.ok) throw new Error(`definitions.txt: ${response.status}`);
    return response.text();
  })
  .then((text) => {
    randomWords = parseWords(text);
    statusEl.textContent = "Ready.";
    generateBtn.disabled = false;
  })
  .catch((err) => {
    statusEl.textContent = `Could not load the random words (${err.message}). Try to reload the page.`;
  });

// The search runs in the background, so that the page doesn't freeze.
function startWorker() {
  const newWorker = new Worker("worker.js", { type: "module" });
  newWorker.onmessage = ({ data }) => {
    if (newWorker !== worker || !search) return; // message of a stopped search
    if (data.type === "error") {
      endSearch(`Error: ${data.message}`);
      return;
    }
    showResult(data.result);
    if (data.type === "result") endSearch(`${search.summary}.`);
  };
  newWorker.onerror = () => {
    if (newWorker === worker) endSearch("Could not run the generator. Try to reload the page, or a more recent browser.");
  };
  worker = newWorker;
}

// ---------- Search ----------
function startSearch(words, allowTouching, maxTime) {
  search = {
    startTime: performance.now(),
    maxTime,
    timer: setInterval(showProgress, 200),
    summary: "",
    definitions: new Map(words.map(({ word, definition }) => [word, definition])),
  };
  generateBtn.disabled = true;
  stopBtn.disabled = false;
  showProgress();
  worker.postMessage({ words: words.map(({ word }) => word), allow_touching: allowTouching, time_limit: maxTime });
}

function showProgress() {
  const seconds = Math.min(search.maxTime, Math.floor((performance.now() - search.startTime) / 1000));
  statusEl.textContent = `Searching… ${seconds} / ${search.maxTime} s. ${search.summary}`;
}

function showResult({ rows, words, nb_crosses }) {
  crossword = { rows, words: words.map((word) => ({ ...word, definition: search.definitions.get(word.word) })) };
  renderCrossword();
  search.summary = `${words.length} word(s), ${nb_crosses} crossings, ${rows[0].length}x${rows.length} grid`;
  showProgress();
}

function endSearch(message) {
  if (search) clearInterval(search.timer);
  search = null;
  generateBtn.disabled = false;
  stopBtn.disabled = true;
  statusEl.textContent = message;
}

// The worker can't receive messages during a search, so it is replaced by a new one.
function stopSearch() {
  if (!search) return;
  worker.terminate();
  startWorker();
  endSearch(search.summary ? `Stopped. ${search.summary}.` : "Stopped.");
}

stopBtn.addEventListener("click", stopSearch);

// ---------- Options ----------
function makeToggle(button, label, onChange) {
  button.addEventListener("click", () => {
    const isOn = !isToggleOn(button);
    button.setAttribute("aria-pressed", String(isOn));
    button.textContent = `${label}: ${isOn ? "on" : "off"}`;
    if (onChange) onChange(isOn);
  });
}
const isToggleOn = (button) => button.getAttribute("aria-pressed") === "true";

makeToggle(separateBtn, "Keep words apart");
makeToggle(randomBtn, "Random words", (isOn) => {
  totalWordsInput.disabled = !isOn;
});

// ---------- Words ----------
byId("import-btn").addEventListener("click", () => importFile.click());

importFile.addEventListener("change", async () => {
  const [file] = importFile.files;
  importFile.value = ""; // so that the same file can be imported again
  if (!file) return;
  let text = "";
  try {
    text = readWordsFile(await file.arrayBuffer(), file.name);
  } catch (err) {
    showMessage(`Could not read ${file.name} (${err.message}).`);
    return;
  }
  const words = parseWords(text);
  if (words.length === 0) {
    showMessage(`No words found in ${file.name}.`);
    return;
  }
  wordsInput.value = [wordsInput.value.trim(), text].filter(Boolean).join("\n");
  const nbDefinitions = words.filter(({ definition }) => definition).length;
  showMessage(`Imported ${words.length} word(s), ${nbDefinitions} with a definition.`);
});

// The status shows the progress during a search
function showMessage(message) {
  if (!search) statusEl.textContent = message;
}

function pickRandomWords(nbWords, excludedWords) {
  const excluded = new Set(excludedWords.map(({ word }) => word));
  const candidates = randomWords.filter(({ word }) => !excluded.has(word));
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  return candidates.slice(0, nbWords);
}

generateBtn.addEventListener("click", () => {
  const words = parseWords(wordsInput.value);
  let totalWords = words.length;
  if (isToggleOn(randomBtn)) {
    totalWords = Number(totalWordsInput.value);
    if (!Number.isInteger(totalWords) || totalWords < 1 || totalWords > MAX_WORDS) {
      statusEl.textContent = `Enter a total number of words between 1 and ${MAX_WORDS}.`;
      return;
    }
    if (words.length > MAX_WORDS) {
      statusEl.textContent = `You wrote ${words.length} words: turn off the random words to use them all.`;
      return;
    }
    if (totalWords < words.length) {
      statusEl.textContent = `You wrote ${words.length} words, so the total must be at least ${words.length}.`;
      return;
    }
  } else if (words.length === 0) {
    statusEl.textContent = "Enter at least one word.";
    return;
  }

  const maxTime = Number(maxTimeInput.value);
  if (!(maxTime >= 1 && maxTime <= 300)) {
    statusEl.textContent = "Enter a time between 1 and 300 seconds.";
    return;
  }

  const allWords = words.concat(pickRandomWords(totalWords - words.length, words));
  startSearch(allWords, !isToggleOn(separateBtn), maxTime);
});

// ---------- Result ----------
const isSolution = () => isToggleOn(solutionBtn);
const hasDefinitions = () => isToggleOn(definitionsBtn);

function setSolution(isShown) {
  solutionBtn.setAttribute("aria-pressed", String(isShown));
  puzzleBtn.setAttribute("aria-pressed", String(!isShown));
  renderCrossword();
}
puzzleBtn.addEventListener("click", () => setSolution(false));
solutionBtn.addEventListener("click", () => setSolution(true));
makeToggle(definitionsBtn, "Definitions", renderCrossword);

function renderCrossword() {
  resultControls.hidden = !crossword;
  gridContainer.replaceChildren();
  definitionsEl.replaceChildren();
  if (!crossword) return;
  gridContainer.appendChild(createGrid(crossword));
  if (hasDefinitions()) definitionsEl.append(...createDefinitions(crossword.words));
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function createGrid({ rows, words }) {
  const { numbers } = numberWords(words);
  const [acrossCells, downCells] = getWordCells(words);
  const grid = createElement("div", "grid");
  grid.style.gridTemplateColumns = `repeat(${rows[0].length}, 1fr)`;
  rows.forEach((row, r) => {
    [...row].forEach((letter, c) => {
      const key = `${r},${c}`;
      const cell = createElement("div", letter === " " ? "cell empty" : "cell filled");
      if (acrossCells.has(key)) cell.classList.add("horiz-word");
      if (downCells.has(key)) cell.classList.add("vert-word");
      if (numbers.has(key)) cell.appendChild(createElement("span", "cell-number", String(numbers.get(key))));
      if (letter !== " " && isSolution()) cell.appendChild(createElement("span", "cell-letter", letter));
      grid.appendChild(cell);
    });
  });
  return grid;
}

function createDefinitions(words) {
  const { across, down } = numberWords(words);
  return [["Across", across], ["Down", down]]
    .filter(([, sectionWords]) => sectionWords.length > 0)
    .map(([title, sectionWords]) => {
      const section = createElement("section");
      const list = createElement("ol");
      for (const word of sectionWords) {
        const item = createElement("li");
        item.appendChild(createElement("b", "", `${word.number}.`));
        item.appendChild(createElement("span", "", describeWord(word, isSolution())));
        list.appendChild(item);
      }
      section.appendChild(createElement("h2", "", title));
      section.appendChild(list);
      return section;
    });
}

// ---------- Export ----------
function saveFile(blob, name) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
}

const getFileName = (extension) => `crossword-${isSolution() ? "solution" : "puzzle"}.${extension}`;
const getDrawingOptions = () => ({ isSolution: isSolution(), hasDefinitions: hasDefinitions() });

byId("image-btn").addEventListener("click", () => {
  const name = getFileName("png");
  drawImage(crossword, getDrawingOptions()).toBlob((blob) => {
    if (blob) saveFile(blob, name);
    else showMessage("The image is too large for this browser. Try to save a PDF instead.");
  }, "image/png");
});

byId("pdf-btn").addEventListener("click", () => {
  saveFile(drawPdf(crossword, getDrawingOptions()), getFileName("pdf"));
});

byId("export-btn").addEventListener("click", () => {
  const csv = crossword.rows.map((row) => [...row].map((letter) => letter.trim()).join(",")).join("\n");
  saveFile(new Blob([csv], { type: "text/csv" }), "crossword.csv");
});

byId("clear-btn").addEventListener("click", () => {
  stopSearch();
  wordsInput.value = "";
  crossword = null;
  renderCrossword();
  if (!generateBtn.disabled) statusEl.textContent = "";
});
