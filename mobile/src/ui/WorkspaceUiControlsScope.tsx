import { useState, type PropsWithChildren } from 'react';
import { useWorkspaceUiSurface, type WorkspaceUiSurface } from './WorkspaceUiProvider';
import { createWorkspaceUiWidgetRegistry, WorkspaceUiWidgetContext } from './workspace-ui-widget';

export function WorkspaceUiControlsScope({ surface, children }: PropsWithChildren<{
  surface: Omit<WorkspaceUiSurface, 'controls'> & Pick<Partial<WorkspaceUiSurface>, 'controls'>;
}>) {
  const [registry] = useState(createWorkspaceUiWidgetRegistry);
  useWorkspaceUiSurface(() => ({
    ...surface, controls: [...(surface.controls ?? []), ...registry.read()],
  }));
  return <WorkspaceUiWidgetContext.Provider value={registry}>{children}</WorkspaceUiWidgetContext.Provider>;
}
