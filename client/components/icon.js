import React from 'react';
const h = React.createElement;
const paths = {
  history: 'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
  refresh: 'M20 11a8 8 0 0 0-14.8-3M4 5v4h4M4 13a8 8 0 0 0 14.8 3M20 19v-4h-4',
  desk: 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z',
  branch: 'M6 3v12m0 0c0-5 12-2 12-8M9 18a3 3 0 1 1-6 0 3 3 0 0 1 6 0M21 5a3 3 0 1 1-6 0 3 3 0 0 1 6 0',
  handoff: 'M4 8h16l-4-4M20 16H4l4 4',
  folder: 'M3 7V5a1 1 0 0 1 1-1h5l2 2h9a1 1 0 0 1 1 1v12H3V7Z M3 9h18',
  file: 'M6 3h8l4 4v14H6V3ZM14 3v5h4M9 12h6M9 16h6',
  archive: 'M4 4h16v4H4V4ZM6 8v12h12V8M10 12h4',
  unarchive: 'M4 4h16v4H4V4ZM6 8v12h12V8m-9 6 3-3 3 3m-3-3v6',
  pin: 'm15.5 3.5 5 5-3 1-2 5.5 1 2-1.5 1.5-10-10L7.5 7l2 1 5-2 1-2.5ZM10 14l-6 6',
  unpin: 'm15.5 3.5 5 5-3 1-1 2.5M7.5 7l2 1 2-1m-5 3.5 8.5 8.5 1.5-1.5-1-2m-5.5-1.5-6 6M3 3l18 18',
  sections: 'M8 6h12M8 12h12M8 18h12M4 6h.01M4 12h.01M4 18h.01',
  plus: 'M12 5v14M5 12h14',
  search: 'M20 20l-5-5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
  edit: 'M14 5l5 5M4 20l5-1L21 7l-4-4L5 15l-1 5Z',
  sidebar: 'M9 4v16M4 4h16v16H4Z',
  chevron: 'M9 5l7 7-7 7',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  arrow: 'M12 19V5M6 11l6-6 6 6',
  down: 'M12 5v14M6 13l6 6 6-6',
  stop: 'M7 7h10v10H7Z',
  check: 'M5 12l4 4L19 6',
  mic: 'M9 5a3 3 0 0 1 6 0v6a3 3 0 0 1-6 0V5ZM5 10v1a7 7 0 0 0 14 0v-1M12 18v4M8 22h8',
  hand: 'M8 13V6a2 2 0 0 1 4 0v6M12 10V4a2 2 0 0 1 4 0v8M16 10V7a2 2 0 0 1 4 0v8c0 4-2 7-6 7h-1c-3 0-5-2-7-5l-3-5a2 2 0 0 1 3-2l2 3',
  shield: 'M12 3l8 4v5c0 5-5 8-8 10-3-2-8-5-8-10V7l8-4ZM8 12l3 3 5-6',
  close: 'M6 6l12 12M6 18 18 6',
  command: 'M5 7l5 5-5 5M13 17h6',
  filter: 'M4 7h16M7 12h10M10 17h4',
  settings: 'M4 7h16M4 17h16M8 4v6M16 14v6',
};
export function Icon({ name, size = 18, ...props }) {
  return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true, ...props }, h('path', { d: paths[name] ?? paths.command }));
}
