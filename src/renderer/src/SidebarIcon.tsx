import type { ReactElement } from 'react';

const iconPaths = {
  people: 'M13 8a4 4 0 1 1-8 0 4 4 0 0 1 8 0zM2.5 20c.5-4 3-6 6.5-6s6 2 6.500 6M16 9.500l5 5m0-5l-5 5',
  reelTemplates: 'M4 4h7v9H4zM13 4h7v5h-7zM13 11h7v9h-7zM4 15h7v5H4z',
  shortStudio: 'M7 3h10v18H7zM10 9l4 3-4 3z',
  shotStudio: 'M4 6h12v12H4zM16 10l4-2v8l-4-2zM8 12h4m-2-2v4',
  shorts: 'M4 5h16v10H9l-5 4z M8 9h8m-8 3h6',
  timeline: 'M4 6h16M4 12h16M4 18h16M8 4v4m8 2v4m-6 2v4',
  canvas: 'M4 4h5v5H4zM15 15h5v5h-5zM15 4h5v5h-5zM9 6.5h6M6.5 9v8.5H15',
  folder: 'M3.5 6h6l2 2h9v10h-17z',
  chat: 'M4 5h16v11H9l-5 4z',
  video: 'M4 5.5h16v13H4z M10 9l5 3-5 3z',
  broom: 'M19 4l-7 8M9 10l6 5-3 5H5l1-6z M8.500 20l1-3',
  refresh: 'M20 11a8 8 0 1 0-2 6m2-11v5h-5'
} as const;

export function SidebarIcon({ name }: { readonly name: keyof typeof iconPaths }): ReactElement {
  return (
    <svg className="desktop-sidebar-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor"
      strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={iconPaths[name]} />
    </svg>
  );
}
