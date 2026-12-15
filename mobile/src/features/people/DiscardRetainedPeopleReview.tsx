import React from 'react';
import type { useNativePendingAction } from '../../lib/native-pending-action';
import { ControlButton } from '../../ui/DomainControls';

export function DiscardRetainedPeopleReview({ writer, disabled }: {
  writer: Pick<ReturnType<typeof useNativePendingAction>, 'canDiscardReview' | 'discardReview' | 'busy'>;
  disabled?: boolean;
}) {
  if (!writer.canDiscardReview) return null;
  return <ControlButton title="Discard pending review" disabled={disabled || writer.busy} onPress={() => void writer.discardReview()} />;
}
