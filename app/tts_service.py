"""
tts_service.py – thin wrapper around Coqui TTS.

Keeps one model loaded at a time behind a threading.Lock so concurrent
requests don't thrash RAM. Text is split into sentences and synthesised
chunk-by-chunk, then concatenated with pydub.
"""
from __future__ import annotations

import os
import threading
import uuid
from pathlib import Path
from typing import Optional

import nltk
import numpy as np
from pydub import AudioSegment

OUTPUT_DIR = Path(os.environ.get("OUTPUT_DIR", "/app/output"))
OUTPUT_DIR.mkdir(parents=True, exist_ok=True)

# ---------------------------------------------------------------------------
# Catalogue of supported models with their capability flags
# ---------------------------------------------------------------------------
MODEL_CATALOGUE: dict[str, dict] = {
    "tts_models/en/ljspeech/tacotron2-DDC": {
        "label": "Tacotron2-DDC (English, single-speaker)",
        "multi_speaker": False,
        "multi_lingual": False,
        "languages": ["en"],
        "speakers": [],
    },
    "tts_models/en/vctk/vits": {
        "label": "VITS VCTK (English, multi-speaker)",
        "multi_speaker": True,
        "multi_lingual": False,
        "languages": ["en"],
        # First 30 VCTK speakers for quick selection; full list loads after first synthesis
        "speakers": [
            "p225","p226","p227","p228","p229","p230","p231","p232","p233","p234",
            "p236","p237","p238","p239","p240","p241","p243","p244","p245","p246",
            "p247","p248","p249","p250","p251","p252","p253","p254","p255","p256",
        ],
    },
    "tts_models/multilingual/multi-dataset/xtts_v2": {
        "label": "XTTS v2 (multilingual, best quality)",
        "multi_speaker": True,
        "multi_lingual": True,
        "languages": [
            "en", "es", "fr", "de", "it", "pt", "pl", "tr",
            "ru", "nl", "cs", "ar", "zh-cn", "ja", "hu", "ko",
        ],
        # Built-in XTTS v2 speakers (stable across versions)
        "speakers": [
            "Claribel Dervla", "Daisy Studious", "Gracie Wise", "Tammie Ema",
            "Alison Dietlinde", "Ana Florence", "Annmarie Nele", "Asya Anara",
            "Brenda Stern", "Gitta Nikolina", "Henriette Usha", "Sofia Hellen",
            "Tammy Grit", "Tanja Adelina", "Vjollca Johnnie",
            "Andrew Chipper", "Badr Odhiambo", "Dionisio Schuyler", "Royston Min",
            "Viktor Eka", "Abrahan Mack", "Adde Michal", "Baldur Sanjin",
            "Craig Gutsy", "Damien Black", "Gilberto Mathias", "Ilkin Urbano",
            "Kazuhiko Atallah", "Ludvig Milivoj", "Suad Qasim", "Torcull Diarmuid",
            "Viktor Menelaos", "Zacharie Aimilios", "Nova Hogarth", "Maja Ruoho",
            "Uta Obando", "Lidiya Georgieva", "Chandra MacFarland", "Szofi Granger",
            "Camilla Holmström", "Lilya Stainthorpe", "Zofija Kendrick",
        ],
    },
}

DEFAULT_MODEL = "tts_models/multilingual/multi-dataset/xtts_v2"


class TTSService:
    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._current_model_id: Optional[str] = None
        self._tts = None

    # ------------------------------------------------------------------
    # Public API
    # ------------------------------------------------------------------

    def list_models(self) -> list[dict]:
        return [
            {"id": k, **v}
            for k, v in MODEL_CATALOGUE.items()
        ]

    def model_info(self, model_id: str) -> dict:
        if model_id not in MODEL_CATALOGUE:
            raise ValueError(f"Unknown model: {model_id}")
        info = dict(MODEL_CATALOGUE[model_id])
        # Add live speaker list when model is already loaded
        if self._current_model_id == model_id and self._tts is not None:
            if info["multi_speaker"] and hasattr(self._tts, "speakers"):
                info["speakers"] = self._tts.speakers or []
        return {"id": model_id, **info}

    def synthesize(
        self,
        text: str,
        model_id: str = DEFAULT_MODEL,
        speaker: Optional[str] = None,
        language: Optional[str] = None,
    ) -> Path:
        """Synthesise *text* and return the path to the output WAV file."""
        if model_id not in MODEL_CATALOGUE:
            raise ValueError(f"Unknown model: {model_id}")

        with self._lock:
            self._ensure_model(model_id)
            return self._synthesize_unlocked(text, speaker, language)

    def synthesize_multi(
        self,
        segments: list[dict],
        model_id: str = DEFAULT_MODEL,
        language: Optional[str] = None,
    ) -> Path:
        """
        Synthesise a multi-speaker script and return a single stitched WAV.

        *segments* is a list of dicts: [{speaker, text}, ...]
        Each entry uses its own speaker voice; a 600 ms pause separates turns.
        """
        if model_id not in MODEL_CATALOGUE:
            raise ValueError(f"Unknown model: {model_id}")
        if not MODEL_CATALOGUE[model_id]["multi_speaker"]:
            raise ValueError(f"Model {model_id} does not support multiple speakers.")

        with self._lock:
            self._ensure_model(model_id)
            all_parts: list[AudioSegment] = []
            for seg in segments:
                speaker = seg.get("speaker") or None
                text = (seg.get("text") or "").strip()
                if not text:
                    continue
                part = self._synthesize_unlocked(text, speaker, language)
                all_parts.append(AudioSegment.from_wav(str(part)))
                part.unlink(missing_ok=True)

            if not all_parts:
                raise ValueError("No audio produced – all segments were empty.")

            combined = all_parts[0]
            for part in all_parts[1:]:
                # 600 ms pause between speaker turns
                combined += AudioSegment.silent(duration=600) + part

            out_path = OUTPUT_DIR / f"{uuid.uuid4().hex}.wav"
            combined.export(str(out_path), format="wav")
            return out_path

    # ------------------------------------------------------------------
    # Internal: shared synthesis logic (must be called with lock held)
    # ------------------------------------------------------------------

    def _synthesize_unlocked(
        self,
        text: str,
        speaker: Optional[str],
        language: Optional[str],
    ) -> Path:
        chunks = self._split_text(text)
        segments: list[AudioSegment] = []

        for chunk in chunks:
            chunk = chunk.strip()
            if not chunk:
                continue
            wav_path = OUTPUT_DIR / f"_chunk_{uuid.uuid4().hex}.wav"
            try:
                self._synth_chunk(chunk, wav_path, speaker, language)
                segments.append(AudioSegment.from_wav(str(wav_path)))
            finally:
                wav_path.unlink(missing_ok=True)

        if not segments:
            raise ValueError("No audio produced – text was empty after cleaning.")

        combined = segments[0]
        for seg in segments[1:]:
            combined += AudioSegment.silent(duration=300) + seg

        out_path = OUTPUT_DIR / f"{uuid.uuid4().hex}.wav"
        combined.export(str(out_path), format="wav")
        return out_path

    # ------------------------------------------------------------------
    # Internal helpers
    # ------------------------------------------------------------------

    def _ensure_model(self, model_id: str) -> None:
        if self._current_model_id == model_id:
            return
        from TTS.api import TTS  # lazy import – heavy

        self._tts = TTS(model_name=model_id, progress_bar=False)
        self._current_model_id = model_id

    def _synth_chunk(
        self,
        text: str,
        out_path: Path,
        speaker: Optional[str],
        language: Optional[str],
    ) -> None:
        info = MODEL_CATALOGUE[self._current_model_id]
        kwargs: dict = {}
        if info["multi_speaker"] and speaker:
            kwargs["speaker"] = speaker
        if info["multi_lingual"] and language:
            kwargs["language"] = language
        elif info["multi_lingual"]:
            # Default to English when no language specified
            kwargs["language"] = "en"
        self._tts.tts_to_file(text=text, file_path=str(out_path), **kwargs)

    @staticmethod
    def _split_text(text: str, max_chars: int = 250) -> list[str]:
        """Split text into sentence-sized chunks ≤ max_chars each."""
        try:
            sentences = nltk.sent_tokenize(text)
        except LookupError:
            nltk.download("punkt")
            nltk.download("punkt_tab")
            sentences = nltk.sent_tokenize(text)

        chunks: list[str] = []
        current = ""
        for sent in sentences:
            if len(current) + len(sent) + 1 <= max_chars:
                current = (current + " " + sent).strip()
            else:
                if current:
                    chunks.append(current)
                # If a single sentence exceeds max_chars, split by words
                if len(sent) > max_chars:
                    words = sent.split()
                    current = ""
                    for word in words:
                        if len(current) + len(word) + 1 <= max_chars:
                            current = (current + " " + word).strip()
                        else:
                            if current:
                                chunks.append(current)
                            current = word
                else:
                    current = sent
        if current:
            chunks.append(current)
        return chunks


# Module-level singleton
tts_service = TTSService()
