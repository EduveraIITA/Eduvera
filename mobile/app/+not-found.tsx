import { useRouter } from 'expo-router';
import { useSession } from '../src/auth/SessionProvider';
import { Button, Page } from '../src/ui/components';

export default function NotFoundScreen() {
  const router = useRouter();
  const { status } = useSession();
  return <Page title="Page unavailable" subtitle="This page may have moved or the address may be incorrect." maxWidth={560}>
    <Button title={status === 'authenticated' ? 'Back to campus' : 'Sign in'} onPress={() => router.replace(status === 'authenticated' ? '/today' : '/login')} />
  </Page>;
}
