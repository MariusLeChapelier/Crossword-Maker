const generateBtn = document.getElementById("generate-btn");
const exportBtn = document.getElementById("export-btn");
const clearBtn = document.getElementById("clear-btn");
const wordsInput = document.getElementById("words");
const statusEl = document.getElementById("status");
const gridContainer = document.getElementById("grid-container");

let lastGrid = null; // keep the most recent grid around for CSV export

generateBtn.addEventListener("click", async () => {
  const words = wordsInput.value
    .split(",")
    .map((w) => w.trim())
    .filter(Boolean);

  if (words.length === 0) {
    statusEl.textContent = "Enter at least one word.";
    return;
  }

  statusEl.textContent = "Generating…";
  generateBtn.disabled = true;

  try {
    const response = await fetch("/generate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ words, size: 15 }),
    });

    if (!response.ok) {
      throw new Error(`Server returned ${response.status}`);
    }

    const result = await response.json();
    lastGrid = result.grid;
    renderGrid(result.grid, result.words);
    statusEl.textContent = `Placed ${result.words.length} of ${words.length} word(s).`;
    exportBtn.disabled = false;
  } catch (err) {
    statusEl.textContent = `Error: ${err.message}`;
  } finally {
    generateBtn.disabled = false;
  }
});

exportBtn.addEventListener("click", () => {
  if (!lastGrid) return;
  const csv = lastGrid.map((row) => row.map((c) => c || "").join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = "crossword.csv";
  a.click();
  URL.revokeObjectURL(url);
});

clearBtn.addEventListener("click", () => {
  wordsInput.value = "";
  gridContainer.innerHTML = "";
  statusEl.textContent = "";
  lastGrid = null;
  exportBtn.disabled = true;
});

// Given the word list from the API, compute which (row, col) cells belong
// to a horizontal word and which belong to a vertical word. A crossing
// cell belongs to both, and will get both markers.
function computeDirectionSets(words) {
  const horizontal = new Set();
  const vertical = new Set();

  for (const word of words) {
    for (let i = 0; i < word.length; i++) {
      const row = word.direction === "H" ? word.row : word.row + i;
      const col = word.direction === "H" ? word.col + i : word.col;
      const key = `${row},${col}`;
      if (word.direction === "H") {
        horizontal.add(key);
      } else {
        vertical.add(key);
      }
    }
  }

  return { horizontal, vertical };
}

function renderGrid(grid, words) {
  gridContainer.innerHTML = "";
  const table = document.createElement("div");
  table.className = "grid";
  table.style.gridTemplateColumns = `repeat(${grid[0].length}, 1fr)`;

  const { horizontal, vertical } = computeDirectionSets(words || []);

  grid.forEach((row, r) => {
    row.forEach((cell, c) => {
      const cellEl = document.createElement("div");
      cellEl.className = cell ? "cell filled" : "cell empty";
      cellEl.textContent = cell || "";

      const key = `${r},${c}`;
      if (horizontal.has(key)) cellEl.classList.add("horiz-word");
      if (vertical.has(key)) cellEl.classList.add("vert-word");

      table.appendChild(cellEl);
    });
  });

  gridContainer.appendChild(table);
}
