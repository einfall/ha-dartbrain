/** File naming compatibility, independently derived from the projects' documented trigger keys. */
const aliases: Record<string, string> = {
  game_on: 'gameon', 'game on': 'gameon', matchon: 'gameon',
  game_shot: 'gameshot', 'game shot': 'gameshot',
  gameshot_and_the_match: 'matchshot', 'gameshot and the match': 'matchshot',
  set_shot: 'setshot', match_shot: 'matchshot',
  miss: 'outside', out: 'outside',
  bust: 'busted', no_score: 'busted', noscore: 'busted',
  bullseye: 'bull', d25: 'bull', sb: 's25', db: 'bull',
  'you require': 'you_require', yourequire: 'you_require',
};
export function normalizeCallerTrigger(value: string): string | null {
  const key = value.trim().toLowerCase().replace(/\+\d+$/, '').replace(/_mono$/, '');
  if (!key || key.length > 120 || /[\u0000-\u001f/\\]/.test(key)) return null;
  if (/^\d+$/.test(key) && Number(key) <= 180) return String(Number(key));
  const field = /^(single|double|triple)[ _-]?(\d{1,2})$/.exec(key);
  if (field && Number(field[2]) >= 1 && Number(field[2]) <= 20) return field[1][0] === 's' ? 's' + Number(field[2]) : field[1][0] === 'd' ? 'd' + Number(field[2]) : 't' + Number(field[2]);
  return aliases[key] ?? key;
}

/** ADC templates are semicolon CSV, with quoted fields and a spoken text followed by trigger keys. */
export function callerCsv(text: string): string[][] {
  const rows: string[][] = []; let row: string[] = [], field = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') { field += '"'; i++; }
      else quoted = !quoted;
    } else if (!quoted && (c === ';' || c === '\n')) {
      row.push(field.replace(/\r$/, '')); field = '';
      if (c === '\n') { rows.push(row); row = []; }
    } else field += c;
  }
  if (field || row.length) { row.push(field.replace(/\r$/, '')); rows.push(row); }
  if (quoted) throw new Error('Unvollständige CSV-Vorlage im Stimmenpaket.');
  return rows;
}

export function triggersForFile(name: string, rows?: string[][]): string[] {
  const base = name.replace(/^.*\//, '').replace(/\.(mp3|wav)$/i, '');
  // The original Tools URL importer assigns this legacy turn-level clip to miss AND busted.
  // Preserve its literal key and the proven bust use; do not turn it into a single-dart miss.
  if (base.toLowerCase() === 'miss_3rd_dart') return ['miss_3rd_dart', 'busted'];
  const indexed = /^AM-(\d{5})_/i.exec(base);
  if (indexed && rows) {
    const row = rows[Number(indexed[1])];
    if (!row) return [];
    const fields = row.map(field => field.trim()).filter(Boolean);
    return [...new Set((fields.length > 1 ? fields.slice(1) : fields).flatMap(field => normalizeCallerTrigger(field) ?? []))];
  }
  return [normalizeCallerTrigger(base)].filter((value): value is string => value !== null);
}

export const urlCallerNames = [
  ...Array.from({ length: 181 }, (_, index) => String(index)),
  ...['s', 'd', 't'].flatMap(prefix => Array.from({ length: 20 }, (_, index) => prefix + (index + 1))),
  's25', 'bull', 'bullseye', 'outside', 'miss', 'miss_3rd_dart', 'busted', 'bust',
  'gameon', 'game_on', 'game on', 'gameshot', 'setshot', 'matchshot',
  'gameshot and the match', 'gameshot_and_the_match', 'you_require', 'double', 'triple', 'next_player',
];
