/* app.js – Podcast TTS Service frontend logic */
const MAX_CHARS = 5000;

const textInput    = document.getElementById('text-input');
const charUsed     = document.getElementById('char-used');
const modelSelect  = document.getElementById('model-select');
const langSelect   = document.getElementById('lang-select');
const speakerRow   = document.getElementById('speaker-row');
const speakerSel   = document.getElementById('speaker-select');
const synthBtn     = document.getElementById('synth-btn');
const spinner      = document.getElementById('spinner');
const btnLabel     = document.getElementById('btn-label');
const statusEl     = document.getElementById('status');
const playerCard   = document.getElementById('player-card');
const audioPlayer  = document.getElementById('audio-player');
const dlBtn        = document.getElementById('dl-btn');

let models = [];
let currentAudioURL = null;

// ── char counter ──────────────────────────────────────────────────────
textInput.addEventListener('input', () => {
  const n = textInput.value.length;
  charUsed.textContent = n;
  charUsed.parentElement.classList.toggle('warn', n > MAX_CHARS * 0.9);
  updateSynthBtn();
});

// ── load models on start ──────────────────────────────────────────────
async function loadModels() {
  try {
    const res = await fetch('/api/models');
    models = await res.json();
    modelSelect.innerHTML = models
      .map(m => `<option value="${m.id}">${m.label}</option>`)
      .join('');
    onModelChange();
    updateSynthBtn();
  } catch (e) {
    setStatus('error', 'Could not load models from server.');
  }
}

function onModelChange() {
  const model = models.find(m => m.id === modelSelect.value);
  if (!model) return;

  // Languages
  langSelect.innerHTML = (model.languages || ['en'])
    .map(l => `<option value="${l}">${languageLabel(l)}</option>`)
    .join('');
  langSelect.disabled = !model.multi_lingual;

  // Speakers
  if (model.multi_speaker && model.speakers && model.speakers.length) {
    speakerSel.innerHTML = '<option value="">Default</option>' +
      model.speakers.map(s => `<option value="${s}">${s}</option>`).join('');
    speakerRow.style.display = '';
  } else {
    speakerRow.style.display = 'none';
  }
}

modelSelect.addEventListener('change', onModelChange);

// ── synthesise ────────────────────────────────────────────────────────
synthBtn.addEventListener('click', async () => {
  const text = textInput.value.trim();
  if (!text) return;

  setBusy(true);
  setStatus('info', '⏳ Synthesising… this may take a minute for long texts.');
  hidePlayer();

  const body = {
    text,
    model_id: modelSelect.value,
    language: langSelect.value || undefined,
    speaker:  speakerSel.value  || undefined,
  };

  try {
    const res = await fetch('/api/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.json().catch(() => ({ detail: res.statusText }));
      throw new Error(err.detail || 'Synthesis failed');
    }

    const blob = await res.blob();
    if (currentAudioURL) URL.revokeObjectURL(currentAudioURL);
    currentAudioURL = URL.createObjectURL(blob);

    audioPlayer.src = currentAudioURL;
    playerCard.classList.add('visible');
    audioPlayer.play();
    setStatus('success', '✅ Audio ready! Press play or download below.');
  } catch (e) {
    setStatus('error', `❌ ${e.message}`);
  } finally {
    setBusy(false);
  }
});

// ── download ──────────────────────────────────────────────────────────
dlBtn.addEventListener('click', () => {
  if (!currentAudioURL) return;
  const a = document.createElement('a');
  a.href = currentAudioURL;
  a.download = 'podcast.wav';
  a.click();
});

// ── helpers ───────────────────────────────────────────────────────────
function setBusy(busy) {
  synthBtn.disabled = busy || !textInput.value.trim();
  spinner.classList.toggle('active', busy);
  btnLabel.textContent = busy ? 'Generating…' : '🎙️ Generate Audio';
}

function updateSynthBtn() {
  synthBtn.disabled = !textInput.value.trim() || textInput.value.length > MAX_CHARS;
}

function setStatus(type, msg) {
  statusEl.className = type;
  statusEl.textContent = msg;
}

function hidePlayer() {
  playerCard.classList.remove('visible');
}

function languageLabel(code) {
  const map = {
    en:'English', es:'Spanish', fr:'French', de:'German', it:'Italian',
    pt:'Portuguese', pl:'Polish', tr:'Turkish', ru:'Russian', nl:'Dutch',
    cs:'Czech', ar:'Arabic', 'zh-cn':'Chinese', ja:'Japanese', hu:'Hungarian', ko:'Korean',
  };
  return map[code] || code.toUpperCase();
}

// ── init ──────────────────────────────────────────────────────────────
loadModels();
