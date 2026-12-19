import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { Canvas, Circle, Fill, Group, Image, Path, Picture, Rect, Skia, useFont, useImage } from 'react-native-skia';
import { useDerivedValue, type SharedValue } from 'react-native-reanimated';
import type { CampusMapCanvasProps } from '../CampusMapCanvas.types';
import type { CampusSceneElement, CampusScenePoint } from '../../../../../packages/contracts/src/campus-scenes/types';
import { fitSceneViewport, projectScenePoint, sceneElementHeight, sceneElementWidth, scenePaintOrder, scenePointBounds, sceneUnitScale, unprojectScenePoint, type SceneViewport } from '../../../../../packages/contracts/src/campus-scenes/sceneGeometry';
import { placeSceneMarkers, sceneEvidenceAnchor } from '../../../../../packages/contracts/src/campus-scenes/sceneEvidencePlacement';
import { isSceneIndoorAssetKey, sceneIndoorFootprint } from '../../../../../packages/contracts/src/campus-scenes/sceneIndoorAssets';
import { DEFAULT_SCENE_SUNLIGHT } from '../../../../../packages/contracts/src/campus-scenes/sceneSunlight';
import { campusEditBox, campusEditLimits, campusRotationCenter, campusRotationPoints, type CampusEditBox } from '../../../lib/campus-direct-edit';
import { nativeEditorVisibleElements } from '../../../lib/campus-scene-editor-view';
import { nativeCampusCameraFromViewport, nativeCampusFramingBounds, validCampusCameraBounds } from '../../../lib/campus-camera';
import { useTheme } from '../../../ui/theme';
import { compileCampusSceneDrawing, pickCampusDrawing } from './compileCampusSceneDrawing';
import { createCampusSceneRetainedPictures } from './createCampusScenePicture';
import { campusHandleBox, campusRotationGrip, useCampusSkiaCamera } from './useCampusSkiaCamera';
import { useCampusSkiaSurfaceKey } from './useCampusSkiaSurfaceKey';
import { CampusSkiaPeople } from './CampusSkiaPeople';
import { CampusSkiaLabels } from './CampusSkiaLabels';
import type { DraftMarkerHitTest } from './campusSkiaDraftMarkers';
import { CampusSkiaPlacement } from './CampusSkiaPlacement';
import { campusViewportConstraints } from './campusSkiaViewport';

/** A native display list, UI-runtime camera and independent DT overlays. Scene
 * geometry is recorded only when its source/lighting/resource condition changes. */
export default function CampusSkiaMap(props: CampusMapCanvasProps) {
  const { scene, contextKey = '', draftPreview = false, floor, mode, selected, camera, onCameraChange,
    onSelect, onPoint, route, people, sourceImageUrl, sourceImageBounds, drawingPoints,
    bottomOverlap = 0, markers = [], selectedMarkerId, onSelectMarker, assetStates = [] } = props;
  const scrollPreview = !draftPreview && props.scrollPreview === true;
  const { colors, dark } = useTheme();
  const countFont = useFont(require('../../../../assets/fonts/DejaVuSans.ttf'), 12);
  const editorInterior = draftPreview ? props.editorInterior : undefined;
  const interior = !!floor || !!editorInterior;
  const surfaceKey = useCampusSkiaSurfaceKey(JSON.stringify([contextKey, floor, mode, editorInterior?.buildingElementId, editorInterior?.floorId]));
  const draftPlan = draftPreview && mode === '2d' && !interior && props.includeSurroundings !== false;
  // The flat editor follows app appearance. Campus-time lighting stays with the visual map.
  const lighting = draftPlan ? (dark ? 'night' : 'day') : props.lighting ?? (dark ? 'night' : 'day');
  const night = lighting === 'night';
  const sunlight = props.sunlight ?? DEFAULT_SCENE_SUNLIGHT;
  const effectiveSunlight = useMemo(() => night ? { ...sunlight, strength: 0 } : sunlight, [sunlight, night]);
  const activeOutline = props.outline ?? (editorInterior ? scene.elements.find(element => element.id === editorInterior.buildingElementId && element.kind === 'building')?.geometry.points : undefined);
  const activeBounds = props.viewBounds ?? (editorInterior && activeOutline?.length ? scenePointBounds(activeOutline.map(point => projectScenePoint(point, 0, mode))) : undefined);
  const [size, setSize] = useState({ width: 0, height: 0 });
  const draftMarkerHitTest = useRef<DraftMarkerHitTest | null>(null);
  const elements = useMemo(() => {
    const ordered = scenePaintOrder(nativeEditorVisibleElements(scene, floor, editorInterior?.elementIds)
      .filter(element => draftPreview || element.review_state === 'reviewed'));
    return mode === '2d' ? [...ordered.filter(element => element.kind === 'room'), ...ordered.filter(element => element.kind !== 'room')] : ordered;
  }, [scene, floor, mode, draftPreview, editorInterior]);
  const unit = useMemo(() => sceneUnitScale(scene), [scene]);
  const insets = props.viewportInsets;
  const viewportSize = useMemo(() => ({ width: Math.max(1, size.width), height: Math.max(1, size.height),
    topInset: insets?.top ?? (scrollPreview ? 8 : interior ? 120 : 72), bottomInset: (insets?.bottom ?? (scrollPreview ? 8 : 76)) + bottomOverlap,
    leftInset: insets?.left, rightInset: insets?.right, allowFitPan: draftPreview && insets?.allowFitPan }),
  [size.width, size.height, interior, bottomOverlap, draftPreview, scrollPreview, insets?.top, insets?.bottom, insets?.left, insets?.right, insets?.allowFitPan]);
  const unavailableKey = JSON.stringify([...new Set([...props.unavailable, ...assetStates.filter(state => state.suppressNightGlow).map(state => state.elementId)])].sort());
  const unavailable = useMemo(() => new Set<string>(JSON.parse(unavailableKey)), [unavailableKey]);
  const drawing = useMemo(() => compileCampusSceneDrawing(scene, { elements, floorId: floor, mode, lighting, sunlight: effectiveSunlight,
    interiorOutline: activeOutline ?? undefined, includeSurroundings: !interior && props.includeSurroundings !== false,
    detail: 'full', includeBase: !draftPlan, editorPlan: draftPlan, interiorGroundColor: night ? '#202a31' : colors.row }),
  [scene, elements, floor, mode, lighting, effectiveSunlight, activeOutline, interior, colors.row, night, props.includeSurroundings, draftPlan]);
  // Fit the authored campus tightly without letting the landscape or synthetic
  // shadows expand the camera. The surrounding drawing remains visible.
  const campusBounds = useMemo(() => {
    if (!scrollPreview || !drawing.elementBounds.size) return null;
    const points = [...drawing.elementBounds.values()].flatMap(({ x, y, width, height }) => [{ x, y }, { x: x + width, y: y + height }]);
    const extent = scenePointBounds(points);
    return validCampusCameraBounds(extent) ? extent : null;
  }, [scrollPreview, drawing.elementBounds]);
  const bounds = useMemo(() => campusBounds
    ?? nativeCampusFramingBounds(scene, elements, mode, { publishedInterior: !draftPreview && !!floor, outline: activeOutline, viewBounds: activeBounds }),
    [campusBounds, scene, elements, mode, draftPreview, floor, activeOutline, activeBounds?.x, activeBounds?.y, activeBounds?.width, activeBounds?.height]);
  const mutableElements = useMemo(() => new Map(elements.filter(element => element.kind === 'fixture' && element.holding_id).map(element => [element.id, element])), [elements]);
  const retained = useMemo(() => createCampusSceneRetainedPictures(drawing, { mutableElementIds: new Set(mutableElements.keys()) }), [drawing, mutableElements]);
  const layers = useMemo(() => retained.resolve(unavailable, (id, isUnavailable) => compileCampusSceneDrawing(scene, {
    elements: [mutableElements.get(id)!], floorId: floor, mode, lighting, sunlight: effectiveSunlight,
    unavailableIds: isUnavailable ? [id] : [], includeBase: false, includeSurroundings: false, detail: 'full', editorPlan: draftPlan,
  })), [retained, unavailable, scene, mutableElements, floor, mode, lighting, effectiveSunlight, draftPlan]);
  const focusBounds = props.focus && 'bounds' in props.focus ? props.focus.bounds : props.focus;
  const focusKey = props.focus && 'key' in props.focus ? props.focus.key : null;
  const frameKey = JSON.stringify([contextKey, floor, mode, editorInterior?.buildingElementId, editorInterior?.floorId, focusKey, bounds, focusBounds, scrollPreview]);
  const selectedElement = useMemo(() => elements.find(element => element.id === selected), [elements, selected]);
  const reveal = useMemo(() => {
    if (!draftPreview || !props.revealSelection || !selectedElement) return undefined;
    const anchor = sceneEvidenceAnchor(selectedElement);
    if (!anchor) return undefined;
    const height = selectedElement.kind === 'building' ? sceneElementHeight(selectedElement, unit) : 0;
    const box = campusEditBox(selectedElement, scene);
    const projectedBox = mode === '2d' ? box : scenePointBounds([
      { x: box.x, y: box.y }, { x: box.x + box.width, y: box.y },
      { x: box.x, y: box.y + box.height }, { x: box.x + box.width, y: box.y + box.height },
    ].map(point => projectScenePoint(point, height, mode)));
    return { id: JSON.stringify([contextKey, floor, mode, selectedElement.id]), anchor: projectScenePoint(anchor, height, mode), box: projectedBox };
  }, [draftPreview, props.revealSelection, selectedElement, scene, unit, contextKey, floor, mode]);
  const directTarget = mode === '2d' && draftPreview && !onPoint && props.onTransform ? selectedElement : undefined;
  const rotationAllowed = !!props.onRotate;
  const direct = useMemo(() => directTarget ? {
    key: JSON.stringify([contextKey, floor, scene.bounds, size.width, size.height, directTarget, rotationAllowed]),
    box: campusEditBox(directTarget, scene),
    limits: campusEditLimits(directTarget, scene),
    rotationPoints: rotationAllowed ? campusRotationPoints(directTarget, scene) ?? undefined : undefined,
  } : undefined, [directTarget, contextKey, floor, scene.bounds, size.width, size.height, rotationAllowed]);
  const controller = useCampusSkiaCamera({ key: frameKey, size: viewportSize, bounds, camera, focus: focusBounds, overview: !interior && !props.fitCampusOnOpen, fixedFit: scrollPreview, wheelZoom: !scrollPreview, reveal,
    direct: direct && directTarget && props.onTransform ? {
      ...direct, onCommit: (handle, delta) => props.onTransform?.(directTarget, handle, delta),
      onRotate: direct.rotationPoints ? degrees => props.onRotate?.(directTarget, degrees) : undefined,
    } : undefined,
    onChange: onCameraChange, onTap: (x, y, viewport) => {
      if (onPoint) { onPoint(unprojectScenePoint({ x: (x - viewport.x) / viewport.scale, y: (y - viewport.y) / viewport.scale }, mode)); return; }
      if (!draftPreview && onSelectMarker && countFont) {
        const hit = placeSceneMarkers(markers.slice(0, 64), elements, mode, unit, viewport, viewportSize, selectedMarkerId, text => countFont.measureText(text).width)
          .reverse().find(item => Math.abs(x - item.x) <= item.width / 2 && Math.abs(y - item.y) <= 22);
        if (hit) { onSelectMarker(hit.marker.id); return; }
      }
      const hitDraftMarker = draftPlan ? draftMarkerHitTest.current?.({ x, y }, viewport) : null;
      if (hitDraftMarker) { onSelect(hitDraftMarker); return; }
      const id = pickCampusDrawing(drawing, { x: (x - viewport.x) / viewport.scale, y: (y - viewport.y) / viewport.scale }, { tolerance: 7 / viewport.scale, draftPreview });
      if (id) onSelect(id);
      else props.onBackgroundTap?.();
    } });
  const placement = draftPreview && mode === '2d' ? props.editorPlacement : undefined;
  const placementSurface = placement?.surface;
  const autoPanned = placement?.autoPanned;
  useLayoutEffect(() => {
    if (!placementSurface || !autoPanned || !size.width || !size.height) return;
    placementSurface.current = { finish(point) {
      const view = controller.viewport.value;
      if (autoPanned.value) {
        autoPanned.value = false;
        onCameraChange(nativeCampusCameraFromViewport(view, viewportSize, bounds));
      }
      return point ? { x: (point.x - view.x) / view.scale, y: (point.y - view.y) / view.scale } : null;
    } };
    return () => { placementSurface.current = null; };
  }, [placementSurface, autoPanned, size.width, size.height, controller.viewport, onCameraChange, viewportSize, bounds]);
  const dropLimits = useMemo(() => campusViewportConstraints(viewportSize, bounds, fitSceneViewport(viewportSize, bounds).scale), [viewportSize, bounds]);
  const highlights = useMemo(() => elements.flatMap(element => {
    const highlight = props.placeHighlights?.find(row => row.elementId === element.id);
    return highlight ? [{ element, tone: highlight.tone }] : [];
  }), [elements, props.placeHighlights]);
  const selectionTone = props.placeHighlights?.find(row => row.elementId === selected)?.tone;
  const selectionColor = selectionTone ? colors[selectionTone] : colors.action;
  const routePaths = useMemo(() => route?.status === 'available' ? route.segments.filter(segment => segment.floorId === floor)
    .map(segment => Skia.Path.Polygon(segment.points.map(point => projectScenePoint(point, unit * .15, mode)), false)) : [], [route, floor, unit, mode]);
  const points = useMemo(() => drawingPoints?.map(point => projectScenePoint(point, 0, mode)) ?? [], [drawingPoints, mode]);
  const drawingPath = useMemo(() => points.length > 1 ? Skia.Path.Polygon(points, false) : null, [points]);
  const pointRadius = useDerivedValue(() => 4 / controller.viewport.value.scale);
  const pointHalo = useDerivedValue(() => 6 / controller.viewport.value.scale);
  const lineWidth = useDerivedValue(() => 3 / controller.viewport.value.scale);
  const lineHalo = useDerivedValue(() => 5 / controller.viewport.value.scale);
  const editSelectionBox = useMemo(() => direct ? campusHandleBox(direct.box, controller.settledViewport.scale) : undefined,
    [direct, controller.settledViewport.scale]);
  const groundColor = draftPlan ? (dark ? colors.canvas : colors.row) : drawing.groundColor;
  return <GestureHandlerRootView style={{ flex: 1, minWidth: 0, minHeight: 0, alignSelf: 'stretch' }}>
    <GestureDetector gesture={controller.gesture} touchAction={scrollPreview ? 'pan-y' : 'none'} userSelect="none">
      <View ref={controller.surface} collapsable={false} onLayout={event => { const { width, height } = event.nativeEvent.layout; setSize(previous => previous.width === width && previous.height === height ? previous : { width, height }); }}
        style={{ flex: 1, overflow: 'hidden', backgroundColor: groundColor }} accessible={false}>
        {size.width > 0 && size.height > 0 ? <Canvas key={surfaceKey} style={{ flex: 1 }} opaque colorSpace="srgb" android={{ surfaceType: draftPreview || scrollPreview ? 'TextureView' : 'SurfaceView' }} accessible accessibilityRole="image"
          accessibilityLabel={scrollPreview ? 'Campus map preview. Use the activity and place list to explore.' : draftPlan ? 'Editable campus plan. Use Map items to select a feature.' : `${draftPreview ? 'Editable' : 'Published'} campus ${interior ? 'floor plan' : 'map'}. Use Find a place or the building details to explore places and resources.`}>
          <Fill color={groundColor} />
          <Group transform={controller.transform}>
            {draftPlan ? <PlanSurface width={scene.bounds.width} height={scene.bounds.height} camera={controller.viewport}
              paper={colors.surface} grid={colors.muted} outline={colors.border} showGrid={!sourceImageUrl} /> : null}
            {layers.filter(layer => layer.base).map(layer => <Picture key={layer.key} picture={layer.picture} />)}
            {sourceImageUrl ? <SourcePlan uri={sourceImageUrl} bounds={sourceImageBounds ?? { x: 0, y: 0, width: scene.bounds.width, height: scene.bounds.height }} /> : null}
            {layers.filter(layer => !layer.base).map(layer => <Picture key={layer.key} picture={layer.picture} />)}
            {routePaths.map((path, index) => <Path key={index} path={path} color={colors.action} style="stroke" strokeWidth={unit * 1.5} strokeCap="round" strokeJoin="round" />)}
            {highlights.map(({element,tone}) => <SelectedOutline key={`place-status:${element.id}`} element={element} {...{mode,unit}} camera={controller.viewport} color={colors[tone]} fill />)}
            {selectedElement && !direct ? <SelectedOutline element={selectedElement} {...{ mode, unit }} camera={controller.viewport} color={selectionColor} /> : null}
            {direct ? <EditHandles box={controller.editPreview} dragging={controller.isTransforming} rotation={controller.activeRotation}
              camera={controller.viewport} color={colors.action} surface={colors.surface} /> : null}
            {direct?.rotationPoints && directTarget ? <RotationHandle
              points={direct.rotationPoints} closed={directTarget.geometry.type !== 'polyline'}
              original={direct.box} box={controller.editPreview} angle={controller.activeRotation} camera={controller.viewport}
              top={dropLimits.top} bottom={dropLimits.top + dropLimits.availableHeight}
              color={colors.action} surface={colors.surface} /> : null}
            {placement && (placement.footprint || placement.startMarker) ? <CampusSkiaPlacement point={placement.point} autoPanned={placement.autoPanned}
              footprint={placement.footprint} viewport={controller.viewport} limits={dropLimits}
              width={scene.bounds.width} height={scene.bounds.height} color={colors.action} surface={colors.surface} /> : null}
            {drawingPath ? <>
              <Path path={drawingPath} color={colors.surface} style="stroke" strokeWidth={lineHalo} strokeJoin="round" strokeCap="round" />
              <Path path={drawingPath} color={colors.action} style="stroke" strokeWidth={lineWidth} strokeJoin="round" strokeCap="round" />
            </> : null}
            {points.map((point, index) => <Group key={index}>
              <Circle cx={point.x} cy={point.y} r={pointHalo} color={colors.surface} />
              <Circle cx={point.x} cy={point.y} r={pointRadius} color={colors.action} />
            </Group>)}
          </Group>
          {!draftPreview && people ? <CampusSkiaPeople {...people} {...{ scene, mode, unit, night }} camera={controller.viewport} viewport={size} /> : null}
          <CampusSkiaLabels {...{ elements, mode, unit, selected, markers, selectedMarkerId, countFont, interior, assetStates, night, draftPlan, editSelectionBox }} draftColors={draftPlan ? colors : undefined} draftMarkerHitTest={draftMarkerHitTest} editInProgress={draftPlan ? controller.isTransforming : undefined} selectionColor={selectionColor} selectionTextColor={selectionTone ? colors.canvas : colors.onAction} size={viewportSize} viewport={controller.settledViewport} camera={controller.viewport} />
        </Canvas> : null}
      </View>
    </GestureDetector>
  </GestureHandlerRootView>;
}

function PlanSurface({ width, height, camera, paper, grid, outline, showGrid }: {
  width: number; height: number; camera: SharedValue<SceneViewport>;
  paper: string; grid: string; outline: string; showGrid: boolean;
}) {
  const gridPath = useMemo(() => {
    const step = Math.max(width, height) / 24, lines: string[] = [];
    for (let index = 1; index < 24; index += 1) {
      const offset = step * index;
      if (offset < width) lines.push(`M ${offset} 0 V ${height}`);
      if (offset < height) lines.push(`M 0 ${offset} H ${width}`);
    }
    return Skia.Path.MakeFromSVGString(lines.join(' '));
  }, [width, height]);
  const hairline = useDerivedValue(() => .8 / camera.value.scale);
  return <>
    <Rect x={0} y={0} {...{ width, height }} color={paper} />
    {showGrid && gridPath ? <Path path={gridPath} color={grid} opacity={.25} style="stroke" strokeWidth={hairline} /> : null}
    <Rect x={0} y={0} {...{ width, height }} color={outline} style="stroke" strokeWidth={hairline} />
  </>;
}

function EditHandles({ box, dragging, rotation, camera, color, surface }: {
  box: SharedValue<CampusEditBox | null>; dragging: SharedValue<boolean>; rotation: SharedValue<number | null>; camera: SharedValue<SceneViewport>;
  color: string; surface: string;
}) {
  const outline = useDerivedValue(() => box.value ?? { x: 0, y: 0, width: 0, height: 0 });
  const handles = useDerivedValue(() => campusHandleBox(outline.value, camera.value.scale));
  const x = useDerivedValue(() => handles.value.x);
  const y = useDerivedValue(() => handles.value.y);
  const width = useDerivedValue(() => handles.value.width);
  const height = useDerivedValue(() => handles.value.height);
  const border = useDerivedValue(() => (dragging.value ? 1.7 : 1.15) / camera.value.scale);
  const fill = useDerivedValue(() => dragging.value ? .16 : .04);
  const visible = useDerivedValue(() => box.value && rotation.value === null ? 1 : 0);
  return <Group opacity={visible}>
    <Rect {...{x,y,width,height}} color={color} opacity={fill} />
    <Rect {...{x,y,width,height}} color={color} strokeWidth={border} style="stroke" />
    <CornerHandle {...{handles,camera,color,surface}} right={false} bottom={false} />
    <CornerHandle {...{handles,camera,color,surface}} right bottom={false} />
    <CornerHandle {...{handles,camera,color,surface}} right={false} bottom />
    <CornerHandle {...{handles,camera,color,surface}} right bottom />
  </Group>;
}

function RotationHandle({ points, closed, original, box, angle, camera, top, bottom, color, surface }: {
  points: readonly CampusScenePoint[]; closed: boolean; original: CampusEditBox;
  box: SharedValue<CampusEditBox | null>; angle: SharedValue<number | null>; camera: SharedValue<SceneViewport>;
  top: number; bottom: number; color: string; surface: string;
}) {
  const pivot = useMemo(() => campusRotationCenter(original), [original]);
  const preview = useMemo(() => Skia.Path.Polygon([...points], closed), [points, closed]);
  const icon = useMemo(() => Skia.Path.MakeFromSVGString('M 4 -2.6 A 4.8 4.8 0 1 0 4.3 2.6 M 4.6 -5 V -2 H 1.5')!, []);
  const turning = useDerivedValue(() => [{ rotate: angle.value ?? 0 }]);
  const showPreview = useDerivedValue(() => angle.value === null ? 0 : 1);
  const grip = useDerivedValue(() => campusRotationGrip(box.value ?? original, camera.value, top, bottom));
  const gripTransform = useDerivedValue(() => [
    { translateX: grip.value.x }, { translateY: grip.value.y }, { scale: 1 / camera.value.scale },
  ]);
  const stroke = useDerivedValue(() => 1.5 / camera.value.scale);
  const stemX = useDerivedValue(() => grip.value.x - stroke.value / 2);
  const stemY = useDerivedValue(() => Math.min(grip.value.y, grip.value.edge));
  const stemHeight = useDerivedValue(() => Math.abs(grip.value.edge - grip.value.y));
  return <Group origin={pivot} transform={turning}>
    <Group opacity={showPreview}>
      {closed ? <Path path={preview} color={color} opacity={.12} /> : null}
      <Path path={preview} color={color} style="stroke" strokeWidth={stroke} strokeJoin="round" strokeCap="round" />
    </Group>
    <Rect x={stemX} y={stemY} width={stroke} height={stemHeight} color={color} />
    <Group transform={gripTransform}>
      <Circle cx={0} cy={0} r={10} color={surface} />
      <Circle cx={0} cy={0} r={9} color={color} style="stroke" strokeWidth={1.4} />
      <Path path={icon} color={color} style="stroke" strokeWidth={1.25} strokeJoin="round" strokeCap="round" />
    </Group>
  </Group>;
}

function CornerHandle({ handles, camera, color, surface, right, bottom }: {
  handles: SharedValue<CampusEditBox>; camera: SharedValue<SceneViewport>;
  color: string; surface: string; right: boolean; bottom: boolean;
}) {
  const side = useDerivedValue(() => 7 / camera.value.scale);
  const x = useDerivedValue(() => handles.value.x + (right ? handles.value.width : 0) - side.value / 2);
  const y = useDerivedValue(() => handles.value.y + (bottom ? handles.value.height : 0) - side.value / 2);
  const border = useDerivedValue(() => 1.25 / camera.value.scale);
  return <>
    <Rect {...{ x, y }} width={side} height={side} color={surface} />
    <Rect {...{ x, y }} width={side} height={side} color={color} style="stroke" strokeWidth={border} />
  </>;
}

const SourcePlan = memo(function SourcePlan({ uri, bounds }: { uri: string; bounds: { x: number; y: number; width: number; height: number; rotationDeg?: number } }) {
  const image = useImage(uri);
  const origin = { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
  return <Group origin={origin} transform={[{ rotate: (bounds.rotationDeg ?? 0) * Math.PI / 180 }]} opacity={.6}>
    <Image image={image} {...bounds} fit="fill" />
  </Group>;
});

function SelectedOutline({ element, mode, unit, camera, color, fill = false }: { element: CampusSceneElement; mode: CampusMapCanvasProps['mode']; unit: number; camera: SharedValue<SceneViewport>; color: string; fill?: boolean }) {
  const path = useMemo(() => {
    if (element.kind === 'fixture' && isSceneIndoorAssetKey(element.asset_key)) return Skia.Path.Polygon(sceneIndoorFootprint(element, unit).map(point => projectScenePoint(point, 0, mode)), true);
    if (element.geometry.type !== 'point') return Skia.Path.Polygon(element.geometry.points.map(point => projectScenePoint(point, element.geometry.type === 'polygon' ? sceneElementHeight(element, unit) : 0, mode)), element.geometry.type === 'polygon');
    const center = projectScenePoint(element.geometry.points[0]!, mode === '2.5d' ? sceneElementHeight(element, unit) * .7 : 0, mode), width = sceneElementWidth(element, unit);
    return Skia.Path.Oval(Skia.XYWHRect(center.x - width * .65, center.y - width * .55, width * 1.3, width * 1.1));
  }, [element, mode, unit]);
  const baseWidth = element.geometry.type === 'polyline' ? sceneElementWidth(element, unit) : 0;
  const width = useDerivedValue(() => baseWidth + 2.5 / camera.value.scale);
  return <>
    {fill && element.geometry.type === 'polygon' ? <Path path={path} color={color} opacity={.24} /> : null}
    <Path path={path} color={color} style="stroke" strokeWidth={width} strokeJoin="round" strokeCap="round" opacity={element.geometry.type === 'polyline' ? .65 : 1} />
  </>;
}
