import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Notification, Portal, Stack } from '@mantine/core';
import './appNotifications.css';

type NoticeText = { message: string; title?: string };
type Notice = NoticeText & {
  id: string; occurrence: string; historyOnly: boolean; color?: string; role?: 'alert' | 'status'; onClose: () => void;
  actionLabel?: string; onAction?: () => void;
};
const Notifications = createContext<{ show: (notice: Notice, record: boolean) => void; hide: (id: string) => void } | null>(null);

type HistoryEntry = NoticeText & { id: string; receivedAt: number; unread: boolean };
type NotificationState = { notices: Notice[]; history: HistoryEntry[]; open: boolean };
const NotificationInbox = createContext<{
  history: HistoryEntry[];
  open: boolean;
  setOpen: (open: boolean) => void;
} | null>(null);
const MAX_HISTORY = 50;

export function useNotificationInbox() {
  return useContext(NotificationInbox);
}

/** Errors float above the interface instead of changing the board's available height. */
export function AppNotificationsProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<NotificationState>({ notices: [], history: [], open: false });
  const show = useCallback((notice: Notice, record: boolean) => {
    const receivedAt = Date.now();
    setState(current => {
      const { id, historyOnly, occurrence, title, message } = notice;
      const notices = current.notices.filter(item => item.id !== id);
      if (!historyOnly) notices.push(notice);
      const history = record
        ? [{ id: occurrence, title, message, receivedAt, unread: !current.open }, ...current.history].slice(0, MAX_HISTORY)
        : current.history;
      return { ...current, notices, history };
    });
  }, []);
  const hide = useCallback((id: string) => setState(current => current.notices.some(item => item.id === id)
    ? { ...current, notices: current.notices.filter(item => item.id !== id) } : current), []);
  const setOpen = useCallback((open: boolean) => setState(current => current.open === open ? current : {
    ...current,
    open,
    history: open ? current.history.map(entry => entry.unread ? { ...entry, unread: false } : entry) : current.history,
  }), []);
  const context = useMemo(() => ({ show, hide }), [show, hide]);
  const inbox = useMemo(() => ({ history: state.history, open: state.open, setOpen }), [state.history, state.open, setOpen]);
  return <Notifications.Provider value={context}>
    <NotificationInbox.Provider value={inbox}>{children}</NotificationInbox.Provider>
    {state.notices.length > 0 && <Portal><Stack className="app-notifications" gap="xs" aria-label="Benachrichtigungen">
      {state.notices.map(notice => <Notification key={notice.id} title={notice.title} color={notice.color ?? 'orange'}
        role={notice.role ?? 'alert'} onClose={notice.onClose} closeButtonProps={{ 'aria-label': 'Meldung schließen' }}>
        {notice.message}
        {notice.actionLabel && <Button className="app-notifications__action" size="compact-sm" variant="default"
          display="block" mt="xs" onClick={notice.onAction}>{notice.actionLabel}</Button>}
      </Notification>)}
    </Stack></Portal>}
  </Notifications.Provider>;
}

/** Closing suppresses this message until it clears or changes; unresolved errors never expire. */
export function AppNotification({ message, title, color, role, onClose, actionLabel, onAction, historyOnly = false }: {
  message?: string | null; title?: string; color?: string; role?: 'alert' | 'status'; onClose?: () => void;
  actionLabel?: string; onAction?: () => void; historyOnly?: boolean;
}) {
  const id = useId();
  const context = useContext(Notifications);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const event = useRef<{ message?: string | null; title?: string; sequence: number; recorded: boolean }>({ sequence: 0, recorded: false });
  const close = useRef(onClose); close.current = onClose;
  const action = useRef(onAction); action.current = onAction;
  useEffect(() => { if (!message) setDismissed(null); }, [message]);
  useEffect(() => {
    if (!context) return;
    if (event.current.message !== message || event.current.title !== title) {
      event.current = { message, title, sequence: event.current.sequence + 1, recorded: false };
    }
    if (!message || dismissed === message) {
      context.hide(id);
      return;
    }
    // Keep this marker with the source, even after the history entry is evicted.
    const record = !event.current.recorded;
    event.current.recorded = true;
    context.show({ id, occurrence: id + '/' + event.current.sequence, historyOnly, message, title, color, role, actionLabel,
      onAction: () => action.current?.(), onClose: () => {
        setDismissed(message); close.current?.();
      } }, record);
    return () => context.hide(id);
  }, [context, id, message, title, color, role, actionLabel, dismissed, historyOnly]);
  return null;
}
