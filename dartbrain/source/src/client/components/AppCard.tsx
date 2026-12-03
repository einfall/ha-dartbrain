import { Box, Card, Divider, Group, Text } from '@mantine/core';
import type { CSSProperties, ReactNode } from 'react';

export interface AppCardProps {
  title?: ReactNode;
  subtitle?: ReactNode;
  titlePrefix?: ReactNode;
  headerCenter?: ReactNode;
  badge?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
  centered?: boolean;
  padding?: 0 | 'xs' | 'sm' | 'md' | 'lg' | 'xl';
  className?: string;
  headerClassName?: string;
  bodyClassName?: string;
  contentClassName?: string;
  bodyStyle?: CSSProperties;
}

/** Shared application card. GridBox adds RGL behavior; ordinary pages use this surface directly. */
export function AppCard({
  title,
  subtitle,
  titlePrefix,
  headerCenter,
  badge,
  actions,
  children,
  centered = false,
  padding = 'md',
  className,
  headerClassName,
  bodyClassName,
  contentClassName,
  bodyStyle,
}: AppCardProps) {
  const hasHeader = title !== undefined
    || subtitle !== undefined
    || titlePrefix !== undefined
    || headerCenter !== undefined
    || badge !== undefined
    || actions !== undefined;

  return (
    <Card className={className} withBorder radius="lg" padding={0} bg="var(--dartbrain-surface)" style={{ overflow: 'hidden' }}>
      {hasHeader && (
        <>
          {/* The header surface arrives through `--dartbrain-card-header-bg` rather than
              directly, because `bg` is an inline style and would otherwise outrank the edit-mode
              overlay rule in index.css. A rule that wants a different title bar sets the variable. */}
          <Group
            className={headerClassName}
            gap="sm"
            px="md"
            py="sm"
            wrap="nowrap"
            bg="var(--dartbrain-card-header-bg, var(--dartbrain-surface-header))"
          >
            <Group gap="xs" wrap="nowrap" miw={0} style={{ flex: subtitle === undefined ? '0 1 auto' : '1 1 0' }}>
              {titlePrefix}
              <Box miw={0} style={subtitle === undefined ? undefined : { flex: 1 }}>
                {title !== undefined && (
                  <Text fw={700} tt="uppercase" fz="sm" lts="0.06em" c="dimmed" truncate>
                    {title}
                  </Text>
                )}
                {subtitle !== undefined && <Box mt={2}>{subtitle}</Box>}
              </Box>
            </Group>
            {headerCenter !== undefined && (
              <Box miw={0} style={{ flex: '1 1 0', textAlign: 'center' }}>
                {headerCenter}
              </Box>
            )}
            {(badge !== undefined || actions !== undefined) && (
              <Group gap="xs" wrap="nowrap" ml={headerCenter === undefined ? 'auto' : undefined}>
                {badge}
                {actions}
              </Group>
            )}
          </Group>
          <Divider data-app-card-header-divider />
        </>
      )}
      <Box
        className={bodyClassName}
        p={padding}
        style={{
          ...(centered ? { display: 'grid', placeItems: 'center' } : {}),
          ...bodyStyle,
        }}
      >
        <Box className={contentClassName} data-grid-box-content>
          {children}
        </Box>
      </Box>
    </Card>
  );
}
