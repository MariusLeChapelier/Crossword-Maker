import { getAppearance, initImage, updateAppearanceTexts } from "./appearance.js";
import { describeWord, drawImage, drawPdf, getWordCells, numberWords } from "./drawing.js";
import { getLanguage, setLanguage, t, translatePage } from "./i18n.js";
import { parseWords, readWordsFile } from "./words.js";

const MAX_WORDS = 100;
const VERSION = new URL(import.meta.url).search; // "?v=2" for example, see index.html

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
let search = null; // { startTime, maxTime, timer, definitions } of the current search
let getStatus = () => t("loading"); // text of the status, in the current language
let randomWords = []; // [{ word, definition }]

// ---------- Loading ----------
let worker = null;
startWorker();
fetch(`definitions.txt${VERSION}`)
  .then((response) => {
    if (!response.ok) throw new Error(`definitions.txt: ${response.status}`);
    return response.text();
  })
  .then((text) => {
    randomWords = parseWords(text);
    setStatus(() => t("ready"));
    generateBtn.disabled = false;
  })
  .catch((err) => {
    setStatus(() => t("loadingError", { error: err.message }));
  });

// The search runs in the background, so that the page doesn't freeze.
function startWorker() {
  const newWorker = new Worker(`worker.js${VERSION}`, { type: "module" });
  newWorker.onmessage = ({ data }) => {
    if (newWorker !== worker || !search) return; // message of a stopped search
    if (data.type === "error") {
      endSearch(() => t("searchError", { error: data.message }));
      return;
    }
    showResult(data.result);
    if (data.type === "result") endSearch(getSummary);
  };
  newWorker.onerror = () => {
    if (newWorker === worker) endSearch(() => t("workerError"));
  };
  worker = newWorker;
}

// ---------- Search ----------
function startSearch(words, allowTouching, maxTime) {
  search = {
    startTime: performance.now(),
    maxTime,
    timer: setInterval(showProgress, 200),
    definitions: new Map(words.map(({ word, definition }) => [word, definition])),
  };
  generateBtn.disabled = true;
  stopBtn.disabled = false;
  showProgress();
  worker.postMessage({ words: words.map(({ word }) => word), allow_touching: allowTouching, time_limit: maxTime });
}

function showProgress() {
  const { startTime, maxTime, hasResult } = search;
  const seconds = Math.min(maxTime, Math.floor((performance.now() - startTime) / 1000));
  setStatus(() => [t("searching", { seconds, maxTime }), hasResult ? getSummary() : ""].join(" ").trim());
}

function getSummary() {
  const { rows, words, nbCrosses } = crossword;
  return t("summary", { nbWords: words.length, nbCrosses, width: rows[0].length, height: rows.length });
}

/** getText is called again when the language changes. */
function setStatus(getText) {
  getStatus = getText;
  statusEl.textContent = getText();
}

function showResult({ rows, words, nb_crosses }) {
  crossword = {
    rows,
    words: words.map((word) => ({ ...word, definition: search.definitions.get(word.word) })),
    nbCrosses: nb_crosses,
  };
  search.hasResult = true;
  renderCrossword();
  showProgress();
}

function endSearch(getText) {
  if (search) clearInterval(search.timer);
  search = null;
  generateBtn.disabled = false;
  stopBtn.disabled = true;
  setStatus(getText);
}

// The worker can't receive messages during a search, so it is replaced by a new one.
function stopSearch() {
  if (!search) return;
  worker.terminate();
  startWorker();
  const { hasResult } = search;
  endSearch(() => [t("stopped"), hasResult ? getSummary() : ""].join(" ").trim());
}

stopBtn.addEventListener("click", stopSearch);

// ---------- Options ----------
const toggles = []; // [button, key of its label]

function makeToggle(button, labelKey, onChange) {
  toggles.push([button, labelKey]);
  button.addEventListener("click", () => {
    const isOn = !isToggleOn(button);
    button.setAttribute("aria-pressed", String(isOn));
    updateToggles();
    if (onChange) onChange(isOn);
  });
}
const isToggleOn = (button) => button.getAttribute("aria-pressed") === "true";

function updateToggles() {
  for (const [button, labelKey] of toggles) {
    button.textContent = `${t(labelKey)}${t("colon")}${t(isToggleOn(button) ? "on" : "off")}`;
  }
}

makeToggle(separateBtn, "keepApart");
makeToggle(randomBtn, "randomWords", (isOn) => {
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
    showMessage(() => t("fileError", { name: file.name, error: err.message }));
    return;
  }
  const words = parseWords(text);
  if (words.length === 0) {
    showMessage(() => t("noWordsInFile", { name: file.name }));
    return;
  }
  wordsInput.value = [wordsInput.value.trim(), text].filter(Boolean).join("\n");
  const nbDefinitions = words.filter(({ definition }) => definition).length;
  showMessage(() => t("imported", { nbWords: words.length, nbDefinitions }));
});

// The status shows the progress during a search
function showMessage(getText) {
  if (!search) setStatus(getText);
}

initImage((name) => showMessage(() => t("imageError", { name })));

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
      setStatus(() => t("badTotal", { max: MAX_WORDS }));
      return;
    }
    if (words.length > MAX_WORDS) {
      setStatus(() => t("tooManyWords", { count: words.length }));
      return;
    }
    if (totalWords < words.length) {
      setStatus(() => t("totalTooSmall", { count: words.length }));
      return;
    }
  } else if (words.length === 0) {
    setStatus(() => t("noWords"));
    return;
  }

  const maxTime = Number(maxTimeInput.value);
  if (!(maxTime >= 1 && maxTime <= 300)) {
    setStatus(() => t("badTime"));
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
makeToggle(definitionsBtn, "definitions", renderCrossword);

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
      if (numbers.has(key)) {
        const { number, direction } = numbers.get(key);
        cell.appendChild(createElement("span", `cell-number number-${direction}`, String(number)));
      }
      if (letter !== " " && isSolution()) cell.appendChild(createElement("span", "cell-letter", letter));
      grid.appendChild(cell);
    });
  });
  return grid;
}

function createDefinitions(words) {
  const { across, down } = numberWords(words);
  return [["across", across], ["down", down]]
    .filter(([, sectionWords]) => sectionWords.length > 0)
    .map(([direction, sectionWords]) => {
      const section = createElement("section");
      const list = createElement("ol");
      for (const word of sectionWords) {
        const item = createElement("li");
        item.appendChild(createElement("b", `number-${word.direction}`, `${word.number}.`));
        item.appendChild(createElement("span", "", describeWord(word, isSolution())));
        list.appendChild(item);
      }
      section.appendChild(createElement("h2", `number-${direction}`, t(direction)));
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
const getDrawingOptions = () => ({ isSolution: isSolution(), hasDefinitions: hasDefinitions(), appearance: getAppearance() });

byId("image-btn").addEventListener("click", () => {
  const name = getFileName("png");
  drawImage(crossword, getDrawingOptions()).toBlob((blob) => {
    if (blob) saveFile(blob, name);
    else showMessage(() => t("imageTooLarge"));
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
  if (!generateBtn.disabled) setStatus(() => "");
});

// ---------- Language ----------
const languageBtns = { en: byId("en-btn"), fr: byId("fr-btn") };

function updateTexts() {
  translatePage();
  byId("credits").innerHTML = t("credits");
  for (const [language, button] of Object.entries(languageBtns)) {
    button.setAttribute("aria-pressed", String(language === getLanguage()));
  }
  updateToggles();
  updateAppearanceTexts();
  setStatus(getStatus);
  renderCrossword(); // its titles
}

for (const [language, button] of Object.entries(languageBtns)) {
  button.addEventListener("click", () => {
    setLanguage(language);
    updateTexts();
  });
}

updateTexts();
