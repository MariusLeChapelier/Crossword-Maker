from abc import ABC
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


# ---------------------------------------------------------------
# PARAMETERS
# ---------------------------------------------------------------
## WORDS LOADING
def words_loading(file_path="Lexique383.tsv", nb_words=50) -> list[str]:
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


def pick_random_words(nb_words: int, excluded_words: list[str], file_path="Lexique383.tsv") -> list[str]:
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
# METHOD 8 : force_cross no shuffle + prioritize the spot that least increase the final_grid_size
# --------------------------------------------------------------------------------------------------
def force_cross_grid_maker_check_final_grid_size_increase(
    grid, available_words, current_best_grid, size_to_beat, size_heuristic
) -> Tuple[Grid, int]:
    # Create first grid to have a min born
    for id_word, word in enumerate(available_words):
        # print(f"Trying to place word n°{id_word} : {word}")
        row_spots, column_spots, all_spots = grid.available_spots
        valid_spots = []
        for spot in all_spots:
            isInbound = grid.check_if_spot_is_inbound(word, spot)
            if isInbound:
                isValidForCrosses, isACross = grid.check_if_spot_is_valid_regarding_crosses(word, spot)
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
# METHOD 11 : most real crosses, then smallest size increase, and words never touch side by side
# --------------------------------------------------------------------------------------------------
def get_spot_cells(word: str, spot: Spot) -> list[Tuple[int, int]]:
    if spot.orientation == 0:
        return [(spot.column_id + i, spot.row_id) for i in range(len(word))]
    return [(spot.column_id, spot.row_id + i) for i in range(len(word))]


def find_most_crosses_spot(grid, word: str) -> Spot | None:
    """
    Return the spot with the most real crosses. Ties are broken by the smallest increase of the
    longest side of the used area, then of its number of cells. Return None if the word fits nowhere.

    All the spots are checked (not grid.available_spots) : the rules below already reject the used ones.
    """
    letters = {}  # (column_id, row_id) -> letter
    cells_per_orientation = {0: set(), 1: set()}
    for placed_word in grid.placed_words:
        cells = get_spot_cells(placed_word.word, placed_word.spot)
        letters.update(zip(cells, placed_word.word))
        cells_per_orientation[placed_word.spot.orientation].update(cells)

    # used area before placing the word
    used_columns = []
    used_rows = []
    if letters:
        used_columns = [min(col for col, _ in letters), max(col for col, _ in letters)]
        used_rows = [min(row for _, row in letters), max(row for _, row in letters)]

    best_score = None
    best_spot = None
    for orientation in (0, 1):
        # step along the word, and step to the cells on its sides
        d_col, d_row = (1, 0) if orientation == 0 else (0, 1)
        max_column_id = grid.nb_columns - (len(word) if orientation == 0 else 1)
        max_row_id = grid.nb_rows - (len(word) if orientation == 1 else 1)
        for column_id in range(max_column_id + 1):
            for row_id in range(max_row_id + 1):
                spot = Spot(column_id, row_id, orientation)
                cells = get_spot_cells(word, spot)
                first, last = cells[0], cells[-1]

                # the cells just before and just after the word must be empty
                if (first[0] - d_col, first[1] - d_row) in letters or (last[0] + d_col, last[1] + d_row) in letters:
                    continue

                nb_crosses = 0
                is_valid = True
                for (col, row), letter in zip(cells, word):
                    if (col, row) in letters:
                        # must be the same letter, and not overlap a word of the same orientation
                        if letters[(col, row)] != letter or (col, row) in cells_per_orientation[orientation]:
                            is_valid = False
                            break
                        nb_crosses += 1
                    elif (col + d_row, row + d_col) in letters or (col - d_row, row - d_col) in letters:
                        # touches another word side by side
                        is_valid = False
                        break
                if not is_valid:
                    continue

                nb_used_columns = max([last[0], *used_columns]) - min([first[0], *used_columns]) + 1
                nb_used_rows = max([last[1], *used_rows]) - min([first[1], *used_rows]) + 1
                # the size before is the same for every spot, so comparing sizes after = comparing increases
                score = (-nb_crosses, max(nb_used_columns, nb_used_rows), nb_used_columns * nb_used_rows)
                if best_score is None or score < best_score:
                    best_score = score
                    best_spot = spot
    return best_spot


def grid_maker_most_crosses(grid, available_words, current_best_grid, size_to_beat, size_heuristic) -> Tuple[Grid, int]:
    for word in available_words:
        spot = find_most_crosses_spot(grid, word)
        if spot is None:
            return None, math.inf
        grid.place_word(word, spot)
    size, _ = check_size_heuristic(grid, size_to_beat, size_heuristic)
    return set_size_to_beat(size, grid, current_best_grid, size_to_beat)


GRID_MAKERS = {
    8: force_cross_grid_maker_check_final_grid_size_increase,
    11: grid_maker_most_crosses,
}


def generate_crossword(words=None, size=None, size_heuristic="min_max_side", method=11):
    grid_maker = GRID_MAKERS[method]
    if words is None:
        available_words = words_loading()
    else:
        # same case and no accents, so that identical letters can cross
        available_words = [unidecode(word).upper() for word in words]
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
            grid, available_words, current_best_grid, size_to_beat, size_heuristic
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

    print("\n")
    grid.get_grid_stats()

    # save grid as csv
    grid_save_path = "grid_result/"
    Path(grid_save_path).mkdir(exist_ok=True)
    df = pd.DataFrame(grid.grid)
    df = df.replace(" ", pd.NA).dropna(how="all").dropna(axis=1, how="all")
    df.to_csv(f"{grid_save_path}{size_heuristic}_res.csv", index=False, header=False)
    # return grid.grid
    return grid
