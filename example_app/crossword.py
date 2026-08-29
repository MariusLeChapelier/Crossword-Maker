"""
Crossword grid generation logic.

Internal data structures use plain dataclasses (fast, no validation overhead)
for use during generation/backtracking. The FastAPI layer (main.py) converts
the final result into Pydantic models for JSON serialization.

Replace `generate_crossword()` with your real placement/backtracking algorithm.
The greedy placer below is just a working placeholder so the full stack runs
end-to-end.
"""

from dataclasses import dataclass
from enum import Enum


class Direction(str, Enum):
    ACROSS = "H"
    DOWN = "V"


@dataclass
class Word:
    number: int
    direction: Direction
    row: int          # starting row (0-indexed)
    col: int          # starting col (0-indexed)
    length: int
    answer: str

    @property
    def cells(self) -> list[tuple[int, int]]:
        if self.direction == Direction.ACROSS:
            return [(self.row, self.col + i) for i in range(self.length)]
        return [(self.row + i, self.col) for i in range(self.length)]


@dataclass
class CrosswordResult:
    grid: list[list[str]]   # letters, "" for empty cell
    words: list[Word]


def _empty_grid(size: int) -> list[list[str]]:
    return [["" for _ in range(size)] for _ in range(size)]


def generate_crossword(word_list: list[str], size: int = 15) -> CrosswordResult:
    """
    PLACEHOLDER greedy generator:
    - places the first word across, centered
    - tries to place each subsequent word so it crosses an already-placed
      word on a shared letter
    - skips words it can't place without conflict

    Swap this out for your real algorithm. Keep the same return type
    (CrosswordResult) and main.py won't need to change.
    """
    words_sorted = sorted(set(w.upper() for w in word_list if w.isalpha()), key=len, reverse=True)
    if not words_sorted:
        return CrosswordResult(grid=_empty_grid(size), words=[])

    grid = _empty_grid(size)
    placed: list[Word] = []
    number = 1

    def fits(word: str, row: int, col: int, direction: Direction) -> bool:
        cells = Word(0, direction, row, col, len(word), word).cells
        for (r, c), letter in zip(cells, word):
            if not (0 <= r < size and 0 <= c < size):
                return False
            existing = grid[r][c]
            if existing != "" and existing != letter:
                return False
        return True

    def place(word: str, row: int, col: int, direction: Direction) -> Word:
        nonlocal number
        w = Word(number, direction, row, col, len(word), word)
        number += 1
        for (r, c), letter in zip(w.cells, word):
            grid[r][c] = letter
        placed.append(w)
        return w

    # Place the first (longest) word across, roughly centered
    first = words_sorted[0]
    start_row = size // 2
    start_col = max(0, (size - len(first)) // 2)
    if fits(first, start_row, start_col, Direction.ACROSS):
        place(first, start_row, start_col, Direction.ACROSS)

    # Try to cross each remaining word against letters already on the grid
    for word in words_sorted[1:]:
        placed_this_word = False
        for existing in list(placed):
            if placed_this_word:
                break
            cross_dir = Direction.DOWN if existing.direction == Direction.ACROSS else Direction.ACROSS
            for i, letter in enumerate(existing.answer):
                if placed_this_word:
                    break
                if letter not in word:
                    continue
                j = word.index(letter)
                if cross_dir == Direction.ACROSS:
                    row = existing.row + i if existing.direction == Direction.DOWN else existing.row
                    col = existing.col - j
                else:
                    row = existing.row - j
                    col = existing.col + i if existing.direction == Direction.ACROSS else existing.col

                if fits(word, row, col, cross_dir):
                    place(word, row, col, cross_dir)
                    placed_this_word = True

    return CrosswordResult(grid=grid, words=placed)
