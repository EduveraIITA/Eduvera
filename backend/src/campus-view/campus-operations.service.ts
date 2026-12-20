import { BadRequestException, ForbiddenException, Injectable, Logger, Optional, NotFoundException } from '@nestjs/common';
import { z } from 'zod';
import type { AuthUser } from '../common/request.js';
import { executionEnvironmentStorage, executionNow } from '../campus-model-core/execution-time.runtime.js';
import { FacilitiesService } from '../facilities/facilities.service.js';
import { CampusScenesService } from '../campus-scenes/campus-scenes.service.js';
import { CampusEventsService } from '../campus-events/campus-events.service.js';
import { eventWorkHref, relationshipEventHref } from '../workspace/canonical-application-links.js';
import { AccommodationService } from '../facilities/accommodation/accommodation.service.js';
import { ResourceLoansService } from '../resource-loans/resource-loans.service.js';
import { CampusPersonalService } from './campus-personal.service.js';
import { CampusViewRepository } from './campus-view.repository.js';
import type { CampusOperationalActivity, CampusOperationalAsset, CampusOperationsProjection } from './campus-operations.contracts.js';

const query = z.object({ campus_id: z.uuid() }).strict();
const activityLimit = 20;
const eventLimit = 30;
const layers = ['classes', 'events', 'maintenance'] as const;
const priority = (item: CampusOperationalActivity) => item.urgent ? 0 : item.action_required ? 1 : item.state === 'in_progress' ? 2 : 3;

/** Member composition over public geometry and exact owning-domain access.
 * This never invokes the administrator's Campus View evidence projection. */
@Injectable()
export class CampusOperationsService {
  private readonly logger = new Logger(CampusOperationsService.name);
  constructor(private readonly personal: CampusPersonalService, private readonly scenes: CampusScenesService,
    private readonly facilities: FacilitiesService, private readonly events: CampusEventsService, private readonly repository: CampusViewRepository,
    @Optional() private readonly accommodation?: AccommodationService, @Optional() private readonly resources?: ResourceLoansService) {}

  private unavailable(error: unknown, layer: keyof CampusOperationsProjection['layer_status']) {
    if (error instanceof ForbiddenException) return { state: 'restricted' as const, detail: 'This information is unavailable to your campus account.' };
    this.logger.warn({ event: 'campus_operation_layer_unavailable', layer, error_type: error instanceof Error ? error.name : 'unknown' });
    return { state: 'unavailable' as const, detail: 'This information could not be refreshed.' };
  }

  async view(user: AuthUser, school: string, raw: unknown): Promise<CampusOperationsProjection> {
    const parsed = query.safeParse(raw);
    if (!parsed.success || !z.uuid().safeParse(school).success) {
      throw new BadRequestException('Choose a campus. Map activities do not accept a person, clock or world override.');
    }
    const campus = parsed.data.campus_id;
    // A published-campus owner read is the mandatory authority check. A later
    // source failure cannot turn an unauthorized campus into a partial result.
    const published = await this.scenes.published(user, school, campus);
    const publication = published.scene ? { id: published.scene.id, version: published.scene.version } : null;
    const environment = executionEnvironmentStorage.getStore();
    const asOf = executionNow().toISOString();
    const places = await this.repository.spaces(school, campus);
    const byId = new Map(places.map(place => [place.id, place]));
    const layerStatus: CampusOperationsProjection['layer_status'] = {
      classes: { state: 'current' }, events: { state: 'current' }, maintenance: { state: 'current' }, assets: { state: 'current' },
    };
    const activities: CampusOperationalActivity[] = [];
    const assets: CampusOperationalAsset[] = [];
    let managedIssues: CampusOperationsProjection['managed_issues'];
    let eventSourceMore = false, workSourceMore = false, occupancyMore=false;
    let occupancy:CampusOperationsProjection['occupancy'], occupancyStatus:CampusOperationsProjection['occupancy_status'];

    try {
      const own = await this.personal.mine(user, school, { campus_id: campus }, false);
      for (const item of own.destinations) {
        if (item.kind !== 'teaching_session' && item.kind !== 'activity') continue;
        activities.push({ id: item.id, layer: item.kind === 'teaching_session' ? 'classes' : 'events',
          title: item.title, detail: item.detail, space_id: item.space_id, holding_id: null,
          starts_at: item.starts_at, ends_at: item.ends_at, state: item.state, target_path: item.target_path,
          action_label: item.action_label, dimension: item.dimension, source: item.source });
      }
    } catch (error) {
      layerStatus.classes = this.unavailable(error, 'classes');
      layerStatus.events = this.unavailable(error, 'events');
    }

    try {
      const states = await this.scenes.resourceStates(user, school, campus);
      if (states.publication?.id !== publication?.id || states.publication?.version !== publication?.version) {
        throw new Error('Campus layout changed while asset status was being read.');
      }
      let signals: Awaited<ReturnType<FacilitiesService['mapSignals']>> = [];
      try {
        signals = await this.facilities.mapSignals(user, school, campus, states.items.map(item => item.holding_id));
      } catch (error) { layerStatus.assets = this.unavailable(error, 'assets'); }
      const availability= new Map<string,{state:CampusOperationalAsset['native_state'];target_path?:string}>();
      if(this.resources){
        try {for(const item of await this.resources.mapAvailability(user,school,campus,states.items.map(item=>item.holding_id)))availability.set(item.holding_id,item);}
        catch(error){layerStatus.assets=this.unavailable(error,'assets');}
      }
      const signalByHolding = new Map(signals.map(signal => [signal.holding_id, signal]));
      for (const item of states.items) {
        const signal = signalByHolding.get(item.holding_id), resource=availability.get(item.holding_id);
        assets.push({ element_id: item.element_id, holding_id: item.holding_id, name: item.name, asset_tag: item.asset_tag,
          space_id: item.space_id, native_state: this.resources ? resource?.state ?? 'unknown' : item.state, reportable: item.reportable,
          ...(resource?.target_path ? {resource_path:resource.target_path}:{}),
          signal: { state: signal?.state ?? 'unknown', impact: signal?.impact ?? null,
            open_reports: signal?.open_reports ?? 0, updated_at: signal?.updated_at ?? null }, repairs: signal?.repairs ?? [] });
      }
    } catch (error) { layerStatus.assets = this.unavailable(error, 'assets'); }

    // Maintenance has its own bound and owner access. A waiting repair is only
    // included when the current user is already an exact readable participant.
    try {
      const work = await this.facilities.work(user, school, { campus_id: campus });
      const owned = work.needs_me.filter(item => item.owner.user_id === user.id && item.action !== 'recover');
      const waiting = work.waiting.filter(item => item.action !== 'recover');
      const candidates = [...new Map([...owned.map(item => ({ item, owned: true })), ...waiting.map(item => ({ item, owned: false }))]
        .map(row => [row.item.repair_id, row])).values()].sort((a, b) => Number(Boolean(b.item.urgent)) - Number(Boolean(a.item.urgent))
          || Number(b.owned) - Number(a.owned) || a.item.created_at.localeCompare(b.item.created_at));
      workSourceMore = candidates.length > activityLimit;
      for (const { item: entry, owned } of candidates.slice(0, activityLimit)) {
        try {
          const repair = await this.facilities.detail(user, school, entry.repair_id);
          if (repair.recovery_only || repair.access_transferred || repair.state === 'closed' || (repair.space_id && !byId.has(repair.space_id))) continue;
          const asset = assets.find(item => item.holding_id === repair.holding_id);
          const spaceId = repair.space_id ?? asset?.space_id ?? null;
          if (spaceId && !byId.has(spaceId)) continue;
          activities.push({ id: `repair:${repair.id}`, layer: 'maintenance', title: repair.title, detail: entry.title,
            space_id: spaceId, holding_id: asset?.holding_id ?? null, starts_at: null, ends_at: null, state: repair.state,
            target_path: entry.href, action_label: owned && entry.action === 'verify' ? 'Check repair' : 'Open repair',
            dimension: 'accepted', action_required: owned, urgent: entry.urgent === true,
            source: { domain: 'facilities', record_id: repair.id, revision: repair.revision, label: owned ? 'Assigned repair' : 'Repair you follow' } });
        } catch (error) { if (!(error instanceof ForbiddenException || error instanceof NotFoundException)) throw error; }
      }
    } catch (error) { layerStatus.maintenance = this.unavailable(error, 'maintenance'); }

    try {
      const represented = activities.filter(item => item.layer === 'maintenance' && item.source.domain === 'facilities').map(item => item.source.record_id);
      const summary = await this.facilities.mapIssueSummaries(user, school, campus, represented);
      managedIssues = summary.items;
      workSourceMore ||= summary.has_more;
    } catch (error) {
      // Ordinary members are intentionally not entitled to manager oversight.
      if (!(error instanceof ForbiddenException)) layerStatus.maintenance = this.unavailable(error, 'maintenance');
    }

    // Events owner scopes the audience before list/detail. Return only the
    // minimal authorized title/time/place/action, never roster or private data.
    try {
      const until = new Date(Date.parse(asOf) + 7 * 86_400_000).toISOString();
      const visible = await this.events.list(user, { school_id: school, campus_id: campus, from: asOf, to: until, status: 'published', limit: String(eventLimit) });
      eventSourceMore = Boolean(visible.next_cursor);
      for (const event of visible.items) {
        if (event.status !== 'published') continue;
        const family = event.viewer_participants[0];
        const href = family && (user.role === 'student' || user.role === 'parent')
          ? relationshipEventHref(user.role === 'student' ? 'self' : 'dependent', family.student_id, event.id)
          : eventWorkHref(published.can_edit ? 'manage' : 'assigned', event.id);
        for (const session of event.sessions) {
          if (Date.parse(session.ends_at) <= Date.parse(asOf)) continue;
          const place = session.use_event_space ? event.space_id : session.space_id;
          if (place && !byId.has(place)) continue;
          activities.push({ id: `event:${event.id}:${session.id}`, layer: 'events', title: session.title,
            detail: event.title, space_id: place, holding_id: null, starts_at: session.starts_at, ends_at: session.ends_at,
            state: Date.parse(session.starts_at) <= Date.parse(asOf) ? 'in_progress' : 'upcoming', target_path: href,
            action_label: 'Open event', dimension: 'expected', source: { domain: 'events', record_id: event.id,
              revision: event.revision, label: 'Published event' } });
        }
      }
    } catch (error) { layerStatus.events = this.unavailable(error, 'events'); }

    if(this.accommodation && publication){
      try{
        const result=await this.accommodation.mapOccupancy(user,school,campus);
        occupancy=result.items.filter(item=>byId.has(item.space_id)).map(item=>({...item,target_path:`/areas/accommodation?room_id=${item.room_id}`}));
        occupancyStatus='current';occupancyMore=result.has_more;
      }catch(error){
        occupancyStatus=error instanceof ForbiddenException?'restricted':'unavailable';
        if(occupancyStatus==='unavailable')this.logger.warn({event:'campus_occupancy_unavailable',error_type:error instanceof Error?error.name:'unknown'});
      }
    }

    const sorted = activities.sort((a, b) => priority(a) - priority(b) || (a.starts_at ?? '').localeCompare(b.starts_at ?? '') || a.id.localeCompare(b.id));
    const bounded = layers.flatMap(layer => sorted.filter(item => item.layer === layer).slice(0, activityLimit));
    // Reveal no private sibling spaces. A record already authorized by an owner
    // can contribute its exact room and ancestor chain to the marker renderer.
    const visiblePlaces = new Set(published.places.map(place => place.id));
    for (const spaceId of [...bounded.map(item => item.space_id), ...assets.map(item => item.space_id), ...(managedIssues ?? []).map(item => item.space_id), ...(occupancy ?? []).map(item=>item.space_id)]) {
      let current = spaceId;
      while (current && !visiblePlaces.has(current) && byId.has(current)) {
        visiblePlaces.add(current); current = byId.get(current)!.parent_space_id;
      }
    }
    const markerPlaces = places.filter(place => visiblePlaces.has(place.id)).map(({ id, parent_space_id, name, code, kind }) => ({ id, parent_space_id, name, code, kind }));
    const limitations = ['Schedules show expected activity, not measured presence.',
      'Asset faults are explicit reports. Work reported complete still needs the configured verification.',
      'Resource availability and verified repair closure do not certify that an asset is currently working.'];
    if (bounded.some(item => !item.space_id && !item.holding_id)) limitations.push('Some authorized activities have no reviewed map location yet.');
    if (occupancy) limitations.push('Residential occupancy reflects recorded move-ins without a recorded move-out.');
    if(occupancyStatus==='unavailable')limitations.push('Residential occupancy could not be refreshed.');
    if (eventSourceMore || sorted.length > bounded.length || workSourceMore || occupancyMore) limitations.push('This map shows a bounded selection; open the owning area for the complete authorized list.');
    if (Object.values(layerStatus).some(status => status.state !== 'current')) limitations.push('Some map information could not be refreshed. Available records remain current for their own sources.');
    return { schema_version: 1, school_id: school, campus_id: campus, as_of: asOf,
      environment: { kind: environment?.kind ?? 'live', namespace_id: environment?.namespace_id ?? null }, publication, assets, activities: bounded,
      places: markerPlaces, ...(occupancy?{occupancy}:{}), ...(occupancyStatus?{occupancy_status:occupancyStatus}:{}), ...(managedIssues ? { managed_issues: managedIssues } : {}), layer_status: layerStatus, bounds: { activities_per_layer: activityLimit, events_source_limit: eventLimit, events_has_more: eventSourceMore,
        shown: { classes: bounded.filter(item => item.layer === 'classes').length, events: bounded.filter(item => item.layer === 'events').length,
          maintenance: bounded.filter(item => item.layer === 'maintenance').length } }, limitations };
  }
}
