import { randomUUID } from 'node:crypto';
import { ForbiddenException } from '@nestjs/common';
import { describe, expect, it, vi } from 'vitest';
import { CampusOperationsService } from '../src/campus-view/campus-operations.service.js';
import type { AuthUser } from '../src/common/request.js';

function fixture() {
  const school = randomUUID(), campus = randomUUID(), building = randomUUID(), floor = randomUUID(), room = randomUUID(), sibling = randomUUID();
  const user: AuthUser = { id: randomUUID(), username: 'owner', email: 'owner@example.test', first_name: 'Map', last_name: 'Owner', role: 'admin', is_active: true, active_school_id: school };
  const place = (id: string, name: string, parent_space_id: string | null, kind: string) => ({ id, name, code: name, parent_space_id, kind });
  const buildingPlace = place(building, 'Building', null, 'building');
  const publication = { id: randomUUID(), version: 2 };
  const present = Date.now(), sessionId = randomUUID();
  const personal = { mine: vi.fn(() => Promise.resolve({ destinations: [{ id: sessionId, kind: 'teaching_session', title: 'Science', detail: 'Group A',
    space_id: room, starts_at: new Date(present - 60_000).toISOString(), ends_at: new Date(present + 60_000).toISOString(), state: 'in_progress', target_path: '/areas/timetable',
    action_label: 'Open session', dimension: 'expected', source: { domain: 'timetable', record_id: randomUUID(), revision: 1, label: 'Published timetable' } }] })) };
  const scenes = { published: vi.fn(() => Promise.resolve({ scene: publication, can_edit: true, places: [buildingPlace] })),
    resourceStates: vi.fn(() => Promise.resolve({ publication, items: [] })) };
  const facilities = { mapSignals: vi.fn(() => Promise.resolve([])), mapIssueSummaries: vi.fn(() => Promise.resolve({ items: [], has_more: false })), work: vi.fn(() => Promise.resolve({ needs_me: [], waiting: [] })), detail: vi.fn(() => Promise.resolve({ })) };
  const events = { list: vi.fn(() => Promise.resolve({ items: [], next_cursor: null })) };
  const repository = { spaces: vi.fn(() => Promise.resolve([buildingPlace, place(floor, 'Floor', building, 'floor'), place(room, 'Exact room', floor, 'classroom'), place(sibling, 'Private sibling', floor, 'classroom')])) };
  const service = new CampusOperationsService(...[personal, scenes, facilities, events, repository] as unknown as ConstructorParameters<typeof CampusOperationsService>);
  return { service, user, school, campus, building, floor, room, sibling, publication, sessionId, personal, scenes, facilities, events, repository };
}

describe('Campus live operational marker source projection', () => {
  it('retains exact owner-authorized room ancestry without publishing sibling places and survives an isolated source failure', async () => {
    const f = fixture();
    f.events.list.mockRejectedValueOnce(new Error('Unavailable event owner'));
    const result = await f.service.view(f.user, f.school, { campus_id: f.campus });
    expect(result.publication).toEqual(f.publication);
    expect(result.places.map(place => place.id)).toEqual([f.building, f.floor, f.room]);
    expect(result.places.some(place => place.id === f.sibling)).toBe(false);
    expect(result.activities).toMatchObject([{ id: f.sessionId, space_id: f.room, layer: 'classes', state: 'in_progress' }]);
    expect(result.layer_status).toMatchObject({ classes: { state: 'current' }, events: { state: 'unavailable' }, assets: { state: 'current' }, maintenance: { state: 'current' } });
    expect(f.personal.mine).toHaveBeenCalledWith(f.user, f.school, { campus_id: f.campus }, false);
  });
  it('never returns partial operational data after a denied campus read', async () => {
    const f = fixture();
    f.scenes.published.mockRejectedValueOnce(new ForbiddenException());
    await expect(f.service.view(f.user, f.school, { campus_id: f.campus })).rejects.toBeInstanceOf(ForbiddenException);
    expect(f.facilities.work).not.toHaveBeenCalled();
    expect(f.events.list).not.toHaveBeenCalled();
    expect(f.repository.spaces).not.toHaveBeenCalled();
  });
  it('withdraws a mismatched asset publication without hiding the independent class layer', async () => {
    const f = fixture();
    f.scenes.resourceStates.mockResolvedValueOnce({ publication: { ...f.publication, version: 3 }, items: [] });
    const result = await f.service.view(f.user, f.school, { campus_id: f.campus });
    expect(result.assets).toEqual([]);
    expect(result.layer_status.assets.state).toBe('unavailable');
    expect(result.activities).toMatchObject([{ id: f.sessionId }]);
    expect(f.facilities.mapSignals).not.toHaveBeenCalled();
  });
});
