# 🎙️ Podcast TTS Service

A self-hosted, Dockerised text-to-speech service for generating podcast audio on your Mac, powered by [Coqui TTS](https://github.com/coqui-ai/TTS).

## Features

- **Web UI** — paste your script, choose a model & voice, click Generate
- **Multiple models** — Tacotron2, VITS VCTK, and the high-quality multilingual **XTTS v2**
- **Multi-speaker & multilingual** — 16 languages and dozens of voices via XTTS v2
- **Sentence chunking** — long podcast scripts are split and stitched automatically
- **Docker Compose** — one command to start, named volumes keep models cached across restarts

## Quick Start

### Prerequisites

- [Docker Desktop for Mac](https://www.docker.com/products/docker-desktop/) (Apple Silicon or Intel)

### Run

```bash
git clone https://github.com/mrtuborg/podcast-tts-service.git
cd podcast-tts-service
docker compose up --build
```

Open **http://localhost:7860** in your browser.

> **First run:** XTTS v2 (~1.8 GB) is downloaded on first synthesis. Subsequent runs use the cached model via the `tts_models` Docker volume.

### Stop

```bash
docker compose down
```

## Usage

1. Paste your podcast script into the text area (up to 5 000 characters)
2. Select a **model** — XTTS v2 gives the best quality
3. For XTTS v2, choose a **language** and optionally a **speaker voice**
4. Click **Generate Audio** and wait (10–60 s depending on text length)
5. Play in the browser or click **Download WAV**

## Architecture

```
podcast-tts-service/
├── app/
│   ├── main.py          # FastAPI: /api/models, /api/synthesize, /api/health
│   ├── tts_service.py   # Coqui TTS wrapper with chunking & model lock
│   └── static/          # Plain HTML/CSS/JS frontend
├── Dockerfile
├── docker-compose.yml
└── requirements.txt
```

| Component | Detail |
|-----------|--------|
| Backend   | FastAPI + Uvicorn |
| TTS Engine| Coqui TTS (PyTorch CPU) |
| Frontend  | Plain HTML5 + CSS + JS |
| Port      | 7860 |

## Models

| Model ID | Description |
|----------|-------------|
| `tts_models/en/ljspeech/tacotron2-DDC` | English, single speaker, fast |
| `tts_models/en/vctk/vits` | English, 100+ speakers |
| `tts_models/multilingual/multi-dataset/xtts_v2` | Multilingual, best quality ✨ |

## Docker volumes

| Volume | Purpose |
|--------|---------|
| `tts_models` | Downloaded model weights (persist across rebuilds) |
| `tts_output` | Temporary audio files (auto-cleaned after download) |

## Troubleshooting

**Synthesis is slow** — CPU inference on a long script can take 30–90 s. This is normal. Consider keeping texts under 1 000 characters per generation.

**Model download fails** — Ensure Docker Desktop has outbound internet access. Check `docker compose logs -f`.

**Out of memory** — The service is capped at 6 GB RAM (`mem_limit` in `docker-compose.yml`). Increase if needed on machines with more RAM.

## Contributing

Pull requests welcome! See the [GitHub project board](https://github.com/users/mrtuborg/projects) for planned work.

## License

MIT
