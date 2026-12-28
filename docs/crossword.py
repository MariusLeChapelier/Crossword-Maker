"""
Crossword generator for the GitHub page (runs in the browser with Pyodide).
Same algorithm as method 15 of crossword_maker_light.py : build several grids that grow around their words,
then improve the best ones by removing a few words and placing them again.
"""

from collections import Counter
import json
import math
import random
import time

# score of a grid = nb crosses - SIZE_WEIGHT * longest side
SIZE_WEIGHT = 0.15
RANDOMNESS = 0.4  # maximum random bonus of a spot, so that the grids are different
NB_FIRST_GRIDS = 30
NB_IMPROVED_GRIDS = 3
MIN_REMOVED, MAX_REMOVED = 3, 10  # words removed at each round
TOLERANCE = 1.0  # accept a grid if its score is not lower than the best one by more than this
STALE_ROUNDS_PER_WORD = 10  # stop after this number of rounds (x number of words) without improvement
LETTER_WEIGHT = 0.25  # maximum bonus for the letters kept free
LETTER_VALUE_FOR_MAX_BONUS = 10


def get_cells(word, col, row, orientation):  # orientation : 0 = horizontal, 1 = vertical
    if orientation == 0:
        return [(col + i, row) for i in range(len(word))]
    return [(col, row + i) for i in range(len(word))]


class GrowingGrid:
    """Words placed on an unlimited plane, with the possible crossing spots of the remaining words."""

    def __init__(self, words, allow_touching):
        self.words = words
        self.allow_touching = allow_touching
        self.spot_keys = {}  # id_word of the placed words -> (col, row, orientation)
        self.nb_crosses = 0
        self.letters = {}  # (col, row) -> letter
        self.used_cells = {0: set(), 1: set()}  # orientation -> cells
        self.box = None  # min col, min row, max col, max row
        self.useful_letters = Counter("".join(words))
        self.only_remaining_letters = True
        self.letter_changes = {}  # (id_word, spot_key) -> result of get_letter_changes
        self.set_remaining_words(range(len(words)))

    def set_remaining_words(self, ids):
        self.crossing_spots = {id_word: {} for id_word in ids}  # id_word -> {spot_key: nb crosses}
        self.letter_positions = {}  # letter -> [(id_word, position in the word)]
        for id_word in ids:
            for position, letter in enumerate(self.words[id_word]):
                self.letter_positions.setdefault(letter, []).append((id_word, position))

    def get_box_with(self, word, col, row, orientation):
        last_col = col + (len(word) - 1 if orientation == 0 else 0)
        last_row = row + (len(word) - 1 if orientation == 1 else 0)
        if self.box is None:
            return col, row, last_col, last_row
        min_col, min_row, max_col, max_row = self.box
        return min(min_col, col), min(min_row, row), max(max_col, last_col), max(max_row, last_row)

    def get_sides(self, box=None):
        min_col, min_row, max_col, max_row = box or self.box
        return max_col - min_col + 1, max_row - min_row + 1

    def get_score(self):
        return self.nb_crosses - SIZE_WEIGHT * max(self.get_sides())

    def count_crosses(self, id_word, spot_key):
        """Number of crosses of the word at this spot, or None if it can't go there."""
        word = self.words[id_word]
        col, row, orientation = spot_key
        letters = self.letters
        d_col, d_row = (1, 0) if orientation == 0 else (0, 1)
        apart = not self.allow_touching
        if apart and (
            (col - d_col, row - d_row) in letters or (col + d_col * len(word), row + d_row * len(word)) in letters
        ):
            return None
        same_orientation_cells = self.used_cells[orientation]
        nb_crosses = 0
        for letter in word:
            placed_letter = letters.get((col, row))
            if placed_letter is not None:
                if placed_letter != letter or (col, row) in same_orientation_cells:
                    return None
                nb_crosses += 1
            elif apart and ((col + d_row, row + d_col) in letters or (col - d_row, row - d_col) in letters):
                return None
            col += d_col
            row += d_row
        return nb_crosses

    def place(self, id_word, spot_key):
        word = self.words[id_word]
        orientation = spot_key[2]
        self.nb_crosses += self.count_crosses(id_word, spot_key)
        self.box = self.get_box_with(word, *spot_key)
        self.spot_keys[id_word] = spot_key
        cells = get_cells(word, *spot_key)
        new_cells = [(cell, letter) for cell, letter in zip(cells, word) if cell not in self.letters]
        self.letters.update(new_cells)
        self.used_cells[orientation].update(cells)
        del self.crossing_spots[id_word]
        if self.only_remaining_letters:
            self.useful_letters.subtract(word)

        # what was known about the spots close to the new word may have changed
        for other_id, key in list(self.letter_changes):
            if other_id not in self.crossing_spots or self.is_close(other_id, key, cells, 3):
                del self.letter_changes[(other_id, key)]
        for other_id, spots in self.crossing_spots.items():
            for key in list(spots):
                if self.is_close(other_id, key, cells, 1):
                    nb_crosses = self.count_crosses(other_id, key)
                    if nb_crosses is None:
                        del spots[key]
                    else:
                        spots[key] = nb_crosses
        self.add_spots_crossing(new_cells, orientation)

    def is_close(self, id_word, spot_key, cells, distance):
        col, row, orientation = spot_key
        last = len(self.words[id_word]) - 1
        last_col, last_row = (col + last, row) if orientation == 0 else (col, row + last)
        return (
            col <= cells[-1][0] + distance
            and last_col >= cells[0][0] - distance
            and row <= cells[-1][1] + distance
            and last_row >= cells[0][1] - distance
        )

    def add_spots_crossing(self, cells_and_letters, orientation):
        for (col, row), letter in cells_and_letters:
            for id_word, position in self.letter_positions.get(letter, ()):
                if id_word not in self.crossing_spots:
                    continue
                key = (col, row - position, 1) if orientation == 0 else (col - position, row, 0)
                if key not in self.crossing_spots[id_word]:
                    nb_crosses = self.count_crosses(id_word, key)
                    if nb_crosses is not None:
                        self.crossing_spots[id_word][key] = nb_crosses

    def find_best_crossing(self, randomness):
        """Best (id_word, spot_key) of all the remaining words, or None if none of them can cross."""
        longest_side = max(self.get_sides())
        scored_spots = []
        for id_word, spots in self.crossing_spots.items():
            word = self.words[id_word]
            for key, nb_crosses in spots.items():
                nb_cols, nb_rows = self.get_sides(self.get_box_with(word, *key))
                score = nb_crosses - SIZE_WEIGHT * (max(nb_cols, nb_rows) - longest_side)
                scored_spots.append((score, -nb_cols * nb_rows, id_word, key))
        if not scored_spots:
            return None

        # the letter bonus is slow to calculate : skip the spots that can't win, even with the maximum bonus
        min_score = max(scored_spot[0] for scored_spot in scored_spots) - randomness - 2 * LETTER_WEIGHT
        highest_count = max(1, max(self.useful_letters.values()))
        best_score = best = None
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
            bonus = LETTER_WEIGHT * max(-1, min(1, value / LETTER_VALUE_FOR_MAX_BONUS))
            score = (score + bonus + randomness * random.random(), negative_area)
            if best_score is None or score > best_score:
                best_score = score
                best = id_word, key
        return best

    def is_side_open(self, col, row, orientation, side, new_cells=()):
        """Can a word cross this letter and continue on this side (-1 or 1) without touching another word ?"""
        a_col, a_row = (1, 0) if orientation == 0 else (0, 1)
        side_col, side_row = col + side * a_row, row + side * a_col
        for cell in ((side_col, side_row), (side_col - a_col, side_row - a_row), (side_col + a_col, side_row + a_row)):
            if cell in self.letters or cell in new_cells:
                return False
        return True

    def get_letter_changes(self, id_word, spot_key):
        """Letters that can be crossed later that this spot would add (> 0), or use and block (< 0)."""
        word = self.words[id_word]
        first_col, first_row, orientation = spot_key
        cells = get_cells(word, *spot_key)
        if self.allow_touching:
            return [(letter, -1 if cell in self.letters else 1) for cell, letter in zip(cells, word)]

        changes = []
        for (col, row), letter in zip(cells, word):
            is_crossed = (col, row) in self.letters
            letter_orientation = 1 - orientation if is_crossed else orientation
            nb_open_sides = sum(self.is_side_open(col, row, letter_orientation, side) for side in (-1, 1))
            if nb_open_sides:
                changes.append((letter, (-0.5 if is_crossed else 0.5) * nb_open_sides))

        # letters of the other words that the new word would block
        new_cells = set(cells)
        d_col, d_row = (1, 0) if orientation == 0 else (0, 1)
        for i in range(-1, len(word) + 1):
            for shift in (-1, 1):
                cell = col, row = first_col + i * d_col + shift * d_row, first_row + i * d_row + shift * d_col
                if cell not in self.letters or (cell in self.used_cells[0] and cell in self.used_cells[1]):
                    continue
                letter_orientation = 0 if cell in self.used_cells[0] else 1
                for side in (-1, 1):
                    if self.is_side_open(col, row, letter_orientation, side) and not self.is_side_open(
                        col, row, letter_orientation, side, new_cells
                    ):
                        changes.append((self.letters[cell], -0.5))
        return changes

    def find_isolated_spot(self, id_word):
        """Spot without any cross that increases the size the least."""
        word = self.words[id_word]
        min_col, min_row, max_col, max_row = self.box
        best_size = best_key = None
        for orientation in (0, 1):
            nb_word_cols, nb_word_rows = (len(word), 1) if orientation == 0 else (1, len(word))
            for col in range(min_col - nb_word_cols - 1, max_col + 3):
                for row in range(min_row - nb_word_rows - 1, max_row + 3):
                    key = (col, row, orientation)
                    nb_cols, nb_rows = self.get_sides(self.get_box_with(word, *key))
                    size = (max(nb_cols, nb_rows), nb_cols * nb_rows)
                    if (best_size is None or size < best_size) and self.count_crosses(id_word, key) == 0:
                        best_size = size
                        best_key = key
        return best_key

    def place_remaining_words(self, randomness):
        while self.crossing_spots:
            best = self.find_best_crossing(randomness)
            if best is None:
                # no word can cross : place the longest one alone, the others may cross it
                id_word = max(self.crossing_spots, key=lambda id_word: len(self.words[id_word]))
                best = id_word, self.find_isolated_spot(id_word)
            self.place(*best)

    def without(self, removed_words):
        """Copy of this grid without some words, that become remaining words."""
        copied = GrowingGrid(self.words, self.allow_touching)
        copied.only_remaining_letters = False  # any word can be moved later, so all the letters are useful
        copied.set_remaining_words(removed_words)
        nb_letters = 0
        for id_word, spot_key in self.spot_keys.items():
            if id_word in copied.crossing_spots:
                continue
            word = self.words[id_word]
            cells = get_cells(word, *spot_key)
            copied.spot_keys[id_word] = spot_key
            copied.box = copied.get_box_with(word, *spot_key)
            copied.letters.update(zip(cells, word))
            copied.used_cells[spot_key[2]].update(cells)
            nb_letters += len(word)
        copied.nb_crosses = nb_letters - len(copied.letters)  # a crossed cell is shared by 2 words
        for orientation in (0, 1):
            cells = copied.used_cells[orientation] - copied.used_cells[1 - orientation]
            copied.add_spots_crossing([(cell, copied.letters[cell]) for cell in sorted(cells)], orientation)
        return copied

    def count_groups(self):
        """Number of groups of words that are not connected to each other."""
        word_of_cell = {}
        group = {id_word: id_word for id_word in self.spot_keys}

        def find(id_word):
            while group[id_word] != id_word:
                id_word = group[id_word]
            return id_word

        for id_word, spot_key in self.spot_keys.items():
            for cell in get_cells(self.words[id_word], *spot_key):
                group[find(id_word)] = find(word_of_cell.setdefault(cell, id_word))
        return sum(group[id_word] == id_word for id_word in group)

    # ---------- choice of the words to remove ----------
    def choose_weak_words(self):
        """Random order, words with few crosses for their length are more likely to be first."""
        crossed_cells = self.used_cells[0] & self.used_cells[1]
        ranks = {}
        for id_word, spot_key in self.spot_keys.items():
            word = self.words[id_word]
            crosses_ratio = sum(cell in crossed_cells for cell in get_cells(word, *spot_key)) / len(word)
            ranks[id_word] = random.random() * (0.1 + crosses_ratio)
        return ranks

    def choose_area_words(self):
        """The words closest to a random word."""
        centers = {}
        for id_word, (col, row, orientation) in self.spot_keys.items():
            half_length = (len(self.words[id_word]) - 1) / 2
            centers[id_word] = (col + half_length, row) if orientation == 0 else (col, row + half_length)
        center = centers[random.choice(list(centers))]
        return {id_word: math.dist(centers[id_word], center) for id_word in centers}

    def choose_border_words(self):
        """The words closest to one end of the longest side."""
        nb_cols, nb_rows = self.get_sides()
        axis = 0 if nb_cols > nb_rows or (nb_cols == nb_rows and random.random() < 0.5) else 1
        from_start = random.random() < 0.5
        distances = {}
        for id_word, spot_key in self.spot_keys.items():
            first = spot_key[axis]
            last = first + (len(self.words[id_word]) - 1 if spot_key[2] == axis else 0)
            distances[id_word] = first - self.box[axis] if from_start else self.box[axis + 2] - last
        return distances


def improve(grid, end_time):
    nb_words = len(grid.words)
    max_stale_rounds = STALE_ROUNDS_PER_WORD * nb_words
    choices = [GrowingGrid.choose_weak_words, GrowingGrid.choose_area_words, GrowingGrid.choose_border_words]
    current = best = grid
    best_score = best.get_score()
    nb_groups = best.count_groups()
    stale_rounds = 0
    while nb_words > 1 and stale_rounds < max_stale_rounds and time.perf_counter() < end_time:
        # small changes first, bigger ones when the score doesn't improve anymore
        max_removed = MIN_REMOVED + round((MAX_REMOVED - MIN_REMOVED) * stale_rounds / max_stale_rounds)
        nb_removed = min(random.randint(2, max_removed), nb_words - 1)
        ranks = random.choices(choices, [50, 30, 20])[0](current)
        candidate = current.without(sorted(ranks, key=ranks.get)[:nb_removed])
        candidate.place_remaining_words(RANDOMNESS * random.random())
        score = candidate.get_score()
        stale_rounds += 1
        if score >= best_score - TOLERANCE:
            candidate_nb_groups = candidate.count_groups()
            if candidate_nb_groups <= nb_groups:
                current = candidate
                nb_groups = candidate_nb_groups
                if score > best_score + 1e-9:
                    best, best_score = candidate, score
                    stale_rounds = 0
    return best


def generate(words, allow_touching=False, time_limit=10):
    start_time = time.perf_counter()
    end_time = start_time + time_limit
    grids = []
    for id_try in range(NB_FIRST_GRIDS):
        if id_try == 0:
            first_word, randomness = max(range(len(words)), key=lambda id_word: len(words[id_word])), 0
        elif time.perf_counter() > start_time + time_limit / 2:
            break  # keep at least half of the time to improve the grids
        else:
            first_word, randomness = random.randrange(len(words)), RANDOMNESS * random.random()
        grid = GrowingGrid(words, allow_touching)
        grid.place(first_word, (0, 0, 0))
        grid.place_remaining_words(randomness)
        grids.append(grid)
    grids.sort(key=GrowingGrid.get_score, reverse=True)

    best = grids[0]
    starts = grids[:NB_IMPROVED_GRIDS]
    for id_start, grid in enumerate(starts):
        # share the remaining time between the remaining grids
        now = time.perf_counter()
        improved = improve(grid, now + (end_time - now) / (len(starts) - id_start))
        if improved.get_score() > best.get_score():
            best = improved
    return best


def generate_json(request):
    """Called by worker.js, with and returning JSON text."""
    grid = generate(**json.loads(request))
    min_col, min_row, max_col, max_row = grid.box
    return json.dumps(
        {
            "rows": [
                "".join(grid.letters.get((col, row), " ") for col in range(min_col, max_col + 1))
                for row in range(min_row, max_row + 1)
            ],
            "words": [
                {"word": grid.words[id_word], "col": col - min_col, "row": row - min_row, "orientation": orientation}
                for id_word, (col, row, orientation) in grid.spot_keys.items()
            ],
            "nb_crosses": grid.nb_crosses,
        }
    )
