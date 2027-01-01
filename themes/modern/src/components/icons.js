const svg = (inner, size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;

export const iconCube = (size = 16) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m21 16-9 5-9-5V8l9-5 9 5z" stroke="#FFFFFF"/><path d="m3.3 7 8.7 5 8.7-5M12 22V12" stroke="#FCD34D"/></svg>`;

/* Crisp bilingual translation glyph (文 / A) */
export const iconTranslate = (size = 14) =>
  svg(`<path d="m5 8 6 6"/><path d="m4 14 6-6 2-3"/><path d="M2 5h12"/><path d="M7 2h1"/><path d="m22 22-5-10-5 10"/><path d="M14 18h6"/>`, size);

export const iconGithub = (size = 14) =>
  `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M12 .5a11.5 11.5 0 0 0-3.64 22.41c.58.1.79-.25.79-.56v-2.02c-3.2.7-3.88-1.36-3.88-1.36-.52-1.33-1.28-1.69-1.28-1.69-1.05-.71.08-.7.08-.7 1.16.08 1.77 1.19 1.77 1.19 1.03 1.77 2.7 1.26 3.36.96.1-.75.4-1.26.73-1.55-2.56-.29-5.25-1.28-5.25-5.69 0-1.26.45-2.28 1.18-3.09-.12-.29-.51-1.46.11-3.05 0 0 .97-.31 3.17 1.18a10.96 10.96 0 0 1 5.77 0c2.2-1.49 3.16-1.18 3.16-1.18.63 1.59.24 2.76.12 3.05.74.81 1.18 1.83 1.18 3.09 0 4.42-2.7 5.39-5.27 5.68.41.36.78 1.06.78 2.14v3.17c0 .31.21.67.8.56A11.5 11.5 0 0 0 12 .5Z"/></svg>`;

export const iconSearch = (size = 14) =>
  svg(`<circle cx="11" cy="11" r="7.5"/><path d="m20 20-3.6-3.6"/>`, size);

export const iconX = (size = 15) =>
  svg(`<path d="M18 6 6 18"/><path d="m6 6 12 12"/>`, size);

export const iconMenu = (size = 16) =>
  svg(`<path d="M4 7h16"/><path d="M4 12h16"/><path d="M4 17h16"/>`, size);

export const iconCopy = (size = 14) =>
  svg(`<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>`, size);

export const iconCheck = (size = 14) =>
  svg(`<path d="M20 6 9 17l-5-5"/>`, size);

export const iconDownload = (size = 14) =>
  svg(`<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/>`, size);

export const iconFile = (size = 15) =>
  svg(`<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/>`, size);

export const iconSun = (size = 14) =>
  svg(`<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2m-7.07-14.93 1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/>`, size);

export const iconMoon = (size = 14) =>
  svg(`<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>`, size);

export const iconChevronDown = (size = 12) =>
  svg(`<path d="m6 9 6 6 6-6"/>`, size);

export const iconChevronUp = (size = 14) =>
  svg(`<path d="m18 15-6-6-6 6"/>`, size);

export const iconSort = (way, size = 13) => {
  if (way > 0) return svg(`<path d="m12 5-6 6"/><path d="m12 5 6 6"/><path d="M12 5v14"/>`, size);
  if (way < 0) return svg(`<path d="m12 19-6-6"/><path d="m12 19 6-6"/><path d="M12 5v14"/>`, size);
  return svg(`<path d="m7 15 5 5 5-5"/><path d="m7 9 5-5 5 5"/>`, size);
};

export const iconLock = (size = 18) =>
  svg(`<rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/>`, size);

export const iconRetry = (size = 15) =>
  svg(`<path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/>`, size);

export const iconLink = (size = 14) =>
  svg(`<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71"/>`, size);
