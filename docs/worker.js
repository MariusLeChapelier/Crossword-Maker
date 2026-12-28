// Runs the algorithm in the background, so that the page doesn't freeze.
import { generate } from "./crossword.js";

onmessage = (event) => {
  try {
    const result = generate(event.data, (betterGrid) => postMessage({ type: "progress", result: betterGrid }));
    postMessage({ type: "result", result });
  } catch (err) {
    postMessage({ type: "error", message: err.message });
  }
};
