"""
FastAPI app serving both the JSON API and the static frontend.
Run with: uvicorn main:app --reload
"""

from enum import Enum
from typing import Literal

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

import crossword_maker_light

app = FastAPI(title="Crossword Generator")


# ---------- Pydantic models (API layer, JSON-serializable) ----------
class CrosswordResultOut(BaseModel):
    grid: list[list[crossword_maker_light.Cell]]
    words: list[crossword_maker_light.PlacedWord]


class GenerateRequest(BaseModel):
    words: list[str]
    size: int = 15
    # if set, random words are added until there are total_words words
    total_words: int | None = Field(default=None, ge=1, le=100)
    # placement method, see GRID_MAKERS in crossword_maker_light.py
    method: Literal[8, 10, 11, 12] = 12
    # can words be side by side or end to end ?
    allow_touching: bool = False


# ---------- API routes ----------


@app.post("/generate", response_model=CrosswordResultOut)
def generate(req: GenerateRequest) -> CrosswordResultOut:
    words = req.words
    if req.total_words is not None and req.total_words > len(words):
        words = words + crossword_maker_light.pick_random_words(req.total_words - len(words), words)
    result = crossword_maker_light.generate_crossword(
        words, size=req.size, method=req.method, allow_touching=req.allow_touching
    )
    return CrosswordResultOut(grid=result.grid, words=result.placed_words)


# ---------- Static frontend ----------
class NoCacheStaticFiles(StaticFiles):
    """Make browsers check for a newer version of each file on every load."""

    async def get_response(self, path, scope):
        response = await super().get_response(path, scope)
        response.headers["Cache-Control"] = "no-cache"
        return response


# Mounted last so it doesn't shadow the API routes above.
app.mount("/", NoCacheStaticFiles(directory="static", html=True), name="static")
