import { useLayoutEffect, useMemo, useRef, type ComponentRef } from 'react';
import { Platform, type View } from 'react-native';
import { Gesture } from 'react-native-gesture-handler';
import { useDerivedValue, useSharedValue } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { nativeCampusCameraFromViewport, resolveNativeCampusCamera, sameCampusCamera, type CampusCamera, type NativeCampusCameraFrame } from '../../../lib/campus-camera';
import { fitSceneViewport, type SceneBounds, type SceneSize, type SceneViewport } from '../../../../../packages/contracts/src/campus-scenes/sceneGeometry';
import type { CampusScenePoint } from '../../../../../packages/contracts/src/campus-scenes/types';
import { campusRotationCenter, campusTransformBox, rotateCampusPoints, type CampusEditBox, type CampusTransformHandle } from '../../../lib/campus-direct-edit';
import { campusViewportConstraints, constrainCampusSkiaViewport, campusWheelZoomMultiplier, revealCampusViewportSelection, zoomCampusSkiaViewport } from './campusSkiaViewport';

interface DirectEdit {
  key: string;
  box: CampusEditBox;
  limits: { width: number; height: number; maxScale?: number };
  rotationPoints?: readonly CampusScenePoint[];
  onRotate?(degrees: number): void;
  onCommit(handle: CampusTransformHandle, delta: CampusScenePoint): void;
}

type Manipulation = { key: string } & (
  | { kind: 'transform'; handle: CampusTransformHandle; scale: number; delta: CampusScenePoint }
  | { kind: 'rotate'; center: CampusScenePoint; startRadians: number; degrees: number }
);

export function campusHandleBox(box: CampusEditBox, scale: number): CampusEditBox {
  'worklet';
  const width = Math.max(box.width, 34 / scale);
  const height = Math.max(box.height, 34 / scale);
  return { x: box.x + (box.width - width) / 2, y: box.y + (box.height - height) / 2, width, height };
}

export function campusRotationGrip(box: CampusEditBox, viewport: SceneViewport, top: number, bottom: number) {
  'worklet';
  const handles = campusHandleBox(box, viewport.scale);
  const offset = 27 / viewport.scale;
  const above = (handles.y - offset) * viewport.scale + viewport.y;
  const below = (handles.y + handles.height + offset) * viewport.scale + viewport.y;
  // Put the grip underneath when the top toolbar would cover it.
  const lower = above < top + 12 && below <= bottom - 12;
  const edge = lower ? handles.y + handles.height : handles.y;
  return { x: handles.x + handles.width / 2, y: edge + (lower ? offset : -offset), edge };
}

function hitRotationGrip(box: CampusEditBox, viewport: SceneViewport, top: number, bottom: number, x: number, y: number) {
  'worklet';
  const grip = campusRotationGrip(box, viewport, top, bottom);
  return Math.hypot(x - viewport.x - grip.x * viewport.scale, y - viewport.y - grip.y * viewport.scale) <= 14;
}

function hitTransform(box: CampusEditBox, viewport: SceneViewport, x: number, y: number): CampusTransformHandle | null {
  'worklet';
  const handles = campusHandleBox(box, viewport.scale);
  const left = handles.x * viewport.scale + viewport.x;
  const top = handles.y * viewport.scale + viewport.y;
  const right = left + handles.width * viewport.scale;
  const bottom = top + handles.height * viewport.scale;
  const hit = (cx: number, cy: number) => Math.abs(x - cx) <= 12 && Math.abs(y - cy) <= 12;
  if (hit(left, top)) return 'nw';
  if (hit(right, top)) return 'ne';
  if (hit(left, bottom)) return 'sw';
  if (hit(right, bottom)) return 'se';
  return x >= left && x <= right && y >= top && y <= bottom ? 'move' : null;
}

export function useCampusSkiaCamera(input: { key: string; size: SceneSize; bounds: SceneBounds; camera: CampusCamera;
  focus?: SceneBounds | null; overview: boolean; fixedFit?: boolean; onChange(camera: CampusCamera): void;
  direct?: DirectEdit; wheelZoom?: boolean; reveal?: { id: string; anchor: CampusScenePoint; box: SceneBounds };
  onTap(x: number, y: number, viewport: SceneViewport): void }) {
  const surface = useRef<ComponentRef<typeof View>>(null);
  const frame = useRef<NativeCampusCameraFrame | null>(null);
  const minimumScale = fitSceneViewport(input.size, input.bounds).scale;
  const limits = useMemo(() => campusViewportConstraints(input.size, input.bounds, minimumScale),
    [input.size.width, input.size.height, input.size.topInset, input.size.bottomInset, input.size.leftInset, input.size.rightInset, input.size.allowFitPan, input.bounds.x, input.bounds.y, input.bounds.width, input.bounds.height, minimumScale]);
  const revealState = useRef<{ key: string; right: number; bottom: number } | null>(null);
  const reveal = input.reveal && input.size.width > 1 && input.size.height > 1 && limits.allowFitPan ? input.reveal : null;
  const nextReveal = reveal ? { key: reveal.id, right: limits.left + limits.availableWidth, bottom: limits.top + limits.availableHeight } : null;
  let resolved = resolveNativeCampusCamera(frame.current, input);
  if (reveal && nextReveal) {
    const previous = revealState.current;
    const changedSelection = previous?.key !== nextReveal.key;
    const next = revealCampusViewportSelection(resolved.frame.viewport, reveal, limits, {
      right: changedSelection || nextReveal.right < previous.right,
      bottom: changedSelection || nextReveal.bottom < previous.bottom,
    });
    if (next !== resolved.frame.viewport) {
      const camera = nativeCampusCameraFromViewport(next, input.size, input.bounds);
      resolved = { frame: { ...resolved.frame, viewport: next, emitted: camera, intent: 'manual' }, camera, changed: !sameCampusCamera(camera, input.camera) };
    }
  }
  const viewport = useSharedValue<SceneViewport>(resolved.frame.viewport);
  const currentEpoch = useRef({ key: input.key, value: 0 });
  if (currentEpoch.current.key !== input.key) currentEpoch.current = { key: input.key, value: currentEpoch.current.value + 1 };
  const epoch = useSharedValue(currentEpoch.current.value), panEpoch = useSharedValue(-1), pinchEpoch = useSharedValue(-1), tapEpoch = useSharedValue(-1);
  const latest = useRef(input); latest.current = input;
  const edit = useSharedValue<Pick<DirectEdit, 'key' | 'box' | 'limits' | 'rotationPoints'> | null>(null);
  const manipulation = useSharedValue<Manipulation | null>(null);
  const editCancelled = useSharedValue(false);
  const direct = input.direct;
  const directKey = direct?.key ?? null;
  useLayoutEffect(() => {
    edit.value = direct ? { key: direct.key, box: direct.box, limits: direct.limits, rotationPoints: direct.rotationPoints } : null;
    manipulation.value = null;
  }, [directKey, edit, manipulation]);
  const external = useRef('');
  const externalKey = JSON.stringify([input.key, resolved.frame.viewport]);
  useLayoutEffect(() => {
    revealState.current = nextReveal;
    frame.current = resolved.frame;
    if (external.current !== externalKey) {
      external.current = externalKey;
      epoch.value = currentEpoch.current.value;
      viewport.value = resolved.frame.viewport;
    }
    if (resolved.changed) latest.current.onChange(resolved.camera);
  });
  const commit = (value: SceneViewport, sampleEpoch: number) => {
    if (sampleEpoch !== currentEpoch.current.value) return;
    const next = latest.current;
    next.onChange(nativeCampusCameraFromViewport(value, next.size, next.bounds));
  };
  useLayoutEffect(() => {
    if (Platform.OS !== 'web' || !input.wheelZoom) return;
    // Only this canvas owns its wheel events. Adjacent scrollable overlays are siblings.
    const node = surface.current as unknown as HTMLElement | null;
    if (!node?.addEventListener) return;
    let animationFrame: number | null = null;
    let pending: SceneViewport | null = null;
    const sampleEpoch = currentEpoch.current.value;
    const wheel = (event: WheelEvent) => {
      if (event.defaultPrevented || event.metaKey || event.altKey || event.shiftKey || manipulation.value) return;
      // Access the mode first so browsers that expose legacy line deltas return the right units.
      const mode = event.deltaMode;
      if (!event.ctrlKey && Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
      const multiplier = campusWheelZoomMultiplier(mode, event.deltaY, limits.availableHeight, event.ctrlKey);
      if (multiplier === 1) return;
      event.preventDefault();
      const box = node.getBoundingClientRect();
      pending = zoomCampusSkiaViewport(pending ?? viewport.value, event.clientX - box.left, event.clientY - box.top, multiplier, limits);
      if (animationFrame !== null) return;
      animationFrame = requestAnimationFrame(() => {
        const value = pending;
        pending = null;
        animationFrame = null;
        if (!value || currentEpoch.current.value !== sampleEpoch) return;
        const previous = viewport.value;
        if (value.x === previous.x && value.y === previous.y && value.scale === previous.scale) return;
        viewport.value = value;
        commit(value, sampleEpoch);
      });
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      node.removeEventListener('wheel', wheel);
      if (animationFrame !== null) cancelAnimationFrame(animationFrame);
    };
  }, [input.wheelZoom, input.key, limits, viewport, manipulation]);
  const tap = (x: number, y: number, value: SceneViewport, sampleEpoch: number) => {
    if (sampleEpoch === currentEpoch.current.value) latest.current.onTap(x, y, value);
  };
  const finishEdit = (key: string, handle: CampusTransformHandle, delta: CampusScenePoint, sampleEpoch: number) => {
    const target = latest.current.direct;
    if (sampleEpoch === currentEpoch.current.value && target?.key === key) target.onCommit(handle, delta);
  };
  const finishRotation = (key: string, degrees: number, sampleEpoch: number) => {
    const target = latest.current.direct;
    if (sampleEpoch === currentEpoch.current.value && target?.key === key) target.onRotate?.(degrees);
  };
  const gesture = useMemo(() => {
    const press = Gesture.Tap().maxDistance(6).cancelsTouchesInView(!input.fixedFit)
      .onBegin(() => { tapEpoch.value = epoch.value; })
      .onEnd((event, success) => {
        if (!success || tapEpoch.value !== epoch.value) return;
        const target = edit.value;
        const camera = viewport.value;
        if (target?.rotationPoints && hitRotationGrip(target.box, camera, limits.top, limits.top + limits.availableHeight, event.x, event.y)) return;
        scheduleOnRN(tap, event.x, event.y, camera, tapEpoch.value);
      });
    // A tap recognizer fails on scroll movement; no map pan/pinch recognizer
    // competes with the containing scroll view in the fixed preview.
    if (input.fixedFit) return press;
    const pan = Gesture.Pan().minDistance(4).averageTouches(true)
      .onBegin(event => {
        panEpoch.value = epoch.value;
        editCancelled.value = false;
        const target = edit.value;
        const camera = viewport.value;
        if (target?.rotationPoints && hitRotationGrip(target.box, camera, limits.top, limits.top + limits.availableHeight, event.x, event.y)) {
          const x = (event.x - camera.x) / camera.scale;
          const y = (event.y - camera.y) / camera.scale;
          const center = campusRotationCenter(target.box);
          manipulation.value = { key: target.key, kind: 'rotate', center, startRadians: Math.atan2(y - center.y, x - center.x), degrees: 0 };
          return;
        }
        const handle = target ? hitTransform(target.box, camera, event.x, event.y) : null;
        manipulation.value = target && handle ? { key: target.key, kind: 'transform', handle, scale: camera.scale, delta: { x: 0, y: 0 } } : null;
      })
      .onChange(event => {
        if (panEpoch.value !== epoch.value) return;
        const active = manipulation.value;
        if (active) {
          const target = edit.value;
          if (event.numberOfPointers > 1 || target?.key !== active.key) editCancelled.value = true;
          if (editCancelled.value || !target) return;
          if (active.kind === 'transform') {
            manipulation.value = { ...active, delta: { x: event.translationX / active.scale, y: event.translationY / active.scale } };
          } else if (target.rotationPoints) {
            const camera = viewport.value;
            const x = event.x - camera.x - active.center.x * camera.scale;
            const y = event.y - camera.y - active.center.y * camera.scale;
            if (Math.hypot(x, y) < 5) return;
            const degrees = (Math.atan2(y, x) - active.startRadians) * 180 / Math.PI;
            if (rotateCampusPoints(target.rotationPoints, active.center, target.limits, degrees)) manipulation.value = { ...active, degrees };
          }
          return;
        }
        const previous = viewport.value;
        viewport.value = constrainCampusSkiaViewport({ ...previous, x: previous.x + event.changeX, y: previous.y + event.changeY }, limits);
      })
      .onEnd((_event, success) => {
        if (!success || panEpoch.value !== epoch.value) return;
        const active = manipulation.value;
        if (!active) scheduleOnRN(commit, viewport.value, epoch.value);
        else if (!editCancelled.value && edit.value?.key === active.key) {
          if (active.kind === 'rotate') scheduleOnRN(finishRotation, active.key, active.degrees, panEpoch.value);
          else scheduleOnRN(finishEdit, active.key, active.handle, active.delta, panEpoch.value);
        }
      })
      .onFinalize(() => { manipulation.value = null; editCancelled.value = false; });
    const pinch = Gesture.Pinch()
      .onBegin(() => { pinchEpoch.value = epoch.value; })
      .onChange(event => {
        if (pinchEpoch.value !== epoch.value) return;
        if (manipulation.value) editCancelled.value = true;
        viewport.value = zoomCampusSkiaViewport(viewport.value, event.focalX, event.focalY, event.scaleChange, limits);
      })
      .onEnd(() => { if (pinchEpoch.value === epoch.value) scheduleOnRN(commit, viewport.value, epoch.value); });
    return Gesture.Race(Gesture.Simultaneous(pan, pinch), press);
  }, [limits, viewport, epoch, panEpoch, pinchEpoch, tapEpoch, edit, manipulation, editCancelled, input.fixedFit]);
  const editPreview = useDerivedValue(() => {
    const target = edit.value;
    if (!target) return null;
    const active = manipulation.value;
    return active?.kind === 'transform' && !editCancelled.value && active.key === target.key
      ? campusTransformBox(target.box, target.limits, active.handle, active.delta)
      : target.box;
  });
  const activeRotation = useDerivedValue(() => {
    const active = manipulation.value;
    return active?.kind === 'rotate' && !editCancelled.value ? active.degrees * Math.PI / 180 : null;
  });
  const isTransforming = useDerivedValue(() => !!manipulation.value && !editCancelled.value);
  const transform = useDerivedValue(() => [{ translateX: viewport.value.x }, { translateY: viewport.value.y }, { scale: viewport.value.scale }]);
  return { surface, viewport, transform, gesture, editPreview, activeRotation, isTransforming, settledViewport: resolved.frame.viewport };
}
