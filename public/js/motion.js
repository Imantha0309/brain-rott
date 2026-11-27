import { reducedMotion } from './util.js';

export const MOTION = Object.freeze({
  fast: 150,
  normal: 220,
  slow: 420,
  enter: 420,
  ease: 'cubic-bezier(0.22, 1, 0.36, 1)',
  spring: 'cubic-bezier(0.34, 1.56, 0.64, 1)',
  inOut: 'cubic-bezier(0.65, 0, 0.35, 1)',
});

export function playViewEnter(node) {
  if (!node || reducedMotion() || !node.animate) return;
  node.animate(
    [
      { opacity: 0.55, transform: 'translateY(6px)' },
      { opacity: 1, transform: 'translateY(0)' },
    ],
    { duration: MOTION.normal, easing: MOTION.ease },
  );
}

export function flashClass(node, className = 'is-active', duration = MOTION.slow) {
  if (!node || reducedMotion()) return;
  node.classList.remove(className);
  void node.offsetWidth;
  node.classList.add(className);
  setTimeout(() => node.classList.remove(className), duration);
}

export const pulse = flashClass;

export function animateProgress(root) {
  if (!root) return;
  root.querySelectorAll('[data-progress-property="strokeDashoffset"]').forEach((node) => {
    const target = `${node.dataset.progressValue}${node.dataset.progressUnit ?? ''}`;
    const start = node.dataset.progressStart ?? target;
    if (reducedMotion()) {
      node.style.strokeDashoffset = target;
      return;
    }
    node.style.strokeDashoffset = start;
    requestAnimationFrame(() => requestAnimationFrame(() => { node.style.strokeDashoffset = target; }));
  });
}

export function animateScaleProgress(root) {
  if (!root) return;
  root.querySelectorAll('[data-progress-scale]').forEach((node) => {
    const axis = node.dataset.progressAxis === 'x' ? 'X' : 'Y';
    const target = `scale${axis}(${node.dataset.progressScale})`;
    const start = node.dataset.progressStart || `scale${axis}(0)`;
    if (reducedMotion()) {
      node.style.transform = target;
      return;
    }
    node.style.transform = start;
    requestAnimationFrame(() => requestAnimationFrame(() => { node.style.transform = target; }));
  });
}

export function tweenNumber(node, target, duration = MOTION.normal) {
  if (!node) return;
  const numeric = Number(target);
  if (!Number.isFinite(numeric) || reducedMotion()) {
    node.textContent = String(target);
    return;
  }
  const decimals = (String(target).split('.')[1] || '').length;
  const start = performance.now();
  const step = (time) => {
    const ratio = Math.min(1, (time - start) / duration);
    const eased = 1 - Math.pow(1 - ratio, 3);
    node.textContent = (numeric * eased).toFixed(decimals);
    if (ratio < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

export function flipDigit(node, className = 'digit-tick', duration = MOTION.fast + 30) {
  flashClass(node, className, duration);
}

export function burstConfetti(host = document.body) {
  if (!host || reducedMotion()) return;
  const colors = ['#3F7A6E', '#E8C547', '#F4F1EA', '#E4DFD2'];
  const layer = document.createElement('div');
  layer.className = 'confetti';
  layer.setAttribute('aria-hidden', 'true');
  for (let index = 0; index < 18; index += 1) {
    const piece = document.createElement('i');
    piece.style.setProperty('--x', `${4 + Math.random() * 92}%`);
    piece.style.setProperty('--drift', `${Math.round(-60 + Math.random() * 120)}px`);
    piece.style.setProperty('--delay', `${(Math.random() * 220).toFixed(0)}ms`);
    piece.style.setProperty('--size', `${5 + Math.round(Math.random() * 4)}px`);
    piece.style.setProperty('--color', colors[index % colors.length]);
    layer.append(piece);
  }
  host.append(layer);
  setTimeout(() => layer.remove(), 2700);
}
