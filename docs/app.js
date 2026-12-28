const MAX_WORDS = 100;

const byId = (id) => document.getElementById(id);
const generateBtn = byId("generate-btn");
const stopBtn = byId("stop-btn");
const exportBtn = byId("export-btn");
const separateBtn = byId("separate-btn");
const randomBtn = byId("random-btn");
const wordsInput = byId("words");
const maxTimeInput = byId("max-time");
const totalWordsInput = byId("total-words");
const statusEl = byId("status");
const gridContainer = byId("grid-container");

let lastRows = null; // most recent grid, for the CSV export
let search = null; // { startTime, maxTime, timer, summary } of the current search
let randomWords = [];

// ---------- Loading ----------
let worker = null;
startWorker();
fetch("words.txt")
  .then((response) => {
    if (!response.ok) throw new Error(`words.txt: ${response.status}`);
    return response.text();
  })
  .then((text) => {
    randomWords = text.split("\n").map((w) => w.trim()).filter(Boolean);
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
  search = { startTime: performance.now(), maxTime, timer: setInterval(showProgress, 200), summary: "" };
  generateBtn.disabled = true;
  stopBtn.disabled = false;
  showProgress();
  worker.postMessage({ words, allow_touching: allowTouching, time_limit: maxTime });
}

function showProgress() {
  const seconds = Math.min(search.maxTime, Math.floor((performance.now() - search.startTime) / 1000));
  statusEl.textContent = `Searching… ${seconds} / ${search.maxTime} s. ${search.summary}`;
}

function showResult({ rows, words, nb_crosses }) {
  lastRows = rows;
  renderGrid(rows, words);
  exportBtn.disabled = false;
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
// "Éclair" -> "ECLAIR" : only capital letters without accents, so that identical letters can cross
function normalizeWord(word) {
  return word
    .replace(/œ/gi, "oe")
    .replace(/æ/gi, "ae")
    .normalize("NFD")
    .toUpperCase()
    .replace(/[^A-Z]/g, "");
}

function pickRandomWords(nbWords, excludedWords) {
  const candidates = randomWords.filter((word) => !excludedWords.includes(word));
  for (let i = candidates.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [candidates[i], candidates[j]] = [candidates[j], candidates[i]];
  }
  return candidates.slice(0, nbWords);
}

generateBtn.addEventListener("click", () => {
  const words = wordsInput.value.split(",").map(normalizeWord).filter(Boolean);
  let totalWords = words.length;
  if (isToggleOn(randomBtn)) {
    totalWords = Number(totalWordsInput.value);
    if (!Number.isInteger(totalWords) || totalWords < 1 || totalWords > MAX_WORDS) {
      statusEl.textContent = `Enter a total number of words between 1 and ${MAX_WORDS}.`;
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
exportBtn.addEventListener("click", () => {
  if (!lastRows) return;
  const csv = lastRows.map((row) => [...row].map((letter) => letter.trim()).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = "crossword.csv";
  a.click();
  URL.revokeObjectURL(url);
});

byId("clear-btn").addEventListener("click", () => {
  stopSearch();
  wordsInput.value = "";
  gridContainer.innerHTML = "";
  if (!generateBtn.disabled) statusEl.textContent = "";
  lastRows = null;
  exportBtn.disabled = true;
});

function renderGrid(rows, words) {
  // cells of the horizontal (0) and vertical (1) words, to draw their red and blue marks
  const wordCells = [new Set(), new Set()];
  for (const { word, col, row, orientation } of words) {
    for (let i = 0; i < word.length; i++) {
      wordCells[orientation].add(orientation === 0 ? `${row},${col + i}` : `${row + i},${col}`);
    }
  }

  gridContainer.innerHTML = "";
  const table = document.createElement("div");
  table.className = "grid";
  table.style.gridTemplateColumns = `repeat(${rows[0].length}, 1fr)`;
  rows.forEach((row, r) => {
    [...row].forEach((letter, c) => {
      const cellEl = document.createElement("div");
      cellEl.className = letter === " " ? "cell empty" : "cell filled";
      cellEl.textContent = letter.trim();
      if (wordCells[0].has(`${r},${c}`)) cellEl.classList.add("horiz-word");
      if (wordCells[1].has(`${r},${c}`)) cellEl.classList.add("vert-word");
      table.appendChild(cellEl);
    });
  });
  gridContainer.appendChild(table);
}
