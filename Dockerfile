FROM python:3.10-slim

# System deps:
#   build-essential + cmake  – needed to compile TTS/trainer C extensions
#   espeak-ng                – phonemiser used by several Coqui models
#   libsndfile1(-dev)        – audio I/O for soundfile / TTS
#   ffmpeg                   – audio conversion (pydub backend)
#   git                      – required by some TTS model downloaders
RUN apt-get update && apt-get install -y --no-install-recommends \
    build-essential \
    cmake \
    espeak-ng \
    libsndfile1 \
    libsndfile1-dev \
    ffmpeg \
    git \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app

# Install PyTorch CPU wheels first (separate step so layer is cached independently)
RUN pip install --no-cache-dir \
    torch==2.3.0 \
    torchaudio==2.3.0 \
    --index-url https://download.pytorch.org/whl/cpu

# Install remaining Python deps
COPY requirements.txt .
RUN pip install --no-cache-dir -r requirements.txt

# Download NLTK sentence tokeniser data used for chunking
RUN python -c "import nltk; nltk.download('punkt'); nltk.download('punkt_tab')"

# Copy application code
COPY app/ ./app/

# Dirs for volumes
RUN mkdir -p /app/output /app/models

EXPOSE 7860

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "7860"]
