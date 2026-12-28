from abc import ABC
from collections import Counter
from dataclasses import dataclass
from functools import partial
import math
from pathlib import Path
import time
from typing import Tuple
import pandas as pd
import random
import copy
import itertools
from unidecode import unidecode

# folders of the project, so that the code works from any current folder
PROJECT_FOLDER = Path(__file__).resolve().parent.parent
LEXIQUE_PATH = PROJECT_FOLDER / "data" / "Lexique383.tsv"
GRID_RESULT_FOLDER = PROJECT_FOLDER / "grid_result"

# ---------------------------------------------------------------
# PARAMETERS
# ---------------------------------------------------------------
# METHOD 13
# score = nb crosses - weight * longest side : a higher weight gives smaller grids with fewer crosses
GROWING_GRID_SIZE_WEIGHT = 0.15
# number of grids to build before keeping the best one (more = better but slower)
GROWING_GRID_NB_TRIES = 100
# maximum random bonus added to the score of a spot, so that the tries give different grids
GROWING_GRID_RANDOMNESS = 0.4

# METHOD 14
# number of grids built with method 13, and how many of the best ones are improved
IMPROVE_NB_FIRST_GRIDS = 30
IMPROVE_NB_STARTS = 3
# number of words removed and placed again at each round (the maximum increases when the score is stuck)
IMPROVE_MIN_REMOVED = 3
IMPROVE_MAX_REMOVED = 10
IMPROVE_RANDOMNESS = 0.4
# a grid is still accepted if its score is lower than the best one by this value or less
IMPROVE_TOLERANCE = 1.0
# stop when the best score has not improved for this number of rounds (x number of words)...
IMPROVE_STALE_ROUNDS_PER_WORD = 10
# ... or after this time, in seconds
IMPROVE_TIME_LIMIT = 10

# METHODS 15 AND 16
# maximum bonus (or penalty) of a spot for the letters that it keeps free (or uses and blocks)
LETTER_WEIGHT = 0.25
# number of free letters (as common as the most common one) needed to have the maximum bonus
LETTER_VALUE_FOR_MAX_BONUS = 10


## WORDS LOADING
def words_loading(file_path=LEXIQUE_PATH, nb_words=50) -> list[str]:
    lexique = pd.read_csv(file_path, sep="\t")
    words = lexique["ortho"].tolist()
    print(f"Loaded {len(words)} words")
    random.shuffle(words)
    words = words[:nb_words]
    accentless_words = []
    for word in words:
        accentless_words.append(unidecode(word))
    print(f"Keeping {nb_words} words : {words}")
    return accentless_words[:nb_words]


def pick_random_words(nb_words: int, excluded_words: list[str], file_path=LEXIQUE_PATH) -> list[str]:
    """Pick nb_words distinct random words from the lexique, none of them in excluded_words."""
    # keep_default_na=False : otherwise words like "null" are read as missing values
    ortho = pd.read_csv(file_path, sep="\t", usecols=["ortho"], keep_default_na=False)["ortho"]
    # letters only (no "ultra-secret", "c'est"...) and at least 2 of them
    ortho = ortho[ortho.str.isalpha() & (ortho.str.len() >= 2)]
    seen = {unidecode(word).upper() for word in excluded_words}
    picked = []
    for word in ortho.sample(frac=1):
        if len(picked) >= nb_words:
            break
        word = unidecode(word).upper()
        if word not in seen:
            seen.add(word)
            picked.append(word)
    return picked


# GET GRID PARAMETERS
def get_grid_parameters(words: list[str]) -> Tuple[int, int]:
    max_word_size = max([len(word) for word in words])
    # GRID PARAMETERS
    grid_nb_rows = 10
    grid_nb_col = 10
    if grid_nb_rows < max_word_size or grid_nb_col < max_word_size:
        # extra_ratio = 0.5
        extra_ratio = 0
        final_grid_size = round(max_word_size * (1 + extra_ratio))
        print(
            f"THE LONGEST WORD HAS {max_word_size} letters, the grid size will be updated from {grid_nb_col}x{grid_nb_rows} to {final_grid_size}x{final_grid_size}"
        )
        grid_nb_col = final_grid_size
        grid_nb_rows = final_grid_size
    else:
        print(f"THE LONGEST WORD HAS {max_word_size} letters, the grid size will be {grid_nb_col}x{grid_nb_rows}")
    return grid_nb_rows, grid_nb_col


# PRINT RUN STATS
def p_formula(w, nb_col, nb_rows):
    return nb_col * (nb_rows - len(w) + 1) + nb_rows * (nb_col - len(w) + 1)


def upper_bound_nb_possiblities(words, nb_columns, nb_rows, max_word_size, grid_nb_col, grid_nb_rows):
    tot = 1
    for w in words:
        p = p_formula(w, nb_columns, nb_rows)
        tot *= p
    print(f"max_word_size = {max_word_size}, GRID_SIZE = {grid_nb_col}x{grid_nb_rows}")
    print("RUN WITH PARAMETERS :")
    print(f"NB WORDS : {len(words)}")
    print(f"GRID SIZE : {grid_nb_col}x{grid_nb_rows}")
    print(f"ESTIMATED NB POSSIBLE GRID : {'{:.2e}'.format(tot)}")
    return tot


## CLASSES


# abstract class
@dataclass
class Cell(ABC):
    column_id: int
    row_id: int
    letter: str

    def __init__(self, column_id: int, row_id: int):
        self.column_id = column_id
        self.row_id = row_id
        self.letter = " "

    def __str__(self):
        return self.letter

    def __repr__(self):
        return self.__str__()


class EmptyCell(Cell):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)


class OccupiedCell(Cell):
    def __init__(self, letter: str, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.letter = letter


@dataclass
class Spot:
    column_id: int
    row_id: int
    orientation: int

    def __init__(self, column_id: int, row_id: int, orientation: int):
        self.column_id = column_id
        self.row_id = row_id
        self.orientation = orientation  # 0 = H, 1 = V

    def __eq__(self, other):
        if not isinstance(other, Spot):
            # don't attempt to compare against unrelated types
            return NotImplemented

        return (
            self.column_id == other.column_id and self.row_id == other.row_id and self.orientation == other.orientation
        )


@dataclass
class PlacedWord:
    word: str
    spot: Spot

    def __init__(self, word: str, spot: Spot):
        self.word = word
        self.spot = spot


@dataclass
class Grid:
    nb_columns: int
    nb_rows: int
    placed_words: list[PlacedWord]
    available_spots = Tuple[list[Spot], list[Spot], list[Spot]]
    grid: list[list[Cell]]

    def __init__(self, nb_columns: int, nb_rows: int):
        self.nb_columns = nb_columns
        self.nb_rows = nb_rows
        self.placed_words = []
        row_spots, column_spots, all_spots = self.get_all_possible_spots()
        self.available_spots = row_spots, column_spots, all_spots
        self.grid = self.create_empty_grid()

    def create_empty_grid(self) -> list[list[EmptyCell]]:
        return [
            [EmptyCell(column_id, row_id) for row_id in range(self.nb_rows)] for column_id in range(self.nb_columns)
        ]

    def get_all_possible_spots(self) -> tuple[list[Spot]]:
        row_spots = [
            Spot(column_id, row_id, 0) for column_id in range(self.nb_columns) for row_id in range(self.nb_rows)
        ]
        column_spots = [
            Spot(column_id, row_id, 1) for column_id in range(self.nb_columns) for row_id in range(self.nb_rows)
        ]
        return row_spots, column_spots, row_spots + column_spots

    def check_empty_cell(self, grid_column_id: int, grid_row_id: int) -> bool:
        return isinstance(self.grid[grid_column_id][grid_row_id], EmptyCell)

    def check_valid_cross(self, grid_column_id: int, grid_row_id: int, letter: str) -> bool:
        return self.grid[grid_column_id][grid_row_id].letter == letter

    def check_cross(self, grid_column_id: int, grid_row_id: int, letter: str) -> bool:
        return (
            isinstance(self.grid[grid_column_id][grid_row_id], EmptyCell)
            or self.grid[grid_column_id][grid_row_id].letter == letter
        )

    def check_if_spot_is_valid_regarding_crosses(self, word: str, spot: Spot) -> bool:
        isACross = False
        match spot.orientation:
            case 0:
                for column_id in range(spot.column_id, spot.column_id + len(word)):
                    # if not self.check_cross(column_id, spot.row_id, word[column_id - spot.column_id]):
                    #     return False
                    isEmptyCell = self.check_empty_cell(column_id, spot.row_id)
                    if isEmptyCell:
                        continue
                    isValidCross = self.check_valid_cross(column_id, spot.row_id, word[column_id - spot.column_id])
                    if not isValidCross:
                        return False, True
                    isACross = isACross or isValidCross
            case 1:
                for row_id in range(spot.row_id, spot.row_id + len(word)):
                    # if not self.check_cross(spot.column_id, row_id, word[row_id - spot.row_id]):
                    #     return False
                    isEmptyCell = self.check_empty_cell(spot.column_id, row_id)
                    if isEmptyCell:
                        continue
                    isValidCross = self.check_valid_cross(spot.column_id, row_id, word[row_id - spot.row_id])
                    if not isValidCross:
                        return False, True
                    isACross = isACross or isValidCross
        return True, isACross

    def check_if_spot_is_inbound(self, word: str, spot: Spot) -> bool:
        match spot.orientation:
            case 0:
                isInbounds = spot.column_id + len(word) <= self.nb_columns
            case 1:
                isInbounds = spot.row_id + len(word) <= self.nb_rows
        return isInbounds

    def check_if_spot_is_available(self, spot: Spot) -> bool:
        row_spots, column_spots, all_spots = self.available_spots
        list_eq = [spot.__eq__(av_spot) for av_spot in all_spots]
        isInAvailableSpots = any(list_eq)
        return isInAvailableSpots

    def check_valid_spot(self, word: str, spot: Spot) -> bool:
        # NO NEED IF check_valid_spot is called with grid.available_spots
        # check if spot is in available_spots
        # isInAvailableSpots = self.check_if_spot_is_available(spot)
        # if not isInAvailableSpots:
        #     return False

        # check if out of bounds
        isInbounds = self.check_if_spot_is_inbound(word, spot)
        if not isInbounds:
            return False

        # check if word crosses placed_word with different letters
        isSpotValidForCrosses, _ = self.check_if_spot_is_valid_regarding_crosses(word, spot)
        return isSpotValidForCrosses

    def set_available_spots(self, row_spots, column_spots, all_spots):
        self.available_spots = row_spots, column_spots, all_spots

    def place_word(self, word: str, spot: Spot) -> None:
        # should be checked before calling the function, commented for computation
        # assert self.check_valid_spot(word, spot)

        # remove spots from available spots
        # del_acolumn_spots =[]
        row_spots, column_spots, _ = self.available_spots
        match spot.orientation:
            case 0:
                for id_spot, row_spot in enumerate(row_spots):
                    if (
                        row_spot.row_id == spot.row_id
                        and row_spot.column_id >= spot.column_id
                        and row_spot.column_id < spot.column_id + len(word)
                    ):
                        row_spots.pop(id_spot)
            case 1:
                for id_spot, column_spot in enumerate(column_spots):
                    if (
                        column_spot.column_id == spot.column_id
                        and column_spot.column_id >= spot.row_id
                        and column_spot.column_id < spot.row_id + len(word)
                    ):
                        column_spots.pop(id_spot)
        self.set_available_spots(row_spots, column_spots, row_spots + column_spots)

        # add occupied cells to grid
        match spot.orientation:
            case 0:
                for column_id in list(range(spot.column_id, spot.column_id + len(word))):
                    # check cross
                    assert self.check_cross(column_id, spot.row_id, word[column_id - spot.column_id])
                    if isinstance(self.grid[column_id][spot.row_id], EmptyCell):
                        self.grid[column_id][spot.row_id] = OccupiedCell(
                            word[column_id - spot.column_id],
                            column_id,
                            spot.row_id,
                        )
            case 1:
                for row_id in list(range(spot.row_id, spot.row_id + len(word))):
                    # check cross
                    assert self.check_cross(spot.column_id, row_id, word[row_id - spot.row_id])
                    if isinstance(self.grid[spot.column_id][row_id], EmptyCell):
                        self.grid[spot.column_id][row_id] = OccupiedCell(
                            word[row_id - spot.row_id],
                            spot.column_id,
                            row_id,
                        )

        # add word to grid
        self.placed_words.append(PlacedWord(word, spot))

    def print_grid(self) -> None:
        complete_grid = "| "
        for row_id in range(self.nb_rows):
            for column_id in range(self.nb_columns):
                cell = self.grid[column_id][row_id]
                if isinstance(cell, EmptyCell):
                    complete_grid += " "
                elif isinstance(cell, OccupiedCell):
                    try:
                        complete_grid += cell.letter.upper()
                    except AttributeError:
                        complete_grid += str(cell.letter)
                complete_grid += " | "
            complete_grid += "\n" + ("-" * (self.nb_columns * 4 + 1))
            complete_grid += "\n| "
        complete_grid = complete_grid[:-3]
        print(complete_grid)

        h_w = []
        v_w = []
        for p_w in self.placed_words:
            match p_w.spot.orientation:
                case 0:
                    h_w.append(p_w)
                case 1:
                    v_w.append(p_w)
        print("HORIZONTAL WORDS : ")
        for id_h, w in enumerate(h_w):
            print(f"H{id_h} [{w.spot.column_id}:{w.spot.column_id + len(w.word)},{w.spot.row_id}] : {w.word}")
        print("VERTICAL WORDS : ")
        for id_v, w in enumerate(v_w):
            print(f"V{id_v} [{w.spot.row_id},{w.spot.row_id}:{w.spot.row_id + len(w.word)}] : {w.word}")

    def get_final_grid_size(self):
        max_used_rows = -math.inf
        max_used_columns = -math.inf
        min_used_rows = math.inf
        min_used_columns = math.inf
        for column in self.grid:
            for cell in column:
                if isinstance(cell, OccupiedCell):
                    max_used_rows = max(max_used_rows, cell.row_id + 1)
                    max_used_columns = max(max_used_columns, cell.column_id + 1)
                    min_used_rows = min(min_used_rows, cell.row_id + 1)
                    min_used_columns = min(min_used_columns, cell.column_id + 1)
        nb_used_rows = max_used_rows - min_used_rows + 1
        nb_used_columns = max_used_columns - min_used_columns + 1
        return nb_used_rows, nb_used_columns

    def get_size_increase_score(self, word: str, spot: Spot, size_heuristic: str):
        max_used_rows = -math.inf
        max_used_columns = -math.inf
        min_used_rows = math.inf
        min_used_columns = math.inf
        # calculate for all occupied cell
        for column in self.grid:
            for cell in column:
                if isinstance(cell, OccupiedCell):
                    max_used_rows = max(max_used_rows, cell.row_id)
                    max_used_columns = max(max_used_columns, cell.column_id)
                    min_used_rows = min(min_used_rows, cell.row_id)
                    min_used_columns = min(min_used_columns, cell.column_id)

        # calculate for that word and spot
        spot_min_row_id = spot.row_id
        spot_min_column_id = spot.column_id
        if spot.orientation == 0:
            spot_max_row_id = spot.row_id
            spot_max_column_id = spot.column_id + len(word)
        else:
            spot_max_row_id = spot.row_id + len(word)
            spot_max_column_id = spot.column_id

        nb_used_rows = max_used_rows - min_used_rows + 1
        nb_used_columns = max_used_columns - min_used_columns + 1

        nb_used_rows = max(0, nb_used_rows)
        nb_used_columns = max(0, nb_used_columns)

        nb_used_rows_2 = max(max_used_rows, spot_max_row_id) - min(min_used_rows, spot_min_row_id) + 1
        nb_used_columns_2 = max(max_used_columns, spot_max_column_id) - min(min_used_columns, spot_min_column_id) + 1

        if size_heuristic == "min_max_side":
            return max(nb_used_rows, nb_used_columns, nb_used_rows_2, nb_used_columns_2) - max(
                nb_used_rows, nb_used_columns
            )
        elif size_heuristic == "nb_cells":
            return nb_used_rows_2 * nb_used_columns_2 - nb_used_rows * nb_used_columns
        elif size_heuristic == "sum_side":
            return (nb_used_rows_2 + nb_used_columns_2) - (nb_used_rows + nb_used_columns)
        else:
            raise NotImplementedError(f"SIZE_HEURISTIC {size_heuristic} has not been implemented.")

    def get_biggest_final_grid_side(self):
        nb_used_rows, nb_used_columns = self.get_final_grid_size()
        return max(nb_used_rows, nb_used_columns)

    def get_nb_cells_final_grid(self):
        nb_used_rows, nb_used_columns = self.get_final_grid_size()
        return nb_used_rows * nb_used_columns

    def get_sum_side_size_final_grid(self):
        nb_used_rows, nb_used_columns = self.get_final_grid_size()
        return nb_used_rows + nb_used_columns

    def get_grid_stats(self):
        nb_used_rows, nb_used_columns = self.get_final_grid_size()
        nb_empty_cells_in_final_grid = 0
        for column_id in range(nb_used_columns):
            for row_id in range(nb_used_rows):
                cell = self.grid[column_id][row_id]
                if isinstance(cell, EmptyCell):
                    nb_empty_cells_in_final_grid += 1
        h_words = [word for word in self.placed_words if word.spot.orientation == 0]
        v_words = [word for word in self.placed_words if word.spot.orientation == 1]
        nb_horizontal_words = len(h_words)
        nb_vertical_words = len(v_words)
        nb_crosses = 0
        for h_word in h_words:
            for v_word in v_words:
                if h_word.spot.row_id in list(
                    range(v_word.spot.row_id, v_word.spot.row_id + len(v_word.word))
                ) and v_word.spot.column_id in list(
                    range(h_word.spot.column_id, h_word.spot.column_id + len(h_word.word))
                ):
                    nb_crosses += 1
                    # print(f"CROSS [{v_word.spot.column_id}:{h_word.spot.row_id}]")
        print("GRID STATS : ")
        print(f"GRID FINAL SIZE = [{nb_used_columns}:{nb_used_rows}]")
        print(
            f"GRID EMPTY CELLS IN FINAL GRID = {nb_empty_cells_in_final_grid}/{(nb_used_columns * nb_used_rows)} ({100 * nb_empty_cells_in_final_grid / (nb_used_columns * nb_used_rows):.2f}%)"
        )
        print(f"GRID WORD DISTRIBUTION = {nb_horizontal_words} H / {nb_vertical_words} V")
        print(f"GRID NB CROSSES = {nb_crosses}")
        return nb_used_rows, nb_used_columns, nb_horizontal_words, nb_vertical_words, nb_crosses


def check_size_heuristic(grid, size_to_beat, size_heuristic):
    if size_heuristic == "nb_cells":
        size = grid.get_nb_cells_final_grid()
    elif size_heuristic == "min_max_side":
        size = grid.get_biggest_final_grid_side()
    elif size_heuristic == "sum_side":
        size = grid.get_sum_side_size_final_grid()
    print(f"check_size_heuristic {size_to_beat} {size_heuristic}")
    return size, size <= size_to_beat


def set_size_to_beat(size, grid, current_best_grid, size_to_beat):
    if size < size_to_beat:
        size_to_beat = size
        current_best_grid = copy.deepcopy(grid)
        print(f"BETTER GRID FOUND : score = {size}")
    return current_best_grid, size_to_beat


def set_available_spots_no_shuffle(self, row_spots, column_spots, all_spots):
    match random.randint(0, 1):
        case 0:
            all_spots = list(itertools.chain.from_iterable(zip(row_spots, column_spots)))
        case 1:
            all_spots = list(itertools.chain.from_iterable(zip(column_spots, row_spots)))
    self.available_spots = row_spots, column_spots, all_spots


# --------------------------------------------------------------------------------------------------
# RULES SHARED BY THE METHODS : overlaps and touching words
# --------------------------------------------------------------------------------------------------
def get_spot_cells(word: str, spot: Spot) -> list[Tuple[int, int]]:
    if spot.orientation == 0:
        return [(spot.column_id + i, spot.row_id) for i in range(len(word))]
    return [(spot.column_id, spot.row_id + i) for i in range(len(word))]


def get_placed_letters(grid) -> Tuple[dict, dict]:
    """Return the letters already placed, by cell, and the cells used by the words of each orientation."""
    letters = {}  # (column_id, row_id) -> letter
    cells_per_orientation = {0: set(), 1: set()}
    for placed_word in grid.placed_words:
        cells = get_spot_cells(placed_word.word, placed_word.spot)
        letters.update(zip(cells, placed_word.word))
        cells_per_orientation[placed_word.spot.orientation].update(cells)
    return letters, cells_per_orientation


def count_crosses_at(
    word: str, column_id: int, row_id: int, orientation: int, letters: dict, cells_per_orientation: dict, allow_touching
) -> int | None:
    """
    Return the number of real crosses of the word at this (inbound) spot, or None if it can't go there.
    If allow_touching is False, the word can't be side by side or end to end with another word.
    """
    # step along the word (swapped, it is the step to the cells on its sides)
    d_col, d_row = (1, 0) if orientation == 0 else (0, 1)

    if not allow_touching:
        # the cells just before and just after the word must be empty
        if (column_id - d_col, row_id - d_row) in letters:
            return None
        if (column_id + d_col * len(word), row_id + d_row * len(word)) in letters:
            return None

    same_orientation_cells = cells_per_orientation[orientation]
    nb_crosses = 0
    col, row = column_id, row_id
    for letter in word:
        placed_letter = letters.get((col, row))
        if placed_letter is not None:
            # must be the same letter, and not overlap a word of the same orientation
            if placed_letter != letter or (col, row) in same_orientation_cells:
                return None
            nb_crosses += 1
        elif not allow_touching and ((col + d_row, row + d_col) in letters or (col - d_row, row - d_col) in letters):
            return None
        col += d_col
        row += d_row
    return nb_crosses


def count_crosses_if_allowed(
    word: str, spot: Spot, letters: dict, cells_per_orientation: dict, allow_touching: bool
) -> int | None:
    return count_crosses_at(
        word, spot.column_id, spot.row_id, spot.orientation, letters, cells_per_orientation, allow_touching
    )


# --------------------------------------------------------------------------------------------------
# METHOD 8 : force_cross no shuffle + prioritize the spot that least increase the final_grid_size
# --------------------------------------------------------------------------------------------------
def force_cross_grid_maker_check_final_grid_size_increase(
    grid, available_words, current_best_grid, size_to_beat, size_heuristic, allow_touching=True
) -> Tuple[Grid, int]:
    # Create first grid to have a min born
    for id_word, word in enumerate(available_words):
        # print(f"Trying to place word n°{id_word} : {word}")
        row_spots, column_spots, all_spots = grid.available_spots
        letters, cells_per_orientation = get_placed_letters(grid)
        valid_spots = []
        for spot in all_spots:
            isInbound = grid.check_if_spot_is_inbound(word, spot)
            if isInbound:
                isValidForCrosses, isACross = grid.check_if_spot_is_valid_regarding_crosses(word, spot)
                if isValidForCrosses and not allow_touching:
                    nb_crosses = count_crosses_if_allowed(word, spot, letters, cells_per_orientation, allow_touching)
                    isValidForCrosses = nb_crosses is not None
                if isValidForCrosses:
                    size_increase_score = grid.get_size_increase_score(word, spot, size_heuristic)
                    valid_spots.append([spot, size_increase_score, False])
                    if isACross:
                        valid_spots.append([spot, size_increase_score, True])
                    else:
                        valid_spots.append([spot, size_increase_score, False])
        if len(valid_spots) == 0:
            return None, math.inf
        else:
            bestCrossScore = math.inf
            bestCrossSpot = None
            bestNonCrossScore = math.inf
            bestNonCrossSpot = None
            for spot, size_increase_score, isCross in valid_spots:
                if isCross:
                    if bestCrossScore > size_increase_score:
                        bestCrossScore = size_increase_score
                        bestCrossSpot = spot
                else:
                    if bestNonCrossScore > size_increase_score:
                        bestNonCrossScore = size_increase_score
                        bestNonCrossSpot = spot
            if bestCrossScore <= bestNonCrossScore:
                spot = bestCrossSpot
            else:
                spot = bestNonCrossSpot
            grid.place_word(word, spot)
    size, boolean = check_size_heuristic(grid, size_to_beat, size_heuristic)
    return set_size_to_beat(size, grid, current_best_grid, size_to_beat)


# --------------------------------------------------------------------------------------------------
# METHOD 10 : most crosses, without looking at the size
# --------------------------------------------------------------------------------------------------
def spot_scoring_nb_crosses(grid, word, spot):
    nb_crosses = 0
    for w in grid.placed_words:
        if w.spot.orientation != spot.orientation:
            if spot.orientation == 0:
                h_word, h_spot, v_word, v_spot = word, spot, w.word, w.spot
            else:
                h_word, h_spot, v_word, v_spot = w.word, w.spot, word, spot
            # the words really meet only if each one reaches the line of the other
            if v_spot.row_id <= h_spot.row_id < v_spot.row_id + len(
                v_word
            ) and h_spot.column_id <= v_spot.column_id < h_spot.column_id + len(h_word):
                nb_crosses += 1
    return -nb_crosses


def grid_maker_best_cross(
    grid, available_words, current_best_grid, size_to_beat, size_heuristic, allow_touching=True
) -> Tuple[Grid, int]:
    for word in available_words:
        _, _, all_spots = grid.available_spots
        letters, cells_per_orientation = get_placed_letters(grid)
        best_score = math.inf
        best_spot = None
        for spot in all_spots:
            if not grid.check_valid_spot(word, spot):
                continue
            if (
                not allow_touching
                and count_crosses_if_allowed(word, spot, letters, cells_per_orientation, allow_touching) is None
            ):
                continue
            score = spot_scoring_nb_crosses(grid, word, spot)
            if score < best_score:
                best_score = score
                best_spot = spot
        if best_spot is None:
            return None, math.inf
        grid.place_word(word, best_spot)
    size, _ = check_size_heuristic(grid, size_to_beat, size_heuristic)
    return set_size_to_beat(size, grid, current_best_grid, size_to_beat)


# --------------------------------------------------------------------------------------------------
# METHOD 11 : most real crosses, then smallest size increase
# --------------------------------------------------------------------------------------------------
def find_most_crosses_spot(grid, word: str, allow_touching=False) -> Tuple[Spot | None, int]:
    """
    Return the spot with the most real crosses, and its number of crosses. Ties are broken by the
    smallest increase of the longest side of the used area, then of its number of cells.
    Return (None, 0) if the word fits nowhere.

    All the spots are checked (not grid.available_spots) : count_crosses_if_allowed rejects the used ones.
    """
    letters, cells_per_orientation = get_placed_letters(grid)

    # used area before placing the word
    used_columns = []
    used_rows = []
    if letters:
        used_columns = [min(col for col, _ in letters), max(col for col, _ in letters)]
        used_rows = [min(row for _, row in letters), max(row for _, row in letters)]

    best_score = None
    best_spot = None
    for orientation in (0, 1):
        length_in_columns = len(word) if orientation == 0 else 1
        length_in_rows = len(word) if orientation == 1 else 1
        for column_id in range(grid.nb_columns - length_in_columns + 1):
            for row_id in range(grid.nb_rows - length_in_rows + 1):
                spot = Spot(column_id, row_id, orientation)
                nb_crosses = count_crosses_if_allowed(word, spot, letters, cells_per_orientation, allow_touching)
                if nb_crosses is None:
                    continue
                last_column_id = column_id + length_in_columns - 1
                last_row_id = row_id + length_in_rows - 1
                nb_used_columns = max([last_column_id, *used_columns]) - min([column_id, *used_columns]) + 1
                nb_used_rows = max([last_row_id, *used_rows]) - min([row_id, *used_rows]) + 1
                # the size before is the same for every spot, so comparing sizes after = comparing increases
                score = (-nb_crosses, max(nb_used_columns, nb_used_rows), nb_used_columns * nb_used_rows)
                if best_score is None or score < best_score:
                    best_score = score
                    best_spot = spot
    if best_spot is None:
        return None, 0
    return best_spot, -best_score[0]


def place_words_most_crosses(grid, words: list[str], allow_touching=False) -> bool:
    """Place the words in the given order. Return False if one doesn't fit."""
    for word in words:
        spot, _ = find_most_crosses_spot(grid, word, allow_touching)
        if spot is None:
            return False
        grid.place_word(word, spot)
    return True


def grid_maker_most_crosses(
    grid, available_words, current_best_grid, size_to_beat, size_heuristic, allow_touching=False
) -> Tuple[Grid, int]:
    if not place_words_most_crosses(grid, available_words, allow_touching):
        return None, math.inf
    size, _ = check_size_heuristic(grid, size_to_beat, size_heuristic)
    return set_size_to_beat(size, grid, current_best_grid, size_to_beat)


# --------------------------------------------------------------------------------------------------
# METHOD 12 : method 11 + longest words first + words that can't cross yet are retried after the others
# --------------------------------------------------------------------------------------------------
def place_words_crosses_first(grid, words: list[str], allow_touching=False) -> bool:
    """Return False if a word doesn't fit."""
    waiting_words = sorted(words, key=len, reverse=True)
    while waiting_words:
        # place all the words that can cross, set the others aside
        set_aside = []
        for word in waiting_words:
            spot, nb_crosses = find_most_crosses_spot(grid, word, allow_touching)
            if spot is None:
                return False  # the grid only gets fuller, so it will not fit later either
            if nb_crosses > 0:
                grid.place_word(word, spot)
            else:
                set_aside.append(word)
        if len(set_aside) == len(waiting_words):
            # no word can cross : place the longest one alone, the others may cross it
            word = set_aside.pop(0)
            spot, _ = find_most_crosses_spot(grid, word, allow_touching)
            grid.place_word(word, spot)
        waiting_words = set_aside
    return True


def grid_maker_crosses_first(
    grid, available_words, current_best_grid, size_to_beat, size_heuristic, allow_touching=False
) -> Tuple[Grid, int]:
    if not place_words_crosses_first(grid, available_words, allow_touching):
        return None, math.inf
    size, _ = check_size_heuristic(grid, size_to_beat, size_heuristic)
    return set_size_to_beat(size, grid, current_best_grid, size_to_beat)


# --------------------------------------------------------------------------------------------------
# METHOD 13 : no fixed grid size, the grid grows in any direction around the placed words.
#             Build several grids and keep the one with the best score :
#             score = nb crosses - size_weight * longest side of the grid
# --------------------------------------------------------------------------------------------------
class GrowingGrid:
    """
    Words placed on an unlimited plane (positions can be negative), with the list of the possible
    crossing spots of the remaining words kept up to date after each placed word.
    """

    def __init__(self, words: list[str], allow_touching: bool, size_weight: float, letter_weight: float = 0):
        self.words = words
        self.allow_touching = allow_touching
        self.size_weight = size_weight
        # methods 15 and 16 : bonus for the spots that keep useful letters free (0 = no bonus)
        self.letter_weight = letter_weight
        self.useful_letters = Counter("".join(words)) if letter_weight else Counter()
        self.only_remaining_letters = True  # forget the letters of the words once they are placed
        self.letter_changes = {}  # (id_word, spot_key) -> result of get_letter_changes
        self.spot_keys = {}  # id_word of the placed words -> (column_id, row_id, orientation)
        self.nb_crosses = 0
        self.letters = {}  # (column_id, row_id) -> letter
        self.cells_per_orientation = {0: set(), 1: set()}
        self.box = None  # min column, min row, max column, max row
        # possible crossing spots of each remaining word : (column_id, row_id, orientation) -> nb crosses
        # (words are identified by their position in the list, as a word can be there twice)
        self.crossing_spots = {id_word: {} for id_word in range(len(words))}
        self.letter_positions = {}  # letter -> [(id_word, position of the letter in the word)]
        for id_word, word in enumerate(words):
            for position, letter in enumerate(word):
                self.letter_positions.setdefault(letter, []).append((id_word, position))

    def get_box_with(self, word: str, column_id: int, row_id: int, orientation: int) -> Tuple[int, int, int, int]:
        last_column_id = column_id + (len(word) - 1 if orientation == 0 else 0)
        last_row_id = row_id + (len(word) - 1 if orientation == 1 else 0)
        if self.box is None:
            return column_id, row_id, last_column_id, last_row_id
        min_col, min_row, max_col, max_row = self.box
        return min(min_col, column_id), min(min_row, row_id), max(max_col, last_column_id), max(max_row, last_row_id)

    def get_sides(self, box=None) -> Tuple[int, int]:
        min_col, min_row, max_col, max_row = box or self.box
        return max_col - min_col + 1, max_row - min_row + 1

    def get_score(self) -> float:
        return self.nb_crosses - self.size_weight * max(self.get_sides())

    def count_crosses(self, id_word: int, spot_key: Tuple[int, int, int]) -> int | None:
        return count_crosses_at(
            self.words[id_word], *spot_key, self.letters, self.cells_per_orientation, self.allow_touching
        )

    def place(self, id_word: int, spot_key: Tuple[int, int, int]) -> None:
        word = self.words[id_word]
        column_id, row_id, orientation = spot_key
        self.nb_crosses += self.count_crosses(id_word, spot_key)
        self.box = self.get_box_with(word, *spot_key)
        self.spot_keys[id_word] = spot_key
        cells = get_spot_cells(word, Spot(*spot_key))
        new_cells = [(cell, letter) for cell, letter in zip(cells, word) if cell not in self.letters]
        self.letters.update(new_cells)
        self.cells_per_orientation[orientation].update(cells)
        del self.crossing_spots[id_word]
        if self.letter_weight:
            self.forget_letter_changes(cells)
            if self.only_remaining_letters:
                self.useful_letters.subtract(word)

        # update the known spots that are on the new word or next to it
        min_col, min_row = column_id - 1, row_id - 1
        max_col, max_row = cells[-1][0] + 1, cells[-1][1] + 1
        for other_id, spots in self.crossing_spots.items():
            last = len(self.words[other_id]) - 1
            for key in list(spots):
                col, row, other_orientation = key
                last_col, last_row = (col + last, row) if other_orientation == 0 else (col, row + last)
                if col > max_col or last_col < min_col or row > max_row or last_row < min_row:
                    continue
                nb_crosses = self.count_crosses(other_id, key)
                if nb_crosses is None:
                    del spots[key]
                else:
                    spots[key] = nb_crosses

        self.add_spots_crossing(new_cells, orientation)

    def add_spots_crossing(self, cells_and_letters: list, orientation: int) -> None:
        """Add the possible spots of the remaining words that cross these letters, used by a word of this orientation."""
        for (col, row), letter in cells_and_letters:
            for other_id, position in self.letter_positions.get(letter, ()):
                if other_id not in self.crossing_spots:
                    continue
                key = (col, row - position, 1) if orientation == 0 else (col - position, row, 0)
                if key not in self.crossing_spots[other_id]:
                    nb_crosses = self.count_crosses(other_id, key)
                    if nb_crosses is not None:
                        self.crossing_spots[other_id][key] = nb_crosses

    def find_best_crossing(self, randomness: float) -> Tuple[int, Tuple[int, int, int]] | None:
        """Best word and spot among all the remaining words, or None if none of them can cross."""
        if self.letter_weight:
            return self.find_best_crossing_with_letters(randomness)
        longest_side = max(self.get_sides())
        best_score = None
        best = None
        for id_word, spots in self.crossing_spots.items():
            word = self.words[id_word]
            for key, nb_crosses in spots.items():
                nb_columns, nb_rows = self.get_sides(self.get_box_with(word, *key))
                score = nb_crosses - self.size_weight * (max(nb_columns, nb_rows) - longest_side)
                # same score : smallest area
                score = (score + randomness * random.random(), -nb_columns * nb_rows)
                if best_score is None or score > best_score:
                    best_score = score
                    best = id_word, key
        return best

    def find_best_crossing_with_letters(self, randomness: float) -> Tuple[int, Tuple[int, int, int]] | None:
        """Same as find_best_crossing, with the bonus for the letters kept free."""
        longest_side = max(self.get_sides())
        scored_spots = []
        for id_word, spots in self.crossing_spots.items():
            word = self.words[id_word]
            for key, nb_crosses in spots.items():
                nb_columns, nb_rows = self.get_sides(self.get_box_with(word, *key))
                score = nb_crosses - self.size_weight * (max(nb_columns, nb_rows) - longest_side)
                scored_spots.append((score, -nb_columns * nb_rows, id_word, key))
        if not scored_spots:
            return None

        # the bonus is slow to calculate : skip the spots that can't win, even with the maximum bonus
        min_score = max(scored_spot[0] for scored_spot in scored_spots) - randomness - 2 * self.letter_weight
        highest_count = max(1, max(self.useful_letters.values()))
        best_score = None
        best = None
        for score, negative_area, id_word, key in scored_spots:
            if score < min_score:
                continue
            changes = self.letter_changes.get((id_word, key))
            if changes is None:
                changes = self.letter_changes[(id_word, key)] = self.get_letter_changes(id_word, key)
            value = 0
            for letter, change in changes:
                value += self.useful_letters[letter] * change
            value /= highest_count
            # the bonus is always between -letter_weight and +letter_weight
            bonus = self.letter_weight * max(-1, min(1, value / LETTER_VALUE_FOR_MAX_BONUS))
            score = (score + bonus + randomness * random.random(), negative_area)
            if best_score is None or score > best_score:
                best_score = score
                best = id_word, key
        return best

    def is_side_open(self, col: int, row: int, orientation: int, side: int, new_cells=()) -> bool:
        """
        Can a word cross the letter in (col, row), used by a word of this orientation, and continue on this
        side (-1 or 1) without touching another word ?
        """
        a_col, a_row = (1, 0) if orientation == 0 else (0, 1)
        side_col, side_row = col + side * a_row, row + side * a_col
        for cell in (
            (side_col, side_row),
            (side_col - a_col, side_row - a_row),
            (side_col + a_col, side_row + a_row),
        ):
            if cell in self.letters or cell in new_cells:
                return False
        return True

    def get_letter_changes(self, id_word: int, spot_key: Tuple[int, int, int]) -> list[Tuple[str, float]]:
        """
        Letters that can be crossed later that would be added (> 0) or lost (< 0) with the word at this spot.
        A letter counts for 0.5 for each of its 2 sides where a crossing word can continue.
        """
        word = self.words[id_word]
        orientation = spot_key[2]
        cells = get_spot_cells(word, Spot(*spot_key))
        if self.allow_touching:
            return [(letter, -1 if cell in self.letters else 1) for cell, letter in zip(cells, word)]

        changes = []
        for (col, row), letter in zip(cells, word):
            # new letter, or letter of another word that can't be crossed anymore after this cross
            is_crossed = (col, row) in self.letters
            letter_orientation = 1 - orientation if is_crossed else orientation
            nb_open_sides = sum(self.is_side_open(col, row, letter_orientation, side) for side in (-1, 1))
            if nb_open_sides:
                changes.append((letter, (-0.5 if is_crossed else 0.5) * nb_open_sides))

        # letters of the other words, next to the new word, that it would block
        new_cells = set(cells)
        d_col, d_row = (1, 0) if orientation == 0 else (0, 1)
        for i in range(-1, len(word) + 1):
            for shift in (-1, 1):
                col = spot_key[0] + i * d_col + shift * d_row
                row = spot_key[1] + i * d_row + shift * d_col
                if (col, row) not in self.letters:
                    continue
                is_horizontal = (col, row) in self.cells_per_orientation[0]
                if is_horizontal and (col, row) in self.cells_per_orientation[1]:
                    continue  # already crossed
                for side in (-1, 1):
                    letter_orientation = 0 if is_horizontal else 1
                    if self.is_side_open(col, row, letter_orientation, side) and not self.is_side_open(
                        col, row, letter_orientation, side, new_cells
                    ):
                        changes.append((self.letters[(col, row)], -0.5))
        return changes

    def forget_letter_changes(self, placed_cells: list[Tuple[int, int]]) -> None:
        """Forget the results that may have changed : spots at 3 cells or less from the placed word."""
        min_col, min_row = placed_cells[0][0] - 3, placed_cells[0][1] - 3
        max_col, max_row = placed_cells[-1][0] + 3, placed_cells[-1][1] + 3
        for id_word, key in list(self.letter_changes):
            col, row, orientation = key
            last = len(self.words[id_word]) - 1
            last_col, last_row = (col + last, row) if orientation == 0 else (col, row + last)
            if id_word not in self.crossing_spots or not (
                col > max_col or last_col < min_col or row > max_row or last_row < min_row
            ):
                del self.letter_changes[(id_word, key)]

    def find_isolated_spot(self, id_word: int) -> Tuple[int, int, int]:
        """Spot without any cross that increases the size the least. There is always one, outside of the box."""
        word = self.words[id_word]
        min_col, min_row, max_col, max_row = self.box
        best_size = None
        best_key = None
        for orientation in (0, 1):
            length_in_columns = len(word) if orientation == 0 else 1
            length_in_rows = len(word) if orientation == 1 else 1
            for column_id in range(min_col - length_in_columns - 1, max_col + 3):
                for row_id in range(min_row - length_in_rows - 1, max_row + 3):
                    key = (column_id, row_id, orientation)
                    nb_columns, nb_rows = self.get_sides(self.get_box_with(word, *key))
                    size = (max(nb_columns, nb_rows), nb_columns * nb_rows)
                    if (best_size is None or size < best_size) and self.count_crosses(id_word, key) == 0:
                        best_size = size
                        best_key = key
        return best_key

    def to_grid(self) -> Grid:
        """Normal grid with exactly the needed size, starting at (0, 0)."""
        min_col, min_row, _, _ = self.box
        grid = Grid(*self.get_sides())
        for id_word, (column_id, row_id, orientation) in self.spot_keys.items():
            grid.place_word(self.words[id_word], Spot(column_id - min_col, row_id - min_row, orientation))
        return grid

    def without(self, removed_words: list[int]) -> "GrowingGrid":
        """Copy of this grid without some words, that become remaining words to place."""
        copied = GrowingGrid(self.words, self.allow_touching, self.size_weight, self.letter_weight)
        # any word can be moved in a later round, so the letters of all the words are useful
        copied.only_remaining_letters = False
        copied.crossing_spots = {id_word: {} for id_word in removed_words}
        copied.letter_positions = {}
        for id_word in removed_words:
            for position, letter in enumerate(self.words[id_word]):
                copied.letter_positions.setdefault(letter, []).append((id_word, position))

        nb_letters = 0
        for id_word, spot_key in self.spot_keys.items():
            if id_word in copied.crossing_spots:
                continue
            word = self.words[id_word]
            cells = get_spot_cells(word, Spot(*spot_key))
            copied.spot_keys[id_word] = spot_key
            copied.box = copied.get_box_with(word, *spot_key)
            copied.letters.update(zip(cells, word))
            copied.cells_per_orientation[spot_key[2]].update(cells)
            nb_letters += len(word)
        copied.nb_crosses = nb_letters - len(copied.letters)  # a crossed cell is shared by 2 words

        # only the cells that are not crossed yet can be crossed
        for orientation in (0, 1):
            cells = copied.cells_per_orientation[orientation] - copied.cells_per_orientation[1 - orientation]
            copied.add_spots_crossing([(cell, copied.letters[cell]) for cell in sorted(cells)], orientation)
        return copied

    def count_groups(self) -> int:
        """Number of groups of words that are not connected to each other."""
        words_per_cell = {}
        neighbors = {id_word: [] for id_word in self.spot_keys}
        for id_word, spot_key in self.spot_keys.items():
            for cell in get_spot_cells(self.words[id_word], Spot(*spot_key)):
                other_id = words_per_cell.setdefault(cell, id_word)
                if other_id != id_word:
                    neighbors[id_word].append(other_id)
                    neighbors[other_id].append(id_word)
        nb_groups = 0
        seen = set()
        for id_word in neighbors:
            if id_word in seen:
                continue
            nb_groups += 1
            seen.add(id_word)
            to_visit = [id_word]
            while to_visit:
                for other_id in neighbors[to_visit.pop()]:
                    if other_id not in seen:
                        seen.add(other_id)
                        to_visit.append(other_id)
        return nb_groups


def place_remaining_words(growing_grid: GrowingGrid, randomness: float) -> None:
    while growing_grid.crossing_spots:
        best = growing_grid.find_best_crossing(randomness)
        if best is None:
            # no word can cross : place the longest one alone, the others may cross it
            id_word = max(growing_grid.crossing_spots, key=lambda id_word: len(growing_grid.words[id_word]))
            best = id_word, growing_grid.find_isolated_spot(id_word)
        growing_grid.place(*best)


def make_growing_grids(
    words: list[str], allow_touching: bool, size_weight: float, nb_tries: int, end_time=math.inf, letter_weight=0.0
) -> list[GrowingGrid]:
    """Build nb_tries different grids (fewer if end_time is reached, but at least one)."""
    growing_grids = []
    for id_try in range(nb_tries):
        if id_try == 0:
            # start with the longest word, always take the best spot
            first_word, randomness = max(range(len(words)), key=lambda id_word: len(words[id_word])), 0
        elif time.perf_counter() > end_time:
            break
        else:
            first_word, randomness = random.randrange(len(words)), GROWING_GRID_RANDOMNESS * random.random()
        growing_grid = GrowingGrid(words, allow_touching, size_weight, letter_weight)
        growing_grid.place(first_word, (0, 0, 0))
        place_remaining_words(growing_grid, randomness)
        growing_grids.append(growing_grid)
    return growing_grids


def make_best_growing_grid(
    words: list[str],
    allow_touching=False,
    size_weight=GROWING_GRID_SIZE_WEIGHT,
    nb_tries=GROWING_GRID_NB_TRIES,
    letter_weight=0.0,
) -> Grid:
    growing_grids = make_growing_grids(words, allow_touching, size_weight, nb_tries, letter_weight=letter_weight)
    best = max(growing_grids, key=lambda growing_grid: growing_grid.get_score())
    print(f"BEST OF {nb_tries} GRIDS : {best.nb_crosses} crosses, size {best.get_sides()}, score = {best.get_score():.2f}")
    return best.to_grid()


# --------------------------------------------------------------------------------------------------
# METHOD 14 : improve the best grids of method 13, by removing a few words and placing them again,
#             until the score has not improved for a while (or the time limit is reached)
# --------------------------------------------------------------------------------------------------
def choose_weak_words(growing_grid: GrowingGrid, nb_words: int) -> list[int]:
    """Random words, those with few crosses for their length are more likely to be picked."""
    crossed_cells = growing_grid.cells_per_orientation[0] & growing_grid.cells_per_orientation[1]
    ranks = {}
    for id_word, (column_id, row_id, orientation) in growing_grid.spot_keys.items():
        word = growing_grid.words[id_word]
        cells = get_spot_cells(word, Spot(column_id, row_id, orientation))
        crosses_ratio = sum(cell in crossed_cells for cell in cells) / len(word)
        ranks[id_word] = random.random() * (0.1 + crosses_ratio)
    return sorted(ranks, key=ranks.get)[:nb_words]


def choose_area_words(growing_grid: GrowingGrid, nb_words: int) -> list[int]:
    """A random word and the words with the closest centers."""
    centers = {}
    for id_word, (column_id, row_id, orientation) in growing_grid.spot_keys.items():
        half_length = (len(growing_grid.words[id_word]) - 1) / 2
        if orientation == 0:
            centers[id_word] = (column_id + half_length, row_id)
        else:
            centers[id_word] = (column_id, row_id + half_length)
    center = centers[random.choice(list(centers))]
    return sorted(centers, key=lambda id_word: math.dist(centers[id_word], center))[:nb_words]


def choose_border_words(growing_grid: GrowingGrid, nb_words: int) -> list[int]:
    """The words closest to one end of the longest side : the only way to make the grid smaller."""
    nb_columns, nb_rows = growing_grid.get_sides()
    axis = 0 if nb_columns > nb_rows or (nb_columns == nb_rows and random.random() < 0.5) else 1
    from_start = random.random() < 0.5
    distances = {}
    for id_word, spot_key in growing_grid.spot_keys.items():
        first = spot_key[axis]
        last = first + (len(growing_grid.words[id_word]) - 1 if spot_key[2] == axis else 0)
        distances[id_word] = first - growing_grid.box[axis] if from_start else growing_grid.box[axis + 2] - last
    return sorted(distances, key=distances.get)[:nb_words]


def improve_growing_grid(growing_grid: GrowingGrid, max_stale_rounds: int, deadline: float) -> Tuple[GrowingGrid, int]:
    """Return the best grid found, and the number of rounds done."""
    nb_words = len(growing_grid.words)
    current = best = growing_grid
    best_score = best.get_score()
    nb_groups = best.count_groups()
    nb_rounds = 0
    stale_rounds = 0  # rounds since the last improvement of the best score
    while nb_words > 1 and stale_rounds < max_stale_rounds and time.perf_counter() < deadline:
        nb_rounds += 1
        # small changes first, bigger ones when the score doesn't improve anymore
        max_removed = IMPROVE_MIN_REMOVED + round(
            (IMPROVE_MAX_REMOVED - IMPROVE_MIN_REMOVED) * stale_rounds / max_stale_rounds
        )
        nb_removed = min(random.randint(2, max_removed), nb_words - 1)
        choose_words = random.choices([choose_weak_words, choose_area_words, choose_border_words], [50, 30, 20])[0]

        candidate = current.without(choose_words(current, nb_removed))
        place_remaining_words(candidate, IMPROVE_RANDOMNESS * random.random())
        score = candidate.get_score()

        stale_rounds += 1
        # a slightly worse grid is accepted, to not get stuck, but never one with more separate groups
        if score >= best_score - IMPROVE_TOLERANCE:
            candidate_nb_groups = candidate.count_groups()
            if candidate_nb_groups <= nb_groups:
                current = candidate
                nb_groups = candidate_nb_groups
                if score > best_score + 1e-9:
                    best, best_score = candidate, score
                    stale_rounds = 0
    return best, nb_rounds


def make_improved_growing_grid(
    words: list[str],
    allow_touching=False,
    size_weight=GROWING_GRID_SIZE_WEIGHT,
    time_limit=IMPROVE_TIME_LIMIT,
    letter_weight=0.0,
) -> Grid:
    start_time = time.perf_counter()
    end_time = start_time + time_limit
    # keep at least half of the time to improve the grids
    build_end_time = start_time + time_limit / 2
    growing_grids = make_growing_grids(
        words, allow_touching, size_weight, IMPROVE_NB_FIRST_GRIDS, build_end_time, letter_weight
    )
    growing_grids.sort(key=lambda growing_grid: growing_grid.get_score(), reverse=True)
    starting_grids = growing_grids[:IMPROVE_NB_STARTS]

    best = starting_grids[0]
    for id_start, growing_grid in enumerate(starting_grids):
        # share the remaining time between the remaining starting grids
        now = time.perf_counter()
        deadline = now + (end_time - now) / (len(starting_grids) - id_start)
        improved, nb_rounds = improve_growing_grid(growing_grid, IMPROVE_STALE_ROUNDS_PER_WORD * len(words), deadline)
        print(
            f"GRID {id_start} IMPROVED IN {nb_rounds} ROUNDS : {growing_grid.nb_crosses} -> {improved.nb_crosses} crosses, "
            f"size {growing_grid.get_sides()} -> {improved.get_sides()}"
        )
        if improved.get_score() > best.get_score():
            best = improved
    return best.to_grid()


# methods with a fixed grid size (methods 13 to 16 have their own functions)
GRID_MAKERS = {
    8: force_cross_grid_maker_check_final_grid_size_increase,
    10: grid_maker_best_cross,
    11: grid_maker_most_crosses,
    12: grid_maker_crosses_first,
}


def make_fixed_size_grid(available_words, size_heuristic, method, allow_touching) -> Grid:
    """Try to place all the words in a grid of a fixed size, and retry with a bigger one if they don't fit."""
    grid_maker = GRID_MAKERS[method]
    grid_nb_col, grid_nb_rows = get_grid_parameters(available_words)
    current_best_grid = None
    size_to_beat = math.inf

    aGridWasFound = False
    while not aGridWasFound:
        grid = Grid(grid_nb_col, grid_nb_rows)
        grid.set_available_spots = partial(set_available_spots_no_shuffle, grid)
        grid.set_available_spots(*grid.available_spots)
        start_time = time.time()
        current_best_grid, size_to_beat = grid_maker(
            grid, available_words, current_best_grid, size_to_beat, size_heuristic, allow_touching
        )
        end_time = time.time()
        if current_best_grid is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {grid_nb_col} {grid_nb_rows}")
        else:
            aGridWasFound = True
            print(f"BEST GRID FOUND HAS SCORE = {size_to_beat}")
            current_best_grid.print_grid()
            current_best_grid.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
        grid_nb_col += 1
        grid_nb_rows += 1
    return grid


def generate_crossword(
    words=None,
    size=None,
    size_heuristic="min_max_side",
    method=15,
    allow_touching=False,
    time_limit=IMPROVE_TIME_LIMIT,
):
    if words is None:
        available_words = words_loading()
    else:
        # same case and no accents, so that identical letters can cross
        available_words = [unidecode(word).upper() for word in words]
    if method == 13:
        grid = make_best_growing_grid(available_words, allow_touching)
        grid.print_grid()
    elif method == 14:
        grid = make_improved_growing_grid(available_words, allow_touching, time_limit=time_limit)
        grid.print_grid()
    elif method == 15:
        # method 14 + bonus for the letters kept free
        grid = make_improved_growing_grid(
            available_words, allow_touching, time_limit=time_limit, letter_weight=LETTER_WEIGHT
        )
        grid.print_grid()
    elif method == 16:
        # method 13 + bonus for the letters kept free
        grid = make_best_growing_grid(available_words, allow_touching, letter_weight=LETTER_WEIGHT)
        grid.print_grid()
    else:
        grid = make_fixed_size_grid(available_words, size_heuristic, method, allow_touching)

    print("\n")
    grid.get_grid_stats()

    # save grid as csv
    GRID_RESULT_FOLDER.mkdir(exist_ok=True)
    df = pd.DataFrame(grid.grid)
    df = df.replace(" ", pd.NA).dropna(how="all").dropna(axis=1, how="all")
    df.to_csv(GRID_RESULT_FOLDER / f"{size_heuristic}_res.csv", index=False, header=False)
    # return grid.grid
    return grid
