import { memo, useLayoutEffect, useMemo, type RefObject } from 'react';
import { Circle, Group, Line, Path, RoundedRect, Text, useFont, type SkFont } from 'react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import type { CampusSceneElement } from '../../../../../packages/contracts/src/campus-scenes/types';
import type { SceneEvidenceMarker } from '../../../../../packages/contracts/src/campus-scenes/sceneEvidence.types';
import { placeSceneMarkers, sceneEvidenceAnchor, sceneEvidenceBadge } from '../../../../../packages/contracts/src/campus-scenes/sceneEvidencePlacement';
import { projectScenePoint, sceneElementHeight, type SceneBounds, type SceneSize, type SceneViewport, type SceneViewMode } from '../../../../../packages/contracts/src/campus-scenes/sceneGeometry';
import { layoutSceneLabels, type SceneFloatingLabel } from '../../../../../packages/contracts/src/campus-scenes/sceneLabels';
import { layoutSceneDraftPlanLabels, layoutSceneInteriorLabels } from '../CampusSceneInteriorLabels';
import type { NativeCampusAssetRenderState } from '../../../lib/campus-asset-render-state';
import { useTheme } from '../../../ui/theme';
import type { ThemeColors } from '../../../ui/theme-tokens';
import { DRAFT_MARKER_LABEL_HEIGHT, DRAFT_MARKER_LABEL_RADIUS, DRAFT_MARKER_RADIUS, draftMarkerGlyphs, layoutDraftAssetMarkers, pickDraftAssetMarker, projectDraftAssetMarker, type DraftAssetMarker, type DraftMarkerHitTest } from './campusSkiaDraftMarkers';
import { draftAssetAccent } from './compileCampusSceneDrawing';

export interface CampusSkiaLabelsProps {
  elements: readonly CampusSceneElement[]; mode: SceneViewMode; unit: number; size: SceneSize;
  /** Collision/room-name layout updates at gesture settlement, never on every frame. */
  viewport: SceneViewport; camera: SharedValue<SceneViewport>; selected?: string | null;
  markers?: readonly SceneEvidenceMarker[]; selectedMarkerId?: string | null; countFont: SkFont | null;
  selectionColor?: string; selectionTextColor?: string;
  interior?: boolean; night?: boolean; assetStates?: readonly NativeCampusAssetRenderState[];
  draftPlan?: boolean; editSelectionBox?: SceneBounds; editInProgress?: SharedValue<boolean>;
  draftColors?: ThemeColors;
  draftMarkerHitTest?: RefObject<DraftMarkerHitTest | null>;
}
const fontSource = require('../../../../assets/fonts/DejaVuSans.ttf');

function worldAnchor(x: number, y: number, viewport: SceneViewport) {
  return { x: (x - viewport.x) / viewport.scale, y: (y - viewport.y) / viewport.scale };
}
function useAnchor(camera: SharedValue<SceneViewport>, point: { x: number; y: number }, offset = { x: 0, y: 0 }) {
  return useDerivedValue(() => [{ translateX: point.x * camera.value.scale + camera.value.x + offset.x },
    { translateY: point.y * camera.value.scale + camera.value.y + offset.y }], [point.x, point.y, offset.x, offset.y, camera]);
}
function centerText(font: SkFont, text: string) { return -font.measureText(text).width / 2; }
function fitText(font: SkFont, text: string, width: number) {
  if (font.measureText(text).width <= width) return text;
  let kept = text;
  while (kept.length > 1 && font.measureText(`${kept}…`).width > width) kept = kept.slice(0, -1);
  return `${kept.trimEnd()}…`;
}

/** Screen-space UI with exact source anchors: text stays readable during GPU camera
 * gestures while settled collision layout remains the same as the owning map helpers. */
export const CampusSkiaLabels = memo(function CampusSkiaLabels({ elements, mode, unit, size, viewport, camera, selected,
  markers = [], selectedMarkerId, selectionColor, selectionTextColor, interior = false, night, assetStates = [], draftPlan, editSelectionBox, editInProgress, draftColors, draftMarkerHitTest, countFont }: CampusSkiaLabelsProps) {
  const { colors, dark } = useTheme(), isNight = night ?? dark;
  const planColors = draftColors ?? colors;
  const smallFont = useFont(fontSource, 11), labelFont = useFont(fontSource, 11.5);
  const placements = useMemo(() => countFont ? placeSceneMarkers(markers.slice(0, 64), elements, mode, unit, viewport, size, selectedMarkerId, text => countFont.measureText(text).width) : [],
    [markers, elements, mode, unit, viewport, size, selectedMarkerId, countFont]);
  const selectedLabels = useMemo(() => editSelectionBox || !labelFont ? [] : layoutSceneLabels(elements, mode, unit, viewport, size, selected, text => labelFont.measureText(text).width,
    placements.map(marker => ({ x: marker.x - marker.width / 2, y: marker.y - 15, width: marker.width, height: 30 }))),
    [editSelectionBox, elements, mode, unit, viewport, size, selected, labelFont, placements]);
  const footprintLabels = useMemo(() => {
    if (!smallFont) return [];
    const layout = { elements, viewport, size, unit, selectedId: selected, measure: (text: string) => smallFont.measureText(text).width };
    if (draftPlan) return layoutSceneDraftPlanLabels({ ...layout, selectionBox: editSelectionBox });
    return interior && mode === '2d' ? layoutSceneInteriorLabels(layout) : [];
  }, [draftPlan, editSelectionBox, interior, mode, elements, viewport, size, unit, selected, smallFont]);
  const draftMarkers = useMemo(() => draftPlan && smallFont ? layoutDraftAssetMarkers({ elements, viewport, size,
    footprintLabels, selectedId: selected, selectionBox: editSelectionBox, measure: text => smallFont.measureText(text).width }) : [],
  [draftPlan, smallFont, elements, viewport, size, footprintLabels, selected, editSelectionBox]);
  const labelsReady = !!(smallFont && labelFont && countFont && Number.isFinite(viewport.scale) && viewport.scale > 0);
  useLayoutEffect(() => {
    if (!draftPlan || !draftMarkerHitTest || !labelsReady || !draftMarkers.length) return;
    const hit: DraftMarkerHitTest = (point, view) => editInProgress?.value ? null : pickDraftAssetMarker(draftMarkers, point, view, size, viewport.scale);
    draftMarkerHitTest.current = hit;
    return () => { if (draftMarkerHitTest.current === hit) draftMarkerHitTest.current = null; };
  }, [draftPlan, draftMarkerHitTest, labelsReady, draftMarkers, editInProgress, size, viewport.scale]);
  const assetDots = useMemo(() => {
    const byId = new Map(elements.map(element => [element.id, element]));
    return assetStates.filter(state => ['reported_fault', 'awaiting_verification'].includes(state.reportState) || ['unavailable', 'retired'].includes(state.availability)).slice(0, 64).flatMap(state => {
      const element = byId.get(state.elementId), anchor = element ? sceneEvidenceAnchor(element) : null;
      if (!element || !anchor) return [];
      return [{ state, anchor: projectScenePoint(anchor, sceneElementHeight(element, unit), mode) }];
    });
  }, [assetStates, elements, unit, mode]);
  const footprintOpacity = useDerivedValue(() => draftPlan && editInProgress?.value ? 0 : 1, [draftPlan, editInProgress]);
  if (!smallFont || !labelFont || !countFont || !labelsReady) return null;
  return <>
    <Group opacity={footprintOpacity}>{footprintLabels.map(label => <FootprintLabel key={label.id} label={label} font={smallFont} camera={camera} viewport={viewport} size={size}
      draftPlan={draftPlan}
      color={draftPlan ? planColors.ink : isNight ? '#edf0f2' : colors.ink}
      halo={draftPlan ? planColors.surface : isNight ? '#202a31' : '#ffffff'} />)}
      {draftMarkers.map(marker => <DraftMarker key={marker.id} {...{ marker, camera, size, viewport }} font={smallFont} colors={planColors} dark={isNight} />)}
    </Group>
    {selectedLabels.map(label => <SelectedLabel key={label.id} {...{ label, font: labelFont, camera, viewport, size, color: selectionColor ?? colors.action, textColor: selectionTextColor ?? colors.onAction }} />)}
    {assetDots.map(({ state, anchor }) => <AssetDot key={state.elementId} {...{ state, anchor, camera, size,
      color: state.impact === 'not_working' || state.availability === 'unavailable' ? colors.danger : colors.warning,
      surface: colors.surface }} />)}
    {placements.map(placement => <EvidenceMarker key={placement.marker.id} {...{ placement, camera, viewport, size, font: countFont,
      color: placement.marker.tone === 'fault' ? colors.danger : placement.marker.tone === 'attention' ? colors.warning : colors.action,
      surface: colors.surface, selected: selectedMarkerId === placement.marker.id }} />)}
  </>;
});

function DraftMarker({ marker, font, camera, viewport, size, colors, dark }: {
  marker: DraftAssetMarker; font: SkFont; camera: SharedValue<SceneViewport>; viewport: SceneViewport; size: SceneSize;
  colors: ThemeColors; dark: boolean;
}) {
  const { glyph, selected, label } = marker;
  const geometry = useDerivedValue(() => projectDraftAssetMarker(marker, camera.value, size, viewport.scale));
  const transform = useDerivedValue(() => [{ translateX: geometry.value.center.x }, { translateY: geometry.value.center.y }]);
  const opacity = useDerivedValue(() => geometry.value.visible ? 1 : 0);
  const labelOpacity = useDerivedValue(() => geometry.value.label ? 1 : 0);
  const background = selected ? colors.action : colors.surface, ink = selected ? colors.onAction : colors.ink;
  const text = label ? fitText(font, label.name, label.width - 12) : '';
  return <Group {...{ transform, opacity }}>
    <Circle r={DRAFT_MARKER_RADIUS} color={background} />
    <Circle r={DRAFT_MARKER_RADIUS} color={selected ? colors.action : colors.border} style="stroke" strokeWidth={1} />
    <Path path={draftMarkerGlyphs[glyph]} color={selected ? ink : draftAssetAccent(marker.tone, dark)} style="stroke" strokeWidth={1.25} strokeCap="round" strokeJoin="round" />
    {label ? <Group opacity={labelOpacity}>
      <RoundedRect x={label.x - label.width / 2} y={label.y - DRAFT_MARKER_LABEL_HEIGHT / 2} width={label.width} height={DRAFT_MARKER_LABEL_HEIGHT} r={DRAFT_MARKER_LABEL_RADIUS} color={background} />
      {!selected ? <RoundedRect x={label.x - label.width / 2} y={label.y - DRAFT_MARKER_LABEL_HEIGHT / 2} width={label.width} height={DRAFT_MARKER_LABEL_HEIGHT} r={DRAFT_MARKER_LABEL_RADIUS} color={colors.border} style="stroke" strokeWidth={1} /> : null}
      <Text {...{ text, font }} color={ink} x={label.x + centerText(font, text)} y={label.y + 4} />
    </Group> : null}
  </Group>;
}

function FootprintLabel({ label, font, camera, viewport, size, color, halo, draftPlan }: {
  label: ReturnType<typeof layoutSceneInteriorLabels>[number]; font: SkFont; camera: SharedValue<SceneViewport>;
  viewport: SceneViewport; size: SceneSize; color: string; halo: string; draftPlan?: boolean;
}) {
  const anchor = worldAnchor(label.x, label.y, viewport), transform = useAnchor(camera, anchor);
  const opacity = useDerivedValue(() => {
    const view = camera.value, x = anchor.x * view.scale + view.x, y = anchor.y * view.scale + view.y;
    return view.scale >= viewport.scale * .7 && x > label.width / 2 && x < size.width - label.width / 2
      && y > (size.topInset ?? 0) + label.height / 2 && y < size.height - (size.bottomInset ?? 0) - label.height / 2 ? 1 : 0;
  }, [anchor.x, anchor.y, viewport.scale, size, label.width, label.height]);
  return <Group {...{ transform, opacity }}>{label.lines.map((line, index) => {
    const text = fitText(font, line, label.width + (draftPlan ? 1 : 0)), x = centerText(font, text), y = -(label.lines.length - 1) * 13 / 2 + index * 13 + 4;
    return <Group key={index}><Text {...{ text, font, x, y }} color={halo} style="stroke" strokeWidth={2.5} strokeJoin="round" />
      <Text {...{ text, font, x, y }} color={color} /></Group>;
  })}</Group>;
}

function SelectedLabel({ label, font, camera, viewport, size, color, textColor }: {
  label: SceneFloatingLabel; font: SkFont; camera: SharedValue<SceneViewport>; viewport: SceneViewport;
  size: SceneSize; color: string; textColor: string;
}) {
  const anchor = worldAnchor(label.anchorX, label.anchorY, viewport), dx = label.x - label.anchorX, dy = label.y - label.anchorY;
  const position = useDerivedValue(() => {
    const view = camera.value, top = (size.topInset ?? 0) + 8;
    return { x: Math.max(8, Math.min(size.width - label.width - 8, anchor.x * view.scale + view.x + dx)),
      y: Math.max(top, Math.min(Math.max(top, size.height - (size.bottomInset ?? 0) - 90 - label.height), anchor.y * view.scale + view.y + dy)) };
  }, [anchor.x, anchor.y, dx, dy, size, label.width, label.height]);
  const transform = useDerivedValue(() => [{ translateX: position.value.x }, { translateY: position.value.y }]);
  const from = useDerivedValue(() => ({ x: anchor.x * camera.value.scale + camera.value.x, y: anchor.y * camera.value.scale + camera.value.y }));
  const to = useDerivedValue(() => ({ x: Math.max(position.value.x + 10, Math.min(position.value.x + label.width - 10, from.value.x)),
    y: from.value.y >= position.value.y + label.height ? position.value.y + label.height : position.value.y }));
  const opacity = useDerivedValue(() => from.value.x >= -20 && from.value.x <= size.width + 20 && from.value.y >= -40 && from.value.y <= size.height + 20 ? 1 : 0);
  return <Group opacity={opacity}><Line p1={from} p2={to} color={color} strokeWidth={1.2} opacity={.62} />
    <Group transform={transform}><RoundedRect x={0} y={0} width={label.width} height={label.height} r={8} color={color} />
      {label.lines.map((line, index) => {
        const text = fitText(font, line, label.width - 22);
        return <Text key={index} text={text} font={font} x={label.width / 2 + centerText(font, text)} y={17 + index * 15} color={textColor} />;
      })}</Group>
  </Group>;
}

function EvidenceMarker({ placement, camera, viewport, size, font, color, surface, selected }: {
  placement: ReturnType<typeof placeSceneMarkers>[number]; camera: SharedValue<SceneViewport>; viewport: SceneViewport;
  size: SceneSize; font: SkFont; color: string; surface: string; selected: boolean;
}) {
  const { marker, width } = placement, anchor = worldAnchor(placement.anchor.x, placement.anchor.y, viewport);
  const dx = placement.x - placement.anchor.x, dy = placement.y - placement.anchor.y;
  const position = useDerivedValue(() => ({ x: Math.max(width / 2 + 4, Math.min(size.width - width / 2 - 4, anchor.x * camera.value.scale + camera.value.x + dx)),
    y: Math.max((size.topInset ?? 0) + 24, Math.min(size.height - 100, anchor.y * camera.value.scale + camera.value.y + dy)) }));
  const transform = useDerivedValue(() => [{ translateX: position.value.x }, { translateY: position.value.y }]);
  const from = useDerivedValue(() => ({ x: anchor.x * camera.value.scale + camera.value.x, y: anchor.y * camera.value.scale + camera.value.y }));
  const to = useDerivedValue(() => ({ x: position.value.x, y: position.value.y + 12 }));
  const opacity = useDerivedValue(() => from.value.x >= 0 && from.value.x <= size.width && from.value.y >= 0 && from.value.y <= size.height ? 1 : 0);
  const { text: count, textCenterX: countX } = sceneEvidenceBadge(marker, text => font.measureText(text).width);
  return <Group opacity={opacity}><Line p1={from} p2={to} color={color} strokeWidth={1.2} opacity={.65} /><Group transform={transform}>
    <RoundedRect x={-width / 2} y={-15} width={width} height={30} r={15} color={surface} />
    <RoundedRect x={-width / 2} y={-15} width={width} height={30} r={15} color={color} style="stroke" strokeWidth={selected ? 2.5 : 1.5} />
    <Group transform={[{ translateX: -width / 2 + 15 }]}><EvidenceSymbol marker={marker} color={color} /></Group>
    <Text text={count} font={font} x={countX + centerText(font, count)} y={4} color={color} />
    {marker.plannedCapacityPressure ? <Text text="!" font={font} x={width / 2 - 16} y={4} color={color} /> : null}
  </Group></Group>;
}

function EvidenceSymbol({ marker, color }: { marker: SceneEvidenceMarker; color: string }) {
  const props = { color, style: 'stroke' as const, strokeWidth: 1.6, strokeCap: 'round' as const, strokeJoin: 'round' as const };
  if (marker.tone) return <Group><Path path="M 0 -6 L 7 6 H -7 Z" {...props} /><Path path="M 0 -2 V 1 M 0 3.5 v .1" {...props} /></Group>;
  if (marker.recordedOccupancy) return <Group><Path path="M -7 5 V -5 M -7 2 H 7 V 5 M -5 2 V -1 H -1 V 2 M -1 0 H 5 Q 7 0 7 2" {...props}/></Group>;
  if (marker.dimension === 'expected') return <Group><Circle r={6} {...props} /><Path path="M 0 -3.5 V 0 L 2.5 1.5" {...props} /></Group>;
  if (marker.dimension === 'observed') return <Group><Path path="M -7 0 Q 0 -9 7 0 Q 0 9 -7 0 Z" {...props} /><Circle r={2} {...props} /></Group>;
  if (marker.dimension === 'accepted') return <Group><RoundedRect x={-6} y={-6} width={12} height={12} r={2} {...props} /><Path path="m -3 0 2 2 4 -4" {...props} /></Group>;
  return <Group><Circle r={6} {...props} /><Path path="M -2 -2 C -2 -5 3 -5 3 -2 Q 3 -1 0 0 V 1 M 0 3.5 v .1" {...props} /></Group>;
}

function AssetDot({ state, anchor, camera, size, color, surface }: {
  state: NativeCampusAssetRenderState; anchor: { x: number; y: number }; camera: SharedValue<SceneViewport>;
  size: SceneSize; color: string; surface: string;
}) {
  const transform = useAnchor(camera, anchor, { x: 0, y: -7 });
  const opacity = useDerivedValue(() => {
    const x = anchor.x * camera.value.scale + camera.value.x, y = anchor.y * camera.value.scale + camera.value.y;
    return x > 8 && x < size.width - 8 && y > (size.topInset ?? 0) + 8 && y < size.height - (size.bottomInset ?? 0) - 8 ? 1 : 0;
  });
  return <Group {...{ transform, opacity }}><Circle r={6} color={surface} />
    {state.reportState === 'awaiting_verification' ? <Circle r={3.7} color={color} style="stroke" strokeWidth={2} />
      : <Path path="M 0 -4.7 L 4.7 0 L 0 4.7 L -4.7 0 Z" color={color} />}
  </Group>;
}
