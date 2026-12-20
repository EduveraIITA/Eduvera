import React, { Component, useEffect, useState, type ReactNode } from 'react';
import { View } from 'react-native';
import { Empty, Loading } from '../../ui/components';
import { useTheme } from '../../ui/theme';
import type { CampusMapCanvasProps } from './CampusMapCanvas.types';
import { prepareCampusSkiaWeb } from './skia/campusSkiaWebBootstrap';

export { initialCampusCamera, type CampusCamera } from '../../lib/campus-camera';
export type { CampusMapCanvasProps } from './CampusMapCanvas.types';

let mapModule: Promise<typeof import('./skia/CampusSkiaMap')> | undefined;
function loadMap() {
  if (!mapModule) mapModule = prepareCampusSkiaWeb().then(() => import('./skia/CampusSkiaMap')).catch(error => {
    mapModule = undefined;
    throw error;
  });
  return mapModule;
}
const loading = <View style={{ flex: 1, padding: 20, justifyContent: 'center' }}><Loading label="Preparing campus view…" /></View>;

class CampusGraphicsBoundary extends Component<{ children: ReactNode; onRetry(): void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  render() {
    return this.state.failed ? <View style={{ padding: 20 }}><Empty title="Campus view could not open" message="Try again to reload the map. Your campus data is unchanged." onRetry={this.props.onRetry} /></View> : this.props.children;
  }
}

/** Skia-importing code loads only after the matching local CanvasKit is ready. */
export function CampusMapCanvas(props: CampusMapCanvasProps) {
  const { colors } = useTheme();
  const [attempt, setAttempt] = useState(0), [status, setStatus] = useState<'loading' | 'ready' | 'error'>('loading');
  const [Map, setMap] = useState<React.ComponentType<CampusMapCanvasProps> | null>(null);
  useEffect(() => {
    let active = true;
    setStatus('loading');
    const timer = setTimeout(() => { if (active) setStatus('error'); }, 45_000);
    void loadMap().then(module => {
      if (active) { setMap(() => module.default); setStatus('ready'); }
    }, () => { if (active) setStatus('error'); }).finally(() => clearTimeout(timer));
    return () => { active = false; clearTimeout(timer); };
  }, [attempt]);
  const retry = () => { setStatus('loading'); setAttempt(value => value + 1); };
  return <View style={{ flex: 1, minWidth: 0, minHeight: 0, alignSelf: 'stretch', backgroundColor: colors.canvas }}>
    {status === 'loading' ? loading : status === 'error' ? <View style={{ padding: 20 }}><Empty title="Campus view could not load" message="Check your connection and try again." onRetry={retry} /></View> : <CampusGraphicsBoundary key={attempt} onRetry={retry}>
      {Map ? <Map {...props} /> : loading}
    </CampusGraphicsBoundary>}
  </View>;
}
