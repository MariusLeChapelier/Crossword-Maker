/*
 * Makes docs/grey-words.txt, the grey words of method 19: the fairly common words of Lexique, from 2 to 8 letters.
 *   node experiments/make_grey_words.mjs
 */
import fs from "node:fs";
import { normalizeWord } from "../docs/words.js";

const MIN_FREQUENCY = 1; // per million words, in films + books
// abbreviations, prefixes, sounds and foreign words, that are hard to define
const REFUSED = new Set(
  `AH BE BI BU BY CI CM DA DO EH FI GI GO GY HA HE HI HO IN JA MM MU OH OK OR QU RE SI TO YA YU
  AGA ALU ANA ARA BAH BEC BEN BEU BRU BYE CHI CHU CON DAB DEY DIA ETC EUE EUH FRA FUN GEO GUN HAN HEP HEU HIC HIP HIT
  HON HOP HOU HUM KIF LIA LUT MAC MAM MIN MIT MME NEO NEW NEY NIA OHE OLA OTE OUF OUH PAF PEU PFF PIF PIN PSY REG REX
  RIF SEL SIL SIR SOC SVP TAC TAF TEX THE TIC TIF TOC TOM VAL VIL YIN ZEF ZIG ZOB ZOU ZUT BRRR PFFT HUGH YEAH`
    .split(/\s+/)
);
for (const word of "BEC CON HIT KIF LUT MIN OR OTE PEU PIN PSY RE BU SEL SI THE TIC TOC VAL".split(" ")) REFUSED.delete(word);

const [header, ...rows] = fs.readFileSync(new URL("../data/Lexique383.tsv", import.meta.url), "utf8").split(/\r?\n/);
const columns = header.split("\t");
const [films, books, type] = ["freqfilms2", "freqlivres", "cgram"].map((name) => columns.indexOf(name));
const frequencies = new Map();
for (const row of rows) {
  const cells = row.split("\t");
  if (!/^\p{L}+$/u.test(cells[0]) || cells[type] === "ONO") continue;
  const word = normalizeWord(cells[0]);
  if (word.length < 2 || word.length > 8 || REFUSED.has(word)) continue;
  frequencies.set(word, (frequencies.get(word) ?? 0) + Number(cells[films]) + Number(cells[books]));
}
const words = [...frequencies].filter(([, frequency]) => frequency >= MIN_FREQUENCY).map(([word]) => word).sort();
fs.writeFileSync(new URL("../docs/grey-words.txt", import.meta.url), words.join("\n") + "\n");
console.log(`${words.length} grey words`);
