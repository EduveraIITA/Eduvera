import { useIsFocused } from 'expo-router';
import { createContext, useContext, useLayoutEffect, type Dispatch, type SetStateAction } from 'react';
import { useWindowDimensions } from 'react-native';

export const OperatingPaneContext = createContext<{ width: number; height: number } | null>(null);
export const OperatingPaneNavigationContext = createContext<Dispatch<SetStateAction<symbol | null>> | null>(null);

/** Focused editors use the whole operating pane while retaining shared Back. */
export function useFocusOnOperatingPane() {
  const focused = useIsFocused();
  const setOwner = useContext(OperatingPaneNavigationContext);
  useLayoutEffect(() => {
    if (!focused || !setOwner) return;
    const owner = Symbol();
    setOwner(owner);
    return () => setOwner(current => current === owner ? null : current);
  }, [focused, setOwner]);
}
/** Responsive app content uses its actual allocation. Device scale/fontScale
 * and screen-coordinate keyboard measurements continue to use the real window. */
export function useOperatingPaneDimensions() {
  const window = useWindowDimensions(), pane = useContext(OperatingPaneContext);
  return pane && pane.width > 0 && pane.height > 0 ? { ...window,...pane } : window;
}
