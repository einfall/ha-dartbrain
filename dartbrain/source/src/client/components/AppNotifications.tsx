import { createContext, useCallback, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { Button, Notification, Portal, Stack } from '@mantine/core';
import './appNotifications.css';

type Notice = {
  id: string; message: string; title?: string; color?: string; role?: 'alert' | 'status'; onClose: () => void;
  actionLabel?: string; onAction?: () => void;
};
const Notifications = createContext<{ show: (notice: Notice) => void; hide: (id: string) => void } | null>(null);

/** Errors float above the interface instead of changing the board's available height. */
export function AppNotificationsProvider({ children }: { children: ReactNode }) {
  const [notices, setNotices] = useState<Notice[]>([]);
  const show = useCallback((notice: Notice) => setNotices(current => [...current.filter(item => item.id !== notice.id), notice]), []);
  const hide = useCallback((id: string) => setNotices(current => current.filter(item => item.id !== id)), []);
  const context = useMemo(() => ({ show, hide }), [show, hide]);
  return <Notifications.Provider value={context}>
    {children}
    {notices.length > 0 && <Portal><Stack className="app-notifications" gap="xs" aria-label="Benachrichtigungen">
      {notices.map(notice => <Notification key={notice.id} title={notice.title} color={notice.color ?? 'orange'}
        role={notice.role ?? 'alert'} onClose={notice.onClose} closeButtonProps={{ 'aria-label': 'Meldung schließen' }}>
        {notice.message}
        {notice.actionLabel && <Button className="app-notifications__action" size="compact-sm" variant="default"
          display="block" mt="xs" onClick={notice.onAction}>{notice.actionLabel}</Button>}
      </Notification>)}
    </Stack></Portal>}
  </Notifications.Provider>;
}

/** Closing suppresses this message until it clears or changes; unresolved errors never expire. */
export function AppNotification({ message, title, color, role, onClose, actionLabel, onAction }: {
  message?: string | null; title?: string; color?: string; role?: 'alert' | 'status'; onClose?: () => void;
  actionLabel?: string; onAction?: () => void;
}) {
  const id = useId();
  const context = useContext(Notifications);
  const [dismissed, setDismissed] = useState<string | null>(null);
  const close = useRef(onClose); close.current = onClose;
  const action = useRef(onAction); action.current = onAction;
  useEffect(() => { if (!message) setDismissed(null); }, [message]);
  useEffect(() => {
    if (!context) return;
    if (message && dismissed !== message) context.show({ id, message, title, color, role, actionLabel,
      onAction: () => action.current?.(), onClose: () => {
      setDismissed(message); close.current?.();
    } });
    else context.hide(id);
    return () => context.hide(id);
  }, [context, id, message, title, color, role, actionLabel, dismissed]);
  return null;
}
