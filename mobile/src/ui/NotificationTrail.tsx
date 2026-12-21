import { createContext, useContext, useEffect, useMemo, useState, type PropsWithChildren } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useQueryClient } from '@tanstack/react-query';
import { apiFetch, captureApiContext } from '../lib/api';
import { NOTIFICATION_CHROME_PATH, notificationTargetHref, targetsOnScreen, trailCount, type NotificationTrailTarget } from '../lib/notification-trail';
import { Icon } from './Icon';
import { useTheme } from './theme';

interface TrailContext {
  targets: readonly NotificationTrailTarget[];
  currentHref: string;
  directoryRoutes: readonly string[];
  count(routes: readonly string[]): number;
  open(target: NotificationTrailTarget): void;
}
const emptyTrail: TrailContext = { targets: [], currentHref: '', directoryRoutes: [], count: () => 0, open: () => {} };
const Context = createContext<TrailContext>(emptyTrail);
export const useNotificationTrail = () => useContext(Context);

export function NotificationTrailProvider({ targets, currentHref, directoryRoutes = [], scopeKey, onNavigate, children }: PropsWithChildren<{
  targets: readonly NotificationTrailTarget[]; currentHref: string; directoryRoutes?: readonly string[]; scopeKey: string; onNavigate(href: string): void;
}>) {
  const client = useQueryClient();
  const context = useMemo<TrailContext>(() => ({
    targets, currentHref, directoryRoutes, count: routes => trailCount(targets, routes),
    open(target) {
      if (!targets.some(item => item.id === target.id && item.href === target.href)) return;
      onNavigate(notificationTargetHref(target));
      if (target.attentionEligible) return; // The owning screen verifies the exact source before clearing it.
      try {
        const captured = captureApiContext();
        void apiFetch(`/api/v1/notifications/${encodeURIComponent(target.id)}/read/`, { method: 'POST', body: '{}' }).then(async () => {
          captured.assertCurrent();
          await Promise.all([
            client.invalidateQueries({ queryKey: ['campus', scopeKey, 'notifications'] }),
            client.invalidateQueries({ queryKey: ['campus', scopeKey, NOTIFICATION_CHROME_PATH] }),
          ]);
        }).catch(() => {});
      } catch { /* Entry belongs to a previous account or execution environment. */ }
    },
  }), [targets, currentHref, directoryRoutes, scopeKey, onNavigate, client]);
  return <Context.Provider value={context}>{children}</Context.Provider>;
}

export function AttentionDot({ count }: { count: number }) {
  const { colors } = useTheme();
  return count > 0 ? <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants"
    style={{ width: 9, height: 9, borderRadius: 5, backgroundColor: colors.danger, flexShrink: 0 }} /> : null;
}

/** Gives every detail route an exact way to reach a new item, even when that
 * source's list has its own paging, filters or specialised row component. */
export function NotificationDestinationCue() {
  const { currentHref, targets, directoryRoutes, open } = useNotificationTrail(), { colors } = useTheme();
  const [expanded, setExpanded] = useState(false);
  useEffect(() => setExpanded(false), [currentHref]);
  const path = currentHref.split('?')[0]?.replace(/\/$/, '');
  const matches = targetsOnScreen(targets, currentHref, path === '/areas' || path === '/more' ? directoryRoutes : []);
  if (!matches.length) return null;
  const count = matches.reduce((total, target) => total + target.count, 0);
  const single = matches.length === 1;
  return <View style={{ backgroundColor: colors.row, borderRadius: 14, paddingHorizontal: 12 }}>
    <Pressable accessibilityRole="button" accessibilityLabel={`${count} unread ${count === 1 ? 'update' : 'updates'}${single ? `, ${matches[0]!.title}` : ''}`}
      accessibilityState={single ? undefined : { expanded }}
      onPress={() => single ? open(matches[0]!) : setExpanded(value => !value)}
      style={{ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8 }}>
      <AttentionDot count={count} />
      <View style={{ flex: 1, minWidth: 0 }}><Text style={{ color: colors.ink, fontSize: 14, fontWeight: '600' }} numberOfLines={2}>{single ? matches[0]!.title : `${count} new updates`}</Text></View>
      <Icon name="chevron" size={16} muted />
    </Pressable>
    {!single && expanded ? matches.map(target => <Pressable key={target.id} accessibilityRole="button" accessibilityLabel={`Open ${target.title}`} onPress={() => open(target)}
      style={{ minHeight: 44, paddingVertical: 8, flexDirection: 'row', alignItems: 'center', gap: 10 }}>
      <AttentionDot count={target.count} /><Text style={{ flex: 1, color: colors.ink, fontSize: 14 }}>{target.title}</Text><Icon name="chevron" size={16} muted />
    </Pressable>) : null}
  </View>;
}
