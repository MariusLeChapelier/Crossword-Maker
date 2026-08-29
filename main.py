"""
FastAPI app serving both the JSON API and the static frontend.
Run with: uvicorn main:app --reload
"""

from enum import Enum

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import crossword_maker_light

app = FastAPI(title="Crossword Generator")


# ---------- Pydantic models (API layer, JSON-serializable) ----------
class CrosswordResultOut(BaseModel):
    grid: list[list[crossword_maker_light.Cell]]
    words: list[crossword_maker_light.PlacedWord]


class GenerateRequest(BaseModel):
    words: list[str]
    size: int = 15


# ---------- API routes ----------


@app.post("/generate", response_model=CrosswordResultOut)
def generate(req: GenerateRequest) -> CrosswordResultOut:
    result = crossword_maker_light.generate_crossword(req.words, size=req.size)
    return CrosswordResultOut(grid=result.grid, words=result.placed_words)


# ---------- Static frontend ----------
# Mounted last so it doesn't shadow the API routes above.
app.mount("/", StaticFiles(directory="static", html=True), name="static")
