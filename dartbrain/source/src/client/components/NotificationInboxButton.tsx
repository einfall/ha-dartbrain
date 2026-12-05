import { ActionIcon, CloseButton, Group, Popover, Text } from '@mantine/core';
import { BellIcon } from './AppIcons';
import { useNotificationInbox } from './AppNotifications';

const timeFormat = new Intl.DateTimeFormat('de-DE', {
  day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit',
});

export function NotificationInboxButton() {
  const inbox = useNotificationInbox();
  if (!inbox) return null;
  const { history, open, setOpen } = inbox;
  const unread = history.filter(entry => entry.unread).length;
  const unreadLabel = unread === 1 ? '1 ungelesene Meldung' : `${unread} ungelesene Meldungen`;

  return <Popover opened={open} onChange={setOpen} trapFocus returnFocus
    position="bottom-end" offset={8} width="min(23rem, calc(100vw - 1rem))" zIndex={11001}>
    <Popover.Target>
      <ActionIcon size="lg" variant="default" className="top-bar__notifications"
        aria-label="Benachrichtigungen" aria-description={unread ? unreadLabel : undefined}
        title={unread ? `Benachrichtigungen · ${unreadLabel}` : 'Benachrichtigungen'}
        onClick={() => setOpen(!open)}>
        <BellIcon />
        {unread > 0 && <span className="top-bar__notification-count" data-testid="notification-unread-count"
          aria-hidden="true">{unread}</span>}
      </ActionIcon>
    </Popover.Target>
    <Popover.Dropdown className="notification-inbox" aria-label="Benachrichtigungen">
      <Group className="notification-inbox__header" justify="space-between" wrap="nowrap">
        <Text component="h2" fw={700}>Benachrichtigungen</Text>
        <CloseButton onClick={() => setOpen(false)} aria-label="Benachrichtigungen schließen" />
      </Group>
      {history.length === 0 ? <Text className="notification-inbox__empty" size="sm" c="dimmed">Keine Benachrichtigungen</Text>
        : <ul className="notification-inbox__list" tabIndex={0} aria-label="Meldungsverlauf">
          {history.map(entry => <li key={entry.id}>
            <Group gap="xs" justify="space-between" align="baseline">
              <Text component="span" size="sm" fw={700}>{entry.title || 'Meldung'}</Text>
              <Text component="time" dateTime={new Date(entry.receivedAt).toISOString()} size="xs" c="dimmed">
                {timeFormat.format(entry.receivedAt)}
              </Text>
            </Group>
            <Text size="sm">{entry.message}</Text>
          </li>)}
        </ul>}
    </Popover.Dropdown>
  </Popover>;
}
