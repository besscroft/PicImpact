(() => {
  const shell = document.querySelector('.app-shell, .public-shell, .preview-shell');
  if (!shell) throw new Error('Page shell is missing');
  const darkGallery = !shell.matches('.app-shell') && matchMedia('(prefers-color-scheme: dark)').matches;
  const expected = darkGallery ? 'oklch(0.15 0.003 240)' : 'oklch(0.97 0.0029 264.54)';
  if (getComputedStyle(shell).backgroundColor !== expected) {
    throw new Error(`Unexpected theme background on ${location.pathname}: ${getComputedStyle(shell).backgroundColor}`);
  }
  const remaining = [...document.querySelectorAll('select, input:not([type=file], [type=hidden], [data-slot]), textarea:not([data-slot]), button:not([data-slot])')]
    .filter(element => !element.closest('.maplibregl-control-container'));
  if (remaining.length) throw new Error(`Unmigrated controls on ${location.pathname}`);
  const theme = getComputedStyle(shell);
  if (theme.getPropertyValue('--glass-field-radius').trim() !== '0.75rem') throw new Error('Glass field radius is missing');
  if (theme.getPropertyValue('--success').trim() !== 'oklch(73.29% 0.1947 152.09)') throw new Error('Glass success color is missing');
  return `${location.pathname}: Glass theme and UI SDK controls`;
})()
