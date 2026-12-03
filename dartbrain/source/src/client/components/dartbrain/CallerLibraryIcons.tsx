export function CallerLibraryIcon({ kind }: { kind: 'download' | 'local' | 'cloud' | 'play' | 'stop' | 'voice' | 'zip' }) {
  return <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth={1.7}
    strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {kind === 'download' && <path d="M12 3v12m-5-5 5 5 5-5M4 16v5h16v-5" />}
    {kind === 'local' && <><path d="m4 10 3-6h10l3 6v10H4Z M4 10h16" /><circle cx="16.5" cy="15.5" r=".8" /><path d="M8 16h3" /></>}
    {kind === 'cloud' && <path d="M7 17a5 5 0 1 1 .8-9.9 6 6 0 0 1 11.6 2.2A4 4 0 0 1 19 17M12 12v9m-3-3 3 3 3-3" />}
    {kind === 'play' && <><circle cx="12" cy="12" r="9" /><path d="m10 8 6 4-6 4Z" fill="currentColor" stroke="none" /></>}
    {kind === 'stop' && <><circle cx="12" cy="12" r="9" /><rect x="9" y="9" width="6" height="6" fill="currentColor" stroke="none" /></>}
    {kind === 'voice' && <path d="M3 10v4m4-8v12m5-15v18m5-15v12m4-8v4" />}
    {kind === 'zip' && <><path d="M7 3h7l4 4v14H5V3Zm7 0v5h4M10 4v2m0 2v2m0 2v2" /><rect x="9" y="16" width="3" height="3" /></>}
  </svg>;
}
