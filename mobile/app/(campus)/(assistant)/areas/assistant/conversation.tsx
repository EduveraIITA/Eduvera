import { useLocalSearchParams } from 'expo-router';
import { betaDestinationVisible } from '../../../../../src/lib/beta-availability';
import { nativeRouteHref } from '../../../../../src/lib/route-state';
import { Page, Empty, Button } from '../../../../../src/ui/components';
import { useCampusNavigation } from '../../../../../src/ui/BackNavigation';
import { AssistantRouteActivation } from '../../../../../src/ui/AssistantRouteActivation';
/** Canonical URL adapter only. The campus root owns the one mounted body. */
export default function Conversation() {
  const params = useLocalSearchParams<Record<string,string | string[] | undefined>>();
  const { href } = nativeRouteHref('areas',{ ...params,path: ['assistant','conversation'] });
  const { onNavigate } = useCampusNavigation(href);
  if (!betaDestinationVisible(href)) return <Page title="Assistant"><Empty title="Assistant is currently unavailable" message="Assistant access will be available when the service is enabled."/><Button title="Open Areas" onPress={()=>onNavigate('/areas')}/></Page>;
  return <AssistantRouteActivation href={href} />;
}
