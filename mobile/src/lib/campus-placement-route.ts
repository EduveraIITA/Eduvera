const campusSetup = '/more/setup/institution/campus';
const academicSetup = '/more/setup/institution/academics';
const staffSetup = '/more/setup/responsibilities';
const campusIdPattern = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
type PlacementSection = 'classes' | 'people';

export function campusPlacementCreateHref(section: PlacementSection, campusId: string, unassigned: boolean, defaultCalendarId?: string | null) {
  const target = section === 'classes' ? academicSetup : staffSetup;
  const params = new URLSearchParams(section === 'classes'
    ? { academic_catalog: 'classes', academic_edit: 'new' }
    : { section: 'onboarding' });
  params.set('from_placements', '1');
  params.set('campus_id', campusId);
  if (section === 'classes' && defaultCalendarId && campusIdPattern.test(defaultCalendarId)) params.set('calendar_id', defaultCalendarId);
  if (unassigned) params.set('placement', 'unassigned');
  return target + '?' + params;
}

export function campusPlacementReturn(href: string, section: PlacementSection) {
  const [path, query] = href.split('?');
  const params = new URLSearchParams(query);
  const campusId = params.get('campus_id') ?? '';
  if (params.getAll('from_placements').length !== 1 || params.get('from_placements') !== '1' ||
      params.getAll('campus_id').length !== 1 || !campusIdPattern.test(campusId)) return null;
  const single = (key: string, value: string) => params.getAll(key).length === 1 && params.get(key) === value;
  if (section === 'classes' ? path !== academicSetup || !single('academic_catalog', 'classes') || !single('academic_edit', 'new')
    : path !== staffSetup || !single('section', 'onboarding')) return null;
  const back = new URLSearchParams({ campus_id: campusId, section });
  if (single('placement', 'unassigned')) back.set('placement', 'unassigned');
  return { campusId, href: campusSetup + '?' + back, title: section === 'classes' ? 'Class locations' : 'Staff placements' };
}
