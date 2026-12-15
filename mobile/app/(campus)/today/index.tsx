import { useLocalSearchParams } from 'expo-router';
import { WorkspaceScreen } from '../../../src/features/WorkspaceScreen';
import { useCampusNavigation } from '../../../src/ui/BackNavigation';

export default function Screen() {
  const { campus_id, campus_context } = useLocalSearchParams<{ campus_id?: string | string[]; campus_context?: string | string[] }>();
  const { onNavigate } = useCampusNavigation();
  return <WorkspaceScreen view="today" campusId={campus_id} campusContext={campus_context} onNavigate={onNavigate} />;
}
