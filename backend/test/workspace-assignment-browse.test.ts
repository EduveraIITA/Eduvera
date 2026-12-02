import 'reflect-metadata';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import type { WorkspaceArea } from '../src/workspace/workspace.contracts.js';
import { projectWorkspaceUiCatalog, workspaceUiFeatureMatchesAgentContext, workspaceUiFeatureOpenMatchesHref,
  workspaceUiObservationReadInput } from '../src/workspace/workspace-ui-discovery.js';
import { projectWorkspaceAssignmentBasis, workspaceAssignmentReadSchema } from '../src/workspace/workspace-ui-features/assignments.js';

const context = { class: randomUUID(), offering: randomUUID(), self: randomUUID(), dependent: randomUUID(), person: randomUUID() };
const selector = { class: 'class_section_id', offering: 'offering_id', self: 'student_id', dependent: 'student_id', person: 'person_id' };
const capability = { class: 'learning.assignments.manage', offering: 'learning.assignments.review', self: 'messages.view',
  dependent: 'messages.view', person: 'learning.assignments.view' };
const school = randomUUID(), assignment = randomUUID(), unrelated = randomUUID();
const path = '/areas/messages/assignments';
const variants = Object.keys(context) as (keyof typeof context)[];
const surfaces = variants.map(variant => ({ key: 'assignments:' + variant + ':' + context[variant],
  label: 'Assignments for ' + variant, href: path + '?' + new URLSearchParams({ scope: variant, [selector[variant]]: context[variant] }).toString(),
  capabilities: [capability[variant]], scopes: [{ kind: variant, id: context[variant] }] }));
const area: WorkspaceArea = { key: 'messages', label: 'Learning', href: '/areas/messages', description: 'Assignment fixture',
  icon: 'learning', attention_count: 0, capabilities: [], scopes: [],
  surfaces: [...surfaces, { ...surfaces[0]!, key: 'assignments:class:' + unrelated, href: path + '?scope=class&class_section_id=' + unrelated,
    capabilities: ['learning.work.publish'], scopes: [{ kind: 'class', id: unrelated }] }] };
const manifest = { revision: 'fixture', context: { access_scope: 'campus' }, areas: [area], more: { groups: [] } };
const catalog = () => projectWorkspaceUiCatalog(manifest, false, true, true, true, true);
const item = { id: assignment, school_id: school, context_kind: 'class_term', class_section_id: context.class, offering_id: null,
  state: 'published', revision: 4, title: '  Fixture\u0000 assignment  ', due_at: '2026-12-04T09:00:00.000Z',
  instructions: 'Private instructions should never appear in the basis' };

it('projects exactly the opted-in, authorized Assignment owner variants', () => {
  const legacy = projectWorkspaceUiCatalog(manifest, false, true, true, true);
  expect(legacy.features.filter(feature => feature.definition?.id === 'assignments-browse')).toEqual([]);
  expect(catalog().features.filter(feature => feature.definition?.id === 'assignments-browse').map(feature => feature.definition?.variant)).toEqual(variants);
  expect(projectWorkspaceUiCatalog(manifest, true, true, true, true, true).features.every(feature => feature.navigation !== 'managed')).toBe(true);
  const learner = catalog().features.find(feature => feature.definition?.variant === 'dependent')!;
  expect(workspaceUiFeatureMatchesAgentContext(learner, context.dependent)).toBe(true);
  expect(workspaceUiFeatureMatchesAgentContext(learner, context.self)).toBe(false);
  expect(learner.owner_route).toMatchObject({ selectors: [{ key: 'page', format: 'page' }, { key: 'assignment', format: 'uuid' }] });
});

it('derives exact authorized Assignment selectors and refuses editor or cross-owner routes', () => {
  for (const variant of variants) {
    const feature = catalog().features.find(candidate => candidate.definition?.variant === variant)!;
    const detail = { feature: feature.feature_id, title: 'Assignment', revision: randomUUID(), controls: [], href: feature.href + '&assignment=' + assignment };
    expect(workspaceUiFeatureOpenMatchesHref(feature, feature.href)).toBe(true);
    expect(workspaceUiFeatureOpenMatchesHref(feature, detail.href)).toBe(false);
    expect(workspaceUiObservationReadInput(feature, detail)).toEqual({ context: variant, context_id: context[variant], id: assignment, page: 1 });
    for (const href of [detail.href.replace(context[variant], unrelated), detail.href + '&learner=' + unrelated,
      detail.href + '&create=assignment', detail.href + '&edit=assignment', detail.href + '&page=010', detail.href + '&page=10001']) {
      expect(workspaceUiObservationReadInput(feature, { ...detail, href })).toBeUndefined();
    }
    expect(workspaceUiObservationReadInput(feature, { ...detail, href: detail.href + '&page=2' })).toEqual(
      ['class', 'offering'].includes(variant) ? { context: variant, context_id: context[variant], id: assignment, page: 2 } : undefined);
  }
  expect(workspaceAssignmentReadSchema.safeParse({ context: 'class', context_id: context.class, page: 0 }).success).toBe(false);
});

it('projects published headers only and rejects wrong campus, learner, or assignment data', () => {
  const list = { context: 'class', class_section: { id: context.class, label: 'Private class' }, can_create: true, page: 1, has_more: false,
    items: [{ ...item, id: randomUUID(), state: 'draft', title: 'Private author draft' }, item], reviewers: [{ name: 'Private reviewer' }] };
  const classInput = { context: 'class', context_id: context.class, page: 1 };
  expect(projectWorkspaceAssignmentBasis(list, classInput, school, null)).toEqual({ page: 1, has_more: false, published_count: 1,
    items: [{ id: assignment, title: 'Fixture  assignment', due_at: item.due_at }] });
  expect(() => projectWorkspaceAssignmentBasis(list, classInput, unrelated, null)).toThrow(/rechecked/);
  expect(() => projectWorkspaceAssignmentBasis(list, classInput, school, context.self)).toThrow(/rechecked/);
  expect(() => projectWorkspaceAssignmentBasis({ ...list, items: [item, item] }, classInput, school, null)).toThrow(/rechecked/);
  const detail = { context: 'learner', student: { id: context.dependent, name: 'Private child' },
    learner: { id: context.dependent, person_id: randomUUID(), name: 'Private learner' }, item,
    can_write: false, can_review: false, draft: null, files: [], attempts: [{ body: 'Private submitted essay' }] };
  const childInput = { context: 'dependent', context_id: context.dependent, id: assignment, page: 1 };
  expect(projectWorkspaceAssignmentBasis(detail, childInput, school, context.dependent)).toEqual({
    id: assignment, title: 'Fixture  assignment', due_at: item.due_at, revision: 4, state: 'published',
  });
  expect(() => projectWorkspaceAssignmentBasis(detail, childInput, school, context.self)).toThrow(/rechecked/);
  expect(() => projectWorkspaceAssignmentBasis({ ...detail, draft: { body: 'Private child draft' } }, childInput, school, context.dependent)).toThrow(/rechecked/);

  const personInput = { context: 'person', context_id: context.person, id: assignment, page: 1 };
  const person = { ...detail, student: null, learner: { id: context.person, person_id: context.person, name: 'Private learner' },
    item: { ...item, context_kind: 'learning_offering', offering_id: context.offering, class_section_id: null },
    draft: { body: 'Private course draft' }, can_write: true };
  expect(projectWorkspaceAssignmentBasis(person, personInput, school, context.self)).toEqual({
    id: assignment, title: 'Fixture  assignment', due_at: item.due_at, revision: 4, state: 'published',
  });
  expect(() => projectWorkspaceAssignmentBasis({ ...person, learner: { ...person.learner, person_id: unrelated } }, personInput, school, null)).toThrow(/rechecked/);
  expect(() => projectWorkspaceAssignmentBasis({ ...person, item: { ...person.item, state: 'draft' } }, personInput, school, null)).toThrow(/rechecked/);
});
