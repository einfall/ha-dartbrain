import { Component, Suspense, lazy, useMemo, useState, type ReactNode } from 'react';
import { Alert, Button, Stack, Text } from '@mantine/core';

class LoadBoundary extends Component<{ children: ReactNode; onRetry: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    if (!this.state.failed) return this.props.children;
    return <Alert color="orange" role="alert"><Stack gap="xs">
      <Text>Dieser Bereich konnte nicht geladen werden. Prüfe die Verbindung und versuche es erneut.</Text>
      <Button variant="default" onClick={this.props.onRetry}>Erneut laden</Button>
    </Stack></Alert>;
  }
}

/** A failed offline chunk request can be retried without remounting an active camera or socket. */
export function deferredComponent<Props extends object>(load: () => Promise<{ default: (props: Props) => ReactNode }>, label = 'Bereich wird geladen …') {
  return function DeferredComponent(props: Props) {
    const [attempt, setAttempt] = useState(0);
    const Content = useMemo(() => lazy(load), [attempt]);
    return <LoadBoundary key={attempt} onRetry={() => setAttempt(value => value + 1)}>
      <Suspense fallback={<Text role="status" p="md">{label}</Text>}><Content {...props} /></Suspense>
    </LoadBoundary>;
  };
}
