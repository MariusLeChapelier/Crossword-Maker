import { getAppearance, initImage, updateAppearanceTexts } from "./appearance.js";
import { describeWord, drawImage, drawPdf, getBarCells, getWordCells, numberWords } from "./drawing.js";
import { getLanguage, setLanguage, t, translatePage } from "./i18n.js";
import { parseWords, readWordsFile } from "./words.js";

const VERSION = new URL(import.meta.url).search; // "?v=20" for example, see index.html
const OPENING_TIME = 450; // milliseconds, a bit more than the animation of the sections in style.css
const NB_WORDS_PER_COLUMN = 10; // for the columns of the definitions, on a large screen

const byId = (id) => document.getElementById(id);
const generateBtn = byId("generate-btn");
const importFile = byId("import-file");
const separateBtn = byId("separate-btn");
const methodSelect = byId("method");
// file of the algorithm, list of the grey words that it can form, and if it needs the file of the islands
const METHODS = {
  15: { file: "crossword" },
  "15b": { file: "crossword", greyWords: "links" },
  17: { file: "islands", greyWords: "links" },
  18: { file: "island-sets", greyWords: "links", hasIslandsFile: true },
  19: { file: "open-islands", greyWords: "grey-words", hasIslandsFile: true },
  20: { file: "dense", greyWords: "grey-words" },
  21: { file: "dense-islands", greyWords: "grey-words" },
  22: { file: "dense-islands", greyWords: "grey-words", optionsName: "MIXED_OPTIONS" },
};
const islandsInput = byId("islands-file");
const puzzleBtn = byId("puzzle-btn");
const solutionBtn = byId("solution-btn");
const definitionsBtn = byId("definitions-btn");
const saveBtns = [byId("image-btn"), byId("pdf-btn"), byId("export-btn")];
const wordsInput = byId("words");
const maxTimeInput = byId("max-time");
const randomWordsInput = byId("random-words");
const statusEl = byId("status");
const resultEl = byId("result");
const progressEl = byId("progress");
const progressBar = byId("progress-bar");
const gridContainer = byId("grid-container");
const definitionsEl = byId("definitions");

let crossword = null; // { rows, words: [{ word, label, definition, col, row, orientation }], links, nbCrosses }
let search = null; // { startTime, maxTime, timer, inputs, hasResult } of the current search
let getStatus = () => t("loading"); // text of the status, in the current language
let randomWords = []; // [{ word, label, definition }]
let islandsFile = null; // file of experiments/compute_islands.mjs, chosen by the user
let greyWords = {}; // name of the file -> words that the words of the grid can form when they touch

// ---------- Loading ----------
let worker = null;
startWorker();
Promise.all(["definitions.txt", "links.txt", "grey-words.txt"].map(loadText))
  .then(([definitions, ...lists]) => {
    randomWords = parseWords(definitions);
    const [links, commonWords] = lists.map((text) => text.trim().split(/\s+/));
    greyWords = { links, "grey-words": commonWords };
    setStatus(() => t("ready"));
    generateBtn.disabled = false;
  })
  .catch((err) => {
    setStatus(() => t("loadingError", { error: err.message }));
  });

async function loadText(name) {
  const response = await fetch(`${name}${VERSION}`);
  if (!response.ok) throw new Error(`${name}: ${response.status}`);
  return response.text();
}

// The search runs in the background, so that the page doesn't freeze.
function startWorker() {
  const newWorker = new Worker(`worker.js${VERSION}`, { type: "module" });
  newWorker.onmessage = ({ data }) => {
    if (newWorker !== worker || !search) return; // message of a stopped search
    if (data.type === "error") {
      endSearch(() => (data.key ? t(data.key) : t("searchError", { error: data.message })));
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

// ---------- Sections ----------
const sections = ["generate", "customize"].map((name) => ({
  name,
  section: byId(`${name}-section`),
  title: byId(`${name}-title`),
  body: byId(`${name}-body`),
}));

/** Open a section, and close the other one. */
function openSection(openedName) {
  for (const { name, section, title, body } of sections) {
    const isOpen = name === openedName;
    section.classList.toggle("is-open", isOpen);
    title.setAttribute("aria-expanded", String(isOpen));
    body.toggleAttribute("inert", !isOpen); // the hidden buttons can't be reached with the keyboard
  }
}

for (const { name, title } of sections) title.addEventListener("click", () => openSection(name));
openSection("generate");

// ---------- Search ----------
function startSearch(words, allowTouching, method, maxTime) {
  const { file, greyWords: listName, hasIslandsFile = false, optionsName } = METHODS[method];
  search = {
    startTime: performance.now(),
    maxTime,
    timer: setInterval(showProgress, 50),
    inputs: new Map(words.map((input) => [input.word, input])), // labels and definitions of the words
    hasResult: false,
  };
  setStatus(() => "");
  updateResult();
  showProgress();
  resultEl.scrollIntoView({ behavior: "smooth", block: "start" });
  worker.postMessage({
    words: words.map(({ word }) => word),
    allow_touching: allowTouching,
    dictionary: listName ? greyWords[listName] : [],
    file,
    optionsName,
    islandsFile: hasIslandsFile ? islandsFile : null,
    time_limit: maxTime,
  });
}

function showProgress() {
  const { startTime, maxTime } = search;
  const seconds = Math.min(maxTime, (performance.now() - startTime) / 1000);
  byId("progress-time").textContent = `${Math.floor(seconds)} / ${maxTime} s`;
  byId("progress-fill").style.width = `${maxTime > 0 ? (seconds / maxTime) * 100 : 100}%`;
  progressBar.setAttribute("aria-valuemax", String(maxTime));
  progressBar.setAttribute("aria-valuenow", String(Math.floor(seconds)));
}

function getSummary() {
  const { rows, words, links, nbCrosses } = crossword;
  const size = { width: rows[0].length, height: rows.length };
  return t("summary", { nbWords: words.length, nbLinks: links.length, nbCrosses, ...size });
}

/** getText is called again when the language changes. */
function setStatus(getText) {
  getStatus = getText;
  statusEl.textContent = getText();
}

function showResult({ rows, words, links, nb_crosses }) {
  crossword = {
    rows,
    words: words.map((word) => ({ ...word, ...search.inputs.get(word.word) })),
    links: links.map((link) => ({ ...link, label: link.word, definition: "", isLink: true })),
    nbCrosses: nb_crosses,
  };
  search.hasResult = true;
  renderGrid();
  setStatus(getSummary);
}

function endSearch(getText) {
  const hasResult = search?.hasResult;
  if (search) clearInterval(search.timer);
  search = null;
  setStatus(getText);
  updateResult();
  if (!hasResult) return;
  openSection("customize");
  // once the sections have their final height
  setTimeout(() => {
    if (!search) byId("customize-section").scrollIntoView({ behavior: "smooth", block: "start" });
  }, OPENING_TIME);
}

// The worker can't receive messages during a search, so it is replaced by a new one.
function stopSearch() {
  if (!search) return;
  worker.terminate();
  startWorker();
  const { hasResult } = search;
  endSearch(() => [t("stopped"), hasResult ? getSummary() : ""].join(" ").trim());
}

byId("stop-btn").addEventListener("click", stopSearch);

// ---------- Options ----------
const isToggleOn = (button) => button.getAttribute("aria-checked") === "true";

function initToggle(button, onChange) {
  button.addEventListener("click", () => {
    button.setAttribute("aria-checked", String(!isToggleOn(button)));
    if (onChange) onChange();
  });
}
initToggle(separateBtn, showMethod);

// The other methods make words that touch: they need the rule of the words kept apart
const getMethod = () => (isToggleOn(separateBtn) ? methodSelect.value : "15");

function showMethod() {
  methodSelect.disabled = !isToggleOn(separateBtn);
  byId("method-help").textContent = t(methodSelect.disabled ? "methodNeedsApart" : `method${methodSelect.value}Help`);
  showIslandsSetting();
}
methodSelect.addEventListener("change", showMethod);

function showIslandsSetting() {
  byId("islands-setting").hidden = !METHODS[getMethod()].hasIslandsFile;
}

byId("islands-btn").addEventListener("click", () => islandsInput.click());

islandsInput.addEventListener("change", async () => {
  const [file] = islandsInput.files;
  islandsInput.value = ""; // so that the same file can be loaded again
  if (!file) return;
  const { name } = file;
  try {
    if (!(await file.slice(0, 100).text()).startsWith("score,nb_words,")) {
      showMessage(() => t("notIslands", { name }));
      return;
    }
  } catch (err) {
    showMessage(() => t("fileError", { name, error: err.message }));
    return;
  }
  islandsFile = file;
  byId("islands-name").textContent = name;
  randomWordsInput.value = "0";
  randomWordsInput.dispatchEvent(new Event("input"));
  showMessage(() => t("islandsLoaded", { name }));
});

for (const input of [randomWordsInput, maxTimeInput]) {
  const showValue = () => (byId(`${input.id}-value`).textContent = input.value);
  input.addEventListener("input", showValue);
  showValue();
}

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

// The status shows the grid found so far during a search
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
  const userWords = parseWords(wordsInput.value);
  const words = userWords.concat(pickRandomWords(Number(randomWordsInput.value), userWords));
  if (words.length === 0) {
    setStatus(() => t("noWords"));
    return;
  }
  if (METHODS[getMethod()].hasIslandsFile && !islandsFile) {
    setStatus(() => t("noIslandsFile"));
    return;
  }
  startSearch(words, !isToggleOn(separateBtn), getMethod(), Number(maxTimeInput.value));
});

byId("clear-btn").addEventListener("click", () => {
  stopSearch();
  wordsInput.value = "";
  crossword = null;
  updateResult();
  openSection("generate");
  if (!generateBtn.disabled) setStatus(() => "");
});

// ---------- Result ----------
const isSolution = () => solutionBtn.getAttribute("aria-pressed") === "true";
const hasDefinitions = () => isToggleOn(definitionsBtn);

function setSolution(isShown) {
  solutionBtn.setAttribute("aria-pressed", String(isShown));
  puzzleBtn.setAttribute("aria-pressed", String(!isShown));
  updateResult();
}
puzzleBtn.addEventListener("click", () => setSolution(false));
solutionBtn.addEventListener("click", () => setSolution(true));
initToggle(definitionsBtn, renderDefinitions);

/** During a search, the grid is blurry behind the progress bar, and the definitions are hidden. */
function updateResult() {
  const isSearching = Boolean(search);
  resultEl.hidden = !crossword && !isSearching;
  resultEl.classList.toggle("is-generating", isSearching);
  progressEl.hidden = !isSearching;
  if (randomWords.length > 0) generateBtn.disabled = isSearching;
  for (const button of saveBtns) button.disabled = !crossword || isSearching;
  renderGrid();
  renderDefinitions();
}

function renderGrid() {
  const grid = gridContainer.firstChild;
  if (!crossword) {
    gridContainer.replaceChildren();
    return;
  }
  // the grid element is kept, so that its blur can disappear smoothly
  const gridEl = grid ?? gridContainer.appendChild(createElement("div", "grid"));
  gridEl.style.gridTemplateColumns = `repeat(${crossword.rows[0].length}, 1fr)`;
  gridEl.replaceChildren(...createCells(crossword));
}

function renderDefinitions() {
  definitionsEl.replaceChildren();
  if (crossword && !search && hasDefinitions()) definitionsEl.append(...createDefinitions(crossword));
}

function createElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (text) element.textContent = text;
  return element;
}

function createCells({ rows, words, links }) {
  const { numbers } = numberWords([...words, ...links]);
  const [acrossCells, downCells] = getWordCells(words);
  const [linkAcrossCells, linkDownCells] = getWordCells(links);
  const [acrossBars, downBars] = getBarCells(words);
  return rows.flatMap((row, r) =>
    [...row].map((letter, c) => {
      const key = `${r},${c}`;
      const cell = createElement("div", letter === " " ? "cell empty" : "cell filled");
      if (linkAcrossCells.has(key)) cell.classList.add("horiz-link");
      if (linkDownCells.has(key)) cell.classList.add("vert-link");
      if (acrossCells.has(key)) cell.classList.add("horiz-word");
      if (downCells.has(key)) cell.classList.add("vert-word");
      if (acrossBars.has(key)) cell.classList.add("bar-left");
      if (downBars.has(key)) cell.classList.add("bar-top");
      if (numbers.has(key)) {
        const { number, direction } = numbers.get(key);
        cell.appendChild(createElement("span", `cell-number number-${direction}`, String(number)));
      }
      if (letter !== " " && isSolution()) cell.appendChild(createElement("span", "cell-letter", letter));
      return cell;
    })
  );
}

function createDefinitions({ words, links }) {
  const { across, down, linksAcross, linksDown } = numberWords([...words, ...links]);
  const nbColumns = Math.ceil(Math.max(across.length, down.length) / NB_WORDS_PER_COLUMN);
  definitionsEl.classList.toggle("has-links", links.length > 0);
  definitionsEl.style.setProperty("--nb-columns", String(nbColumns));
  return [["across", across], ["down", down], ["linksAcross", linksAcross], ["linksDown", linksDown]]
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
      section.appendChild(createElement("h2", `number-${sectionWords[0].isLink ? "link" : direction}`, t(direction)));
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
const getDrawingOptions = () => ({
  isSolution: isSolution(),
  hasDefinitions: hasDefinitions(),
  appearance: getAppearance(),
});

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

// ---------- Language ----------
const languageBtn = byId("language-btn");
const languageMenu = byId("language-menu");
const languageBtns = { en: byId("en-btn"), fr: byId("fr-btn") };

function showLanguageMenu(isShown) {
  languageMenu.hidden = !isShown;
  languageBtn.setAttribute("aria-expanded", String(isShown));
}

languageBtn.addEventListener("click", () => showLanguageMenu(languageMenu.hidden));
document.addEventListener("click", ({ target }) => {
  if (!target.closest(".language-picker")) showLanguageMenu(false);
});
document.addEventListener("keydown", ({ key }) => {
  if (key !== "Escape" || languageMenu.hidden) return;
  showLanguageMenu(false);
  languageBtn.focus();
});

function updateTexts() {
  translatePage();
  byId("credits").innerHTML = t("credits");
  for (const [language, button] of Object.entries(languageBtns)) {
    button.setAttribute("aria-pressed", String(language === getLanguage()));
  }
  updateAppearanceTexts();
  showMethod();
  setStatus(getStatus);
  renderDefinitions();
}

for (const [language, button] of Object.entries(languageBtns)) {
  button.addEventListener("click", () => {
    setLanguage(language);
    updateTexts();
    showLanguageMenu(false);
  });
}

updateTexts();
