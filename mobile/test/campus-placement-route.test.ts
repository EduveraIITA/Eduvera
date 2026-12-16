import assert from 'node:assert/strict';
import test from 'node:test';
import { campusPlacementCreateHref, campusPlacementReturn } from '../src/lib/campus-placement-route';
import { guessPeopleImportMapping, mapPeopleImportRows, parsePeopleDelimited, peopleImportTemplate } from '../../packages/contracts/src/peopleBulkImport';

const campusId = '02d2ad1b-144b-43f7-b9af-0d439585dd05';

test('campus setup opens the owning create forms with a scoped return to each placement view', () => {
  for (const section of ['classes', 'people'] as const) {
    const href = campusPlacementCreateHref(section, campusId, section === 'people');
    assert.match(href, section === 'classes' ? /academics\?academic_catalog=classes&academic_edit=new/ : /responsibilities\?section=onboarding/);
    assert.deepEqual(campusPlacementReturn(href, section), {
      campusId,
      href: `/more/setup/institution/campus?campus_id=${campusId}&section=${section}` + (section === 'people' ? '&placement=unassigned' : ''),
      title: section === 'classes' ? 'Class locations' : 'Staff placements',
    });
    assert.equal(campusPlacementReturn(href + '&campus_id=another', section), null);
    assert.equal(campusPlacementReturn(href.replace('from_placements=1', 'from_placements=0'), section), null);
    assert.equal(campusPlacementReturn(href, section === 'classes' ? 'people' : 'classes'), null);
  }
});

test('a campus calendar travels only to the class form and leaves the placement return intact', () => {
  const calendarId='02d2ad1b-144b-43f7-b9af-0d439585dd06';
  const href=campusPlacementCreateHref('classes',campusId,false,calendarId);
  assert.equal(new URLSearchParams(href.split('?')[1]).get('calendar_id'),calendarId);
  assert.equal(campusPlacementReturn(href,'classes')?.href,
    `/more/setup/institution/campus?campus_id=${campusId}&section=classes`);
  assert.doesNotMatch(campusPlacementCreateHref('people',campusId,false,calendarId),/calendar_id/);
});

test('the people CSV template is blank and maps every supported optional column', () => {
  const sheet = { name: 'People', rows: parsePeopleDelimited(peopleImportTemplate.text, ',') };
  const mapping = guessPeopleImportMapping(sheet);
  assert.deepEqual(mapping, { nameColumn: 0, connectionColumn: 1, emailColumn: 2, phoneColumn: 3, hasHeader: true });
  assert.deepEqual(mapPeopleImportRows(sheet, mapping), []);
  const completed = { name: 'People', rows: parsePeopleDelimited(peopleImportTemplate.text + 'Asha Rao,Employee,asha@example.test,+91 98765 43210', ',') };
  const [person] = mapPeopleImportRows(completed, mapping);
  assert.equal(person?.name, 'Asha Rao');
  assert.equal(person?.affiliation, 'worker');
  assert.equal(person?.contact_email, 'asha@example.test');
  assert.equal(person?.contact_phone, '+91 98765 43210');
  assert.deepEqual(person?.errors, []);
});
