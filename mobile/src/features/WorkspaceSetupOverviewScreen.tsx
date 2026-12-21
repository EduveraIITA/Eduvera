import { betaWorkspace } from '../lib/beta-availability';
import { useMemo } from 'react';
import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { useSession } from '../auth/SessionProvider';
import { useApi } from '../lib/query';
import { workspaceSetupOverview } from '../lib/setup-overview';
import { ScreenBack } from '../ui/BackNavigation';
import { Empty, ListGroup, Loading, Page, Row, Section } from '../ui/components';
import type { DomainScreenProps } from './DomainScreenSupport';

/** Like MoreToolBoundary, setup uses the current exact manifest and owning API
 * authority. This root accepts any setup contribution, not only capabilities. */
export function WorkspaceSetupOverviewScreen({onNavigate}:DomainScreenProps){
  const session=useSession(),query=useApi<unknown>(session.user&&session.schoolId?'/api/v1/workspace':null);
  const overview=useMemo(()=>{try{if(!query.data||!session.user||!session.schoolId)return null;const manifest=normalizeWorkspaceManifest(query.data);assertWorkspaceManifestContext(manifest,{actorUserId:session.user.id,institutionId:session.schoolId,environment:session.environment});return workspaceSetupOverview(betaWorkspace(manifest));}catch{return null;}},[query.data,session.user?.id,session.schoolId,session.environment]);
  const refresh=()=>void query.refetch();
  return <Page title="Campus setup" refreshing={query.isRefetching} onRefresh={refresh}><ScreenBack preferFallback fallbackHref="/more" title="More"/>
    {session.environment.unavailable?<Empty title="This Simulation is unavailable" message="Recover the selected world or return to Live before opening campus setup."/>:query.isPending?<Loading label="Loading your setup responsibilities…"/>:query.isError||!overview?<Empty title="Campus setup access could not be confirmed" message={query.error?.message??'Your current responsibilities do not include campus configuration.'} onRetry={refresh}/>:<>
      {overview.foundation.length ? <Section title="Setup tools"><ListGroup inset>
        {overview.foundation.map(({ item, detail, icon }, index) => <Row key={item.key} variant="plain" separator={index > 0}
          icon={icon} iconDestination={item.href} title={item.label} detail={detail} attentionHref={item.href} onPress={() => onNavigate(item.href)} />)}
      </ListGroup></Section> : null}
      {overview.capabilities ? <Section title="Guided setup"><ListGroup inset>
        <Row variant="plain" icon="settings" title="Review capabilities" detail="See what is ready and choose what to set up next" attentionHref={overview.capabilities!.href} onPress={() => onNavigate(overview.capabilities!.href)} />
        <Row variant="plain" separator icon="building" title="Build your whole campus" detail="Start with a layout and the places you use" attentionHref={'/more/setup/whole-campus'} onPress={() => onNavigate('/more/setup/whole-campus')} />
      </ListGroup></Section> : !overview.foundation.length ? <Empty title="No setup work is assigned" /> : null}
    </>}
  </Page>;
}
