import { icon } from '../icons.js';
import * as sound from '../sound-manager.js';
import { SCENES } from './scenes.js';
import { dropdownMarkup } from '../dropdown.js';

const ICONS = {
  'cloud-rain': 'droplets',
  'cloud-lightning': 'zap',
  leaf: 'sunrise',
  waves: 'droplets',
  flame: 'sun',
  coffee: 'soup',
  'moon-star': 'moon-star',
  wind: 'music',
  'audio-lines': 'volume-2',
  activity: 'zap',
  music: 'music',
  bell: 'sparkles',
  'circle-dot': 'circle-check',
};

let panel = null;
let trigger = null;

function sceneLabel(id) {
  return SCENES.find((scene) => scene.id === id)?.label || id;
}

function announce(message) {
  const live = panel?.querySelector('[data-role="live"]');
  if (live) live.textContent = message;
}

function themeButtons(current) {
  return [['soft', 'Soft'], ['crisp', 'Crisp'], ['off', 'Off']]
    .map(([value, label]) => `<button type="button" class="pill ${current === value ? 'pill--accent' : ''}"
      data-theme="${value}" aria-pressed="${current === value}">${label}</button>`).join('');
}

function sceneGrid(state) {
  const active = new Set(state.layers.map((layer) => layer.id));
  return SCENES.map((scene) => {
    const isActive = active.has(scene.id);
    const suggested = state.preselect === scene.id;
    return `<button type="button" class="scene-button ${isActive ? 'is-active' : ''} ${suggested ? 'is-suggested' : ''}"
      data-scene="${scene.id}" aria-pressed="${isActive}" title="${suggested ? 'Suggested for tonight: ' : ''}${scene.label}">
      ${icon(ICONS[scene.icon] || scene.icon, 22)}
      <span>${scene.label}</span>
    </button>`;
  }).join('');
}

function layerRows(state) {
  if (!state.layers.length) {
    return `<div class="mixer-empty"><p class="muted">No scene playing. Pick one above — up to three can layer.</p></div>`;
  }
  return state.layers.map((layer) => `
    <div class="mixer-layer" data-layer="${layer.id}">
      <div class="mixer-layer-head">
        <strong>${sceneLabel(layer.id)}</strong>
        <button type="button" class="icon-button" data-remove-scene="${layer.id}" aria-label="Stop ${sceneLabel(layer.id)}">${icon('x', 16)}</button>
      </div>
      <label>
        <span class="visually-hidden">${sceneLabel(layer.id)} volume</span>
        <input type="range" min="0" max="100" value="${Math.round(layer.volume * 100)}"
          data-scene-volume="${layer.id}" aria-label="${sceneLabel(layer.id)} volume">
        <output>${Math.round(layer.volume * 100)}%</output>
      </label>
    </div>`).join('');
}

function signatures(state) {
  return {
    theme: state.theme,
    scenes: `${state.layers.map((layer) => layer.id).join(',')}|${state.preselect || ''}`,
    layers: state.layers.map((layer) => layer.id).join(','),
  };
}

function build() {
  const state = sound.getState();
  panel = document.createElement('div');
  panel.className = 'mixer';
  panel.id = 'soundscape-mixer';
  panel.setAttribute('role', 'dialog');
  panel.setAttribute('aria-modal', 'false');
  panel.setAttribute('aria-label', 'Soundscape mixer');
  panel.hidden = true;
  panel.innerHTML = `
    <div class="mixer-card">
      <div class="mixer-head">
        <div><p class="eyebrow">Soundscape</p><h2>Make a quiet background.</h2></div>
        <button type="button" class="icon-button" data-close-mixer aria-label="Close soundscape mixer">${icon('x', 20)}</button>
      </div>
      <p class="mixer-note">Sounds are generated in your browser. Nothing is downloaded.</p>
      <p class="visually-hidden" data-role="live" aria-live="polite"></p>

      <div class="mixer-section">
        <p class="mixer-label">Sound theme</p>
        <div class="mixer-themes" data-role="themes" data-signature="${state.theme}">${themeButtons(state.theme)}</div>
      </div>

      <div class="mixer-section">
        <p class="mixer-label">Scenes</p>
        <div class="mixer-scenes" data-role="scenes" data-signature="${signatures(state).scenes}">${sceneGrid(state)}</div>
      </div>

      <div class="mixer-section">
        <p class="mixer-label">Layers <span class="muted">(up to 3)</span></p>
        <div class="mixer-layers" data-role="layers" data-signature="${signatures(state).layers}">${layerRows(state)}</div>
      </div>

      <div class="mixer-section mixer-grid">
        <label class="mixer-field">UI effects <output data-role="fx-value">${state.volume}%</output>
          <input type="range" min="0" max="100" value="${state.volume}" data-volume="fx" aria-label="UI effects volume">
        </label>
        <label class="mixer-field">Ambient <output data-role="ambient-value">${state.ambientVolume}%</output>
          <input type="range" min="0" max="100" value="${state.ambientVolume}" data-volume="ambient" aria-label="Ambient volume">
        </label>
        <label class="mixer-field">Fade
          ${dropdownMarkup({ id: 'mixer-fade', value: String(state.fade), options: [1, 2, 3].map((value) => ({ value: String(value), label: `${value} second${value > 1 ? 's' : ''}` })), label: 'Fade time', data: { setting: 'fade' } })}
        </label>
        <label class="mixer-field">Sleep timer
          ${dropdownMarkup({ id: 'mixer-sleep', value: String(state.sleepMinutes), options: [0, 15, 30, 60].map((value) => ({ value: String(value), label: value ? `${value} minutes` : 'Off' })), label: 'Sleep timer', data: { setting: 'sleep' } })}
        </label>
      </div>

      <div class="mixer-section mixer-switches">
        <label class="switch-row"><span>Pause after 60s hidden</span><input type="checkbox" data-setting="pauseHidden" ${state.pauseHidden ? 'checked' : ''} aria-label="Pause after 60 seconds hidden"></label>
        <label class="switch-row"><span>Visual ambience</span><input type="checkbox" data-setting="visualAmbience" ${state.visualAmbience ? 'checked' : ''} aria-label="Visual ambience"></label>
        <label class="switch-row"><span>Focus auto-scene</span><input type="checkbox" data-setting="focusAuto" ${state.focusAuto ? 'checked' : ''} aria-label="Focus auto-scene"></label>
      </div>

      <div class="mixer-section mixer-focus">
        <label class="mixer-field">Focus scene
          ${dropdownMarkup({ id: 'mixer-focus-scene', value: state.focusScene, options: SCENES.map((scene) => ({ value: scene.id, label: scene.label })), label: 'Focus scene', data: { setting: 'focusScene' } })}
        </label>
        <label class="mixer-field">Break scene
          ${dropdownMarkup({ id: 'mixer-break-scene', value: state.breakScene, options: SCENES.map((scene) => ({ value: scene.id, label: scene.label })), label: 'Break scene', data: { setting: 'breakScene' } })}
        </label>
      </div>
      <p class="mixer-hint">Space plays or pauses a scene. M mutes. Arrow keys adjust sliders.</p>
    </div>`;
  document.body.append(panel);
}

function sync() {
  if (!panel || panel.hidden) return;
  const state = sound.getState();
  const next = signatures(state);
  const themes = panel.querySelector('[data-role="themes"]');
  if (themes && themes.dataset.signature !== next.theme) {
    themes.innerHTML = themeButtons(state.theme);
    themes.dataset.signature = next.theme;
  }
  const scenes = panel.querySelector('[data-role="scenes"]');
  if (scenes && scenes.dataset.signature !== next.scenes) {
    scenes.innerHTML = sceneGrid(state);
    scenes.dataset.signature = next.scenes;
  }
  const layers = panel.querySelector('[data-role="layers"]');
  if (layers && layers.dataset.signature !== next.layers) {
    layers.innerHTML = layerRows(state);
    layers.dataset.signature = next.layers;
  } else if (layers) {
    state.layers.forEach((layer) => {
      const input = layers.querySelector(`[data-scene-volume="${layer.id}"]`);
      if (!input) return;
      const percent = String(Math.round(layer.volume * 100));
      if (document.activeElement !== input) input.value = percent;
      const output = input.parentElement?.querySelector('output');
      if (output) output.textContent = `${percent}%`;
    });
  }
  const fx = panel.querySelector('[data-volume="fx"]');
  const ambient = panel.querySelector('[data-volume="ambient"]');
  if (fx && document.activeElement !== fx) {
    fx.value = String(state.volume);
    panel.querySelector('[data-role="fx-value"]').textContent = `${state.volume}%`;
  }
  if (ambient && document.activeElement !== ambient) {
    ambient.value = String(state.ambientVolume);
    panel.querySelector('[data-role="ambient-value"]').textContent = `${state.ambientVolume}%`;
  }
  const setters = {
    fade: String(state.fade),
    sleep: String(state.sleepMinutes),
    focusScene: state.focusScene,
    breakScene: state.breakScene,
  };
  Object.entries(setters).forEach(([name, value]) => {
    const node = panel.querySelector(`[data-setting="${name}"]`);
    if (node && document.activeElement !== node) node.value = value;
  });
  [['pauseHidden', state.pauseHidden], ['visualAmbience', state.visualAmbience], ['focusAuto', state.focusAuto]]
    .forEach(([name, value]) => {
      const node = panel.querySelector(`[data-setting="${name}"]`);
      if (node) node.checked = value;
    });
}

export function initSoundMixer() {
  if (panel) return;
  build();
  window.addEventListener('brainupgrade:sound', sync);

  panel.addEventListener('click', (event) => {
    const close = event.target.closest('[data-close-mixer]');
    if (close) { closeSoundMixer(); return; }
    const theme = event.target.closest('button[data-theme]');
    if (theme) {
      const label = theme.dataset.theme;
      sound.setTheme(label);
      announce(`Sound theme ${label}.`);
      sound.play('click');
      return;
    }
    const scene = event.target.closest('[data-scene]');
    if (scene) {
      const id = scene.dataset.scene;
      if (sound.getState().layers.some((layer) => layer.id === id)) {
        sound.removeScene(id);
        announce(`${sceneLabel(id)} stopped.`);
      } else if (sound.addScene(id, 0.6)) {
        announce(`${sceneLabel(id)} playing, 60 percent.`);
      } else {
        announce('Three scenes are already playing. Remove one first.');
      }
      sound.play('click');
      return;
    }
    const remove = event.target.closest('[data-remove-scene]');
    if (remove) {
      sound.removeScene(remove.dataset.removeScene);
      announce(`${sceneLabel(remove.dataset.removeScene)} stopped.`);
      sound.play('click');
    }
  });

  panel.addEventListener('input', (event) => {
    const target = event.target;
    const volumeTarget = target.dataset.volume;
    if (volumeTarget === 'fx') {
      sound.setVolume(target.value);
      panel.querySelector('[data-role="fx-value"]').textContent = `${target.value}%`;
    } else if (volumeTarget === 'ambient') {
      sound.setAmbientVolume(target.value);
      panel.querySelector('[data-role="ambient-value"]').textContent = `${target.value}%`;
    } else if (target.dataset.sceneVolume) {
      const id = target.dataset.sceneVolume;
      sound.setSceneVolume(id, Number(target.value) / 100);
      const output = target.parentElement.querySelector('output');
      if (output) output.textContent = `${target.value}%`;
      announce(`${sceneLabel(id)} playing, ${target.value} percent.`);
    }
  });

  panel.addEventListener('change', (event) => {
    const target = event.target;
    const setting = target.dataset.setting;
    if (!setting) return;
    if (setting === 'fade') sound.setFade(target.value);
    else if (setting === 'sleep') {
      sound.setSleepMinutes(target.value);
      announce(target.value === '0' ? 'Sleep timer off.' : `Sleep timer set to ${target.value} minutes.`);
    } else if (setting === 'pauseHidden') sound.setPauseHidden(target.checked);
    else if (setting === 'visualAmbience') sound.setVisualAmbience(target.checked);
    else if (setting === 'focusAuto') sound.setFocusAuto(target.checked);
    else if (setting === 'focusScene') sound.setFocusScene(target.value);
    else if (setting === 'breakScene') sound.setBreakScene(target.value);
  });

  panel.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      closeSoundMixer();
      return;
    }
    const typing = event.target.matches('input, select, textarea, dropdown-menu');
    if (!typing && event.key.toLowerCase() === 'm') {
      event.preventDefault();
      sound.toggle();
      announce(sound.isEnabled() ? 'Sound on.' : 'Sound muted.');
      return;
    }
    if (!typing && event.key === ' ' && !event.target.closest('button')) {
      event.preventDefault();
      const state = sound.getState();
      if (state.layers.length) {
        sound.setLayers([]);
        announce('Soundscape paused.');
      } else {
        sound.addScene('brown', 0.6);
        announce('Brown noise playing, 60 percent.');
      }
    }
  });
}

export function openSoundMixer(button = null) {
  if (!panel) initSoundMixer();
  trigger = button || document.activeElement;
  panel.hidden = false;
  sync();
  sound.play('modal-open');
  panel.querySelector('[data-close-mixer]')?.focus();
}

export function isSoundMixerOpen() {
  return Boolean(panel && !panel.hidden);
}

export function closeSoundMixer() {
  if (!panel || panel.hidden) return;
  panel.hidden = true;
  sound.play('modal-close');
  if (trigger?.isConnected) trigger.focus();
  trigger = null;
}
