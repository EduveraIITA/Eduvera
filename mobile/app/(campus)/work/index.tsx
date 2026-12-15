import { useLocalSearchParams } from 'expo-router';
import { WorkspaceScreen } from '../../../src/features/WorkspaceScreen';
import { useCampusNavigation } from '../../../src/ui/BackNavigation';
import { workspaceWorkRecoveryId } from '../../../src/lib/workspace-work-recovery';

export default function Screen() {
  const { onNavigate } = useCampusNavigation();
  const { item, unavailable, campus_id, campus_context } = useLocalSearchParams<{ item?: string | string[]; unavailable?: string | string[]; campus_id?: string | string[]; campus_context?: string | string[] }>();
  return <WorkspaceScreen view="work" campusId={campus_id} campusContext={campus_context} selectedWorkId={workspaceWorkRecoveryId(item, unavailable)} onNavigate={onNavigate} />;
}
