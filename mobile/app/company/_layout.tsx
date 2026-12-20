import { Redirect, usePathname } from 'expo-router';
import { useSession } from '../../src/auth/SessionProvider';
import { nativeAuthDestination } from '../../src/auth/auth-entry';
import { DomainStack } from '../../src/ui/DomainStack';
import { Button, Empty, Loading, Page } from '../../src/ui/components';

export default function CompanyLayout() {
  const session = useSession(), pathname = usePathname();
  if (session.status === 'anonymous') return <Redirect href={`/login?next=${encodeURIComponent(pathname)}` as never} />;
  if (session.status !== 'authenticated') return <Page title="Confirming your account">{session.status === 'error' ? <>
    <Empty title="Your account could not be confirmed" message={session.error ?? undefined} onRetry={() => void session.refresh()} />
    <Button title="Sign out" kind="secondary" onPress={() => void session.logout()} />
  </> : <Loading />}</Page>;
  if (!session.companyOperator) return <Redirect href={nativeAuthDestination(session) as never} />;
  return <DomainStack brandLabel="ThatCampus company" campusUtilities={false} />;
}
