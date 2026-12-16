import { Text } from 'react-native';
import type { ResourceLoanDetail } from '../../../packages/contracts/src/wire/features/resources/resourceApi';
import { workspaceStatusLabel } from '../lib/workspace-labels';
import { useTheme } from '../ui/theme';

/** Use the status supplied by the service; a date alone cannot establish overdue. */
export function ResourceLoanStatus({ state }: { state: ResourceLoanDetail['state'] }) {
  const { colors } = useTheme();
  return <Text style={{ minWidth: 120, fontSize: 15, lineHeight: 22, fontWeight: '500', color: state === 'overdue' ? colors.warning : colors.ink }}>{workspaceStatusLabel(state)}</Text>;
}
