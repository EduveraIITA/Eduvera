import { describe, expect, it } from 'vitest';
import { editableMarkupDraft } from '../src/campus-scene-import/scene-import.markup.js';

const rectangle = '<div data-kind="building" data-name="Learning block" style="left:20px;top:30px;width:60px;height:40px;"></div>';

describe('editable campus shape markup', () => {
  it('translates a concave CSS polygon to editable coordinates without a DOM', () => {
    const polygon = rectangle.replace('height:40px;', 'height:40px;clip-path: polygon(0% 0%, 100% 0%, 50% 50%, 100% 100%, 0% 100%);');
    expect(editableMarkupDraft(polygon, 'Campus').elements[0]).toMatchObject({
      label: 'Learning block', kind: 'building', review_state: 'needs_review',
      geometry: { type: 'polygon', points: [{ x: 20, y: 30 }, { x: 80, y: 30 }, { x: 50, y: 50 }, { x: 80, y: 70 }, { x: 20, y: 70 }] },
    });
  });

  it.each([
    rectangle + '<script></script>',
    rectangle.replace(' style=', ' onload="" style='),
    rectangle.replace('height:40px;', 'height:40px;background:url(https://example.org/image.png);'),
    rectangle.replace('height:40px;', 'height:40px;clip-path: polygon(0% 0%, 100% 100%, 100% 0%, 0% 100%);'),
    rectangle.repeat(201),
  ])('rejects unsupported or invalid markup before import', markup => {
    expect(() => editableMarkupDraft(markup, 'Campus')).toThrow();
  });
});
