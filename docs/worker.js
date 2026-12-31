// Runs the algorithm in the background, so that the page doesn't freeze.
const load = (name) => import(`./${name}.js${location.search}`); // same version as this file
load("crossword"); // to be ready for the first search

onmessage = async (event) => {
  try {
    // file: name of the algorithm, optionsName: name of its options if they are not the default ones
    const { file, optionsName, islandsFile, ...options } = event.data;
    const startTime = performance.now();
    const algorithm = await load(file);
    const { generate, readIslands } = algorithm;
    if (optionsName) options.options = algorithm[optionsName];
    if (islandsFile) {
      options.islands = readIslands(await islandsFile.text(), options.words, options.dictionary);
      if (options.islands.size === 0) {
        postMessage({ type: "error", key: "noUsableIslands" });
        return;
      }
      // a large file takes a few seconds to read
      options.time_limit = Math.max(0, options.time_limit - (performance.now() - startTime) / 1000);
    }
    const result = generate(options, (betterGrid) => postMessage({ type: "progress", result: betterGrid }));
    postMessage({ type: "result", result });
  } catch (err) {
    postMessage({ type: "error", message: err.message });
  }
};
