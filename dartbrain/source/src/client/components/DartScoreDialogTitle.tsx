import { Group } from '@mantine/core';
import { ProfileAvatar } from './profiles/AvatarPicker';

export function DartScoreDialogTitle({ name, avatarId, dartNumber }: {
  name?: string; avatarId?: string | null; dartNumber: number;
}) {
  return <Group component="span" gap="xs" wrap="nowrap" className="dart-score-dialog__identity">
    {name && <ProfileAvatar name={name} avatarId={avatarId} size={28} />}
    <span>{name || 'Punkte eingeben'} · Dart {dartNumber}</span>
  </Group>;
}
