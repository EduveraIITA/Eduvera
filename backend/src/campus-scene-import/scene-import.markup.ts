import { BadRequestException } from '@nestjs/common';
import { sceneDocumentSchema, type SceneElement, type ScenePoint } from '../campus-scenes/campus-scenes.contracts.js';

const div = /\s*<div data-kind="(building|surface)" data-name="([^"<>&]{1,160})" style="([^"<>&]+)"><\/div>/gy;
const pattern = /^left:\s*(\d+(?:\.\d+)?)px;\s*top:\s*(\d+(?:\.\d+)?)px;\s*width:\s*(\d+(?:\.\d+)?)px;\s*height:\s*(\d+(?:\.\d+)?)px;\s*(?:clip-path:\s*polygon\(([^)]+)\);?\s*)?$/u;
const vertex = /^\s*(\d+(?:\.\d+)?)%\s+(\d+(?:\.\d+)?)%\s*$/u;

/** An exact interchange grammar, never passed to a browser or CSS engine. */
export function editableMarkupDraft(text: string, label: string) {
  const fail = () => new BadRequestException('Use only supported campus shape markup and bounded pixel or percentage coordinates.');
  const elements: SceneElement[] = [];
  let cursor = 0;
  while (text.slice(cursor).trim()) {
    if (elements.length >= 200) throw fail();
    div.lastIndex = cursor;
    const token = div.exec(text);
    if (!token) throw fail();
    cursor = div.lastIndex;
    const [, kind, name, style] = token;
    const dimensions = pattern.exec(style!);
    if (!dimensions) throw fail();
    const [, left, top, width, height, clip] = dimensions;
    const [x, y, w, h] = [Number(left), Number(top), Number(width), Number(height)] as [number,number,number,number];
    if (w <= 0 || h <= 0 || x + w > 5000 || y + h > 5000) throw fail();
    const polygon = clip?.split(',').map(raw => {
      const point = vertex.exec(raw);
      if (!point) throw fail();
      const a = Number(point[1]), b = Number(point[2]);
      if (a > 100 || b > 100) throw fail();
      return { x: x + w * a / 100, y: y + h * b / 100 };
    });
    const points: ScenePoint[] = polygon ?? [{x,y},{x:x+w,y},{x:x+w,y:y+h},{x,y:y+h}];
    if (points.length < 3 || points.length > 64) throw fail();
    elements.push({ id: `markup_${elements.length + 1}`, kind: kind as 'building' | 'surface', label: name!.trim(),
      geometry: {type:'polygon',points}, space_id:null, floor_id:null, review_state:'needs_review' });
  }
  if (!elements.length) throw fail();
  const points = elements.flatMap(element => element.geometry.points);
  const result = sceneDocumentSchema.safeParse({ schema_version:1, name:label,
    source:{kind:'manual',label:'Editable HTML shape import'},
    bounds:{unit:'relative',width:Math.ceil(Math.max(...points.map(point=>point.x))),height:Math.ceil(Math.max(...points.map(point=>point.y)))},elements });
  if (!result.success) throw fail();
  return result.data;
}
