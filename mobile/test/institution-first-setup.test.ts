import assert from 'node:assert/strict';
import test from 'node:test';
import { authDestination, type AuthEntryState } from '../../packages/contracts/src/auth-entry';
import { institutionCountryName } from '../../packages/contracts/src/institution-geography';
import type { InstitutionFirstSetup, ProgressiveWorkspace, SaveInstitutionFirstSetup } from '../../packages/contracts/src/onboarding';
import {
  confirmsInstitutionProfile, displayLanguage, institutionFormatOptions, displayRegion, firstSetupIsAcademic, institutionProfileInput, institutionProfileStart,
  institutionStartDestination, previewWorkspaceDate, profileDraft, suggestedInstitutionStarter, terminologyPreview,
} from '../src/lib/institution-first-setup';
import { academicDisplayContext, academicSetupTerms } from '../src/lib/academic-setup-entry';
import { startingGoalsRequest } from '../src/lib/onboarding-policy';

const schoolId = '10000000-0000-4000-8000-000000000001';
const requestId = '20000000-0000-4000-8000-000000000001';
const actorId = '30000000-0000-4000-8000-000000000001';
const setup: InstitutionFirstSetup = {
  revision: 2, status: 'draft', offer_onboarding: true, draft_display_name: 'Northfield',
  country_code: 'US', subdivision_code: 'US-CA', locale: 'en-US', delivery: 'hybrid',
  campus_id: null, confirmed_timezone: 'America/Los_Angeles', clock_confirmed: false,
  education_modes: ['school', 'higher_education'], education_levels: ['upper_secondary', 'undergraduate'],
  terminology: { academic_period: 'Block' },
};
const workspace: NonNullable<ProgressiveWorkspace['workspace']> = {
  id: schoolId, display_name: 'Your campus', profile_named: false, timezone: 'UTC',
  verification_status: 'unverified', onboarding_model: 'progressive_private',
};
const data: ProgressiveWorkspace = {
  status: 'ready', goals: { selected: ['attendance', 'gate'], primary: 'gate' }, workspace, first_setup: setup,
  resume: { step: 'first_use', goal: 'gate', path: '/more/setup/capabilities?task=gate' },
  catalogue: [{ key: 'gate', selection_kind: 'goal', label: 'Entry & exit', description: '', destination: '/areas/in-out', selected: true }],
  applications: [],
};

test('first-setup draft restores the proposed name, explicit clock, language and several education models', () => {
  const draft = profileDraft(workspace, setup);
  assert.equal(draft.display_name, 'Northfield');
  assert.equal(draft.confirmed_timezone, 'America/Los_Angeles');
  assert.deepEqual(draft.education_modes, ['school', 'higher_education']);
  assert.equal(draft.terminology.academic_period, 'Block');
  assert.equal(profileDraft(workspace, { ...setup, status: 'complete', clock_confirmed: false }).confirmed_timezone, null);
});

test('first setup submits only explicit preferences and excludes technical display placeholders', () => {
  const draft = profileDraft(workspace, { ...setup, draft_display_name: null, confirmed_timezone: null, locale: null });
  const profile = institutionProfileInput({ ...draft, display_name: ' ', subdivision_code: ' us-ca ', terminology: { subject: ' Module ', programme: ' ' } });
  assert.equal('display_name' in profile, false);
  assert.equal(profile.confirmed_timezone, null);
  assert.equal(profile.locale, null);
  assert.equal(profile.subdivision_code, 'US-CA');
  assert.deepEqual(profile.terminology, { subject: 'Module' });
  assert.equal(institutionProfileInput({ ...draft, country_code: 'GB', subdivision_code: null }, true).locale, 'en-GB');
  assert.equal(institutionProfileInput({ ...draft, country_code: 'GB', subdivision_code: null, locale: 'cy-GB' }, true).locale, 'cy-GB');
  assert.equal('timezone' in startingGoalsRequest(['gate'], 'gate', { ...data, workspace: null }).body, false);
});

test('country labels remain familiar when region display names fall back to the built-in reference', () => {
  assert.equal(institutionCountryName('GB', 'invalid_locale'), 'United Kingdom');
  assert.equal(institutionCountryName('AU', 'invalid_locale'), 'Australia');
  assert.equal(institutionCountryName('ZZ', 'invalid_locale'), 'ZZ');
});

test('format choices retain readable language and region names without Intl display names', context => {
  context.mock.method(Intl, 'DisplayNames', function unavailable(): never { throw new Error('Display names unavailable'); });
  assert.equal(displayLanguage('en-GB'), 'English (United Kingdom)');
  assert.equal(displayLanguage('hi-IN'), 'Hindi (India)');
  assert.equal(displayLanguage('zh-Hant-TW'), 'Traditional Chinese (Taiwan)');
  assert.equal(displayRegion('GB'), 'United Kingdom');
});

test('institution format choices can differ from the institution country', () => {
  const options = institutionFormatOptions('AU', null);
  assert.ok(options.some(option => option.value === 'en-US' && option.label === 'English (United States)'));
  assert.ok(options.some(option => option.value === 'en-GB' && option.label === 'English (United Kingdom)'));
  assert.ok(institutionFormatOptions('AU', 'en-AU').some(option => option.value === 'en-AU'));
});

test('an unknown saved country remains editable and adds no assumed regional format', () => {
  const draft = profileDraft(workspace, { ...setup, country_code: 'ZZ', subdivision_code: 'ZZ-AA', locale: null });
  assert.deepEqual(institutionProfileInput(draft, true), {
    ...institutionProfileInput(draft), country_code: 'ZZ', subdivision_code: 'ZZ-AA', locale: null,
  });
  assert.equal(institutionProfileInput({ ...draft, locale: 'en-GB' }, true).locale, 'en-GB');
});

test('profile acknowledgement binds the exact request, revision, institution and accepted values', () => {
  const request: SaveInstitutionFirstSetup = {
    request_id: requestId, workspace_id: schoolId, expected_revision: 1, action: 'save_draft',
    profile: institutionProfileInput(profileDraft(workspace, setup)),
  };
  const receipt = { ...data, first_setup_receipt: { request_id: requestId, revision: 2, replayed: false } };
  assert.equal(confirmsInstitutionProfile(receipt, request), true);
  assert.equal(confirmsInstitutionProfile(data, request), false);
  assert.equal(confirmsInstitutionProfile({ ...receipt, workspace: { ...workspace, id: actorId } }, request), false);
  assert.equal(confirmsInstitutionProfile({ ...receipt, first_setup: { ...setup, revision: 3 } }, request), false);
  assert.equal(confirmsInstitutionProfile({ ...receipt, first_setup: { ...setup, locale: 'en-GB' } }, request), false);
  assert.equal('calendar_week_start' in request.profile, false);
  const explicit = { ...request, profile: { ...request.profile, calendar_week_start: 0 as const } };
  assert.equal(confirmsInstitutionProfile(receipt, explicit), false);
  assert.equal(confirmsInstitutionProfile({ ...receipt, first_setup: { ...setup, calendar_week_start: 0 } }, explicit), true);
  const reset = { ...request, profile: institutionProfileInput(profileDraft(workspace, { ...setup, calendar_week_start: null })) };
  assert.equal(reset.profile.calendar_week_start, null);
  assert.equal(confirmsInstitutionProfile({ ...receipt, first_setup: { ...setup, calendar_week_start: 0 } }, reset), false);
  assert.equal(confirmsInstitutionProfile({ ...receipt, first_setup: { ...setup, calendar_week_start: null } }, reset), true);
});

test('mixed institutions preview neutral terms while academic paths retain their scoped vocabulary', () => {
  assert.equal(terminologyPreview(['school', 'higher_education'], 'en-US').subject, 'Subject');
  assert.equal(terminologyPreview(['school'], 'en-US').learning_group, 'Class');
  assert.equal(terminologyPreview(['tutoring'], 'en-IN').learning_group, 'Batch');
  assert.equal(terminologyPreview(['higher_education'], 'en-GB').subject, 'Module');
  assert.equal(terminologyPreview(['higher_education'], 'en-US').programme, 'Program');
  assert.equal(terminologyPreview(['vocational'], 'en-AU').subject, 'Unit');
  assert.notEqual(previewWorkspaceDate('en-US'), previewWorkspaceDate('en-GB'));
  assert.equal(institutionStartDestination(data), '/more/setup/capabilities?task=gate');
  assert.equal(firstSetupIsAcademic(data), true);
  assert.equal(firstSetupIsAcademic({ ...data, goals: { selected: ['gate'], primary: 'gate' } }), false);
});

test('a versioned starter is reviewed against the draft, while current screens use the accepted snapshot', () => {
  const draft = profileDraft(workspace, { ...setup, locale: null, country_code: 'GB', subdivision_code: null, education_modes: ['higher_education'] });
  const proposal = suggestedInstitutionStarter(draft, { version: 2, source: 'Test catalogue', neutral: terminologyPreview([], null),
    education_modes: { higher_education: { subject: 'Course' } }, higher_education_regions: { GB: { subject: 'Module' } } });
  assert.ok(proposal);
  assert.equal(proposal.id, 'higher_education-gb');
  assert.equal(proposal.terminology.subject, 'Module');
  assert.equal(institutionProfileInput(draft).locale, null);
  const request: SaveInstitutionFirstSetup = { request_id: requestId, workspace_id: schoolId, expected_revision: 1,
    action: 'complete', profile: institutionProfileInput(draft), starter_template: { id: proposal.id, version: proposal.version } };
  const saved = { ...draft, ...setup, ...request.profile, status: 'complete' as const, starter_template: proposal };
  const result = { ...data, workspace: { ...workspace, display_name: draft.display_name }, first_setup: saved,
    first_setup_receipt: { request_id: requestId, revision: 2, replayed: false } };
  assert.equal(confirmsInstitutionProfile(result, request), true);
  assert.equal(confirmsInstitutionProfile({ ...result, first_setup: { ...saved, starter_template: { ...proposal, version: 1 } } }, request), false);
  const current = academicDisplayContext({ schema_version: 1, school_id: schoolId, profile_revision: 3, locale: 'en-AU',
    locale_source: 'explicit', education_modes: ['higher_education'], terminology: { academic_period: 'Block' }, starter_template: proposal }, schoolId);
  assert.equal(academicSetupTerms(current)?.subject, 'Module');
  assert.equal(academicSetupTerms(current)?.academic_period, 'Block');
});

test('dated class campus wording inherits approved defaults and rejects a different campus response', () => {
  const campusId = '94a2c8e7-2162-4ea6-987c-95a2a799f8db';
  const response = {
    schema_version: 1, school_id: schoolId, profile_revision: 3, locale: 'en-GB',
    locale_source: 'explicit', education_modes: ['school'], terminology: { subject: 'Learning subject', home_room: 'Advisory room' },
    campus_format: { campus_id: campusId, revision: 2, locale: 'en-US', source: 'campus' },
    campus_terminology: { campus_id: campusId, revision: 2, overrides: { home_room: 'Tutorial studio' } },
  } as const;
  const current = academicDisplayContext({ ...response, education_modes: [...response.education_modes] }, schoolId, campusId);
  assert.equal(current?.operating_locale, 'en-US');
  assert.equal(academicSetupTerms(current)?.home_room, 'Tutorial studio');
  assert.equal(academicSetupTerms(current)?.subject, 'Learning subject');
  assert.equal(academicDisplayContext({ ...response, education_modes: [...response.education_modes] }, schoolId, requestId), undefined);
});

test('root auth resumes only the exact authorized first setup and preserves a vetted timetable draft', () => {
  const auth: AuthEntryState = {
    status: 'authenticated', user: { id: actorId, active_school_id: schoolId },
    memberships: [{ school_id: schoolId, role: 'admin', access_scope: 'campus' }],
    executionEnvironment: { mode: 'live', institutionId: schoolId },
    onboarding: { status: 'ready', first_setup_resume: { kind: 'institution_first_setup', path: institutionProfileStart, school_id: schoolId,
      actor_user_id: actorId, requires_recheck: true } },
  };
  assert.equal(authDestination(auth), institutionProfileStart);
  assert.equal(authDestination(auth, { resumeUnfinishedSetup: false }), '/today');
  assert.equal(authDestination({ ...auth, user: { id: schoolId, active_school_id: schoolId } }), '/today');
  assert.equal(authDestination({ ...auth, executionEnvironment: { mode: 'simulation', institutionId: schoolId } }), '/today');
  assert.equal(authDestination({ ...auth, memberships: [{ school_id: schoolId, role: 'admin', access_scope: 'assigned_work' }] }), '/today');
  const path = `/areas/timetable/planning?plan=${requestId}&plan_revision=3&date=2026-12-17&section=drafts`;
  assert.equal(authDestination({ ...auth, onboarding: { ...auth.onboarding, status: 'ready', resume: {
    step: 'first_use', goal: 'timetable', path, continuation: { kind: 'activity_plan', requires_recheck: true,
      actor_user_id: actorId, school_id: schoolId, source_id: requestId, source_revision: 3 },
  } } }), path);
});
