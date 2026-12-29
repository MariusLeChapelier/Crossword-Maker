# Crossword Maker

Give it a list of words, and it builds a crossword grid with as many crossings as possible, while keeping the grid
fairly small and square.

**Try it online:** https://mariuslechapelier.github.io/Crossword-Maker/

The online version runs entirely in your browser: it is a JavaScript version of the Python algorithm (method 15).

## How it works

There are far too many possible grids to try them all, so the algorithm (method 15) looks for a good one:

1. **Build 30 grids.** Each one starts from a single word and grows in any direction. At each step, all the remaining
   words are compared at all the places where they can cross a placed word, and the best one is added.
2. **Improve the best 3.** A few words are removed and placed again, and the change is kept if the grid is better, or
   only slightly worse. It stops when the score has not improved for a while, or at the time limit.

The online version starts again with new grids until the time limit, and keeps the best one.

The score of a grid is `crossings - 0.15 x longest side`. While placing words, a small bonus also favors the spots that
keep useful letters free, so that other words can cross them later.

## Words and definitions

Write one word per line, with a definition if you want. Capital letters and accents don't matter:

```
chat : animal qui miaule
soleil: il se lève à l'est
grille
```

A word can contain spaces, hyphens and apostrophes: `lait fraise` is placed as LAITFRAISE, with a black bar between the two
parts in the grid.

You can also import a TXT file with these lines, or a CSV file with the words in the first column and the definitions in
the second one, or paste two columns from Excel. [docs/definitions.txt](docs/definitions.txt) is an example with 5,000
French words, also used for the random words.

The grid can be saved as a PNG image or a PDF file, as a puzzle or with its solution, with or without the definitions.

You can change the colors of the grid, or put an image behind it, visible through the empty cells. The image stays in
your browser. The page is in English or French, with a light and a dark mode.

## Run it on your computer

```
pip install -r requirements.txt
uvicorn main:app --app-dir app --reload
```

Then open http://127.0.0.1:8000. This version has all the methods (8 and 10 to 16) to compare them, and picks its
random words from the whole Lexique database.

To test the online version locally:

```
python -m http.server 8010 --directory docs
```

Then open http://127.0.0.1:8010.

When you change a file of `docs/`, also change the version (`?v=2` for example) everywhere in `docs/index.html`, so that browsers
don't keep the old files.

## Folders

| Folder | Content |
|---|---|
| `docs/` | The online version, published with GitHub Pages (method 15 only) |
| `app/` | The local web app: FastAPI server, algorithms and page |
| `experiments/` | The script with all the methods that were tried, and ideas |
| `data/` | The Lexique database and its documentation |

## Licences

- The code is under the [MIT licence](LICENSE).
- The fonts of `docs/fonts/` are under the SIL Open Font License (see the `OFL-*.txt` files next to them).
- The icon of `docs/icons/` comes from [Flaticon](https://www.flaticon.com/free-icons/crossword), under its own licence.
- The words come from [Lexique 3.83](http://www.lexique.org) by Boris New, Christophe Pallier and contributors, under
  [CC BY-SA 4.0](https://creativecommons.org/licenses/by-sa/4.0/). This applies to `data/` and `docs/definitions.txt`,
  a selection of 5,000 words with added definitions (see [docs/LICENSE-words.txt](docs/LICENSE-words.txt)).

New, Boris, Christophe Pallier, Marc Brysbaert, and Ludovic Ferrand. 2004. "Lexique 2: A New French Lexical Database."
*Behavior Research Methods, Instruments, & Computers* 36 (3): 516-524.
