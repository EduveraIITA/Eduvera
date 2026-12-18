import { useInstitutionCalendarPreferences } from '../lib/use-institution-calendar-preferences';
import { useState } from 'react';
import { View } from 'react-native';
import type { ResidentialOutingPickupItem } from '../../../packages/contracts/src/wire/features/departure/residential-outings';
import { useDepartureCommand } from '../lib/use-departure-command';
import { useApi } from '../lib/query';
import { workspaceDateLabel } from '../lib/workspace-labels';
import { Alert } from '../ui/Alert';
import { Button, Empty, Loading, Notice, Row, Section } from '../ui/components';

const statuses: Record<ResidentialOutingPickupItem['disposition'], string> = {
  prepare: 'Pickup plan needed', link_existing: 'Matching pickup found', prepared: 'Waiting for pickup checks',
  ready: 'Ready for pickup', conflict: 'Departure needs review',
};

export function ResidentialPickupPreparation({ schoolId, href, blocked, onNavigate }: {
  schoolId: string; href: string; blocked: boolean; onNavigate(href: string): void;
}) {
  const { locale } = useInstitutionCalendarPreferences(schoolId);
  const focused = new URLSearchParams(href.split('?')[1] ?? '').get('residential_outing');
  const root = `/api/v1/departure/schools/${encodeURIComponent(schoolId)}/residential-pickups`;
  const lookup = `${root}/${focused ? `?${new URLSearchParams({outing_id:focused})}` : ''}`;
  const queue = useApi<ResidentialOutingPickupItem[]>(lookup, {refetchInterval:30_000});
  const command = useDepartureCommand(() => queue.refetch({throwOnError:true}), href, lookup);
  const [readyId,setReadyId] = useState('');
  const ownPending = command.action?.source?.kind === 'residential_outing_preparation';
  const locked = blocked || command.locked || queue.isError;

  if (!focused && !ownPending && !queue.data?.length) return null;

  async function prepare(item: ResidentialOutingPickupItem) {
    if (locked) return;
    const saved = await command.runKeyed(`${root}/${item.id}/prepare/`, {
      expected_revision:item.revision,existing_plan:item.plan,
    }, {kind:'residential_outing_preparation',sourceId:item.id,revision:item.revision});
    if (saved) setReadyId(item.id);
  }

  return <Section title="Residential pickups">
    {ownPending && command.error ? <Notice tone="warning" message={command.error} /> : null}
    {ownPending && !command.resumeHref ? <Button title="Recover pickup preparation" kind="secondary" busy={command.busy} onPress={() => void command.recover()} /> : null}
    {queue.isPending ? <Loading /> : queue.isError ? <Empty title="Residential pickups could not load" onRetry={() => void queue.refetch()} /> :
      !queue.data?.length ? <Empty title="This approved outing is unavailable" /> : queue.data.map(item => {
        const stamp = (value: string) => workspaceDateLabel(value,{ locale,timeZone:item.timezone,time:true});
        const canPrepare = item.disposition === 'prepare' || item.disposition === 'link_existing';
        const title = item.disposition === 'link_existing' ? 'Link existing pickup' : 'Prepare pickup';
        return <View key={item.id} style={{gap:8}}>
          <Row title={item.student_name} status={statuses[item.disposition]}
            detail={`${stamp(item.pickup_from)} – ${stamp(item.pickup_until)}\nCollector: ${item.collector_name}`} />
          {item.id === readyId ? <Notice tone="success" message="The exact pickup plan is linked." /> : null}
          {canPrepare ? <Button title={title} disabled={locked} onPress={() => {
            Alert.alert(title, `${item.student_name} · ${item.collector_name}\n${stamp(item.pickup_from)} – ${stamp(item.pickup_until)}`,[
              {text:'Cancel',style:'cancel'},{text:title,onPress:()=>void prepare(item)},
            ]);
          }} /> : item.plan ? <Button title="Open dated pickup plan" kind="secondary" disabled={locked} onPress={() =>
            onNavigate(`/areas/departure/manage?${new URLSearchParams({section:'pickup',plan_id:item.plan!.id,student:item.student_id,date:item.service_date})}`)} /> :
            <Notice tone="warning" message="Review the existing departure arrangement before preparing this outing." />}
        </View>;
      })}
  </Section>;
}
