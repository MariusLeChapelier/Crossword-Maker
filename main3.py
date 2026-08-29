"""
FastAPI app serving both the JSON API and the static frontend.
Run with: uvicorn main:app --reload
"""

from enum import Enum

from fastapi import FastAPI
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

import crossword

app = FastAPI(title="Crossword Generator")


# ---------- Pydantic models (API layer, JSON-serializable) ----------


class Direction(str, Enum):
    ACROSS = "H"
    DOWN = "V"


class WordOut(BaseModel):
    number: int
    direction: Direction
    row: int
    col: int
    length: int
    answer: str


class CrosswordResultOut(BaseModel):
    grid: list[list[str]]
    words: list[WordOut]


class GenerateRequest(BaseModel):
    words: list[str]
    # size: int = 15


# ---------- API routes ----------


@app.post("/generate", response_model=CrosswordResultOut)
def generate(req: GenerateRequest) -> CrosswordResultOut:
    result = crossword.generate_crossword(req.words, size=req.size)
    return CrosswordResultOut(
        grid=result.grid,
        words=[
            WordOut(
                number=w.number,
                direction=w.direction,
                row=w.row,
                col=w.col,
                length=w.length,
                answer=w.answer,
            )
            for w in result.words
        ],
    )


# ---------- Static frontend ----------
# Mounted last so it doesn't shadow the API routes above.
app.mount("/", StaticFiles(directory="static", html=True), name="static")
