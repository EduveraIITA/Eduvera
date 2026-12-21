import { useMemo } from 'react';
import { normalizeWorkspaceManifest, assertWorkspaceManifestContext } from '../../../packages/contracts/src/workspace-normalizer';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { peopleSetupDestinations } from '../lib/people-access';
import { ScreenBack } from '../ui/BackNavigation';
import { InfoDisclosure } from '../ui/DomainControls';
import { Empty, ListGroup, Loading, Page, Row, Section } from '../ui/components';
import { DomainText } from './DomainScreenSupport';
export function PeopleSetupScreen({ onNavigate }: { href: string; onNavigate(href: string): void }) {
  const session = useSession(), query = useApi<unknown>(session.schoolId ? '/api/v1/workspace' : null);
  const rows = useMemo(() => { try { if (!query.data || !session.user || !session.schoolId) return null; const manifest = assertWorkspaceManifestContext(normalizeWorkspaceManifest(query.data), { actorUserId: session.user.id, institutionId: session.schoolId, environment: session.environment }); return peopleSetupDestinations(manifest); } catch { return null; } }, [query.data, session.user?.id, session.schoolId, session.environment]);
  return <Page title="People setup" refreshing={query.isRefetching} onRefresh={() => void query.refetch()}>
    <ScreenBack title="Campus setup" fallbackHref="/more/setup" />
    {query.isPending ? <Loading /> : query.isError || !rows ? <Empty title="People setup could not load" message={query.error?.message} onRetry={() => void query.refetch()} />
      : rows.length ? <>
        <Section title="Manage people">
          <ListGroup inset>{rows.map((row, index) => <Row key={row.key} variant="plain" separator={index > 0}
            title={row.label} detail={row.detail} icon={row.icon} iconDestination={row.href} attentionHref={row.href} onPress={() => onNavigate(row.href)} />)}</ListGroup>
        </Section>
        <InfoDisclosure title="How campus access works"><DomainText>Keep one record per person. Add responsibilities and app access separately. A title or reporting line alone does not grant access.</DomainText></InfoDisclosure>
      </> : <Empty title="No People setup tools are assigned" />}
  </Page>;
}
