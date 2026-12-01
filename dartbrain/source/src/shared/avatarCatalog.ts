// Snapshot of https://github.com/einfall/vodi/blob/main/app/src/main/assets/netflix_avatars.json
// Catalog IDs are stored with profiles so changing a name or the display order keeps its avatar.
import source from './assets/netflix_avatars.json';

// Character labels verified against the catalogue thumbnails. The snapshot otherwise has opaque IDs.
const labels = new Map([
  ['214', 'Death Metal Retsuko'], ['215', 'Retsuko'], ['216', 'Haida'], ['217', 'Fenneko'], ['218', 'Washimi'], ['219', 'Gori'],
  ['220', 'Tadano'], ['221', 'Kabae'], ['222', 'Anai'], ['223', 'Tsunoda'], ['224', 'Tsubone'], ['225', 'Ton'],
  ['226', 'Komiya'], ['227', 'Resasuke'], ['228', 'Puko'], ['229', "Retsuko's Mother"], ['230', 'Karaoke Microphone'],
  ['25', 'Loading Circle'], ['26', 'Pixel Bandersnatch'], ['501', 'BoJack'], ['502', 'Diane'], ['503', 'Mr Peanut Butter'],
  ['504', 'Princess Carolyn'], ['505', 'Todd'], ['232', 'Dracula'], ['233', 'Trevor'],
]);

const entries = source.map(({ id, url }) => ({ id: String(id), label: labels.get(String(id)) ?? `Avatar ${id}`, url }));
const avatarById = new Map(entries.map(avatar => [avatar.id, avatar]));
export const avatars = [
  ...[...labels.keys()].flatMap(id => avatarById.get(id) ?? []),
  ...entries.filter(avatar => !labels.has(avatar.id)),
];

export function isAvatarId(id: string): boolean {
  return avatarById.has(id);
}

export function avatarUrl(id: string | null | undefined): string | undefined {
  return id ? avatarById.get(id)?.url : undefined;
}
