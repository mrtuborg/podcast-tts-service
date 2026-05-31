/* app.js – Podcast TTS Service frontend logic */
const MAX_CHARS = 5000;

// ── Single-voice elements ─────────────────────────────────────────────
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

// ── Dual-voice elements ───────────────────────────────────────────────
const multiText     = document.getElementById('multi-text');
const multiModel    = document.getElementById('multi-model');
const multiLang     = document.getElementById('multi-lang');
const hostVoice     = document.getElementById('host-voice');
const guestVoice    = document.getElementById('guest-voice');
const multiBtn      = document.getElementById('multi-synth-btn');
const multiSpinner  = document.getElementById('multi-spinner');
const multiBtnLabel = document.getElementById('multi-btn-label');
const multiStatus   = document.getElementById('multi-status');

// ── Shared player elements ────────────────────────────────────────────
const playerCard   = document.getElementById('player-card');
const audioPlayer  = document.getElementById('audio-player');
const dlBtn        = document.getElementById('dl-btn');

let models = [];
let currentAudioURL = null;

// ── Tab switching ─────────────────────────────────────────────────────
document.querySelectorAll('.tab').forEach(tab => {
  tab.addEventListener('click', () => {
    document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
    document.querySelectorAll('.tab-panel').forEach(p => p.style.display = 'none');
    tab.classList.add('active');
    document.getElementById('tab-' + tab.dataset.tab).style.display = '';
    hidePlayer();
  });
});

// ── Char counter ──────────────────────────────────────────────────────
textInput.addEventListener('input', () => {
  const n = textInput.value.length;
  charUsed.textContent = n;
  charUsed.parentElement.classList.toggle('warn', n > MAX_CHARS * 0.9);
  updateSynthBtn();
});

// ── Load models ───────────────────────────────────────────────────────
async function loadModels() {
  try {
    const res = await fetch('/api/models');
    models = await res.json();

    // Single-voice dropdown
    modelSelect.innerHTML = models
      .map(m => `<option value="${m.id}">${m.label}</option>`)
      .join('');

    // Dual-voice dropdown (only multi-speaker models)
    const multiModels = models.filter(m => m.multi_speaker);
    multiModel.innerHTML = multiModels
      .map(m => `<option value="${m.id}">${m.label}</option>`)
      .join('');

    onModelChange();
    onMultiModelChange();
    updateSynthBtn();
    multiBtn.disabled = !multiText.value.trim();
  } catch (e) {
    setStatus(statusEl, 'error', 'Could not load models from server.');
  }
}

// ── Single-voice model change ─────────────────────────────────────────
function onModelChange() {
  const model = models.find(m => m.id === modelSelect.value);
  if (!model) return;

  langSelect.innerHTML = (model.languages || ['en'])
    .map(l => `<option value="${l}">${languageLabel(l)}</option>`).join('');
  langSelect.disabled = !model.multi_lingual;

  if (model.multi_speaker && model.speakers && model.speakers.length) {
    speakerSel.innerHTML = '<option value="">Default</option>' +
      model.speakers.map(s => `<option value="${s}">${s}</option>`).join('');
    speakerRow.style.display = '';
  } else {
    speakerRow.style.display = 'none';
  }
}
modelSelect.addEventListener('change', onModelChange);

// ── Dual-voice model change ───────────────────────────────────────────
function onMultiModelChange() {
  const model = models.find(m => m.id === multiModel.value);
  if (!model) return;

  multiLang.innerHTML = (model.languages || ['en'])
    .map(l => `<option value="${l}">${languageLabel(l)}</option>`).join('');
  multiLang.disabled = !model.multi_lingual;

  const speakerOptions = '<option value="">Default</option>' +
    (model.speakers || []).map(s => `<option value="${s}">${s}</option>`).join('');
  hostVoice.innerHTML = speakerOptions;
  guestVoice.innerHTML = speakerOptions;

  // Pick different defaults so they sound distinct
  if (model.speakers && model.speakers.length >= 2) {
    hostVoice.value  = model.speakers[0];
    guestVoice.value = model.speakers[1];
  }
}
multiModel.addEventListener('change', onMultiModelChange);
multiText.addEventListener('input', () => {
  multiBtn.disabled = !multiText.value.trim();
});

// ── Single-voice synthesise ───────────────────────────────────────────
synthBtn.addEventListener('click', async () => {
  const text = textInput.value.trim();
  if (!text) return;
  setBusy(synthBtn, spinner, btnLabel, true, 'Generating…');
  setStatus(statusEl, 'info', '⏳ Synthesising… this may take a minute for long texts.');
  hidePlayer();

  try {
    const res = await fetch('/api/synthesize', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        model_id: modelSelect.value,
        language: langSelect.value || undefined,
        speaker:  speakerSel.value  || undefined,
      }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({detail: res.statusText}))).detail);
    showAudio(await res.blob(), 'podcast.wav');
    setStatus(statusEl, 'success', '✅ Audio ready!');
  } catch (e) {
    setStatus(statusEl, 'error', `❌ ${e.message}`);
  } finally {
    setBusy(synthBtn, spinner, btnLabel, false, '🎙️ Generate Audio');
    updateSynthBtn();
  }
});

// ── Dual-voice synthesise ─────────────────────────────────────────────
multiBtn.addEventListener('click', async () => {
  const raw = multiText.value.trim();
  if (!raw) return;

  const segments = parseScript(raw);
  if (!segments.length) {
    setStatus(multiStatus, 'error', '❌ No [Host] or [Guest] tags found in the script.');
    return;
  }

  // Map tag names to selected voices
  const voiceMap = { Host: hostVoice.value || undefined, Guest: guestVoice.value || undefined };
  const payload = segments.map(s => ({
    speaker: voiceMap[s.tag] || undefined,
    text: s.text,
  }));

  setBusy(multiBtn, multiSpinner, multiBtnLabel, true, 'Generating…');
  setStatus(multiStatus, 'info', `⏳ Synthesising ${segments.length} turn(s)…`);
  hidePlayer();

  try {
    const res = await fetch('/api/synthesize/multi', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        segments: payload,
        model_id: multiModel.value,
        language: multiLang.value || undefined,
      }),
    });
    if (!res.ok) throw new Error((await res.json().catch(() => ({detail: res.statusText}))).detail);
    showAudio(await res.blob(), 'podcast-multi.wav');
    setStatus(multiStatus, 'success', '✅ Dual-voice audio ready!');
  } catch (e) {
    setStatus(multiStatus, 'error', `❌ ${e.message}`);
  } finally {
    setBusy(multiBtn, multiSpinner, multiBtnLabel, false, '🎙️ Generate Dual-Voice Audio');
  }
});

// ── Download ──────────────────────────────────────────────────────────
dlBtn.addEventListener('click', () => {
  if (!currentAudioURL) return;
  const a = document.createElement('a');
  a.href = currentAudioURL;
  a.download = dlBtn.dataset.filename || 'podcast.wav';
  a.click();
});

// ── Helpers ───────────────────────────────────────────────────────────

function parseScript(text) {
  // Split on [Host] / [Guest] tags (case-insensitive)
  const parts = [];
  const re = /\[(Host|Guest)\]/gi;
  let match, lastIndex = 0, lastTag = null;
  while ((match = re.exec(text)) !== null) {
    if (lastTag && match.index > lastIndex) {
      const segment = text.slice(lastIndex, match.index).trim();
      if (segment) parts.push({ tag: lastTag, text: segment });
    }
    lastTag = match[1].charAt(0).toUpperCase() + match[1].slice(1).toLowerCase(); // Host | Guest
    lastIndex = re.lastIndex;
  }
  if (lastTag && lastIndex < text.length) {
    const segment = text.slice(lastIndex).trim();
    if (segment) parts.push({ tag: lastTag, text: segment });
  }
  return parts;
}

function showAudio(blob, filename) {
  if (currentAudioURL) URL.revokeObjectURL(currentAudioURL);
  currentAudioURL = URL.createObjectURL(blob);
  audioPlayer.src = currentAudioURL;
  dlBtn.dataset.filename = filename;
  playerCard.classList.add('visible');
  audioPlayer.play();
}

function setBusy(btn, spin, label, busy, busyText) {
  btn.disabled = busy;
  spin.classList.toggle('active', busy);
  label.textContent = busy ? busyText : label.dataset.default || label.textContent;
  if (!busy && label.dataset.default) label.textContent = label.dataset.default;
}

function updateSynthBtn() {
  synthBtn.disabled = !textInput.value.trim() || textInput.value.length > MAX_CHARS;
}

function setStatus(el, type, msg) {
  el.className = type;
  el.textContent = msg;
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

// ── Init ──────────────────────────────────────────────────────────────
loadModels();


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
