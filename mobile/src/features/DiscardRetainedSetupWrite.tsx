import type { useNativePendingAction } from '../lib/native-pending-action';
import { Alert } from '../ui/Alert';
import { ControlButton } from '../ui/DomainControls';

export function DiscardRetainedSetupWrite({ writer }: {
  writer: Pick<ReturnType<typeof useNativePendingAction>, 'busy' | 'canDiscardSetup' | 'discardSetup' | 'canReleaseLegacySetup' | 'releaseLegacySetup'>;
}) {
  if (writer.canReleaseLegacySetup) return <ControlButton title="Release older save lock" kind="danger" busy={writer.busy} onPress={() =>
    Alert.alert('Release this older save lock?', 'Refresh and check the current records before entering another save. This older request may already have applied. Its original details will be kept for reference.', [
      { text: 'Keep locked', style: 'cancel' },
      { text: 'Refresh and release', onPress: () => void writer.releaseLegacySetup() },
    ])} />;
  if (!writer.canDiscardSetup) return null;
  return <ControlButton title="Discard retained save" kind="danger" busy={writer.busy} onPress={() => void writer.discardSetup()} />;
}
