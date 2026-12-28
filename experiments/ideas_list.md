One number helps here: connecting 50 words into a single block takes at least 49 crossings, and method 12 averages about 52. So today's grids are mostly simple chains of words. Big gains have to come from closed loops, where a word crosses two or more others. With words kept apart, a word can cross at most every other letter, so my rough ceiling for 50 words is about 100 crossings. Real grids will land well below that.

These are ideas, and I haven't tested any of them.

Better choices while placing words

1. Choose the best word, not just the best spot. At each step, compare all the remaining words and place the one with the most crossings. Method 12 follows a fixed order, so it can place a 1-crossing word when another could make 3.
2. Place the hardest words first. Words with rare letters (K, W, Z) or few possible crossings go in early, while there's still room for them.
3. Score future crossings. When spots tie, prefer the one that leaves common letters (E, A, S, R) free to be crossed later, and avoid blocking them.
4. Look ahead. Before choosing a spot, simulate the next one or two words and keep the choice that gives the most crossings in total.
5. Aim for loops. Give a bonus to spots two letters away from a parallel word, because a later word can then cross both.

Better use of the grid

6. Start in the centre. The first word currently goes in the top-left corner, so the grid can only grow right and down. From the centre, words can cross on all sides.
7. Try a few larger grids. The search stops at the first size that fits. Trying 2 or 3 sizes more and keeping the best could add crossings, at the cost of some size.

Building many grids

8. Many random starts. Build 20 to 100 grids with slightly different word orders or random tie-breaks, and keep the best. It's the simplest idea here, and it can't do worse than now if today's grid is one of the candidates.
9. Beam search. Build the 10 or so best partial grids side by side instead of only one, so one bad early choice matters less.

Improving a finished grid

10. Remove and re-place. Take out 5 to 10 words, starting with the least crossed, put them back in better spots, and keep the result if it improves. Repeat until time runs out.
11. Simulated annealing. Same as 10, but sometimes accept a worse grid early on, to avoid getting stuck.
12. Join separate groups. Move a whole isolated group so that it crosses the main block. This directly targets the 4 or 5 groups left with 50 words.
13. Genetic algorithm. Combine word orders from good grids to make new ones. It's more work, and I'd expect less from it than from 10.

Other approaches

14. Exact solver. Describe the problem to a tool like OR-Tools and let it find the best grid. It's realistic for perhaps 10 to 15 words, but probably too slow for 50.
15. Choose random words that fit. When the page adds random words, pick ones that cross well with the current grid. This could bring the biggest gain of all, but only for random words, not the ones you type.

Making it possible

16. Speed up the search. Method 12 checks every cell for every word. Indexing the placed letters would let it check only the places where a crossing is possible. It adds no crossings itself, but 8 to 11 all need to build many grids quickly.