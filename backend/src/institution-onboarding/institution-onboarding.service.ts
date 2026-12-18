import { assertCountryChange } from "../common/institution-country.js";
import { sameTimezone } from "../common/time-zone.js";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, Optional } from "@nestjs/common";
import { createHash } from "node:crypto";
import type { FastifyRequest } from "fastify";
import { sql, type Kysely, type Transaction } from "kysely";
import { z } from "zod";
import { AuditService } from "../common/audit.service.js";
import type { AuthUser, RequestWithContext } from "../common/request.js";
import { CAMPUS_MODEL_CORE_PORT, type CampusModelCorePort } from "../campus-model-core/campus-model-core.port.js";
import { DatabaseService } from "../database/database.service.js";
import type { Database } from "../database/types.js";
import type { FirstSetupCampus, InstitutionFirstSetup } from "../../../packages/contracts/src/institution-first-setup.js";
import { ProgressiveWorkspaceProvisioner } from "./progressive-workspace.provisioner.js";
import { canonicalProgressiveGoalDestination } from "./progressive-goal-destination.js";
import { HUMAN_AGENT_IDENTITY_PORT, type HumanAgentIdentityPort } from "../campus-model-core/human-agent-identity.port.js";
import { executionEnvironmentStorage } from "../campus-model-core/execution-time.runtime.js";
import { parseActivityPlanContinuation, readTimetablePlanningReadiness, resolveActivityPlanContinuation, timetableSetupPath, vettedTimetableResume } from "../schedule-planning/activity-planning-readiness.js";
import { parseAssignmentContinuation, readAssignmentsReadiness, resolveAssignmentContinuation, vettedAssignmentsResume } from "../learning/learning-assignment-readiness.js";
import { feesHubPath, feesSetupPath, parseFeesContinuation, readFeesReadiness, resolveFeesContinuation, vettedFeesResume } from "../operations/fees-first-readiness.js";
import { resourceLoansPath, resourceLoansSetupPath, parseResourceLoanContinuation, readResourceLoansReadiness, resolveResourceLoanContinuation, vettedResourceLoansResume } from "../resource-loans/resource-loan-readiness.js";
import { facilitiesPath, facilitiesSetupPath, parseFacilitiesContinuation, readFacilitiesReadiness, resolveFacilitiesContinuation, vettedFacilitiesResume } from "./facilities-readiness.js";
import { accommodationPath, accommodationSetupPath, parseAccommodationContinuation, readAccommodationReadiness, resolveAccommodationContinuation, vettedAccommodationResume } from "./accommodation-readiness.js";
import { diningPath, diningSetupPath, parseDiningContinuation, readDiningReadiness, resolveDiningContinuation, vettedDiningResume } from "./dining-readiness.js";
import { goalKey, onboardingTimezone as timezone, provisionWorkspaceSchema, updateStartingGoalsSchema,
  wholeCampusGuidancePath, wholeCampusGuidanceResume, type CampusSetupGuidance, type GoalKey } from "./progressive-onboarding.contracts.js";
import { canOfferFirstSetup, firstSetupView, firstSetupWrite,
  type FirstSetupSource, type FirstSetupWrite, type RetainedFirstSetupValues } from "./first-setup-profile.js";
import { institutionStarterCatalogue, retainedStarterTemplate, suggestInstitutionStarter } from "./institution-starter-catalogue.js";

type Db = Kysely<Database> | Transaction<Database>;
const updateResume = z.object({
  step: z.enum(["purpose", "first_use", "operating"]), goal: goalKey.nullable().optional(),
  path: z.string().trim().regex(/^\/[A-Za-z0-9_?&=./:%-]*$/).max(180),
}).strict();
const updateProfile = z.object({ display_name: z.string().trim().min(2).max(180), timezone: timezone.optional() }).strict();
const code = z.string().trim().toLowerCase().regex(/^[a-z0-9][a-z0-9-]{1,31}$/);
const formalApplication = z.object({
  application_id: z.uuid().optional(), school_id: z.uuid().optional(), institution_name: z.string().trim().min(2).max(180),
  requested_code: code.optional(), institution_kind: z.enum(["school", "college", "coaching", "hybrid"]), timezone: timezone.optional(),
  state_code: z.string().trim().min(2).max(12).transform((value) => value.toUpperCase()), district: z.string().trim().min(2).max(120),
  website: z.union([z.literal(""), z.url().max(240)]).default(""), applicant_role_title: z.string().trim().min(2).max(120),
  regulator_type: z.enum(["udise", "aishe", "board_affiliation", "trust_registration", "other"]),
  regulator_reference: z.string().trim().min(3).max(180), declaration_accepted: z.literal(true),
}).strict();

interface WorkspaceRow extends FirstSetupSource {
  workspace_id: string | null; school_id: string; name: string; code: string; timezone: string; initial_country_code: string | null;
  onboarding_model: string; verification_status: string; created_at: Date | string; profile_named: boolean | null;
  status: "purpose_required" | "ready" | null; resume_step: "purpose" | "first_use" | "operating" | null;
  resume_goal_key: GoalKey | null; resume_path: string | null; resume_updated_at: Date | string | null;
  resume_owner_user_id: string | null;
  guidance: CampusSetupGuidance;
  first_setup_revision: number | null;
  first_setup_config: RetainedFirstSetupValues | null;
}

export const createCampusWorkspaceInput = z.object({
  request_id: z.uuid(),
  name: z.string().trim().min(2).max(180),
}).strict();

@Injectable()
export class InstitutionOnboardingService {
  constructor(private readonly db: DatabaseService, private readonly audit: AuditService,
    private readonly provisioner: ProgressiveWorkspaceProvisioner,
    @Inject(CAMPUS_MODEL_CORE_PORT) private readonly campusModel: CampusModelCorePort,
    @Optional() @Inject(HUMAN_AGENT_IDENTITY_PORT) private readonly identities?: HumanAgentIdentityPort) {}

  private async selectedWorkspace(user: AuthUser, db: Db = this.db): Promise<WorkspaceRow | null> {
    const result = await sql<WorkspaceRow>`SELECT progressive.id AS workspace_id,school.id AS school_id,
        school.name,school.code,school.timezone,school.initial_country_code,school.onboarding_model,school.verification_status,
        school.created_at,progressive.profile_named,progressive.status,progressive.resume_step,
        progressive.resume_goal_key,progressive.resume_path,progressive.updated_at AS resume_updated_at,progressive.owner_user_id AS resume_owner_user_id,
        progressive.guidance,progressive.provisioned_for_account_id,progressive.first_setup_status,
        progressive.first_setup_revision,progressive.first_setup_config
      FROM school_memberships membership JOIN schools school ON school.id=membership.school_id
      LEFT JOIN progressive_onboarding_workspaces progressive ON progressive.school_id=school.id
      WHERE membership.user_id=${user.id}::uuid AND membership.role='admin' AND membership.is_active AND membership.access_scope='campus'
        AND (${user.active_school_id ?? null}::uuid IS NULL OR school.id=${user.active_school_id ?? null}::uuid)
      ORDER BY (school.id=${user.active_school_id ?? null}::uuid) DESC,
        (progressive.provisioned_for_account_id=${user.id}::uuid) DESC,membership.created_at ASC LIMIT 1`.execute(db);
    return result.rows[0] ?? null;
  }

  private async requireAdminWorkspace(user: AuthUser, db: Db = this.db) {
    const workspace = await this.selectedWorkspace(user, db);
    if (!workspace) throw new NotFoundException("Create your private workspace before continuing.");
    if (user.active_school_id && workspace.school_id !== user.active_school_id) {
      throw new ForbiddenException("The selected workspace is not your active administrator workspace.");
    }
    return workspace;
  }

  private requireLivePreferences(request?: FastifyRequest) {
    const context = request as RequestWithContext | undefined;
    if (executionEnvironmentStorage.getStore()?.kind === "simulation"
      || context?.executionEnvironment?.kind === "simulation" || context?.executionEnvironmentView?.mode === "simulation") {
      throw new ForbiddenException("Account onboarding continues in Live, not in a rehearsal.");
    }
    if (context?.publicDemo || context?.internalAgentDelegation || context?.hostedCampusSimulator) {
      throw new ForbiddenException("Use your own signed-in account to change your campus starting points.");
    }
  }

  private offerLivePreferences(request?: FastifyRequest) {
    const context = request as RequestWithContext | undefined;
    return executionEnvironmentStorage.getStore()?.kind !== "simulation"
      && context?.executionEnvironment?.kind !== "simulation" && context?.executionEnvironmentView?.mode !== "simulation"
      && !context?.publicDemo && !context?.internalAgentDelegation && !context?.hostedCampusSimulator;
  }

  private async ensureProgressiveRecord(db: Db, user: AuthUser, workspace: WorkspaceRow) {
    if (workspace.workspace_id) return workspace.workspace_id;
    return (await sql<{ id: string }>`INSERT INTO progressive_onboarding_workspaces(
        school_id,owner_user_id,profile_named,status,resume_step,resume_path,first_setup_status
      ) VALUES(${workspace.school_id}::uuid,${user.id}::uuid,true,'ready','operating','/today','skipped')
      ON CONFLICT(school_id) DO UPDATE SET school_id=EXCLUDED.school_id RETURNING id`.execute(db)).rows[0]!.id;
  }

  private async catalogue(db: Db = this.db) {
    return (await sql<{ key: GoalKey; label: string; description: string; destination: string; setup_capability: string | null; sort_order: number }>`
      SELECT goal_key AS key,label,description,destination,setup_capability,sort_order
      FROM progressive_onboarding_goal_catalog WHERE is_active ORDER BY sort_order,goal_key`.execute(db)).rows
      .map((item) => ({ ...item, destination: canonicalProgressiveGoalDestination(item.key, item.destination) }));
  }

  private async firstSetupCampuses(db: Db, schoolId: string): Promise<FirstSetupCampus[]> {
    return db.selectFrom("institution_campuses")
      .select(["id", "name", "timezone", "campus_type", "is_primary"])
      .where("school_id", "=", schoolId).where("status", "=", "active")
      .orderBy("is_primary", "desc").orderBy("name").orderBy("id").execute();
  }

  private async snapshot(user: AuthUser, db: Db = this.db, selected?: WorkspaceRow | null, offerSetup = this.offerLivePreferences()) {
    const workspace = selected === undefined ? await this.selectedWorkspace(user, db) : selected;
    const definitions = await this.catalogue(db);
    const selections = workspace?.workspace_id ? (await sql<{ goal_key: GoalKey; priority: number; updated_at: Date | string }>`
      SELECT goal_key,priority,updated_at FROM progressive_onboarding_goal_selections
      WHERE workspace_id=${workspace.workspace_id}::uuid ORDER BY priority`.execute(db)).rows : [];
    const chosen = selections.map((item) => item.goal_key);
    const applications = (await sql`SELECT id,workspace_school_id,institution_name,requested_code,institution_kind,timezone,
        state_code,district,website,applicant_role_title,regulator_type,regulator_reference,status,
        review_note,revision,submitted_at,updated_at,provisioned_school_id
      FROM institution_onboarding_applications WHERE applicant_user_id=${user.id}::uuid
        OR workspace_school_id=${workspace?.school_id ?? null}::uuid ORDER BY created_at DESC`.execute(db)).rows;
    const status = !workspace ? "workspace_required"
      : workspace.status === "purpose_required" && !chosen.length ? "purpose_required" : "ready";
    const catalogue: Array<Record<string, unknown>> = definitions.map((item) => ({
      key: item.key, label: item.label, description: item.description, destination: item.destination,
      setup_capability: item.setup_capability, selection_kind: "goal", selected: chosen.includes(item.key),
      availability: chosen.includes(item.key) ? "start_here" : "add_anytime",
    }));
    catalogue.push(
      { key: "whole_campus", label: "My whole campus", description: "Start with a connected progressive plan across the campus.",
        destination: wholeCampusGuidancePath, setup_capability: null, selection_kind: "shortcut",
        selected: workspace?.guidance === "whole_campus", availability: "add_anytime" },
      { key: "explore", label: "Just explore", description: "Open the safe product demo without creating operational records.",
        destination: "/demo", setup_capability: null, selection_kind: "demo", selected: false, availability: "add_anytime" },
    );
    const resumePath = workspace?.resume_path ?? (chosen.length ? "/today" : "/onboarding/start");
    const timetableResume = workspace?.resume_goal_key === "timetable" && workspace.resume_step !== "purpose"
      ? await vettedTimetableResume(db, this.identities, user, { school_id: workspace.school_id, owner_user_id: workspace.resume_owner_user_id,
        resume_step: workspace.resume_step ?? "first_use", resume_path: resumePath }) : null;
    const assignmentsResume = workspace?.resume_goal_key === "assignments" && workspace.resume_step !== "purpose"
      ? await vettedAssignmentsResume(db, this.identities, user, { school_id: workspace.school_id, owner_user_id: workspace.resume_owner_user_id,
        resume_step: workspace.resume_step ?? "first_use", resume_path: resumePath }) : null;
    const feesResume = workspace?.resume_goal_key === "fees" && workspace.resume_step !== "purpose"
      ? await vettedFeesResume(db, this.identities, user, { school_id: workspace.school_id, owner_user_id: workspace.resume_owner_user_id,
        resume_step: workspace.resume_step ?? "first_use", resume_path: resumePath }) : null;
    const resourcesResume = workspace?.resume_goal_key === "resources" && workspace.resume_step !== "purpose"
      ? await vettedResourceLoansResume(db, this.identities, user, { school_id: workspace.school_id,
        owner_user_id: workspace.resume_owner_user_id, resume_path: resumePath }) : null;
    const facilitiesResume = workspace?.resume_goal_key === "facilities" && workspace.resume_step !== "purpose"
      ? await vettedFacilitiesResume(db, this.identities, user, { school_id: workspace.school_id,
        owner_user_id: workspace.resume_owner_user_id, resume_path: resumePath }) : null;
    const accommodationResume = workspace?.resume_goal_key === "accommodation" && workspace.resume_step !== "purpose"
      ? await vettedAccommodationResume(db, this.identities, user, { school_id: workspace.school_id,
        owner_user_id: workspace.resume_owner_user_id, resume_path: resumePath }) : null;
    const diningResume = workspace?.resume_goal_key === "dining" && workspace.resume_step !== "purpose"
      ? await vettedDiningResume(db, this.identities, user, { school_id: workspace.school_id,
        owner_user_id: workspace.resume_owner_user_id, resume_path: resumePath }) : null;
    const camps = workspace && offerSetup ? await this.firstSetupCampuses(db, workspace.school_id) : [];
    return {
      status,
      guidance: workspace?.guidance ?? null,
      guidance_resume: wholeCampusGuidanceResume(user, workspace ? { ...workspace, owner_user_id: workspace.resume_owner_user_id } : null,
        executionEnvironmentStorage.getStore()?.kind !== "simulation"),
      workspace: workspace ? { id: workspace.school_id, display_name: workspace.profile_named === false ? "Your campus" : workspace.name,
        profile_named: workspace.profile_named ?? true, timezone: workspace.timezone, onboarding_model: workspace.onboarding_model,
        verification_status: workspace.verification_status, created_at: workspace.created_at } : null,
      ...(workspace && offerSetup ? { first_setup: firstSetupView(user, workspace, camps, offerSetup), first_setup_campuses: camps,
        first_setup_starter_catalogue: institutionStarterCatalogue } : {}),
      goals: { selected: chosen, primary: selections[0]?.goal_key ?? null,
        updated_at: selections.reduce<Date | string | null>((latest, item) => !latest || new Date(item.updated_at) > new Date(latest) ? item.updated_at : latest, null) },
      resume: workspace ? Object.assign({ step: workspace.resume_step ?? (chosen.length ? "operating" : "purpose"), workspace_id: workspace.school_id,
        goal: workspace.resume_goal_key, path: workspace.resume_step === "first_use"
          ? canonicalProgressiveGoalDestination(workspace.resume_goal_key, resumePath) : resumePath,
        updated_at: workspace.resume_updated_at ?? workspace.created_at }, timetableResume ?? {}, assignmentsResume ?? {}, feesResume ?? {}, resourcesResume ?? {}, facilitiesResume ?? {}, accommodationResume ?? {}, diningResume ?? {})
        : { step: "purpose", workspace_id: null, goal: null, path: "/onboarding/start", updated_at: null },
      catalogue, applications,
    };
  }

  async workspace(user: AuthUser, request?: FastifyRequest) {
    return this.snapshot(user, this.db, undefined, this.offerLivePreferences(request));
  }

  private hasSourceContinuation(workspace: WorkspaceRow) {
    const path = workspace.resume_path;
    return Boolean(path && (parseActivityPlanContinuation(path) || parseAssignmentContinuation(path) || parseFeesContinuation(path)
      || parseResourceLoanContinuation(path) || parseFacilitiesContinuation(path) || parseAccommodationContinuation(path) || parseDiningContinuation(path)));
  }

  private async saveGuidance(db: Db, user: AuthUser, workspace: WorkspaceRow, guidance: CampusSetupGuidance) {
    const workspaceId = await this.ensureProgressiveRecord(db, user, workspace);
    const current = (await sql<{ guidance: CampusSetupGuidance }>`SELECT guidance FROM progressive_onboarding_workspaces
      WHERE id=${workspaceId}::uuid FOR UPDATE`.execute(db)).rows[0]!;
    if (current.guidance === guidance) return;
    const state = (await sql<{ revision: number }>`UPDATE progressive_onboarding_workspaces SET guidance=${guidance},
      status=CASE WHEN ${guidance}::text='whole_campus' THEN 'ready' ELSE status END,
      revision=revision+1,updated_at=now() WHERE id=${workspaceId}::uuid RETURNING revision`.execute(db)).rows[0]!;
    await sql`INSERT INTO progressive_onboarding_audits(workspace_id,actor_id,action,revision,metadata)
      VALUES(${workspaceId}::uuid,${user.id}::uuid,'guidance_selected',${state.revision},${JSON.stringify({ guidance })}::jsonb)`.execute(db);
  }

  private async replaceGoals(db: Db, user: AuthUser, workspace: WorkspaceRow, goals: GoalKey[], primary?: GoalKey, preserveSourceResume = false) {
    const workspaceId = await this.ensureProgressiveRecord(db, user, workspace);
    if (preserveSourceResume) {
      const current = (await sql<Pick<WorkspaceRow, "resume_step" | "resume_goal_key" | "resume_path">>`
        SELECT resume_step,resume_goal_key,resume_path FROM progressive_onboarding_workspaces
        WHERE id=${workspaceId}::uuid FOR UPDATE`.execute(db)).rows[0]!;
      Object.assign(workspace, current);
    }
    const ordered = primary ? [primary, ...goals.filter((goal) => goal !== primary)] : goals;
    const available = await this.catalogue(db);
    const allowed = new Set(available.map((item) => item.key));
    if (ordered.some((item) => !allowed.has(item))) throw new BadRequestException("One selected outcome is unavailable.");
    // Replacing the small ordered set avoids transient UNIQUE(workspace_id,priority)
    // collisions when an operator changes the primary outcome or reorders goals.
    // The audited workspace revision is the history; selections are current state.
    await sql`DELETE FROM progressive_onboarding_goal_selections
      WHERE workspace_id=${workspaceId}::uuid`.execute(db);
    for (const [index, key] of ordered.entries()) {
      await sql`INSERT INTO progressive_onboarding_goal_selections(workspace_id,goal_key,priority,selected_by)
        VALUES(${workspaceId}::uuid,${key},${index + 1},${user.id}::uuid)
        `.execute(db);
    }
    const nextPath = available.find((item) => item.key === ordered[0])?.destination ?? "/today";
    const preserve = preserveSourceResume && this.hasSourceContinuation(workspace);
    const state = (await sql<{ revision: number }>`UPDATE progressive_onboarding_workspaces SET
        status='ready',resume_step=CASE WHEN ${preserve} THEN resume_step ELSE 'first_use' END,
        resume_goal_key=CASE WHEN ${preserve} THEN resume_goal_key ELSE ${ordered[0]} END,
        resume_path=CASE WHEN ${preserve} THEN resume_path ELSE ${nextPath} END,
        revision=revision+1,updated_at=now() WHERE id=${workspaceId}::uuid RETURNING revision`.execute(db)).rows[0]!;
    await sql`INSERT INTO progressive_onboarding_audits(workspace_id,actor_id,action,revision,metadata)
      VALUES(${workspaceId}::uuid,${user.id}::uuid,'goals_selected',${state.revision},
        ${JSON.stringify({ goals: ordered, primary: ordered[0] })}::jsonb)`.execute(db);
  }

  async workspaceCapacity(user: AuthUser, request: FastifyRequest) {
    this.requireLivePreferences(request);
    return this.provisioner.capacityForAccount(this.db, user.id);
  }

  async createWorkspace(user: AuthUser, body: unknown, request: FastifyRequest) {
    this.requireLivePreferences(request);
    const input = createCampusWorkspaceInput.parse(body);
    const schoolId = await this.db.transaction().execute(async db => {
      // A request reserved for a retired app-control review cannot become a new
      // manual operation simply by omitting the review's transport fields.
      const reserved = await sql`SELECT 1 FROM agent_actions action
        JOIN agent_runs run ON run.id=action.run_id JOIN agent_threads thread ON thread.id=run.thread_id
        JOIN agent_run_execution_policies policy ON policy.run_id=run.id
        WHERE action.id=${input.request_id}::uuid AND action.capability='create_campus_workspace'
          AND thread.owner_id=${user.id}::uuid AND policy.snapshot->'policy'->>'mode'='interactive'`.execute(db);
      if (reserved.rows.length) throw new ForbiddenException("This campus request is no longer available. Start a new request.");
      const previous = await this.selectedWorkspace(user, db);
      return this.provisioner.createForAccount(db, user, previous?.timezone ?? "UTC", { requestId: input.request_id, name: input.name });
    });
    return { school_id: schoolId };
  }

  private async lockInstitutionClock(db: Transaction<Database>, schoolId: string) {
    const row = await db.selectFrom("schools").select("timezone").where("id", "=", schoolId).forUpdate().executeTakeFirstOrThrow();
    return row.timezone;
  }

  private async alignGeneratedMainCampusClock(db: Transaction<Database>, schoolId: string, previous: string, next: string) {
    // Generated Main campuses inherit the institution clock until explicitly edited.
    await sql`UPDATE institution_campuses campus SET timezone=${next}
      WHERE campus.school_id=${schoolId}::uuid AND campus.is_primary AND campus.status='active'
        AND campus.campus_type='main' AND campus.parent_campus_id IS NULL AND campus.code='MAIN'
        AND campus.timezone=${previous} AND NOT EXISTS (
          SELECT 1 FROM institution_setup_audits audit
          WHERE audit.school_id=campus.school_id AND audit.target_id=campus.id
            AND audit.action IN ('campus.created','campus.updated')
        )`.execute(db);
  }

  async provision(user: AuthUser, sessionHash: string, body: unknown, request: FastifyRequest) {
    this.requireLivePreferences(request);
    const input = provisionWorkspaceSchema.parse(body ?? {});
    const result = await this.db.transaction().execute(async (db) => {
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`progressive-workspace:${user.id}`},0))`.execute(db);
      let existing = await this.selectedWorkspace(user, db);
      let created = false;
      if (!existing) {
        if (user.active_school_id) throw new ForbiddenException("Current campus setup requires active administrator access. No new campus was created.");
        const retained = (await sql`SELECT 1 FROM progressive_onboarding_workspaces WHERE provisioned_for_account_id=${user.id}::uuid
          UNION ALL SELECT 1 FROM school_memberships WHERE user_id=${user.id}::uuid AND is_active LIMIT 1`.execute(db)).rows.length > 0;
        if (retained) throw new ForbiddenException("Return to an authorized campus context to continue setup. No new campus was created.");
        const createdId = await this.provisioner.createForAccount(db, user, input.timezone ?? "UTC");
        existing = await this.selectedWorkspace({ ...user, active_school_id: createdId }, db);
        created = true;
      }
      if (!existing) throw new ConflictException("The private workspace could not be resolved.");
      if (input.timezone && existing.workspace_id && existing.onboarding_model === "progressive_private") {
        const current = await this.lockInstitutionClock(db, existing.school_id);
        const profile = await db.selectFrom("progressive_onboarding_workspaces").select("first_setup_status")
          .where("id", "=", existing.workspace_id).executeTakeFirstOrThrow();
        if (profile.first_setup_status !== "complete" && current !== input.timezone) {
          await sql`UPDATE schools SET timezone=${input.timezone} WHERE id=${existing.school_id}::uuid`.execute(db);
          await this.alignGeneratedMainCampusClock(db, existing.school_id, current, input.timezone);
        }
      }
      if (input.goals) await this.replaceGoals(db, user, existing, input.goals, undefined, input.guidance === "whole_campus");
      if (input.guidance !== undefined) await this.saveGuidance(db, user, existing, input.guidance);
      await sql`UPDATE auth_sessions SET active_school_id=${existing.school_id}::uuid
        WHERE token_hash=${sessionHash} AND user_id=${user.id}::uuid`.execute(db);
      return { schoolId: existing.school_id, created };
    });
    await this.audit.record({ action: result.created ? "institution.progressive_workspace.provisioned" : "institution.progressive_workspace.selected",
      request, actorId: user.id, schoolId: result.schoolId, targetType: "school", targetId: result.schoolId,
      metadata: { idempotent: true, goals: input.goals ?? [], timezone: input.timezone ?? null,
        ...(input.guidance !== undefined ? { guidance: input.guidance } : {}) } });
    return { active_school_id: result.schoolId, ...await this.snapshot({ ...user, active_school_id: result.schoolId }) };
  }

  async setGoals(user: AuthUser, body: unknown, request: FastifyRequest) {
    this.requireLivePreferences(request);
    const input = updateStartingGoalsSchema.parse(body);
    const schoolId = await this.db.transaction().execute(async (db) => {
      const workspace = await this.requireAdminWorkspace(user, db);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`progressive-goals:${workspace.school_id}`},0))`.execute(db);
      await this.replaceGoals(db, user, workspace, input.goals, input.primary, input.guidance === "whole_campus");
      if (input.guidance !== undefined) await this.saveGuidance(db, user, workspace, input.guidance);
      return workspace.school_id;
    });
    await this.audit.record({ action: "institution.progressive_goals.selected", request, actorId: user.id,
      schoolId, targetType: "school", targetId: schoolId, metadata: input });
    return this.snapshot({ ...user, active_school_id: schoolId });
  }

  async setResume(user: AuthUser, body: unknown, request: FastifyRequest) {
    this.requireLivePreferences(request);
    const input = updateResume.parse(body);
    if (input.path === wholeCampusGuidancePath) {
      const workspace = await this.requireAdminWorkspace(user);
      if (input.step !== "first_use" || input.goal || workspace.guidance !== "whole_campus")
        throw new BadRequestException("Choose whole-campus guidance before continuing its setup.");
      // Opening the guide is not acceptance of a new domain source and must not
      // erase a timetable, assignment or other exact source continuation.
      return this.snapshot(user);
    }
    let resumeStep = input.step;
    let resumePath = input.step === "first_use"
      ? canonicalProgressiveGoalDestination(input.goal ?? null, input.path) : input.path;
    const schoolId = await this.db.transaction().execute(async (db) => {
      const workspace = await this.requireAdminWorkspace(user, db); const workspaceId = await this.ensureProgressiveRecord(db, user, workspace);
      const current = (await sql<Pick<WorkspaceRow, "resume_step" | "resume_goal_key" | "resume_path" | "resume_owner_user_id">>`
        SELECT resume_step,resume_goal_key,resume_path,owner_user_id AS resume_owner_user_id
        FROM progressive_onboarding_workspaces WHERE id=${workspaceId}::uuid FOR UPDATE`.execute(db)).rows[0]!;
      Object.assign(workspace, current);
      if (workspace.resume_goal_key === "timetable" && workspace.resume_path && parseActivityPlanContinuation(workspace.resume_path)
        && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
      if (workspace.resume_goal_key === "assignments" && workspace.resume_path && parseAssignmentContinuation(workspace.resume_path)
        && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
      if (workspace.resume_goal_key === "fees" && workspace.resume_path && parseFeesContinuation(workspace.resume_path)
        && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
      if (input.goal) {
        const selected = await sql`SELECT 1 FROM progressive_onboarding_goal_selections
          WHERE workspace_id=${workspaceId}::uuid AND goal_key=${input.goal}`.execute(db);
        if (!selected.rows.length) throw new BadRequestException("Resume can only target a selected outcome.");
      }
      if (input.goal === "timetable") {
        if (workspace.resume_owner_user_id && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
        const source = await resolveActivityPlanContinuation(db, this.identities, user, workspace.school_id, resumePath);
        if (source) {
          if (input.step === "operating" && source.source.state === "draft") throw new BadRequestException("Publish the activity before marking this outcome as operating.");
          resumePath = source.path;
        } else {
          if (input.step !== "first_use" || ![timetableSetupPath, "/areas/timetable/planning?create=activity"].includes(resumePath)) {
            throw new BadRequestException("Choose an accessible activity plan or the timetable setup guide.");
          }
          if (!this.identities) throw new ForbiddenException("A current campus identity is required.");
          const readiness = await readTimetablePlanningReadiness(db, this.identities, user, workspace.school_id);
          if (readiness.operation.action === "unavailable") throw new ForbiddenException("A current timetable responsibility is required.");
          // Older setup pages save a generic first-use path on mount. They must
          // not erase an accepted, still-accessible exact draft continuation.
          if (workspace.resume_goal_key === "timetable"
            && workspace.resume_path && parseActivityPlanContinuation(workspace.resume_path)) {
            const retained = await resolveActivityPlanContinuation(db, this.identities, user, workspace.school_id, workspace.resume_path);
            if (retained) {
              resumePath = retained.path;
              resumeStep = retained.source.state === "draft" ? "first_use" : "operating";
            }
          }
        }
      }
      if (input.goal === "assignments") {
        if (workspace.resume_owner_user_id && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
        const source = await resolveAssignmentContinuation(db, this.identities, user, workspace.school_id, resumePath);
        if (source) {
          if (input.step === "operating" && source.source.state === "draft") throw new BadRequestException("Publish the assignment before marking this outcome as operating.");
          resumePath = source.path;
        } else {
          if (input.step !== "first_use" || !["/more/setup/capabilities?task=assignments", "/areas/messages/assignments"].includes(resumePath)) {
            throw new BadRequestException("Choose an accessible assignment or the assignments setup guide.");
          }
          if (!this.identities) throw new ForbiddenException("A current campus identity is required.");
          const readiness = await readAssignmentsReadiness(db, this.identities, user, workspace.school_id);
          if (readiness.operation.state === "unavailable") throw new ForbiddenException("A current assignment responsibility or campus setup authority is required.");
          // A shared setup page cannot erase an accepted exact source. The
          // source owner remains responsible for its current authority check.
          if (workspace.resume_goal_key === "assignments" && workspace.resume_path && parseAssignmentContinuation(workspace.resume_path)) {
            const retained = await resolveAssignmentContinuation(db, this.identities, user, workspace.school_id, workspace.resume_path);
            if (retained) {
              resumePath = retained.path;
              resumeStep = retained.source.state === "draft" ? "first_use" : "operating";
            }
          }
        }
      }
      if (input.goal === "fees") {
        if (workspace.resume_owner_user_id && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
        const source = await resolveFeesContinuation(db, this.identities, user, workspace.school_id, resumePath);
        if (source) { resumePath = source.path; resumeStep = "operating"; }
        else {
          if (input.step !== "first_use" || ![feesSetupPath, feesHubPath].includes(resumePath)) {
            throw new BadRequestException("Choose your recorded charge or the Fees workspace.");
          }
          const readiness = await readFeesReadiness(db, this.identities, user, workspace.school_id);
          if (readiness.operation.state === "unavailable") throw new ForbiddenException("Current Finance access is required.");
          if (workspace.resume_goal_key === "fees" && workspace.resume_path && parseFeesContinuation(workspace.resume_path)) {
            const retained = await resolveFeesContinuation(db, this.identities, user, workspace.school_id, workspace.resume_path);
            if (retained) { resumePath = retained.path; resumeStep = "operating"; }
          }
        }
      }
      if (workspace.resume_goal_key === "resources" && workspace.resume_path && parseResourceLoanContinuation(workspace.resume_path)
        && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
      if (input.goal === "resources") {
        if (workspace.resume_owner_user_id && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
        const source = await resolveResourceLoanContinuation(db, this.identities, user, workspace.school_id, resumePath);
        if (source) { resumePath = source.path; resumeStep = "operating"; }
        else {
          if (input.step !== "first_use" || ![resourceLoansSetupPath, resourceLoansPath].includes(resumePath)) {
            throw new BadRequestException("Choose your recorded loan or the Resources workspace.");
          }
          const readiness = await readResourceLoansReadiness(db, this.identities, user, workspace.school_id);
          if (readiness.operation.action === "unavailable") throw new ForbiddenException("Current borrowing responsibility or a borrower record is required.");
          if (workspace.resume_goal_key === "resources" && workspace.resume_path && parseResourceLoanContinuation(workspace.resume_path)) {
            const retained = await resolveResourceLoanContinuation(db, this.identities, user, workspace.school_id, workspace.resume_path);
            if (retained) { resumePath = retained.path; resumeStep = "operating"; }
          }
        }
      }
      if (workspace.resume_goal_key === "facilities" && workspace.resume_path && parseFacilitiesContinuation(workspace.resume_path)
        && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
      if (input.goal === "facilities") {
        if (workspace.resume_owner_user_id && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
        const source = await resolveFacilitiesContinuation(db, this.identities, user, workspace.school_id, resumePath);
        if (source) { resumePath = source.path; resumeStep = "operating"; }
        else {
          if (input.step !== "first_use" || ![facilitiesSetupPath, facilitiesPath].includes(resumePath)) {
            throw new BadRequestException("Choose your repair or the Repairs workspace.");
          }
          const readiness = await readFacilitiesReadiness(db, this.identities, user, workspace.school_id);
          if (readiness.operation.action === "unavailable") throw new ForbiddenException("Current repair intake or setup access is required.");
          if (workspace.resume_goal_key === "facilities" && workspace.resume_path && parseFacilitiesContinuation(workspace.resume_path)) {
            const retained = await resolveFacilitiesContinuation(db, this.identities, user, workspace.school_id, workspace.resume_path);
            if (retained) { resumePath = retained.path; resumeStep = "operating"; }
          }
        }
      }
      if (workspace.resume_goal_key === "accommodation" && workspace.resume_path && parseAccommodationContinuation(workspace.resume_path)
        && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
      if (input.goal === "accommodation") {
        if (workspace.resume_owner_user_id && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
        const source = await resolveAccommodationContinuation(db, this.identities, user, workspace.school_id, resumePath);
        if (source) { resumePath = source.path; resumeStep = source.source.accepted_at ? "operating" : "first_use"; }
        else {
          if (input.step !== "first_use" || ![accommodationSetupPath, accommodationPath].includes(resumePath)) {
            throw new BadRequestException("Choose your stay or the Accommodation workspace.");
          }
          const readiness = await readAccommodationReadiness(db, this.identities, user, workspace.school_id);
          if (readiness.operation.action === "unavailable") throw new ForbiddenException("Current accommodation responsibility or an exact stay is required.");
          if (workspace.resume_goal_key === "accommodation" && workspace.resume_path && parseAccommodationContinuation(workspace.resume_path)) {
            const retained = await resolveAccommodationContinuation(db, this.identities, user, workspace.school_id, workspace.resume_path);
            if (retained) { resumePath = retained.path; resumeStep = retained.source.accepted_at ? "operating" : "first_use"; }
          }
        }
      }
      if (workspace.resume_goal_key === "dining" && workspace.resume_path && parseDiningContinuation(workspace.resume_path)
        && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
      if (input.goal === "dining") {
        if (workspace.resume_owner_user_id && workspace.resume_owner_user_id !== user.id) throw new ForbiddenException("Another administrator's first-use continuation cannot be replaced.");
        const source = await resolveDiningContinuation(db, this.identities, user, workspace.school_id, resumePath);
        if (source) { resumePath = source.path; resumeStep = source.source.published_at ? "operating" : "first_use"; }
        else {
          if (input.step !== "first_use" || ![diningSetupPath, diningPath].includes(resumePath)) {
            throw new BadRequestException("Choose your dated menu or the Dining workspace.");
          }
          const readiness = await readDiningReadiness(db, this.identities, user, workspace.school_id);
          if (readiness.operation.action === "unavailable") throw new ForbiddenException("Current dining responsibility is required.");
          if (workspace.resume_goal_key === "dining" && workspace.resume_path && parseDiningContinuation(workspace.resume_path)) {
            const retained = await resolveDiningContinuation(db, this.identities, user, workspace.school_id, workspace.resume_path);
            if (retained) { resumePath = retained.path; resumeStep = retained.source.published_at ? "operating" : "first_use"; }
          }
        }
      }
      const state = (await sql<{ revision: number }>`UPDATE progressive_onboarding_workspaces SET resume_step=${resumeStep},
          resume_goal_key=${input.goal ?? null},resume_path=${resumePath},revision=revision+1,updated_at=now()
        WHERE id=${workspaceId}::uuid RETURNING revision`.execute(db)).rows[0]!;
      await sql`INSERT INTO progressive_onboarding_audits(workspace_id,actor_id,action,revision,metadata)
        VALUES(${workspaceId}::uuid,${user.id}::uuid,'resume_updated',${state.revision},${JSON.stringify({ ...input, step: resumeStep, path: resumePath })}::jsonb)`.execute(db);
      return workspace.school_id;
    });
    await this.audit.record({ action: "institution.progressive_resume.updated", request, actorId: user.id,
      schoolId, targetType: "school", targetId: schoolId, metadata: { ...input, step: resumeStep, path: resumePath } });
    return this.snapshot({ ...user, active_school_id: schoolId });
  }

  async setProfile(user: AuthUser, body: unknown, request: FastifyRequest) {
    this.requireLivePreferences(request);
    if (body && typeof body === "object" && "action" in body) {
      return this.setFirstSetupProfile(user, firstSetupWrite.parse(body), request);
    }
    const input = updateProfile.parse(body);
    const requestId = (request as RequestWithContext).requestId;
    const schoolId = await this.db.transaction().execute(async (db) => {
      const workspace = await this.requireAdminWorkspace(user, db);
      const currentClock = await this.lockInstitutionClock(db, workspace.school_id);
      const workspaceId = await this.ensureProgressiveRecord(db, user, workspace);
      const firstSetup = await db.selectFrom("progressive_onboarding_workspaces").select("first_setup_status")
        .where("id", "=", workspaceId).executeTakeFirstOrThrow();
      const newClock = firstSetup.first_setup_status === "complete" ? undefined : input.timezone;
      await sql`UPDATE schools SET name=${input.display_name},timezone=COALESCE(${newClock ?? null},timezone)
        WHERE id=${workspace.school_id}::uuid`.execute(db);
      if (workspace.onboarding_model === "progressive_private" && newClock && newClock !== currentClock) {
        await this.alignGeneratedMainCampusClock(db, workspace.school_id, currentClock, newClock);
      }
      const state = (await sql<{ revision: number }>`UPDATE progressive_onboarding_workspaces SET profile_named=true,
        first_setup_revision=first_setup_revision+1,revision=revision+1,updated_at=now()
        WHERE id=${workspaceId}::uuid RETURNING revision`.execute(db)).rows[0]!;
      const event = await db.insertInto("event_outbox").values({
        school_id: workspace.school_id,
        event_type: "institution.profile.updated",
        aggregate_type: "institution",
        aggregate_id: workspace.school_id,
        audience_user_ids: [user.id],
        payload: { refresh: ["institution-profile"], profile_named: true },
        idempotency_key: `progressive-profile:${requestId}:${workspace.school_id}`,
      }).returning("id").executeTakeFirstOrThrow();
      await this.campusModel.recordAcceptedChange(db, {
        school_id: workspace.school_id,
        actor_user_id: user.id,
        command_type: "institution.profile_named",
        target: { domain: "institutions", domain_id: workspace.school_id },
        idempotency_key: `campus-model:${event.id}`,
        correlation_id: requestId,
        causation_id: null,
        expected_revision: null,
        authority_evidence: ["active_institution_administrator"],
        operating_rule_version_ref: null,
        source_domain: "institution_onboarding",
        safe_context: { profile_named: true },
        entities: [{ kind: "institution", domain: "institutions", domain_id: workspace.school_id,
          label: input.display_name, lifecycle_state: "active", source_revision: state.revision, metadata: {} }],
        relationships: [],
        outcome: { code: "profile_named", explanation: "The private workspace profile was named.",
          resulting_revision: state.revision, metadata: {} },
        domain_event_id: event.id,
      });
      await sql`INSERT INTO progressive_onboarding_audits(workspace_id,actor_id,action,revision,metadata)
        VALUES(${workspaceId}::uuid,${user.id}::uuid,'profile_named',${state.revision},
          ${JSON.stringify({ timezone: newClock ?? null })}::jsonb)`.execute(db);
      return workspace.school_id;
    });
    await this.audit.record({ action: "institution.progressive_profile.named", request, actorId: user.id,
      schoolId, targetType: "school", targetId: schoolId, metadata: { timezone: input.timezone ?? null } });
    return this.snapshot({ ...user, active_school_id: schoolId });
  }

  private async setFirstSetupProfile(user: AuthUser, input: FirstSetupWrite, request: FastifyRequest) {
    if (user.active_school_id !== input.workspace_id) {
      throw new ForbiddenException("Open this institution before changing its setup.");
    }
    const hash = createHash("sha256").update(JSON.stringify(input)).digest("hex");
    const result = await this.db.transaction().execute(async db => {
      const workspace = await this.requireAdminWorkspace(user, db);
      const institution = await db.selectFrom("schools").select(["name", "timezone"])
        .where("id", "=", workspace.school_id).forUpdate().executeTakeFirstOrThrow();
      const authority = await db.selectFrom("school_memberships").select("id").where("school_id", "=", workspace.school_id)
        .where("user_id", "=", user.id).where("role", "=", "admin").where("is_active", "=", true)
        .where("access_scope", "=", "campus").forShare().executeTakeFirst();
      if (!authority) throw new ForbiddenException("Active institution administrator access is required.");
      const workspaceId = await this.ensureProgressiveRecord(db, user, workspace);
      const current = await db.selectFrom("progressive_onboarding_workspaces")
        .select(["first_setup_revision", "first_setup_status", "profile_named", "resume_step", "status", "provisioned_for_account_id"])
        .select([
          sql<unknown>`first_setup_config->'starter_template'`.as("starter_template"),
          sql<string | null>`first_setup_config->>'country_code'`.as("country_code"),
          sql<unknown>`first_setup_config->'calendar_week_start'`.as("calendar_week_start"),
        ])
        .where("id", "=", workspaceId).forUpdate().executeTakeFirstOrThrow();
      const prior = (await sql<{ actor_id: string; payload_hash: string; revision: number }>`
        SELECT actor_id,metadata->>'payload_hash' AS payload_hash,(metadata->>'first_setup_revision')::int AS revision
        FROM progressive_onboarding_audits
        WHERE workspace_id=${workspaceId}::uuid AND action='first_setup_saved' AND metadata->>'request_id'=${input.request_id}`
        .execute(db)).rows[0];
      if (prior) {
        if (prior.actor_id !== user.id || prior.payload_hash !== hash) {
          throw new ConflictException("This setup request was already used. Review the saved settings before retrying.");
        }
        return { revision: prior.revision, replayed: true };
      }
      if (current.first_setup_revision !== input.expected_revision) {
        throw new ConflictException("Institution settings changed. Reload the saved setup before continuing.");
      }
      const firstPass = canOfferFirstSetup(user, { ...workspace, ...current }, true);
      if (firstPass && current.status !== "ready") {
        throw new ConflictException("Choose a starting point before completing first setup.");
      }
      if (input.action !== "complete" && (!firstPass || current.status !== "ready")) {
        throw new ConflictException("First setup is unavailable. Open Institution settings to make changes.");
      }
      const { display_name: displayName, ...profile } = input.profile;
      const status: InstitutionFirstSetup["status"] =
        input.action === "save_draft" ? "draft" : input.action === "complete" ? "complete" : "skipped";
      if (status !== "skipped") assertCountryChange(profile.country_code, current.country_code);
      const previousTemplate = retainedStarterTemplate(current.starter_template);
      const template = input.starter_template && status === "complete" ? suggestInstitutionStarter(profile) : previousTemplate;
      if (input.starter_template && status !== "complete") {
        throw new BadRequestException("Review the starter terms before applying them to your institution.");
      }
      if (input.starter_template && (input.starter_template.id !== template?.id || input.starter_template.version !== template.version)) {
        throw new ConflictException("The suggested starter terms changed. Reload and review the current choices before saving.");
      }
      const activeCampuses = status === "skipped" ? [] : await this.firstSetupCampuses(db, workspace.school_id);
      const selectedCampus = activeCampuses.find(item => item.id === profile.campus_id);
      if (status !== "skipped" && profile.campus_id && !selectedCampus) {
        throw new BadRequestException("Choose an active location in this institution.");
      }
      let institutionClock = institution.timezone;
      const clock = profile.confirmed_timezone;
      if (status === "complete" && clock) {
        if (selectedCampus && !sameTimezone(selectedCampus.timezone, clock)) {
          throw new ConflictException("That location has a different time zone. Change its clock in Campus setup.");
        }
        const canConfirmFirstDefault = current.provisioned_for_account_id === user.id
          && workspace.onboarding_model === "progressive_private" && current.status === "ready"
          && current.resume_step !== "operating" && !activeCampuses.length
          && (firstPass || !!await db.selectFrom("progressive_onboarding_audits").select("id")
            .where("workspace_id", "=", workspaceId).where("action", "=", "first_setup_saved").executeTakeFirst());
        if (!selectedCampus && canConfirmFirstDefault) {
          institutionClock = clock;
        } else if (!selectedCampus && profile.delivery !== "online" && !sameTimezone(institutionClock, clock)) {
          throw new ConflictException("Choose the operating location to confirm its time zone.");
        }
      }
      const applyName = status === "complete" && displayName !== undefined;
      const activeName = applyName ? displayName : institution.name;
      const profileNamed = current.profile_named || applyName;
      if (activeName !== institution.name || institutionClock !== institution.timezone) {
        await db.updateTable("schools").set({ name: activeName, timezone: institutionClock })
          .where("id", "=", workspace.school_id).execute();
      }
      // A draft restores the form. An explicit skip discards pending answers without applying them.
      const config = status === "skipped" ? {} : {
        ...profile,
        ...(profile.calendar_week_start === undefined && current.calendar_week_start != null
          ? { calendar_week_start: current.calendar_week_start } : {}),
        ...(template ? { starter_template: template } : {}),
        ...(status === "draft" && displayName !== undefined ? { display_name: displayName } : {}),
      };
      const revision = current.first_setup_revision + 1;
      const saved = (await sql<{ revision: number }>`UPDATE progressive_onboarding_workspaces SET
          first_setup_status=${status},first_setup_config=${JSON.stringify(config)}::jsonb,first_setup_revision=${revision},
          profile_named=${profileNamed},revision=revision+1,updated_at=now()
          WHERE id=${workspaceId}::uuid RETURNING revision`.execute(db)).rows[0]!;
      await sql`INSERT INTO progressive_onboarding_audits(workspace_id,actor_id,action,revision,metadata)
        VALUES(${workspaceId}::uuid,${user.id}::uuid,'first_setup_saved',${saved.revision},
          ${JSON.stringify({ request_id: input.request_id, payload_hash: hash, status, first_setup_revision: revision,
            ...(profile.calendar_week_start === undefined ? {} : { calendar_week_start: profile.calendar_week_start }),
            ...(input.starter_template ? { starter_template: input.starter_template } : {}) })}::jsonb)`.execute(db);
      if (status === "complete") {
        const event = await db.insertInto("event_outbox").values({
          school_id: workspace.school_id, event_type: "institution.profile.updated",
          aggregate_type: "institution", aggregate_id: workspace.school_id, audience_user_ids: [user.id],
          payload: { refresh: ["institution-profile"], profile_named: profileNamed },
          idempotency_key: `institution-first-setup:${input.request_id}:${workspace.school_id}`,
        }).returning("id").executeTakeFirstOrThrow();
        await this.campusModel.recordAcceptedChange(db, {
          school_id: workspace.school_id, actor_user_id: user.id, command_type: "institution.first_setup_completed",
          target: { domain: "institutions", domain_id: workspace.school_id },
          idempotency_key: `campus-model:${event.id}`, correlation_id: input.request_id, causation_id: null,
          expected_revision: null, authority_evidence: ["active_institution_administrator"], operating_rule_version_ref: null,
          source_domain: "institution_onboarding", safe_context: { profile_named: profileNamed },
          entities: [{ kind: "institution", domain: "institutions", domain_id: workspace.school_id,
            label: activeName, lifecycle_state: "active", source_revision: saved.revision, metadata: {} }],
          relationships: [], outcome: { code: "first_setup_completed", explanation: "Institution preferences were saved.",
            resulting_revision: saved.revision, metadata: {} }, domain_event_id: event.id,
        });
      }
      return { revision, replayed: false };
    });
    if (!result.replayed) {
      await this.audit.record({ action: "institution.first_setup.saved", request, actorId: user.id,
        schoolId: input.workspace_id, targetType: "school", targetId: input.workspace_id,
        metadata: { action: input.action, first_setup_revision: result.revision } });
    }
    return { ...await this.snapshot(user), first_setup_receipt: { request_id: input.request_id, ...result } };
  }

  async submitFormal(user: AuthUser, body: unknown, request: FastifyRequest) {
    if (!user.email_verified_at) throw new ConflictException("Verify your account email before requesting organisation verification.");
    const input = formalApplication.parse(body);
    const result = await this.db.transaction().execute(async (db) => {
      const workspace = await this.requireAdminWorkspace({ ...user, active_school_id: input.school_id ?? user.active_school_id ?? null }, db);
      await sql`SELECT pg_advisory_xact_lock(hashtextextended(${`progressive-verification:${workspace.school_id}`},0))`.execute(db);
      if (workspace.verification_status === "approved") {
        throw new ConflictException("This workspace is already organisation-verified.");
      }
      const workspaceId = await this.ensureProgressiveRecord(db, user, workspace);
      let requestedCode = input.requested_code ?? workspace.code;
      let requestedTimezone = input.timezone ?? workspace.timezone;
      if (input.application_id) {
        const current = (await sql<{ status: string; requested_code: string; timezone: string }>`SELECT status,requested_code,timezone FROM institution_onboarding_applications
          WHERE id=${input.application_id}::uuid AND applicant_user_id=${user.id}::uuid
            AND workspace_school_id=${workspace.school_id}::uuid FOR UPDATE`.execute(db)).rows[0];
        if (!current) throw new NotFoundException("Verification application not found.");
        if (current.status !== "needs_information") throw new ConflictException("Only a verification request awaiting information can be resubmitted.");
        requestedCode = input.requested_code ?? current.requested_code;
        requestedTimezone = input.timezone ?? current.timezone;
        const application = (await sql<{ id: string; status: string; workspace_school_id: string; provisioned_school_id: string | null }>`UPDATE institution_onboarding_applications SET institution_name=${input.institution_name},
          requested_code=${requestedCode},institution_kind=${input.institution_kind},timezone=${requestedTimezone},state_code=${input.state_code},
          district=${input.district},website=${input.website},applicant_role_title=${input.applicant_role_title},regulator_type=${input.regulator_type},
          regulator_reference=${input.regulator_reference},declaration_accepted=true,status='submitted',review_note='',reviewed_by=NULL,
          reviewed_at=NULL,revision=revision+1,submitted_at=now(),updated_at=now() WHERE id=${input.application_id}::uuid
          RETURNING id,status,workspace_school_id,provisioned_school_id`.execute(db)).rows[0]!;
        await sql`INSERT INTO institution_onboarding_audits(application_id,actor_id,action,from_status,to_status)
          VALUES(${application.id}::uuid,${user.id}::uuid,'resubmitted','needs_information','submitted')`.execute(db);
        return { application, school_id: workspace.school_id };
      }
      const open = (await sql<{ id: string }>`SELECT id FROM institution_onboarding_applications
        WHERE workspace_school_id=${workspace.school_id}::uuid AND status IN ('submitted','needs_information')
        LIMIT 1`.execute(db)).rows[0];
      if (open) throw new ConflictException("This workspace already has an active verification request.");
      const application = (await sql<{ id: string; status: string; workspace_school_id: string; provisioned_school_id: string | null }>`INSERT INTO institution_onboarding_applications(
        applicant_user_id,workspace_school_id,institution_name,requested_code,institution_kind,timezone,state_code,district,website,
        applicant_role_title,regulator_type,regulator_reference,declaration_accepted)
        VALUES(${user.id}::uuid,${workspace.school_id}::uuid,${input.institution_name},${requestedCode},${input.institution_kind},${requestedTimezone},
        ${input.state_code},${input.district},${input.website},${input.applicant_role_title},${input.regulator_type},${input.regulator_reference},true)
        RETURNING id,status,workspace_school_id,provisioned_school_id`.execute(db)).rows[0]!;
      await sql`INSERT INTO institution_onboarding_audits(application_id,actor_id,action,to_status)
        VALUES(${application.id}::uuid,${user.id}::uuid,'submitted','submitted')`.execute(db);
      await sql`UPDATE schools SET verification_status='pending' WHERE id=${workspace.school_id}::uuid`.execute(db);
      await sql`INSERT INTO progressive_onboarding_audits(workspace_id,actor_id,action,revision,metadata)
        SELECT ${workspaceId}::uuid,${user.id}::uuid,'verification_submitted',revision,${JSON.stringify({ application_id: application.id })}::jsonb
        FROM progressive_onboarding_workspaces WHERE id=${workspaceId}::uuid`.execute(db);
      return { application, school_id: workspace.school_id };
    });
    await this.audit.record({ action: input.application_id ? "institution.verification.resubmitted" : "institution.verification.submitted",
      request, actorId: user.id, schoolId: result.school_id, targetType: "institution_onboarding_application",
      targetId: result.application.id, metadata: { institution_kind: input.institution_kind } });
    return result.application;
  }
}
