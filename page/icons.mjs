// Monochrome UI icons follow CodexHost's foreground and focus colors.
const strokes={
  laptop:'<rect x="4" y="4.5" width="16" height="12" rx="2"/><path d="m4 16.5-2 2a.85.85 0 0 0 .8 1.3h18.4a.85.85 0 0 0 .8-1.3l-2-2"/>',
  server:'<rect x="3" y="3.5" width="18" height="7" rx="2"/><rect x="3" y="13.5" width="18" height="7" rx="2"/><path d="M6.6 7h.1m-.1 10h.1M15 7h2.5M15 17h2.5"/>',
  eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
  hide:'<path d="m3 3 18 18M9.4 5.4A10 10 0 0 1 12 5c6.5 0 10 7 10 7s-.9 1.8-2.8 3.6M6.1 6.9C3.4 8.9 2 12 2 12s3.5 7 10 7a10 10 0 0 0 5.8-1.9M10 10a2.9 2.9 0 0 0 4 4"/>',
  refresh:'<path d="M20 5v5h-5M4 19v-5h5M4.6 9A8 8 0 0 1 18 6.7l2 2.5M19.4 15A8 8 0 0 1 6 17.3l-2-2.5"/>',
  sliders:'<path d="M3 7h3m5 0h10M3 17h10m5 0h3"/><circle cx="8.5" cy="7" r="2.5"/><circle cx="15.5" cy="17" r="2.5"/>',
  add:'<path d="M12 5v14M5 12h14"/>',
  right:'<path d="m9 5 7 7-7 7"/>',
  down:'<path d="m5 9 7 7 7-7"/>',
  back:'<path d="M20 12H4m7-7-7 7 7 7"/>',
  profile:'<circle cx="12" cy="7.5" r="4"/><path d="M4.5 20c0-4.2 3.3-6 7.5-6s7.5 1.8 7.5 6"/>',
  empty:'<path d="M3 13.5h5l1.5 3h5l1.5-3h5m-18 0L6.4 6a2 2 0 0 1 1.8-1.2h7.6A2 2 0 0 1 17.6 6l3.4 7.5v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2Z"/>'
}
export function icon(name,size=16){
  return `<svg class="sb-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${strokes[name]}</svg>`
}
