import { icon } from './icons.js';
import { escapeHtml, pad2 } from './util.js';

let dropdownCount = 0;

function normalizeOption(option) {
  if (typeof option === 'string' || typeof option === 'number') {
    return { value: String(option), label: String(option) };
  }
  return {
    value: String(option.value ?? ''),
    label: String(option.label ?? option.value ?? ''),
    group: option.group ? String(option.group) : '',
    meta: option.meta ? String(option.meta) : '',
    keywords: option.keywords ? String(option.keywords) : '',
  };
}

export function timeOptions(includeMidnight = true) {
  const rows = [];
  for (let hour = 0; hour < 24; hour += 1) {
    [0, 15, 30, 45].forEach((minute) => {
      if (hour === 0 && minute === 0 && !includeMidnight) return;
      const value = `${pad2(hour)}:${pad2(minute)}`;
      rows.push({ value, label: value, group: `${pad2(hour)}:00 hour`, meta: hour < 6 ? 'night' : '' });
    });
  }
  return rows;
}

export function dropdownMarkup({
  id,
  name = '',
  value = '',
  options = [],
  label = '',
  className = '',
  data = {},
  placeholder = 'Choose one',
} = {}) {
  dropdownCount += 1;
  const elementId = id || `dropdown-${dropdownCount}`;
  const attrs = Object.entries(data)
    .map(([key, item]) => ` data-${key}="${escapeHtml(item)}"`)
    .join('');
  return `<dropdown-menu id="${escapeHtml(elementId)}" name="${escapeHtml(name)}" value="${escapeHtml(value)}"
    options="${escapeHtml(JSON.stringify(options.map(normalizeOption)))}"
    placeholder="${escapeHtml(placeholder)}" class="${escapeHtml(className)}"${attrs}
    aria-label="${escapeHtml(label)}"></dropdown-menu>`;
}

class DropdownMenu extends HTMLElement {
  constructor() {
    super();
    this._value = '';
    this._options = [];
    this._filtered = [];
    this._active = -1;
    this._outside = null;
  }

  connectedCallback() {
    if (this.dataset.ready === 'true') return;
    this.dataset.ready = 'true';
    try {
      this._options = JSON.parse(this.getAttribute('options') || '[]').map(normalizeOption);
    } catch {
      this._options = [];
    }
    this._value = this.getAttribute('value') || this._options[0]?.value || '';
    if (!this.id) this.id = `dropdown-${dropdownCount += 1}`;
    this.classList.add('dropdown');
    this.innerHTML = `
      <input type="hidden" name="${escapeHtml(this.getAttribute('name') || '')}" value="${escapeHtml(this._value)}">
      <button class="dropdown-button" type="button" aria-haspopup="listbox" aria-controls="${this.id}-listbox" aria-expanded="false">
        <span class="dropdown-value" data-role="value"></span>
        ${icon('chevron-down', 18, 'dropdown-chevron')}
      </button>
      <div class="dropdown-panel" id="${this.id}-listbox" role="listbox" tabindex="-1" hidden>
        ${this._options.length > 12 ? `<label class="dropdown-search">
          ${icon('search', 16)}
          <span class="visually-hidden">Search ${escapeHtml(this.getAttribute('aria-label') || 'options')}</span>
          <input type="search" autocomplete="off" placeholder="Search options">
        </label>` : ''}
        ${this.getAttribute('data-time') !== null ? `<div class="dropdown-strip" role="group" aria-label="Jump to an hour">${Array.from({ length: 24 }, (_, hour) => `<button type="button" data-hour="${pad2(hour)}" aria-label="Show ${pad2(hour)} o'clock">${pad2(hour)}</button>`).join('')}</div>` : ''}
        <div class="dropdown-options" data-role="options"></div>
      </div>`;
    this._button = this.querySelector('.dropdown-button');
    this._panel = this.querySelector('.dropdown-panel');
    this._search = this.querySelector('.dropdown-search input');
    this._optionsHost = this.querySelector('[data-role="options"]');
    this._button.addEventListener('click', () => (this.open ? this.close() : this.show()));
    this._button.addEventListener('keydown', (event) => this.handleKey(event));
    this._panel.addEventListener('keydown', (event) => this.handleKey(event));
    this._panel.addEventListener('click', (event) => {
      const hour = event.target.closest('[data-hour]');
      if (hour) {
        const first = this._filtered.findIndex((option) => option.value.startsWith(`${hour.dataset.hour}:`));
        if (first >= 0) {
          this.setActive(first);
          this.optionNodes()[first]?.scrollIntoView({ block: 'nearest' });
        }
        return;
      }
      const option = event.target.closest('[role="option"]');
      if (option) this.setValue(option.dataset.value);
    });
    this._search?.addEventListener('input', () => this.renderOptions(this._search.value));
    this.paint();
    this.renderOptions('');
  }

  get value() {
    return this._value;
  }

  set value(next) {
    this.setValue(next, true);
  }

  get open() {
    return Boolean(this._panel && !this._panel.hidden);
  }

  set open(next) {
    if (next) this.show();
    else this.close();
  }

  get selectedLabel() {
    return this._options.find((option) => option.value === this._value)?.label || this.getAttribute('placeholder') || 'Choose one';
  }

  setValue(next, silent = false) {
    const value = String(next ?? '');
    if (value === this._value && !silent) {
      this.close();
      return;
    }
    this._value = value;
    this.setAttribute('value', value);
    const hidden = this.querySelector('input[type="hidden"]');
    if (hidden) hidden.value = value;
    this.paint();
    this.renderOptions(this._search?.value || '');
    if (!silent) {
      this.dispatchEvent(new Event('change', { bubbles: true }));
      this.close();
      this._button?.focus();
    }
  }

  paint() {
    const node = this.querySelector('[data-role="value"]');
    if (node) node.textContent = this.selectedLabel;
    this._button?.setAttribute('aria-label', `${this.getAttribute('aria-label') || 'Choose'}: ${this.selectedLabel}`);
  }

  optionNodes() {
    return [...this.querySelectorAll('[role="option"]')];
  }

  setActive(index) {
    const nodes = this.optionNodes();
    if (!nodes.length) return;
    this._active = Math.max(0, Math.min(nodes.length - 1, index));
    nodes.forEach((node, position) => node.classList.toggle('is-active', position === this._active));
    const activeId = nodes[this._active]?.id;
    if (activeId) {
      this._panel.setAttribute('aria-activedescendant', activeId);
      this._search?.setAttribute('aria-activedescendant', activeId);
    }
    nodes[this._active]?.scrollIntoView({ block: 'nearest' });
  }

  renderOptions(term = '') {
    if (!this._optionsHost) return;
    const needle = term.trim().toLowerCase();
    this._filtered = this._options.filter((option) => !needle
      || `${option.label} ${option.group} ${option.meta} ${option.keywords}`.toLowerCase().includes(needle));
    let lastGroup = null;
    this._optionsHost.innerHTML = this._filtered.map((option) => {
      const group = option.group && option.group !== lastGroup ? `<p class="dropdown-group" role="presentation">${escapeHtml(option.group)}</p>` : '';
      lastGroup = option.group;
      const index = this._options.indexOf(option);
      return `${group}<button type="button" class="dropdown-option ${option.value === this._value ? 'is-selected' : ''}"
        id="${this.id}-option-${index}" role="option" aria-selected="${option.value === this._value}"
        data-value="${escapeHtml(option.value)}" tabindex="-1">
        <span class="dropdown-option-label">${escapeHtml(option.label)}</span>
        ${option.meta ? `<small>${escapeHtml(option.meta)}</small>` : ''}
        ${icon('check', 16, 'dropdown-tick')}
      </button>`;
    }).join('') || '<p class="dropdown-empty">No matching options.</p>';
    this._active = this._filtered.findIndex((option) => option.value === this._value);
    this.optionNodes().forEach((node, index) => node.classList.toggle('is-active', index === this._active));
  }

  show() {
    if (!this._panel) return;
    this._panel.hidden = false;
    this._button.setAttribute('aria-expanded', 'true');
    this.setActive(this._filtered.findIndex((option) => option.value === this._value));
    (this._search || this._panel).focus();
    this._outside = (event) => {
      if (!event.target.closest?.('.dropdown')) this.close();
    };
    document.addEventListener('pointerdown', this._outside, { capture: true });
  }

  close() {
    if (!this._panel || this._panel.hidden) return;
    this._panel.hidden = true;
    this._button.setAttribute('aria-expanded', 'false');
    this._panel.removeAttribute('aria-activedescendant');
    this._search?.removeAttribute('aria-activedescendant');
    if (this._outside) document.removeEventListener('pointerdown', this._outside, { capture: true });
    this._outside = null;
  }

  handleKey(event) {
    if (!this.open) {
      if (['ArrowDown', 'ArrowUp', 'Enter', ' '].includes(event.key)) {
        event.preventDefault();
        this.show();
      }
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      this.close();
      this._button.focus();
      return;
    }
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const step = event.key === 'ArrowDown' ? 1 : -1;
      this.setActive(this._active + step);
      return;
    }
    if (event.key === 'Home' || event.key === 'End') {
      event.preventDefault();
      this.setActive(event.key === 'Home' ? 0 : this._filtered.length - 1);
      return;
    }
    if (event.key === 'Enter' || (event.key === ' ' && event.target !== this._search)) {
      event.preventDefault();
      const option = this._filtered[this._active];
      if (option) this.setValue(option.value);
    }
  }

  disconnectedCallback() {
    if (this._outside) document.removeEventListener('pointerdown', this._outside, { capture: true });
  }
}

if (!customElements.get('dropdown-menu')) customElements.define('dropdown-menu', DropdownMenu);
