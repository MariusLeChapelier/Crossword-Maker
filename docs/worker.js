// Runs the algorithm in the background, so that the page doesn't freeze.
const algorithm = import(`./crossword.js${location.search}`); // same version as this file

onmessage = async (event) => {
  try {
    const { generate } = await algorithm;
    const result = generate(event.data, (betterGrid) => postMessage({ type: "progress", result: betterGrid }));
    postMessage({ type: "result", result });
  } catch (err) {
    postMessage({ type: "error", message: err.message });
  }
};
