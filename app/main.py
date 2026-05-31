"""
main.py – FastAPI application for the Podcast TTS Service.
"""
from __future__ import annotations

import os
import shutil
from pathlib import Path
from typing import Optional

from fastapi import FastAPI, HTTPException, BackgroundTasks
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from .tts_service import tts_service, DEFAULT_MODEL, OUTPUT_DIR

MAX_TEXT_LENGTH = 5_000  # characters

app = FastAPI(
    title="Podcast TTS Service",
    description="Text-to-speech podcast generator powered by Coqui TTS",
    version="1.0.0",
)


# ---------------------------------------------------------------------------
# Request / Response models
# ---------------------------------------------------------------------------

class SynthesizeRequest(BaseModel):
    text: str = Field(..., min_length=1, max_length=MAX_TEXT_LENGTH)
    model_id: str = Field(default=DEFAULT_MODEL)
    speaker: Optional[str] = Field(default=None)
    language: Optional[str] = Field(default=None)

    @field_validator("text")
    @classmethod
    def text_not_blank(cls, v: str) -> str:
        if not v.strip():
            raise ValueError("text must not be blank")
        return v.strip()


class SpeakerSegment(BaseModel):
    speaker: Optional[str] = None
    text: str = Field(..., min_length=1)


class MultiSynthesizeRequest(BaseModel):
    segments: list[SpeakerSegment] = Field(..., min_length=1)
    model_id: str = Field(default=DEFAULT_MODEL)
    language: Optional[str] = Field(default=None)


# ---------------------------------------------------------------------------
# API routes
# ---------------------------------------------------------------------------

@app.get("/api/models", summary="List available TTS models")
def list_models():
    return tts_service.list_models()


@app.get("/api/models/{model_id:path}", summary="Model capabilities and speaker list")
def get_model(model_id: str):
    try:
        return tts_service.model_info(model_id)
    except ValueError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.post("/api/synthesize", summary="Synthesise text to WAV audio")
def synthesize(req: SynthesizeRequest, background_tasks: BackgroundTasks):
    """
    Synthesises the supplied text and returns the WAV file directly.
    Synthesis runs synchronously; for long texts this may take a minute.
    The generated file is deleted from the server after the response is sent.
    """
    try:
        out_path = tts_service.synthesize(
            text=req.text,
            model_id=req.model_id,
            speaker=req.speaker,
            language=req.language,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Synthesis failed: {exc}")

    background_tasks.add_task(_delete_file, out_path)
    return FileResponse(
        path=str(out_path),
        media_type="audio/wav",
        filename="podcast.wav",
        headers={"Content-Disposition": "attachment; filename=podcast.wav"},
    )


@app.post("/api/synthesize/multi", summary="Synthesise multi-speaker script to WAV")
def synthesize_multi(req: MultiSynthesizeRequest, background_tasks: BackgroundTasks):
    """
    Accepts a list of {speaker, text} segments and returns a single stitched
    WAV with a 600 ms pause between each speaker turn.
    Requires a multi-speaker model (XTTS v2 or VITS VCTK).
    """
    try:
        out_path = tts_service.synthesize_multi(
            segments=[s.model_dump() for s in req.segments],
            model_id=req.model_id,
            language=req.language,
        )
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Synthesis failed: {exc}")

    background_tasks.add_task(_delete_file, out_path)
    return FileResponse(
        path=str(out_path),
        media_type="audio/wav",
        filename="podcast-multi.wav",
        headers={"Content-Disposition": "attachment; filename=podcast-multi.wav"},
    )


@app.get("/api/health", summary="Health check")
def health():
    return {"status": "ok", "loaded_model": tts_service._current_model_id}


# ---------------------------------------------------------------------------
# Serve static frontend
# ---------------------------------------------------------------------------

_static_dir = Path(__file__).parent / "static"
app.mount("/", StaticFiles(directory=str(_static_dir), html=True), name="static")


# ---------------------------------------------------------------------------
# Helpers
# ---------------------------------------------------------------------------

def _delete_file(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except Exception:
        pass
