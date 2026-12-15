import { Circle, Group, Rect } from 'react-native-skia';
import { useDerivedValue, useFrameCallback, type SharedValue } from 'react-native-reanimated';
import type { CampusScenePoint } from '../../../../../packages/contracts/src/campus-scenes/types';
import type { SceneViewport } from '../../../../../packages/contracts/src/campus-scenes/sceneGeometry';
import type { CampusEditBox } from '../../../lib/campus-direct-edit';
import { constrainCampusSkiaViewport, type CampusViewportConstraints } from './campusSkiaViewport';

function edgeSpeed(position: number, start: number, extent: number) {
  'worklet';
  const edge = Math.min(56, extent / 4);
  if (position < start + edge) return 420 * (start + edge - position) / edge;
  if (position > start + extent - edge) return -420 * (position - start - extent + edge) / edge;
  return 0;
}

export function CampusSkiaPlacement({ point, autoPanned, footprint, viewport, limits, width, height, color, surface }: {
  point: SharedValue<CampusScenePoint | null>;
  autoPanned: SharedValue<boolean>;
  footprint?: CampusEditBox;
  viewport: SharedValue<SceneViewport>;
  limits: CampusViewportConstraints;
  width: number;
  height: number;
  color: string;
  surface: string;
}) {
  useFrameCallback(({ timeSincePreviousFrame }) => {
    'worklet';
    const cursor = point.value;
    if (!cursor || !timeSincePreviousFrame) return;
    const dt = Math.min(32, timeSincePreviousFrame) / 1000;
    const dx = edgeSpeed(cursor.x, limits.left, limits.availableWidth) * dt;
    const dy = edgeSpeed(cursor.y, limits.top, limits.availableHeight) * dt;
    if (!dx && !dy) return;
    const current = viewport.value;
    const next = constrainCampusSkiaViewport({ ...current, x: current.x + dx, y: current.y + dy }, limits);
    if (next.x !== current.x || next.y !== current.y) {
      viewport.value = next;
      autoPanned.value = true;
    }
  });
  const footprintWidth = footprint?.width ?? 0;
  const footprintHeight = footprint?.height ?? 0;
  const x = useDerivedValue(() => {
    const target = ((point.value?.x ?? 0) - viewport.value.x) / viewport.value.scale;
    return Math.max(0, Math.min(width - footprintWidth, target - footprintWidth / 2));
  });
  const y = useDerivedValue(() => {
    const target = ((point.value?.y ?? 0) - viewport.value.y) / viewport.value.scale;
    return Math.max(0, Math.min(height - footprintHeight, target - footprintHeight / 2));
  });
  const strokeWidth = useDerivedValue(() => 2 / viewport.value.scale);
  const markerRadius = useDerivedValue(() => 5 / viewport.value.scale);
  const markerHalo = useDerivedValue(() => 7 / viewport.value.scale);
  const opacity = useDerivedValue(() => point.value ? 1 : 0);
  return <Group opacity={opacity}>
    {footprint ? <>
      <Rect x={x} y={y} width={footprintWidth} height={footprintHeight} color={color} opacity={0.19} />
      <Rect x={x} y={y} width={footprintWidth} height={footprintHeight} color={color} style="stroke" strokeWidth={strokeWidth} />
    </> : <>
      <Circle cx={x} cy={y} r={markerHalo} color={surface} />
      <Circle cx={x} cy={y} r={markerRadius} color={color} />
    </>}
  </Group>;
}
