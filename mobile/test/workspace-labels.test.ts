import assert from 'node:assert/strict';
import test from 'node:test';
import { countLabel, personInitials, placeCodeLabel, resourceQuantityLabel, resourceTagLabel, workspaceClockLabel, workspaceDateLabel, workspaceEvidenceTimestampLabel, workspaceNumberLabel, workspaceStatusLabel, workspaceTimeZoneLabel } from '../src/lib/workspace-labels';

test('workspace labels retain assigned tags and give generated identifiers a readable presentation', () => {
  const uuid = '00000000-0000-4000-8000-000000000000';
  assert.equal(resourceTagLabel(`ITEM-${uuid}`), '00000000');
  assert.equal(resourceTagLabel(`ITEM-${uuid}-002`), '00000000 · Copy 2');
  assert.equal(resourceTagLabel('ITEM-ART-12'), 'ITEM-ART-12');
  assert.equal(placeCodeLabel('PLACE_' + 'a'.repeat(32)), 'AAAAAAAA');
  assert.equal(placeCodeLabel('PLACE_LIBRARY'), 'PLACE_LIBRARY');
  assert.equal(countLabel(1, 'person', 'people'), '1 person');
  assert.equal(countLabel(2, 'person', 'people'), '2 people');
  assert.equal(countLabel(1, 'member'), '1 member');
  assert.equal(countLabel(0, 'learner'), '0 learners');
  assert.equal(countLabel(1, 'learner'), '1 learner');
  assert.equal(countLabel(2, 'learner'), '2 learners');
  assert.equal(countLabel(1, 'feature'), '1 feature');
  assert.equal(countLabel(1, 'suggestion'), '1 suggestion');
  assert.equal(countLabel(1, 'item'), '1 item');
  assert.equal(countLabel(1, 'term'), '1 term');
  assert.equal(workspaceDateLabel('2026-12-13'), '13 Dec 2026');
  assert.equal(workspaceDateLabel('2026-12-13', { timeZone: 'Pacific/Honolulu' }), '13 Dec 2026');
  assert.equal(workspaceDateLabel('2026-12-12T19:00:00Z', { timeZone: 'Asia/Kolkata' }), '13 Dec 2026');
  assert.equal(workspaceStatusLabel('awaiting_review'), 'Awaiting review');
  assert.equal(workspaceStatusLabel('student_qr'), 'Student QR');
  assert.equal(workspaceStatusLabel('ptm'), 'PTM');
  assert.equal(workspaceTimeZoneLabel('Asia/Calcutta'), 'Asia/Kolkata');
  assert.equal(workspaceTimeZoneLabel('America/New_York'), 'America/New_York');
});

test('person initials omit honorifics and retain the given and family initials', () => {
  for (const title of ['Dr.', 'Mr.', 'Ms.', 'Prof.']) assert.equal(personInitials(`${title} Meera Nair`), 'MN');
  assert.equal(personInitials('Prof. Dr. Meera'), 'M');
  assert.equal(personInitials(''), '');
});

test('workspace date and time labels preserve civil days and use the supplied zone for instants', () => {
  const instant = '2026-12-12T19:00:00Z';
  assert.equal(workspaceDateLabel(instant, { timeZone: 'Asia/Kolkata', time: true }), '13 Dec 2026 · 12:30\u00a0AM');
  assert.equal(workspaceDateLabel(instant, { timeZone: 'America/New_York', time: true }), '12 Dec 2026 · 2:00\u00a0PM');
  assert.equal(workspaceDateLabel('2026-12-13', { timeZone: 'Pacific/Honolulu', weekday: true, time: true }), 'Sunday, 13 Dec 2026');
  assert.equal(workspaceClockLabel('2026-12-12T19:00:00+05:30', 'Asia/Kolkata'), '7:00\u00a0PM');
  assert.equal(workspaceClockLabel('2026-12-12T19:00:00', 'Asia/Kolkata'), null);
  assert.equal(workspaceClockLabel(instant, 'invalid'), null);
});

test('single equipment quantities use singular item, unit and kit labels', () => {
  for (const unit of ['item', 'unit', 'kit']) {
    assert.equal(resourceQuantityLabel(1, unit + 's'), '1 ' + unit);
    assert.equal(resourceQuantityLabel(2, unit + 's'), '2 ' + unit + 's');
  }
  assert.equal(resourceQuantityLabel(1, 'access'), '1 access');
});

test('workspace evidence uses the owning clock while retaining the original fractional precision', () => {
  const instant = '2026-12-12T19:00:07.032Z';
  assert.equal(workspaceEvidenceTimestampLabel(instant, 'Asia/Kolkata'), '13 Dec 2026 · 12:30:07.032 AM GMT+5:30');
  assert.equal(workspaceEvidenceTimestampLabel(instant, 'Pacific/Honolulu'), '12 Dec 2026 · 9:00:07.032 AM GMT-10');
  assert.equal(workspaceEvidenceTimestampLabel(instant, 'invalid'), instant);
  assert.equal(workspaceEvidenceTimestampLabel('2026-12-13'), 'Time unavailable');
});

test('regional presentation formats numbers and evidence without shifting civil dates', () => {
  assert.equal(workspaceNumberLabel(1234567.5, 'en-IN'), '12,34,567.5');
  assert.equal(workspaceNumberLabel(1234567.5, 'en-US'), '1,234,567.5');
  assert.equal(workspaceDateLabel('2026-12-18', { locale: 'en-US', timeZone: 'Pacific/Honolulu' }), 'Dec 18, 2026');
  assert.equal(workspaceDateLabel('2026-12-18T01:00:00Z', { locale: 'en-US', timeZone: 'Pacific/Honolulu' }), 'Dec 17, 2026');
  assert.match(workspaceEvidenceTimestampLabel('2026-12-18T01:00:07.032Z', 'Europe/London', 'en-GB'), /^18 Dec 2026 · 1:00:07\.032 GMT(?:\+0)?$/);
});
