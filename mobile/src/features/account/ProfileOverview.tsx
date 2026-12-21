import { useState } from 'react';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useSession } from '../../auth/SessionProvider';
import { getApiOrigin } from '../../lib/api';
import { useAccountQuery } from '../../lib/account-query';
import { parsePersonalProfile } from '../../lib/personal-profile';
import { personInitials } from '../../lib/workspace-labels';
import { accountName, accountProfileHref } from '../../lib/account-profile';
import { ListGroup, Notice, Row, Section } from '../../ui/components';
import { Icon } from '../../ui/Icon';
import { useTheme } from '../../ui/theme';
import { DemoProfileSwitcher } from '../../auth/DemoProfileSwitcher';

type Props = { href: string; onNavigate(href: string): void };
export function ProfileOverview({ href, onNavigate }: Props) {
  const session = useSession(), { colors, preference } = useTheme(), [failedAvatar, setFailedAvatar] = useState<string | null>(null);
  const profile=useAccountQuery('/api/v1/auth/profile/details/',parsePersonalProfile);
  const user = session.user, details=profile.value?.user_id===user?.id?profile.value:undefined, name = details ? accountName(details) : user ? accountName(user) : '', label = name || 'Your account', avatar = details?.photo_override?details.photo_data_url:user?.avatar_url;
  const initials = personInitials(name);
  const current = session.memberships.find(item => item.school_id === session.schoolId);
  const workspaces = new Set(session.memberships.map(item => item.school_id)).size;
  const go = (section: Parameters<typeof accountProfileHref>[0]) => onNavigate(accountProfileHref(section, href));
  const security = '/more/account/security?' + new URLSearchParams({ from: accountProfileHref('profile', href) });
  const needsName = user && !accountName(user), needsEmail = user?.email_verified !== true;
  return <>
    <View style={styles.identity}>
      {avatar && failedAvatar !== avatar ? <Image source={{ uri: avatar.startsWith('/') ? getApiOrigin() + avatar : avatar }} onError={() => setFailedAvatar(avatar)} accessible={false} accessibilityIgnoresInvertColors style={styles.avatar} /> : <View accessible={false} style={[styles.avatar, styles.initials, { backgroundColor: colors.positiveSoft }]}>{initials ? <Text style={{ fontSize: 26, fontWeight: '600', color: colors.positive }}>{initials}</Text> : <Icon name="profile" size={36} color={colors.positive} />}</View>}
      <View style={styles.identityText}><Text style={[styles.name, { color: colors.ink }]}>{label}</Text><Text selectable numberOfLines={1} ellipsizeMode="middle" accessibilityLabel={user?.email} style={[styles.body, { color: colors.muted }]}>{user?.email}</Text></View>
    </View>
    {session.publicDemo ? <Notice message="This public demo is read-only. Your own account has personal profile and security controls." /> : needsName || needsEmail || session.setupRequired ? <Section title="Finish setting up"><ListGroup inset>
      {needsName ? <Row variant="plain" title="Add your name" icon="profile" onPress={() => go('details')} /> : null}
      {needsEmail ? <Row variant="plain" separator={!!needsName} title="Confirm your email" icon="verification" attentionHref={security} onPress={() => onNavigate(security)} /> : null}
      {session.setupRequired ? <Row variant="plain" separator={!!needsName || needsEmail} title="Set up your campus" detail="Choose the first work you want to run." icon="building" attentionHref={'/onboarding/start'} onPress={() => onNavigate('/onboarding/start')} /> : null}
    </ListGroup></Section> : null}
    <Section title="Your account"><ListGroup inset>
      <Row variant="plain" title="Personal details" detail="Name, photo and contact details" icon="profile" onPress={() => go('details')} />
      <Row variant="plain" separator title="Sign-in & security" detail={user?.email_verified ? 'Email verified' : 'Email verification needed'} icon="security" attentionHref={security} onPress={() => onNavigate(security)} />
      {session.environment.mode === 'live' && !session.environment.unavailable && !session.publicDemo ? <Row variant="plain" separator title="Send app feedback" icon="app-feedback" attentionHref={'/more/app-feedback'} onPress={() => onNavigate('/more/app-feedback')} /> : null}
    </ListGroup></Section>
    <Section title="Preferences"><ListGroup inset>
      <Row variant="plain" title="Appearance" detail={preference === 'system' ? 'Follow device settings' : preference === 'dark' ? 'Dark' : 'Light'} icon="settings" onPress={() => go('appearance')} />
    </ListGroup></Section>
    <Section title="Workspaces"><ListGroup inset><Row variant="plain" title={current?.school_name ?? (workspaces ? 'Your workspaces' : 'No workspace selected')} detail={workspaces > 1 ? `${workspaces} workspaces · Switch workspace` : current ? 'Current workspace' : 'View available memberships'} icon="building" onPress={() => go('campuses')} />{current ? <Row variant="plain" separator title="Available areas" detail="Your current responsibilities and relationships" icon="areas" attentionHref={'/areas'} onPress={() => onNavigate('/areas')} /> : null}</ListGroup></Section>
    <DemoProfileSwitcher />
  </>;
}
const styles = StyleSheet.create({
  identity: { flexDirection: 'row', alignItems: 'center', gap: 16, paddingTop: 4, paddingBottom: 4 },
  avatar: { width: 72, height: 72, borderRadius: 36 }, initials: { alignItems: 'center', justifyContent: 'center' },
  identityText: { flex: 1, minWidth: 0, gap: 4 }, name: { fontSize: 24, lineHeight: 31, fontWeight: '700' }, body: { fontSize: 15, lineHeight: 22 },
});
