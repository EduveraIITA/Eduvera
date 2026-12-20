import { Redirect, Stack, useLocalSearchParams } from 'expo-router';
import { Platform, View } from 'react-native';
import { useSession } from '../../src/auth/SessionProvider';
import { OnboardingScreen } from '../../src/features/OnboardingScreen';
import { useCampusNavigation, useHeaderBack } from '../../src/ui/BackNavigation';
import { StackBackControl } from '../../src/ui/StackBackControl';
import { Button, Empty, Loading, Page } from '../../src/ui/components';
export default function StartingPoints() {
  const session = useSession(), params = useLocalSearchParams(), query = new URLSearchParams();
  for (const [key,value] of Object.entries(params)) if (typeof value === 'string') query.set(key,value);
  const href = `/onboarding/start${query.size ? `?${query}` : ''}`, { onNavigate } = useCampusNavigation(href);
  const back = useHeaderBack();
  if (session.status === 'anonymous') return <Redirect href="/login?next=%2Fonboarding%2Fstart" />;
  if (session.status !== 'authenticated') return <Page title="Confirming your account">{session.status === 'error' ? <>
    <Empty title="Your account could not be confirmed" message={session.error ?? undefined} onRetry={() => void session.refresh()} />
    <Button title="Sign out" kind="secondary" onPress={() => void session.logout()} />
  </> : <Loading />}</Page>;
  const backControl = back.visible ? <StackBackControl back={back} /> : null;
  return <><Stack.Screen options={{ headerShown: true, title: 'Starting points', headerBackVisible: false,
    headerTitle: back.visible ? () => <View /> : undefined,
    ...(Platform.OS === 'ios'
      ? { unstable_headerLeftItems: () => backControl ? [{ type: 'custom' as const, element: backControl }] : [] }
      : { headerLeft: () => backControl }),
  }} /><OnboardingScreen href={href} onNavigate={onNavigate} /></>;
}
