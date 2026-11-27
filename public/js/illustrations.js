const frame = (inner, cls = '') => `<svg class="art ${cls}" viewBox="0 0 64 64" aria-hidden="true" focusable="false">${inner}</svg>`;

export const ART = {
  'wake-up': () => frame(`
    <circle class="accent" cx="32" cy="35" r="13"/>
    <path class="line-teal" d="M6 48h52M32 12V6M17 17l-4-4M47 17l4-4M10 35H4M60 35h-6"/>
    <path class="teal" d="M0 48h64v16H0z" opacity=".22"/>`),

  'morning-walk': () => frame(`
    <g class="art--foot-a"><ellipse class="teal" cx="25" cy="20" rx="7" ry="11"/><circle class="paper" cx="17" cy="28" r="2"/><circle class="paper" cx="21" cy="32" r="2"/><circle class="paper" cx="27" cy="33" r="2"/></g>
    <g class="art--foot-b"><ellipse class="ink" cx="42" cy="40" rx="7" ry="11"/><circle class="paper" cx="50" cy="48" r="2"/><circle class="paper" cx="45" cy="52" r="2"/><circle class="paper" cx="39" cy="52" r="2"/></g>
    <path class="line-teal thin" d="M12 56c12 4 28 4 40 0"/>`),

  'shower-breakfast': () => frame(`
    <path class="art--steam line-teal thin" d="M18 18c-4-5 4-7 0-12M28 17c-4-5 4-7 0-12"/>
    <path class="teal" d="M10 24h28v14a14 14 0 0 1-28 0z"/><path class="line-ink" d="M38 27h7a7 7 0 0 1 0 14h-7"/>
    <path class="paper" d="M44 36h14l-2 16H46z"/><path class="accent" d="M46 38h10l-1 5H47z"/>`),

  'university-study': () => frame(`
    <path class="teal" d="M12 48h40v7H12z"/><path class="ink" d="M16 39h36v7H16z"/><path class="accent" d="M21 30h32v7H21z"/>
    <path class="paper" d="M8 24l24-11 24 11-24 10z"/><path class="line-ink thin" d="M56 24v13c0 4-10 7-24 7"/>
    <circle class="accent" cx="56" cy="38" r="2"/>`),

  'break-sleep': () => frame(`
    <circle class="paper" cx="31" cy="32" r="19"/><circle class="teal" cx="31" cy="32" r="19" opacity=".18"/>
    <path class="line-ink thin" d="M21 31c3 3 6 3 9 0M34 31c3 3 6 3 9 0M28 41c3 2 6 2 9 0"/>
    <text class="ink" x="44" y="14" font-size="13" font-family="Arial" font-weight="700">Z</text>
    <text class="teal" x="53" y="7" font-size="9" font-family="Arial" font-weight="700">z</text>`),

  'break-sounds': () => frame(`
    <path class="line-ink" d="M12 37a20 20 0 0 1 40 0"/>
    <rect class="teal" x="8" y="35" width="9" height="16" rx="4"/><rect class="teal" x="47" y="35" width="9" height="16" rx="4"/>
    <path class="accent" d="M37 20v17l10-3V17z"/><circle class="ink" cx="34" cy="38" r="4"/><circle class="ink" cx="46" cy="35" r="4"/>`),

  programming: () => frame(`
    <rect class="ink" x="8" y="13" width="48" height="33" rx="5"/>
    <rect class="paper" x="12" y="17" width="40" height="25" rx="2"/>
    <path class="line-teal thin" d="M17 24h8M17 30h14M17 36h10"/>
    <path class="line-accent thin" d="M34 24h13M32 30h12M30 36h15"/>
    <path class="teal" d="M4 48h56l-4 6H8z"/>`),

  'personal-rest': () => frame(`
    <rect class="paper" x="15" y="7" width="36" height="50" rx="5"/><path class="line-teal thin" d="M23 7v50"/>
    <path class="line-ink thin" d="M29 22l3 3 6-7M29 38l3 3 6-7"/><path class="line-teal thin" d="M29 51h15"/>
    <circle class="accent" cx="20" cy="16" r="2"/>`),

  lunch: () => frame(`
    <circle class="paper" cx="32" cy="34" r="22"/><circle class="line-teal" cx="32" cy="34" r="15"/>
    <path class="teal" d="M26 27a6 6 0 0 1 12 0c0 5-6 5-6 10-6-5-6-5-6-10z"/>
    <path class="line-ink" d="M6 21v27M3 21v8a3 3 0 0 0 6 0v-8M56 20v28l-5-5"/>`),

  english: () => frame(`
    <path class="paper" d="M7 10h30a6 6 0 0 1 6 6v14a6 6 0 0 1-6 6H21l-8 7v-7H7a6 6 0 0 1-6-6V16a6 6 0 0 1 6-6z"/>
    <path class="paper" d="M35 30h20a6 6 0 0 1 6 6v9a6 6 0 0 1-6 6h-4v6l-7-6H35a6 6 0 0 1-6-6v-9a6 6 0 0 1 6-6z"/>
    <text class="ink" x="8" y="30" font-size="11" font-family="Arial" font-weight="700">Hello</text>
    <text class="teal" x="34" y="46" font-size="13" font-family="Arial" font-weight="700">Aa</text>`),

  memory: () => frame(`
    <path class="line-teal" d="M25 12c-8-4-16 3-14 11-7 4-6 14 1 16-2 8 8 14 14 8 4 5 12 2 12-4 8 0 12-9 6-14 4-7-3-16-11-12-2-5-6-6-8-5z"/>
    <circle class="art--pulse accent" cx="33" cy="32" r="5"/>
    <path class="line-ink thin" d="M20 27c5 1 7 4 8 8M44 25c-5 2-7 5-8 9M25 43c3-4 6-5 10-4"/>`),

  exercise: () => frame(`
    <g class="art--bob"><path class="line-ink" d="M18 22v20M46 22v20M22 32h20"/>
    <rect class="teal" x="7" y="17" width="10" height="30" rx="4"/><rect class="teal" x="47" y="17" width="10" height="30" rx="4"/>
    <rect class="accent" x="17" y="29" width="30" height="6" rx="2"/></g>`),

  dinner: () => frame(`
    <path class="teal" d="M7 31h50c-2 14-12 23-25 23S9 45 7 31z"/>
    <path class="paper" d="M7 31h50v5H7z"/><path class="line-ink thin" d="M12 36c8 10 32 10 40 0"/>
    <g class="art--stir"><path class="line-ink" d="M43 13v28"/><ellipse class="accent" cx="43" cy="13" rx="5" ry="7"/></g>`),

  portfolio: () => frame(`
    <rect class="paper" x="6" y="10" width="52" height="44" rx="6"/><path class="teal" d="M6 10h52v10H6z"/>
    <circle class="accent" cx="12" cy="15" r="2"/><circle class="accent" cx="19" cy="15" r="2"/>
    <rect class="ink" x="13" y="27" width="14" height="8" rx="2"/><rect class="teal" x="31" y="27" width="19" height="8" rx="2"/>
    <rect class="accent" x="13" y="39" width="10" height="8" rx="2"/><rect class="ink" x="27" y="39" width="23" height="8" rx="2"/>`),

  'free-time': () => frame(`
    <path class="paper" d="M12 8h38a4 4 0 0 1 4 4v44H16a4 4 0 0 1-4-4z"/><path class="line-teal thin" d="M20 8v48"/>
    <path class="line-ink thin" d="M27 22h19M27 31h19M27 40h12"/>
    <path class="accent" d="M45 49l12-12 4 4-12 12-6 2z"/><path class="line-ink thin" d="M45 49l4 4"/>`),

  relax: () => frame(`
    <path class="paper" d="M22 27h20v25H22z"/><path class="teal" d="M18 52h28v5H18z"/>
    <path class="art--flicker accent" d="M32 8c6 6 8 10 6 14-2 5-10 5-12 0-2-4 1-8 6-14z"/>
    <path class="line-teal thin" d="M32 17c2 2 3 4 2 6-1 2-4 2-5 0-1-2 1-4 3-6"/>`),

  sleep: () => frame(`
    <path class="teal" d="M43 8a23 23 0 1 0 12 39A25 25 0 0 1 43 8z"/>
    <path class="accent" d="M14 15l2 4 4 2-4 2-2 4-2-4-4-2 4-2zM55 36l1 3 3 1-3 1-1 3-1-3-3-1 3-1z"/>
    <circle class="paper" cx="28" cy="12" r="2"/>`),
};

export function taskArt(key) {
  return (ART[key] || ART['personal-rest'])();
}

export function heroArt() {
  return `<img class="hero-figure" src="/assets/masked-fitness-reader.png" alt="" aria-hidden="true" width="1312" height="1199" loading="eager" decoding="async" draggable="false">`;
}