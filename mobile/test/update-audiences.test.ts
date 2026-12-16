import assert from 'node:assert/strict';
import test from 'node:test';
import type { NoticeAudience } from '../../packages/contracts/src/wire/features/notices/api';
import { hiddenUpdateAudiences, toggleUpdateAudience } from '../src/lib/update-audiences';

const classAudience = (id: string): NoticeAudience => ({ kind: 'class_guardians', class_section_id: id });

test('selected audiences outside the visible authorized page remain removable', () => {
  const selected: NoticeAudience[] = [{ kind: 'school_staff' }, classAudience('class-a'), classAudience('class-b')];
  const hidden = hiddenUpdateAudiences(selected, ['school_staff', 'class_guardians'], ['class-b']);
  assert.deepEqual(hidden, [classAudience('class-a')]);
  assert.deepEqual(toggleUpdateAudience(selected, hidden[0]!), [{ kind: 'school_staff' }, classAudience('class-b')]);
  assert.deepEqual(hiddenUpdateAudiences(selected, ['school_staff'], []), [classAudience('class-a'), classAudience('class-b')]);
});

test('the audience limit prevents additions without preventing removal', () => {
  const selected = Array.from({ length: 10 }, (_, i) => classAudience(`class-${i}`));
  assert.deepEqual(toggleUpdateAudience(selected, classAudience('class-extra')), selected);
  const removed = toggleUpdateAudience(selected, selected[0]!);
  assert.equal(removed.length, 9);
  assert.equal(toggleUpdateAudience(removed, classAudience('class-extra')).length, 10);
});
