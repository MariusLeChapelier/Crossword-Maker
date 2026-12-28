// Runs the Python algorithm in the background, so that the page doesn't freeze.
import { loadPyodide } from "https://cdn.jsdelivr.net/pyodide/v314.0.8/full/pyodide.mjs";

async function loadPython() {
  const [pyodide, response] = await Promise.all([loadPyodide(), fetch("crossword.py")]);
  if (!response.ok) throw new Error(`crossword.py: ${response.status}`);
  pyodide.runPython(await response.text());
  return pyodide.globals.get("generate_json");
}

const generateJson = loadPython();
generateJson.then(
  () => postMessage({ type: "ready" }),
  (err) => postMessage({ type: "load-error", message: err.message })
);

onmessage = async (event) => {
  try {
    const result = (await generateJson)(JSON.stringify(event.data));
    postMessage({ type: "result", result: JSON.parse(result) });
  } catch (err) {
    postMessage({ type: "error", message: err.message });
  }
};
