// Dark mode, colors of the grid, and image behind the grid.
import { getTextColor } from "./drawing.js";
import { t } from "./i18n.js";
import { loadSetting, saveSetting } from "./settings.js";

const DEFAULT_COLORS = { across: "#dc2626", down: "#2563eb", both: "#9333ea", filled: "#ffffff", empty: "#1a1a1a" };

const byId = (id) => document.getElementById(id);
const root = document.documentElement;
const themeBtn = byId("theme-btn");
const autoBothBtn = byId("auto-both-btn");
const colorBtn = byId("empty-color-btn");
const imageBtn = byId("empty-image-btn");
const changeImageBtn = byId("change-image-btn");
const imageFile = byId("background-file");
const colorInputs = Object.fromEntries(Object.keys(DEFAULT_COLORS).map((name) => [name, byId(`color-${name}`)]));

const colors = { ...DEFAULT_COLORS, ...loadColors() }; // chosen by the user
let isBothAuto = loadSetting("auto-both") === "true";
let image = null; // image chosen by the user
let imageUrl = "";
let isImageShown = false;

/** What the saved images and PDF files need. */
export const getAppearance = () => ({ colors: getColors(), image: isImageShown ? image : null });

// ---------- Dark mode ----------
// The first value is set in index.html, before the page is drawn.
const isDark = () => root.dataset.theme === "dark";

themeBtn.addEventListener("click", () => {
  root.dataset.theme = isDark() ? "light" : "dark";
  saveSetting("theme", root.dataset.theme);
  updateAppearanceTexts();
});

export function updateAppearanceTexts() {
  themeBtn.textContent = t(isDark() ? "lightMode" : "darkMode");
  autoBothBtn.textContent = `${t("autoBoth")}${t("colon")}${t(isBothAuto ? "on" : "off")}`;
}

// ---------- Colors ----------
function loadColors() {
  try {
    const saved = Object.entries(JSON.parse(loadSetting("colors")) ?? {});
    return Object.fromEntries(saved.filter(([name, color]) => name in DEFAULT_COLORS && /^#[0-9a-f]{6}$/i.test(color)));
  } catch {
    return {};
  }
}

/** Colors of the grid: "both" is either chosen by the user, or halfway between "across" and "down". */
function getColors() {
  return isBothAuto ? { ...colors, both: mixColors(colors.across, colors.down) } : { ...colors };
}

/** Color halfway between two others on the color wheel, so that it stays bright: red and blue give purple. */
function mixColors(color1, color2) {
  const [first, second] = [toHsl(color1), toHsl(color2)];
  // black, white and grey have no hue: use the one of the other color
  const hue1 = first.hue ?? second.hue ?? 0;
  const hue2 = second.hue ?? hue1;
  const difference = ((hue2 - hue1 + 540) % 360) - 180; // the shortest way around the wheel
  return toHex({
    hue: (hue1 + difference / 2 + 360) % 360,
    saturation: (first.saturation + second.saturation) / 2,
    lightness: (first.lightness + second.lightness) / 2,
  });
}

/** Hue in degrees (null for black, white and grey), saturation and lightness between 0 and 1. */
function toHsl(color) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const range = max - Math.min(r, g, b);
  const lightness = max - range / 2;
  if (range === 0) return { hue: null, saturation: 0, lightness };
  let hue = 0;
  if (max === r) hue = ((g - b) / range + 6) % 6;
  else if (max === g) hue = (b - r) / range + 2;
  else hue = (r - g) / range + 4;
  return { hue: hue * 60, saturation: range / (1 - Math.abs(2 * lightness - 1)), lightness };
}

function toHex({ hue, saturation, lightness }) {
  const amplitude = saturation * Math.min(lightness, 1 - lightness);
  const channels = [0, 8, 4].map((offset) => {
    const position = (offset + hue / 30) % 12;
    const value = lightness - amplitude * Math.max(-1, Math.min(position - 3, 9 - position, 1));
    return Math.round(value * 255).toString(16).padStart(2, "0");
  });
  return `#${channels.join("")}`;
}

function setBothAuto(isAuto) {
  isBothAuto = isAuto;
  autoBothBtn.setAttribute("aria-pressed", String(isAuto));
  colorInputs.both.disabled = isAuto;
  saveSetting("auto-both", String(isAuto));
  applyColors();
}

autoBothBtn.addEventListener("click", () => {
  setBothAuto(!isBothAuto);
  updateAppearanceTexts();
});

function applyColors() {
  for (const [name, color] of Object.entries(getColors())) {
    root.style.setProperty(`--${name}`, color);
    colorInputs[name].value = color;
  }
  root.style.setProperty("--letter", getTextColor(colors.filled));
}

for (const [name, input] of Object.entries(colorInputs)) {
  input.addEventListener("input", () => {
    colors[name] = input.value;
    applyColors();
    saveSetting("colors", JSON.stringify(colors));
  });
}

byId("reset-colors-btn").addEventListener("click", () => {
  Object.assign(colors, DEFAULT_COLORS);
  setBothAuto(false);
  updateAppearanceTexts();
  saveSetting("colors", JSON.stringify(colors));
});

setBothAuto(isBothAuto);

// ---------- Image ----------
function showImage(isShown) {
  isImageShown = isShown;
  colorBtn.setAttribute("aria-pressed", String(!isShown));
  imageBtn.setAttribute("aria-pressed", String(isShown));
  changeImageBtn.hidden = !isShown;
  root.classList.toggle("has-grid-image", isShown);
}

colorBtn.addEventListener("click", () => showImage(false));
imageBtn.addEventListener("click", () => (image ? showImage(true) : imageFile.click()));
changeImageBtn.addEventListener("click", () => imageFile.click());

/** The image stays in the browser: it is not sent anywhere. onError receives the name of a file that isn't an image. */
export function initImage(onError) {
  imageFile.addEventListener("change", async () => {
    const [file] = imageFile.files;
    imageFile.value = ""; // so that the same file can be chosen again
    if (!file) return;
    const url = URL.createObjectURL(file);
    try {
      const newImage = new Image();
      newImage.src = url;
      await newImage.decode();
      if (!newImage.naturalWidth) throw new Error("no size");
      image = newImage;
    } catch {
      URL.revokeObjectURL(url);
      onError(file.name);
      return;
    }
    if (imageUrl) URL.revokeObjectURL(imageUrl);
    imageUrl = url;
    root.style.setProperty("--grid-image", `url("${url}")`);
    showImage(true);
  });
}
