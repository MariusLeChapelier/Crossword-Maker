# import nltk
# from nltk.corpus import europarl_raw
# from nltk.tokenize import word_tokenize
# import spacy
# from spacy.lang.fr.examples import sentences
from abc import ABC
import math
import time
import pandas as pd
import random
import copy

## PARAMETERS
# GRID_NB_ROWS = 15
# GRID_NB_COLUMNS = 15
GRID_NB_ROWS = 10
GRID_NB_COLUMNS = 10
NB_WORDS = 3
SIZE_HEURISTIC = "min_max_side"  # min_max_side, nb_cells

# nlp = spacy.load("fr_core_news_sm")
# doc = nlp(sentences[0])
# print(doc.text)
# for token in doc:
#     print(token.text, token.pos_, token.dep_)

# nltk.download("europarl_raw")
# french_text = europarl_raw.french.raw()
# words = word_tokenize(french_text, language="french")

# lexique = pd.read_csv("Lexique383.tsv", sep="\t")
# words = lexique["ortho"].tolist()
# print(f"Loaded {len(words)} words")
# random.shuffle(words)
# WORDS = words[:NB_WORDS]
WORDS = ["ascension", "adaptabilité", "emprisonnant"]
print(f"Keeping {NB_WORDS} words : {WORDS}")


## CLASSES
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


class EmptyCell(Cell):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, **kwargs)


class OccupiedCell(Cell):
    def __init__(self, letter: str, *args, **kwargs):
        super().__init__(*args, **kwargs)
        self.letter = letter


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

    def check_cross(self, grid_column_id: int, grid_row_id: int, letter: str) -> bool:
        return (
            isinstance(self.grid[grid_column_id][grid_row_id], EmptyCell)
            or self.grid[grid_column_id][grid_row_id].letter == letter
        )

    def check_valid_spot(self, word: str, spot: Spot) -> bool:
        row_spots, column_spots, all_spots = self.available_spots
        list_eq = [spot.__eq__(av_spot) for av_spot in all_spots]
        # check if spot is in available_spots
        isInAvailableSpots = any(list_eq)
        if not isInAvailableSpots:
            return False

        # check if out of bounds
        match spot.orientation:
            case 0:
                isInbounds = spot.column_id + len(word) <= self.nb_columns
            case 1:
                isInbounds = spot.row_id + len(word) <= self.nb_rows
        if not isInbounds:
            return False

        # check if word crosses placed_word with different letters
        match spot.orientation:
            case 0:
                for column_id in range(spot.column_id, spot.column_id + len(word)):
                    if not self.check_cross(column_id, spot.row_id, word[column_id - spot.column_id]):
                        return False
            case 1:
                for row_id in range(spot.row_id, spot.row_id + len(word)):
                    if not self.check_cross(spot.column_id, row_id, word[row_id - spot.row_id]):
                        return False
        return True

    def place_word(self, word: str, spot: Spot) -> None:
        assert self.check_valid_spot(word, spot)

        # remove spots from available spots
        # del_acolumn_spots =[]
        row_spots, column_spots, _ = self.available_spots
        match spot.orientation:
            case 0:
                for id_spot, row_spot in enumerate(row_spots):
                    if row_spot.row_id == spot.row_id and row_spot.column_id in list(range(spot.column_id, len(word))):
                        row_spots.pop(id_spot)
            case 1:
                for id_spot, column_spot in enumerate(column_spots):
                    if column_spot.column_id == spot.column_id and column_spot.row_id in list(
                        range(spot.row_id, len(word))
                    ):
                        column_spots.pop(id_spot)
        self.available_spots = row_spots, column_spots, row_spots + column_spots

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

    def get_grid_min_max(self):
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

    def get_grid_min_max_side(self):
        nb_used_rows, nb_used_columns = self.get_grid_min_max()
        return max(nb_used_rows, nb_used_columns)

    def get_grid_stats(self):
        nb_used_rows, nb_used_columns = self.get_grid_min_max()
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


# ---------------------
# METHOD 1 : BRUTEFORCE
# ---------------------
# first_grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)

# # Create first grid to have a min born
# for id_word, word in enumerate(WORDS):
#     print(f"Trying to place word n°{id_word} : {word}")
#     row_spots, column_spots, all_spots = first_grid.available_spots
#     isWordPlaced = False
#     for spot in all_spots:
#         if first_grid.check_valid_spot(word, spot):
#             first_grid.place_word(word, spot)
#             isWordPlaced = True
#             break
#     if not isWordPlaced:
#         raise NotImplementedError(f"The word n°{id_word} : {word} could not be placed in grid")

# first_grid.print_grid()
# nb_used_rows, nb_used_columns, nb_horizontal_words, nb_vertical_words, nb_crosses = first_grid.get_grid_stats()

## START FROM FIRST GRID
# CURRENT_BEST_GRID = first_grid
# if SIZE_HEURISTIC == "nb_cells":
#     SIZE_TO_BEAT = nb_used_rows * nb_used_columns
# elif SIZE_HEURISTIC == "min_max_side":
#     SIZE_TO_BEAT = max(nb_used_rows, nb_used_columns)
# else:
#     raise NotImplementedError(f"Unknown size heuristic : {SIZE_HEURISTIC}")

## START FROM ZERO
CURRENT_BEST_GRID = None
SIZE_TO_BEAT = math.inf
NB_BRANCH_CUT = 0
NB_LEAF_CUT = 0
NB_WORD_NOT_PLACED = 0
NB_REC = 0


def check_size_heuristic(grid):
    global SIZE_TO_BEAT
    # if SIZE_HEURISTIC == "nb_cells":
    #     size_to_beat = nb_used_rows * nb_used_columns
    if SIZE_HEURISTIC == "min_max_side":
        size = grid.get_grid_min_max_side()
        return size, size <= SIZE_TO_BEAT


def set_size_to_beat(size, grid):
    global SIZE_TO_BEAT, CURRENT_BEST_GRID
    if size < SIZE_TO_BEAT:
        SIZE_TO_BEAT = size
        CURRENT_BEST_GRID = copy.deepcopy(grid)
        print(f"BETTER GRID FOUND : score = {size}")


def place_word(grid, available_words):
    global NB_REC, NB_BRANCH_CUT, NB_LEAF_CUT, NB_WORD_NOT_PLACED
    NB_REC += 1
    available_words_copy = copy.deepcopy(available_words)
    word = available_words_copy.pop(0)
    row_spots, column_spots, all_spots = grid.available_spots
    isWordPlaced = False
    for spot in all_spots:
        if grid.check_valid_spot(word, spot):
            grid_copy = copy.deepcopy(grid)
            grid_copy.place_word(word, spot)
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
                    place_word(grid_copy, available_words_copy)

    # the word cannot be placed in the current grid
    if not isWordPlaced:
        NB_WORD_NOT_PLACED += 1
        print(f"The word {word} could not be placed in grid")
        return None


def p_formula(w, nb_col, nb_rows):
    return nb_col * (nb_rows - len(w) + 1) + nb_rows * (nb_col - len(w) + 1)


def upper_bound_nb_possiblities(words, grid):
    tot = 1
    for w in words:
        p = p_formula(w, grid.nb_columns, grid.nb_rows)
        print("p_formula res ", p)
        tot *= p
    return tot


## ITERATE OVER ALL POSSIBLE GRID
max_word_size = max([len(word) for word in WORDS])
# extra_ratio = 0.5
extra_ratio = 0
GRID_NB_COLUMNS = round(max_word_size * (1 + extra_ratio))
GRID_NB_ROWS = round(max_word_size * (1 + extra_ratio))


grid = Grid(GRID_NB_COLUMNS, GRID_NB_ROWS)
nb_spots = GRID_NB_COLUMNS * GRID_NB_ROWS * 2
nb_possibilities = upper_bound_nb_possiblities(WORDS, grid)
print(f"max_word_size = {max_word_size}, GRID_SIZE = {GRID_NB_COLUMNS}x{GRID_NB_ROWS}")
print("nb possibility ", nb_possibilities)
available_words = WORDS
start_time = time.time()
place_word(grid, available_words)
end_time = time.time()
if CURRENT_BEST_GRID is None:
    print(f"NO GRID WAS FOUND WITH THIS GRID SIZE {GRID_NB_COLUMNS} {GRID_NB_ROWS}")
else:
    print(f"BEST GRID FOUND HAS SCORE = {SIZE_TO_BEAT}")
    CURRENT_BEST_GRID.print_grid()
    CURRENT_BEST_GRID.get_grid_stats()
print(f"COMPUTATION TIME : {end_time - start_time:.2f}s")
NB_REC, NB_BRANCH_CUT, NB_LEAF_CUT, NB_WORD_NOT_PLACED
print(
    f"COMPUTATION STATS : NB_REC={NB_REC} NB_BRANCH_CUT={NB_BRANCH_CUT} NB_LEAF_CUT={NB_LEAF_CUT} NB_WORD_NOT_PLACED={NB_WORD_NOT_PLACED}"
)
print("nb possibility ", nb_possibilities)
