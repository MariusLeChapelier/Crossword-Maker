// Texts of the page in English and French. The example words and their definitions are always in French.
import { loadSetting, saveSetting } from "./settings.js";

const plural = (count, singular, pluralForm) => `${count} ${count === 1 ? singular : pluralForm}`;
const pluriel = (count, singulier, formePluriel) => `${count} ${count < 2 ? singulier : formePluriel}`;

const TEXTS = {
  en: {
    colon: ": ",
    on: "On",
    off: "Off",
    language: "Language",
    darkMode: "Dark mode",
    lightMode: "Light mode",

    generateTitle: "Generate the grid",
    customizeTitle: "Customize the grid",

    wordsLabel: "Your words: one per line, with a definition if you want",
    import: "Import TXT / CSV",
    importHelp:
      "One word per line, or a table with the words in the first column and the definitions in the second one",
    keepApart: "Keep words apart",
    keepApartHelp: "When on, words can't be side by side or end to end",
    time: "Time (s)",
    timeHelp: "A longer search gives better grids. You can stop it at any time",
    randomWords: "Random words",
    randomWordsHelp: "French words added to yours",
    generate: "Generate",
    generating: "Grid generation…",
    stop: "Stop generation early",
    clear: "Clear",

    whatToShow: "What to show",
    puzzle: "Puzzle",
    solution: "Solution",
    definitions: "Definitions",
    saveImage: "Save image",
    saveImageHelp: "Saves what is shown below",
    savePdf: "Save PDF",
    savePdfHelp: "Saves what is shown below, on A4 pages",
    exportCsv: "Export CSV",
    exportCsvHelp: "The letters of the solution",
    across: "Across",
    down: "Down",
    letters: ({ counts }) => (counts.length > 1 ? `(${counts.join(" + ")} letters)` : `(${plural(counts[0], "letter", "letters")})`),

    colorBoth: "Both",
    autoBoth: "Automatic “Both”",
    autoBothHelp: "When on, this color is halfway between Across and Down",
    colorFilled: "Letter cells",
    colorEmpty: "Empty cells",
    emptyCellsHelp: "What the empty cells show: a color, or a part of an image",
    plainColor: "Color",
    backgroundImage: "Image",
    changeImage: "Change image",
    resetColors: "Reset colors",

    loading: "Loading…",
    ready: "Ready.",
    summary: ({ nbWords, nbCrosses, width, height }) =>
      `${plural(nbWords, "word", "words")}, ${plural(nbCrosses, "crossing", "crossings")}, ${width}x${height} grid.`,
    stopped: "Stopped early.",
    imported: ({ nbWords, nbDefinitions }) =>
      `Imported ${plural(nbWords, "word", "words")}, ${nbDefinitions} with a definition.`,
    noWordsInFile: ({ name }) => `No words found in ${name}.`,
    fileError: ({ name, error }) => `Could not read ${name} (${error}).`,
    imageError: ({ name }) => `Could not open ${name} as an image.`,
    imageTooLarge: "The image is too large for this browser. Try to save a PDF instead.",
    loadingError: ({ error }) => `Could not load the random words (${error}). Try to reload the page.`,
    workerError: "Could not run the generator. Try to reload the page, or a more recent browser.",
    searchError: ({ error }) => `Error: ${error}`,
    noWords: "Write at least one word, or add random words.",
    credits: `The random words come from <a href="http://www.lexique.org">Lexique 3.83</a>
      by Boris New, Christophe Pallier and contributors, licensed under
      <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.
      Changes: selection of 5,000 words, with added definitions.
      <a href="definitions.txt">This list</a> is shared under the same licence.<br />
      <a href="https://www.flaticon.com/free-icons/crossword">Page icon</a> from Flaticon.`,
  },

  fr: {
    colon: " : ",
    on: "Oui",
    off: "Non",
    language: "Langue",
    darkMode: "Mode sombre",
    lightMode: "Mode clair",

    generateTitle: "Générer la grille",
    customizeTitle: "Personnaliser la grille",

    wordsLabel: "Vos mots : un par ligne, avec une définition si vous voulez",
    import: "Importer TXT / CSV",
    importHelp:
      "Un mot par ligne, ou un tableau avec les mots dans la première colonne et les définitions dans la deuxième",
    keepApart: "Mots séparés",
    keepApartHelp: "Si oui, les mots ne peuvent pas être côte à côte ou bout à bout",
    time: "Temps (s)",
    timeHelp: "Une recherche plus longue donne de meilleures grilles. Vous pouvez l'arrêter à tout moment",
    randomWords: "Mots aléatoires",
    randomWordsHelp: "Mots français ajoutés aux vôtres",
    generate: "Générer",
    generating: "Génération de la grille…",
    stop: "Arrêter la génération",
    clear: "Effacer",

    whatToShow: "Affichage",
    puzzle: "Grille vide",
    solution: "Solution",
    definitions: "Définitions",
    saveImage: "Enregistrer l'image",
    saveImageHelp: "Enregistre ce qui est affiché en dessous",
    savePdf: "Enregistrer le PDF",
    savePdfHelp: "Enregistre ce qui est affiché en dessous, sur des pages A4",
    exportCsv: "Exporter en CSV",
    exportCsvHelp: "Les lettres de la solution",
    across: "Horizontalement",
    down: "Verticalement",
    letters: ({ counts }) => (counts.length > 1 ? `(${counts.join(" + ")} lettres)` : `(${pluriel(counts[0], "lettre", "lettres")})`),

    colorBoth: "Les deux",
    autoBoth: "« Les deux » automatique",
    autoBothHelp: "Si oui, cette couleur est à mi-chemin entre Horizontal et Vertical",
    colorFilled: "Cases à lettres",
    colorEmpty: "Cases vides",
    emptyCellsHelp: "Ce que montrent les cases vides : une couleur, ou une partie d'une image",
    plainColor: "Couleur",
    backgroundImage: "Image",
    changeImage: "Changer l'image",
    resetColors: "Couleurs d'origine",

    loading: "Chargement…",
    ready: "Prêt.",
    summary: ({ nbWords, nbCrosses, width, height }) =>
      `${pluriel(nbWords, "mot", "mots")}, ${pluriel(nbCrosses, "croisement", "croisements")}, grille de ${width}x${height}.`,
    stopped: "Génération arrêtée.",
    imported: ({ nbWords, nbDefinitions }) =>
      `${pluriel(nbWords, "mot importé", "mots importés")}, dont ${nbDefinitions} avec une définition.`,
    noWordsInFile: ({ name }) => `Aucun mot trouvé dans ${name}.`,
    fileError: ({ name, error }) => `Impossible de lire ${name} (${error}).`,
    imageError: ({ name }) => `Impossible d'ouvrir ${name} comme image.`,
    imageTooLarge: "L'image est trop grande pour ce navigateur. Essayez plutôt d'enregistrer un PDF.",
    loadingError: ({ error }) => `Impossible de charger les mots aléatoires (${error}). Essayez de recharger la page.`,
    workerError: "Impossible de lancer le générateur. Essayez de recharger la page, ou un navigateur plus récent.",
    searchError: ({ error }) => `Erreur : ${error}`,
    noWords: "Écrivez au moins un mot, ou ajoutez des mots aléatoires.",
    credits: `Les mots aléatoires viennent de <a href="http://www.lexique.org">Lexique 3.83</a>,
      de Boris New, Christophe Pallier et leurs contributeurs, sous licence
      <a href="https://creativecommons.org/licenses/by-sa/4.0/">CC BY-SA 4.0</a>.
      Modifications : sélection de 5 000 mots, avec des définitions ajoutées.
      <a href="definitions.txt">Cette liste</a> est partagée sous la même licence.<br />
      <a href="https://www.flaticon.com/free-icons/crossword">Icône de la page</a> : Flaticon.`,
  },
};

let language = loadSetting("language");
if (!TEXTS[language]) language = navigator.language?.toLowerCase().startsWith("fr") ? "fr" : "en";

export const getLanguage = () => language;

export function setLanguage(newLanguage) {
  language = newLanguage;
  saveSetting("language", language);
}

/** Text in the current language. */
export function t(key, values) {
  const text = TEXTS[language][key];
  if (text === undefined) throw new Error(`Missing text: ${key}`);
  return typeof text === "function" ? text(values) : text;
}

/** Translate the elements with a data-i18n attribute (text), or data-i18n-title / data-i18n-label (attributes). */
export function translatePage() {
  document.documentElement.lang = language;
  for (const element of document.querySelectorAll("[data-i18n]")) element.textContent = t(element.dataset.i18n);
  for (const element of document.querySelectorAll("[data-i18n-title]")) element.title = t(element.dataset.i18nTitle);
  for (const element of document.querySelectorAll("[data-i18n-label]")) {
    element.setAttribute("aria-label", t(element.dataset.i18nLabel));
  }
}
