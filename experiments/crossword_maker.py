# import nltk
# from nltk.corpus import europarl_raw
# from nltk.tokenize import word_tokenize
# import spacy
# from spacy.lang.fr.examples import sentences
from abc import ABC
from functools import partial
import math
from pathlib import Path
import sys
import time
import pandas as pd
import random
import copy
import itertools
from unidecode import unidecode

# the web app folder, for crossword_maker_light.py
sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "app"))
from crossword_maker_light import GRID_RESULT_FOLDER, LETTER_WEIGHT, LEXIQUE_PATH, make_best_growing_grid, make_improved_growing_grid, place_words_crosses_first, place_words_most_crosses

# nlp = spacy.load("fr_core_news_sm")
# doc = nlp(sentences[0])
# print(doc.text)
# for token in doc:
#     print(token.text, token.pos_, token.dep_)

# nltk.download("europarl_raw")
# french_text = europarl_raw.french.raw()
# words = word_tokenize(french_text, language="french")


# ---------------------------------------------------------------
# PARAMETERS
# ---------------------------------------------------------------
# WORDS LOADING
NB_WORDS = 120
# NB_WORDS = 50
lexique = pd.read_csv(LEXIQUE_PATH, sep="\t")
words = lexique["ortho"].tolist()
print(f"Loaded {len(words)} words")
random.shuffle(words)
WORDS = words[:NB_WORDS]
accentless_words = []
for word in WORDS:
    accentless_words.append(unidecode(word))
WORDS = accentless_words
# WORDS = ["ascension", "adaptabilité", "emprisonnant"]
print(f"Keeping {NB_WORDS} words : {WORDS}")
max_word_size = max([len(word) for word in WORDS])

# GRID PARAMETERS
GRID_NB_ROWS = 20
GRID_NB_COLUMNS = 20
if GRID_NB_ROWS < max_word_size or GRID_NB_COLUMNS < max_word_size:
    # extra_ratio = 0.5
    extra_ratio = 0
    final_grid_size = round(max_word_size * (1 + extra_ratio))
    print(
        f"THE LONGEST WORD HAS {max_word_size} letters, the grid size will be updated from {GRID_NB_COLUMNS}x{GRID_NB_ROWS} to {final_grid_size}x{final_grid_size}"
    )
    GRID_NB_COLUMNS = final_grid_size
    GRID_NB_ROWS = final_grid_size
else:
    print(f"THE LONGEST WORD HAS {max_word_size} letters, the grid size will be {GRID_NB_COLUMNS}x{GRID_NB_ROWS}")

# METHOD TO MAKE CROSSWORD
# METHOD = 1  # iterate over all possible grid
# METHOD = 2  # dumb grid maker
# METHOD = 3  # dumb grid maker + shuffle spots
# METHOD = 4  # dumb grid maker + shuffle spots + increase grid size
# METHOD = 5  # force cross grid maker + shuffle spots + increase grid size
# METHOD = 6  # check that force_cross and dumb function find same min grid size
# METHOD = 7  # force cross grid maker without shuffling, only mixing h and v spots
# METHOD = 8  # force cross grid maker no shuffle + check grid_size increase
# METHOD = 9  # check best size heuristic for force_cross_grid_maker_check_final_grid_size_increase function
# METHOD = 11  # most real crosses, then smallest size increase
# METHOD = 12  # method 11 + longest words first + words that can't cross yet are retried after the others
# METHOD = 13  # no fixed grid size, the grid grows around the words, best of several tries
# METHOD = 14  # method 13 + remove a few words and place them again, until the score stops improving
# METHOD = 15  # method 14 + bonus for the spots that keep useful letters free
# METHOD = 16  # method 13 + bonus for the spots that keep useful letters free
METHOD = 10

# Can words be side by side or end to end ? (only used by methods 11 to 16, the others always allow it)
ALLOW_TOUCHING = False

SIZE_HEURISTIC = "nb_crosses"  # min_max_side, nb_cells, nb_crosses
CURRENT_BEST_GRID = None
SIZE_TO_BEAT = math.inf
# SIZE_TO_BEAT = -math.inf

# STATS
NB_BRANCH_CUT = 0
NB_LEAF_CUT = 0
NB_WORD_NOT_PLACED = 0
NB_REC = 0


# PRINT RUN STATS
def p_formula(w, nb_col, nb_rows):
    return nb_col * (nb_rows - len(w) + 1) + nb_rows * (nb_col - len(w) + 1)


def upper_bound_nb_possiblities(words, nb_columns, nb_rows):
    tot = 1
    for w in words:
        p = p_formula(w, nb_columns, nb_rows)
        # print("p_formula res ", p)
        tot *= p
    return tot


# NB POSSIBILITIES WITH PARAMETERS

nb_possibilities = upper_bound_nb_possiblities(WORDS, GRID_NB_COLUMNS, GRID_NB_ROWS)
print(f"max_word_size = {max_word_size}, GRID_SIZE = {GRID_NB_COLUMNS}x{GRID_NB_ROWS}")
print("RUN WITH PARAMETERS :")
print(f"NB WORDS : {NB_WORDS}")
print(f"GRID SIZE : {GRID_NB_COLUMNS}x{GRID_NB_ROWS}")
nb_possibilities_power = len(str(nb_possibilities)) - 1
# print(f"ESTIMATED NB POSSIBLE GRID : {'{:.2e}'.format(nb_possibilities)}")
print(f"ESTIMATED NB POSSIBLE GRID : 10^{nb_possibilities_power}")


# CLASSES
class Spot:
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


# abstract class
class Cell(ABC):
    def __init__(self, column_id: int, row_id: int):
        self.column_id = column_id
        self.row_id = row_id

    def __str__(self):
        return " "

    def __repr__(self):
        return self.__str__()


class EmptyCell(Cell):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)


class OccupiedCell(Cell):
    def __init__(self, letter: str, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.letter = letter

    def __str__(self):
        return self.letter


class PlacedWord:
    def __init__(self, word: str, spot: Spot):
        self.word = word
        self.spot = spot
        # self.occupied_cells = []
        # match spot.orientation:
        #     case 0:
        #         for column_id in list(range(spot.column_id, spot.column_id + len(word))):
        #             self.occupied_cells.append(Cell(column_id, spot.row_id, word[column_id - spot.column_id]))
        #     case 1:
        #         for row_id in list(range(spot.row_id, spot.row_id + len(word))):
        #             self.occupied_cells.append(Cell(spot.column_id, row_id, word[row_id - spot.row_id]))


class Grid:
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

    def get_size_increase_score(self, word: str, spot: Spot):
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

        if SIZE_HEURISTIC == "min_max_side":
            return max(nb_used_rows, nb_used_columns, nb_used_rows_2, nb_used_columns_2) - max(
                nb_used_rows, nb_used_columns
            )
        elif SIZE_HEURISTIC == "nb_cells":
            return nb_used_rows_2 * nb_used_columns_2 - nb_used_rows * nb_used_columns
        elif SIZE_HEURISTIC == "sum_side":
            return (nb_used_rows_2 + nb_used_columns_2) - (nb_used_rows + nb_used_columns)
        else:
            raise NotImplementedError(f"SIZE_HEURISTIC {SIZE_HEURISTIC} has not been implemented.")

    def get_biggest_final_grid_side(self):
        nb_used_rows, nb_used_columns = self.get_final_grid_size()
        return max(nb_used_rows, nb_used_columns)

    def get_nb_cells_final_grid(self):
        nb_used_rows, nb_used_columns = self.get_final_grid_size()
        return nb_used_rows * nb_used_columns

    def get_sum_side_size_final_grid(self):
        nb_used_rows, nb_used_columns = self.get_final_grid_size()
        return nb_used_rows + nb_used_columns

    def get_nb_crosses(self):
        h_words = [word for word in self.placed_words if word.spot.orientation == 0]
        v_words = [word for word in self.placed_words if word.spot.orientation == 1]
        nb_crosses = 0
        for h_word in h_words:
            for v_word in v_words:
                if h_word.spot.row_id in list(
                    range(v_word.spot.row_id, v_word.spot.row_id + len(v_word.word))
                ) and v_word.spot.column_id in list(
                    range(h_word.spot.column_id, h_word.spot.column_id + len(h_word.word))
                ):
                    nb_crosses += 1
        return nb_crosses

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


def check_size_heuristic(grid):
    global SIZE_TO_BEAT
    if SIZE_HEURISTIC == "nb_cells":
        size = grid.get_nb_cells_final_grid()
    elif SIZE_HEURISTIC == "min_max_side":
        size = grid.get_biggest_final_grid_side()
    elif SIZE_HEURISTIC == "sum_side":
        size = grid.get_sum_side_size_final_grid()
    elif SIZE_HEURISTIC == "nb_crosses":
        size = grid.get_nb_crosses()
    return size, size <= SIZE_TO_BEAT


def set_size_to_beat(size, grid):
    global SIZE_TO_BEAT, CURRENT_BEST_GRID
    if size < SIZE_TO_BEAT:
        SIZE_TO_BEAT = size
        CURRENT_BEST_GRID = copy.deepcopy(grid)
        print(f"BETTER GRID FOUND : score = {size}")


# ---------------------------------------------------------------
# METHOD 1 : BRUTEFORCE : ITERATE OVER ALL POSSIBLE GRID
# ---------------------------------------------------------------
def recursive_word_placement(grid, available_words):
    global NB_REC, NB_BRANCH_CUT, NB_LEAF_CUT, NB_WORD_NOT_PLACED
    NB_REC += 1
    available_words_copy = copy.deepcopy(available_words)
    word = available_words_copy.pop(0)
    row_spots, column_spots, all_spots = grid.available_spots
    isWordPlaced = False
    for spot in all_spots:
        if grid.check_valid_spot(word, spot):
            grid_copy = copy.deepcopy(grid)
            grid_copy.recursive_word_placement(word, spot)
            isWordPlaced = True
            # check if grid is already bigger than current best complete grid
            size, boolean = check_size_heuristic(grid_copy)
            if not boolean:
                # cut branch
                NB_BRANCH_CUT += 1
                continue
            else:
                if len(available_words_copy) == 0:
                    set_size_to_beat(size, grid_copy)
                    # cut branch
                    NB_LEAF_CUT += 1
                    continue
                else:
                    # continue branching
                    recursive_word_placement(grid_copy, available_words_copy)

    # the word cannot be placed in the current grid
    if not isWordPlaced:
        NB_WORD_NOT_PLACED += 1
        print(f"The word {word} could not be placed in grid")
        return None


# RUN METHOD 1
if METHOD == 1:
    grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
    available_words = WORDS
    start_time = time.time()
    recursive_word_placement(grid, available_words)
    end_time = time.time()
    if CURRENT_BEST_GRID is None:
        print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
    else:
        print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
        CURRENT_BEST_GRID.print_grid()
        CURRENT_BEST_GRID.get_grid_stats()
    print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
    print(
        f"COMPUTATION STATS : NB_REC={NB_REC} NB_BRANCH_CUT={NB_BRANCH_CUT} NB_LEAF_CUT={NB_LEAF_CUT} NB_WORD_NOT_PLACED={NB_WORD_NOT_PLACED}"
    )
    print("nb possibility ", nb_possibilities)


# ---------------------------------
# METHOD 2 : DUMB GRID MAKER
# ---------------------------------
def dumb_grid_maker(grid, available_words):
    # Create first grid to have a min born
    for id_word, word in enumerate(available_words):
        # print(f"Trying to place word n°{id_word} : {word}")
        row_spots, column_spots, all_spots = grid.available_spots
        isWordPlaced = False
        for spot in all_spots:
            if grid.check_valid_spot(word, spot):
                grid.place_word(word, spot)
                isWordPlaced = True
                break
        if not isWordPlaced:
            return None
    size, boolean = check_size_heuristic(grid)
    set_size_to_beat(size, grid)


# RUN METHOD 2
if METHOD == 2:
    grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
    available_words = WORDS
    start_time = time.time()
    dumb_grid_maker(grid, available_words)
    end_time = time.time()
    # grid.print_grid()
    # grid.get_grid_stats()
    if CURRENT_BEST_GRID is None:
        print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
    else:
        print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
        CURRENT_BEST_GRID.print_grid()
        CURRENT_BEST_GRID.get_grid_stats()
    print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")


# -----------------------------------------------------
# METHOD 3 : DUMB GRID MAKER but spots order randomized
# -----------------------------------------------------
def set_available_spots_shuffle(self, row_spots, column_spots, all_spots):
    random.shuffle(all_spots)
    self.available_spots = row_spots, column_spots, all_spots


# RUN METHOD 3
if METHOD == 3:
    grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
    grid.set_available_spots = partial(set_available_spots_shuffle, grid)
    row_spots, column_spots, all_spots = grid.available_spots
    random.shuffle(row_spots)
    random.shuffle(column_spots)
    random.shuffle(all_spots)
    grid.available_spots = row_spots, column_spots, all_spots
    available_words = WORDS
    start_time = time.time()
    dumb_grid_maker(grid, available_words)
    end_time = time.time()
    # grid.print_grid()
    # grid.get_grid_stats()
    if CURRENT_BEST_GRID is None:
        print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
    else:
        print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
        CURRENT_BEST_GRID.print_grid()
        CURRENT_BEST_GRID.get_grid_stats()
    print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")

# --------------------------------------------------------------------------------------------
# METHOD 4 : DUMB GRID MAKER + spots order randomized + INCREASE GRID SIZE IF NO GRID IS FOUND
# --------------------------------------------------------------------------------------------
# RUN METHOD 4
if METHOD == 4:
    aGridWasFound = False
    while not aGridWasFound:
        grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
        grid.set_available_spots = partial(set_available_spots_shuffle, grid)
        row_spots, column_spots, all_spots = grid.available_spots
        random.shuffle(row_spots)
        random.shuffle(column_spots)
        random.shuffle(all_spots)
        grid.available_spots = row_spots, column_spots, all_spots
        available_words = WORDS
        start_time = time.time()
        dumb_grid_maker(grid, available_words)
        end_time = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            aGridWasFound = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
        GRID_NB_COLUMNS += 1
        GRID_NB_ROWS += 1


# --------------------------------------------------------------------------------------------
# METHOD 5 : FORCE CROSS GRID MAKER + spots order randomized + INCREASE GRID SIZE IF NO GRID IS FOUND
# --------------------------------------------------------------------------------------------
def force_cross_grid_maker(grid, available_words):
    # Create first grid to have a min born
    for id_word, word in enumerate(available_words):
        # print(f"Trying to place word n°{id_word} : {word}")
        row_spots, column_spots, all_spots = grid.available_spots
        isWordPlaced = False
        valid_spots = []
        for spot in all_spots:
            isInbound = grid.check_if_spot_is_inbound(word, spot)
            if isInbound:
                isValidForCrosses, isACross = grid.check_if_spot_is_valid_regarding_crosses(word, spot)
                if isValidForCrosses:
                    valid_spots.append(spot)
                    if isACross:
                        grid.place_word(word, spot)
                        isWordPlaced = True
                        break
        if not isWordPlaced and len(valid_spots) > 0:
            first_valid_spot = valid_spots.pop(0)
            grid.place_word(word, first_valid_spot)
            isWordPlaced = True
        if not isWordPlaced:
            return None
    size, boolean = check_size_heuristic(grid)
    set_size_to_beat(size, grid)


# RUN METHOD 5
if METHOD == 5:
    aGridWasFound = False
    while not aGridWasFound:
        grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
        grid.set_available_spots = partial(set_available_spots_shuffle, grid)
        row_spots, column_spots, all_spots = grid.available_spots
        random.shuffle(row_spots)
        random.shuffle(column_spots)
        random.shuffle(all_spots)
        grid.available_spots = row_spots, column_spots, all_spots
        available_words = WORDS
        start_time = time.time()
        force_cross_grid_maker(grid, available_words)
        end_time = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            aGridWasFound = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
        GRID_NB_COLUMNS += 1
        GRID_NB_ROWS += 1

# --------------------------------------------------------------------------------------------
# METHOD 6 : VERIFY THAT force_cross and dumb function find the same min grid size
# --------------------------------------------------------------------------------------------
# RUN METHOD 6
if METHOD == 6:
    # aGridWasFound = False
    force_cross_found_a_grid = False
    dumb_found_a_grid = False
    while not (force_cross_found_a_grid or dumb_found_a_grid):
        grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
        grid.set_available_spots = partial(set_available_spots_shuffle, grid)
        row_spots, column_spots, all_spots = grid.available_spots
        random.shuffle(row_spots)
        random.shuffle(column_spots)
        random.shuffle(all_spots)
        grid.available_spots = row_spots, column_spots, all_spots
        available_words = WORDS

        # run force_cross
        start_time = time.time()
        force_cross_grid_maker(grid, available_words)
        end_time = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            force_cross_found_a_grid = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")

        # run dumb
        CURRENT_BEST_GRID = None
        SIZE_TO_BEAT = math.inf
        start_time_dumb = time.time()
        dumb_grid_maker(grid, available_words)
        end_time_dumb = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            dumb_found_a_grid = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")

        GRID_NB_COLUMNS += 1
        GRID_NB_ROWS += 1
    print(
        f"\nForce_cross {'✅ found' if force_cross_found_a_grid else '❌ did not find'} a grid of size {GRID_NB_COLUMNS}x{GRID_NB_ROWS}."
    )
    print(
        f"Dumb {'✅ found' if dumb_found_a_grid else '❌ did not find'} a grid of size {GRID_NB_COLUMNS}x{GRID_NB_ROWS}."
    )


# --------------------------------------------------------------------------------------------
# METHOD 7 : force_cross without shuffling spots (to target top left corner spots first)
# --------------------------------------------------------------------------------------------
def set_available_spots_no_shuffle(self, row_spots, column_spots, all_spots):
    match random.randint(0, 1):
        case 0:
            all_spots = list(itertools.chain.from_iterable(zip(row_spots, column_spots)))
        case 1:
            all_spots = list(itertools.chain.from_iterable(zip(column_spots, row_spots)))
    self.available_spots = row_spots, column_spots, all_spots


# RUN METHOD 7
if METHOD == 7:

    aGridWasFound = False
    while not aGridWasFound:
        grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
        grid.set_available_spots = partial(set_available_spots_no_shuffle, grid)
        # row_spots, column_spots, all_spots = grid.available_spots
        # grid.set_available_spots(row_spots, column_spots, all_spots)
        grid.set_available_spots(*grid.available_spots)
        available_words = WORDS
        start_time = time.time()
        force_cross_grid_maker(grid, available_words)
        end_time = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            aGridWasFound = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
        GRID_NB_COLUMNS += 1
        GRID_NB_ROWS += 1


# --------------------------------------------------------------------------------------------------
# METHOD 8 : force_cross no shuffle + prioritize the spot that least increase the final_grid_size
# --------------------------------------------------------------------------------------------------
def force_cross_grid_maker_check_final_grid_size_increase(grid, available_words):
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
                    size_increase_score = grid.get_size_increase_score(word, spot)
                    valid_spots.append([spot, size_increase_score, False])
                    if isACross:
                        valid_spots.append([spot, size_increase_score, True])
                    else:
                        valid_spots.append([spot, size_increase_score, False])
        if len(valid_spots) == 0:
            return None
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
    size, boolean = check_size_heuristic(grid)
    set_size_to_beat(size, grid)


# RUN METHOD 8
if METHOD == 8:
    aGridWasFound = False
    while not aGridWasFound:
        grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
        grid.set_available_spots = partial(set_available_spots_no_shuffle, grid)
        # row_spots, column_spots, all_spots = grid.available_spots
        # grid.set_available_spots(row_spots, column_spots, all_spots)
        grid.set_available_spots(*grid.available_spots)
        available_words = WORDS
        start_time = time.time()
        force_cross_grid_maker_check_final_grid_size_increase(grid, available_words)
        end_time = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            aGridWasFound = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
        GRID_NB_COLUMNS += 1
        GRID_NB_ROWS += 1


# --------------------------------------------------------------------------------------------------
# METHOD 9 : check best size_heuristic for force_cross_grid_maker_check_final_grid_size_increase function
# --------------------------------------------------------------------------------------------------
# RUN METHOD 9
if METHOD == 9:

    starting_nb_columns = GRID_NB_COLUMNS
    starting_nb_rows = GRID_NB_ROWS
    best_grid_pre_heuristic = {}
    for heuristic in ["min_max_side", "nb_cells", "sum_side"]:
        SIZE_HEURISTIC = heuristic
        GRID_NB_COLUMNS = starting_nb_columns
        GRID_NB_ROWS = starting_nb_rows
        CURRENT_BEST_GRID = None
        SIZE_TO_BEAT = math.inf

        aGridWasFound = False
        while not aGridWasFound:
            grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
            grid.set_available_spots = partial(set_available_spots_no_shuffle, grid)
            grid.set_available_spots(*grid.available_spots)
            available_words = WORDS
            start_time = time.time()
            force_cross_grid_maker_check_final_grid_size_increase(grid, available_words)
            end_time = time.time()
            if CURRENT_BEST_GRID is None:
                print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
            else:
                aGridWasFound = True
                print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
                CURRENT_BEST_GRID.print_grid()
                CURRENT_BEST_GRID.get_grid_stats()
            print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
            GRID_NB_COLUMNS += 1
            GRID_NB_ROWS += 1

        best_grid_pre_heuristic[heuristic] = grid

    print("\n")
    for heuristic in best_grid_pre_heuristic:
        print(f"BEST GRID FOR HEURISTIC {heuristic}")
        best_grid_pre_heuristic[heuristic].get_grid_stats()

        # save grid as csv
        GRID_RESULT_FOLDER.mkdir(exist_ok=True)
        df = pd.DataFrame(best_grid_pre_heuristic[heuristic].grid)
        df = df.replace(" ", pd.NA).dropna(how="all").dropna(axis=1, how="all")
        df.to_csv(GRID_RESULT_FOLDER / f"{heuristic}_res.csv", index=False, header=False)

# for grid_res in Path("grid_result").iterdir():
#     if not grid_res.is_file():
#         continue
#     if not grid_res.suffix == ".csv":
#         continue
#     df = pd.read_csv(grid_res)
#     df = df.replace(" ", pd.NA).dropna(how="all").dropna(axis=1, how="all")
#     df.to_csv(grid_res, index=False, header=False)


# --------------------------------------------------------------------------------------------------
# METHOD 10 : check best size_heuristic for grid_maker_best_cross function
# --------------------------------------------------------------------------------------------------
# RUN METHOD 10
def grid_maker_best_cross(grid, available_words, spot_scoring_function, spot_ranking_function):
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
                    spot_score = spot_scoring_function(grid, word, spot)
                    valid_spots.append([spot, spot_score, isACross])
        if len(valid_spots) == 0:
            return None
        else:
            spot = spot_ranking_function(valid_spots)
            grid.place_word(word, spot)
    size, boolean = check_size_heuristic(grid)
    set_size_to_beat(size, grid)


def spot_scoring_nb_crosses(grid, word, spot):
    nb_crosses = 0
    for w in grid.placed_words:
        if w.spot.orientation != spot.orientation:
            if spot.orientation == 0:
                h_word, h_spot, v_word, v_spot = word, spot, w.word, w.spot
            else:
                h_word, h_spot, v_word, v_spot = w.word, w.spot, word, spot
            # the words really meet only if each one reaches the line of the other
            if (
                v_spot.row_id <= h_spot.row_id < v_spot.row_id + len(v_word)
                and h_spot.column_id <= v_spot.column_id < h_spot.column_id + len(h_word)
            ):
                nb_crosses += 1
    return -nb_crosses


def spot_ranking_function(valid_spots):
    bestCrossScore = math.inf
    bestCrossSpot = None
    bestNonCrossScore = math.inf
    bestNonCrossSpot = None
    for spot, spot_score, isCross in valid_spots:
        if isCross:
            if bestCrossScore > spot_score:
                bestCrossScore = spot_score
                bestCrossSpot = spot
        else:
            if bestNonCrossScore > spot_score:
                bestNonCrossScore = spot_score
                bestNonCrossSpot = spot
    if bestCrossScore <= bestNonCrossScore:
        spot = bestCrossSpot
    else:
        spot = bestNonCrossSpot
    return spot


def spot_ranking_min_score(valid_spots):
    bestScore = math.inf
    bestSpot = None
    for spot, spot_score, isCross in valid_spots:
        if bestScore > spot_score:
            bestScore = spot_score
            bestSpot = spot
    return bestSpot


def spot_ranking_max_score(valid_spots):
    bestScore = -math.inf
    bestSpot = None
    for spot, spot_score, isCross in valid_spots:
        if bestScore < spot_score:
            bestScore = spot_score
            bestSpot = spot
    return bestSpot


if METHOD == 10:
    aGridWasFound = False
    while not aGridWasFound:
        grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
        grid.set_available_spots = partial(set_available_spots_no_shuffle, grid)
        # row_spots, column_spots, all_spots = grid.available_spots
        # grid.set_available_spots(row_spots, column_spots, all_spots)
        grid.set_available_spots(*grid.available_spots)
        available_words = WORDS
        start_time = time.time()
        grid_maker_best_cross(grid, available_words, spot_scoring_nb_crosses, spot_ranking_min_score)
        end_time = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            aGridWasFound = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
        GRID_NB_COLUMNS += 1
        GRID_NB_ROWS += 1


# --------------------------------------------------------------------------------------------------
# METHOD 11 : most real crosses, then smallest size increase
# --------------------------------------------------------------------------------------------------
# the word placement is in crossword_maker_light.py, so that the webpage uses exactly the same code
def grid_maker_most_crosses(grid, available_words):
    if not place_words_most_crosses(grid, available_words, ALLOW_TOUCHING):
        return None
    size, boolean = check_size_heuristic(grid)
    set_size_to_beat(size, grid)


# RUN METHOD 11
if METHOD == 11:
    aGridWasFound = False
    while not aGridWasFound:
        grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
        grid.set_available_spots = partial(set_available_spots_no_shuffle, grid)
        # row_spots, column_spots, all_spots = grid.available_spots
        # grid.set_available_spots(row_spots, column_spots, all_spots)
        grid.set_available_spots(*grid.available_spots)
        available_words = WORDS
        start_time = time.time()
        grid_maker_most_crosses(grid, available_words)
        end_time = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            aGridWasFound = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
        GRID_NB_COLUMNS += 1
        GRID_NB_ROWS += 1


# --------------------------------------------------------------------------------------------------
# METHOD 12 : method 11 + longest words first + words that can't cross yet are retried after the others
# --------------------------------------------------------------------------------------------------
def grid_maker_crosses_first(grid, available_words):
    if not place_words_crosses_first(grid, available_words, ALLOW_TOUCHING):
        return None
    size, boolean = check_size_heuristic(grid)
    set_size_to_beat(size, grid)


# RUN METHOD 12
if METHOD == 12:
    aGridWasFound = False
    while not aGridWasFound:
        grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
        grid.set_available_spots = partial(set_available_spots_no_shuffle, grid)
        # row_spots, column_spots, all_spots = grid.available_spots
        # grid.set_available_spots(row_spots, column_spots, all_spots)
        grid.set_available_spots(*grid.available_spots)
        available_words = WORDS
        start_time = time.time()
        grid_maker_crosses_first(grid, available_words)
        end_time = time.time()
        if CURRENT_BEST_GRID is None:
            print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
        else:
            aGridWasFound = True
            print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
            CURRENT_BEST_GRID.print_grid()
            CURRENT_BEST_GRID.get_grid_stats()
        print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
        GRID_NB_COLUMNS += 1
        GRID_NB_ROWS += 1


# --------------------------------------------------------------------------------------------------
# METHOD 13 : no fixed grid size, the grid grows in any direction, and the best of several grids is kept
# --------------------------------------------------------------------------------------------------
# the settings (GROWING_GRID_...) and the code are in crossword_maker_light.py
# RUN METHOD 13
if METHOD == 13:
    start_time = time.time()
    CURRENT_BEST_GRID = make_best_growing_grid(WORDS, ALLOW_TOUCHING)
    end_time = time.time()
    CURRENT_BEST_GRID.print_grid()
    CURRENT_BEST_GRID.get_grid_stats()
    print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")


# --------------------------------------------------------------------------------------------------
# METHOD 14 : improve the best grids of method 13, by removing a few words and placing them again
# --------------------------------------------------------------------------------------------------
# the settings (IMPROVE_...) and the code are in crossword_maker_light.py
# RUN METHOD 14
if METHOD == 14:
    start_time = time.time()
    CURRENT_BEST_GRID = make_improved_growing_grid(WORDS, ALLOW_TOUCHING)
    end_time = time.time()
    CURRENT_BEST_GRID.print_grid()
    CURRENT_BEST_GRID.get_grid_stats()
    print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")


# --------------------------------------------------------------------------------------------------
# METHOD 15 : method 14 + bonus for the spots that keep useful letters free
# --------------------------------------------------------------------------------------------------
# the settings (LETTER_...) and the code are in crossword_maker_light.py
# RUN METHOD 15
if METHOD == 15:
    start_time = time.time()
    CURRENT_BEST_GRID = make_improved_growing_grid(WORDS, ALLOW_TOUCHING, letter_weight=LETTER_WEIGHT)
    end_time = time.time()
    CURRENT_BEST_GRID.print_grid()
    CURRENT_BEST_GRID.get_grid_stats()
    print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")


# --------------------------------------------------------------------------------------------------
# METHOD 16 : method 13 + bonus for the spots that keep useful letters free
# --------------------------------------------------------------------------------------------------
# the settings (LETTER_...) and the code are in crossword_maker_light.py
# RUN METHOD 16
if METHOD == 16:
    start_time = time.time()
    CURRENT_BEST_GRID = make_best_growing_grid(WORDS, ALLOW_TOUCHING, letter_weight=LETTER_WEIGHT)
    end_time = time.time()
    CURRENT_BEST_GRID.print_grid()
    CURRENT_BEST_GRID.get_grid_stats()
    print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
