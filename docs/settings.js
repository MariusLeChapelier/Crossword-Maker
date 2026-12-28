// Settings remembered by the browser. Without access to the storage (private mode...), they are just not remembered.
const PREFIX = "crossword-";

export function loadSetting(name) {
  try {
    return localStorage.getItem(PREFIX + name);
  } catch {
    return null;
  }
}

export function saveSetting(name, value) {
  try {
    localStorage.setItem(PREFIX + name, value);
  } catch {
    // not remembered
  }
}
