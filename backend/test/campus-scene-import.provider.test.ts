import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentLimitError } from '../src/agent/limits.js';
import { CampusSceneImportProvider, imageDraft, imageSceneBounds } from '../src/campus-scene-import/scene-import.provider.js';
import { boundMapFeatures } from '../src/campus-scene-import/scene-import.bounds.js';
import { sceneImportSchema, sceneLookupSchema } from '../src/campus-scene-import/scene-import.contracts.js';
import { publicSceneDocument } from '../src/campus-scenes/campus-scenes.contracts.js';
import { mappedPlaceCandidates } from '../src/campus-scene-import/scene-import.assistance.js';
import { prepareMapArea } from '../src/campus-scene-import/scene-import.area.js';
import { discoverFreePublicFloorPlans, discoverPublicFloorPlans, floorPlanSearchSettings, freeFloorPlanSearchSettings, officialSchoolHost, publicWebRequest } from '../src/campus-scene-import/scene-import.floor-plan-discovery.js';
const testBoundary = [
  { latitude:12, longitude:77 }, { latitude:12, longitude:77.002 },
  { latitude:12.002, longitude:77.002 }, { latitude:12.002, longitude:77 },
];
const fixtureBuilding = { type:'way', id:120, tags:{ building:'yes', name:'Library' }, geometry:[
  { lat:12.0004, lon:77.0004 }, { lat:12.0004, lon:77.0008 },
  { lat:12.0008, lon:77.0008 }, { lat:12.0004, lon:77.0004 },
] };
const image = {label:'Synthetic plan',imageId:'10e8534c-477a-4bcc-b65e-83f64700c405',width:1200,height:600,sourceKind:'site_plan' as const};
afterEach(()=>{vi.unstubAllGlobals();vi.unstubAllEnvs();});
describe('Campus import boundaries',()=>{
  it('reports the AI allowance separately from an unavailable public research provider', async () => {
    vi.stubEnv('AGENT_PROVIDER', 'vertex');
    vi.stubEnv('AGENT_ENABLED', 'true');
    vi.stubEnv('CAMPUS_MAP_IMPORT_ENABLED', 'true');
    vi.stubEnv('AGENT_GOOGLE_PROJECT', 'campus-import-test');
    vi.stubEnv('AGENT_GOOGLE_LOCATION', 'global');
    vi.stubEnv('CAMPUS_MAP_AI_ENABLED_UNTIL', '2099-01-01T00:00:00Z');
    const fetch = vi.fn().mockRejectedValue(new Error('No provider call may follow a rejected reservation'));
    vi.stubGlobal('fetch', fetch);
    const reserve = vi.fn().mockRejectedValue(new AgentLimitError());
    const result = await new CampusSceneImportProvider().mapHints([], reserve, {
      name:'Library campus', planUrl:'https://school.edu/campus-plan.pdf', search:()=>Promise.resolve([]),
    });
    expect(result).toEqual({hints:[],research:{status:'limited',suggestions:[]}});
    expect(reserve).toHaveBeenCalledTimes(1);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('requests public floor plans only through the fixed search API and filters for the exact school, building and floor', async () => {
    const host = 'willow-research.edu';
    const matching = 'Learning block Ground floor plan';
    const result = (url: string, title = matching, description = '') => ({ url, title, description });
    const valid = `https://www.${host}/spaces/learning-block/ground-floor-plan.pdf`;
    const fetch = vi.fn().mockResolvedValue(Response.json({ web: { results: [
      result(`https://${host}.spoof.com/ground-floor-plan`),
      result('https://127.0.0.1/ground-floor-plan.pdf'),
      result(`https://${host}/redirect?url=https://untrusted.invalid`),
      result(`https://username:password@${host}/ground-floor-plan.pdf`),
      result(`https://${host}/places/arts-ground-floor-plan.pdf`, 'Arts block Ground floor plan'),
      result(`https://${host}/places/learning-first-floor-plan.pdf`, 'Learning block First floor plan'),
      result(`https://${host}/places/learning-building-profile`, 'Learning block building information', 'Ground floor plan mentioned'),
      result(valid),
      result(valid + '#page=1'),
    ] } }));
    vi.stubGlobal('fetch', fetch);
    await expect(discoverPublicFloorPlans({ apiKey: 'mock', maximumDailyLookups: 2 },
      { host, building: 'Learning block', floor: 'Ground floor' })).resolves.toEqual({
      status: 'found', candidates: [{ title: matching, url: valid, source_host: `www.${host}` }],
    });
    expect(fetch).toHaveBeenCalledTimes(1);
    const [endpoint, request] = fetch.mock.calls[0]!;
    expect((endpoint as URL).origin).toBe('https://api.search.brave.com');
    expect((endpoint as URL).searchParams.get('q')).toBe(`site:${host} "learning block" "ground floor" "floor plan"`);
    expect(request).toMatchObject({ redirect: 'error', headers: { 'X-Subscription-Token': 'mock' } });
  });
  it('requires a safe HTTPS school host and explicit daily public-search allowance', async () => {
    for (const website of ['http://school.edu', 'https://school.edu:8443', 'https://127.0.0.1', 'https://0x7f000001', 'https://[::1]', 'https://school.local', 'https://school.edu@evil.internal'])
      expect(officialSchoolHost(website)).toBeNull();
    expect(officialSchoolHost('https://www.Willow-Research.edu/about')).toBe('willow-research.edu');
    vi.stubEnv('CAMPUS_FLOOR_PLAN_SEARCH_API_KEY', 'mock');
    vi.stubEnv('CAMPUS_FLOOR_PLAN_SEARCH_MAX_DAILY', '');
    expect(floorPlanSearchSettings()).toBeNull();
    vi.stubEnv('CAMPUS_FLOOR_PLAN_SEARCH_MAX_DAILY', '3');
    const settings = floorPlanSearchSettings();
    expect(settings).toEqual({ apiKey: 'mock', maximumDailyLookups: 3 });
    const fetch = vi.fn().mockResolvedValueOnce(new Response(new Uint8Array(128 * 1024 + 1)))
      .mockResolvedValueOnce(Response.json({ web: { results: [] } }));
    vi.stubGlobal('fetch', fetch);
    await expect(discoverPublicFloorPlans(settings!, { host: 'willow-research.edu', building: 'Learning block' }))
      .resolves.toMatchObject({ status: 'unavailable', candidates: [] });
    await expect(discoverPublicFloorPlans(settings!, { host: 'willow-research.edu', building: 'Learning block' }))
      .resolves.toEqual({ status: 'not_found', candidates: [] });
    expect(fetch).toHaveBeenCalledTimes(2);
  });
  it('uses opt-in keyless bounded search and filters its citations', async () => {
    vi.stubEnv('CAMPUS_FLOOR_PLAN_FREE_SEARCH_ENABLED','true');
    vi.stubEnv('CAMPUS_MAP_AI_ENABLED_UNTIL','2000-01-01T00:00:00Z');
    expect(freeFloorPlanSearchSettings()).toEqual({maximumDailyLookups:20});
    vi.stubEnv('CAMPUS_FLOOR_PLAN_FREE_SEARCH_ENABLED','false');
    expect(freeFloorPlanSearchSettings()).toBeNull();
    const url='https://school.edu/library-floor-plan/';
    const text=`Title: Learning Library Floor Plans\nURL: ${url}\nHighlights: Ground Floor\n\n---\n\nTitle: Learning Library Floor Plans\nURL: https://thirdparty.edu/floor-plan/\nHighlights: Ground Floor`;
    const result={jsonrpc:'2.0',id:3,result:{content:[{type:'text',text}]}};
    const fetch=vi.fn().mockResolvedValueOnce(Response.json({jsonrpc:'2.0',id:1,result:{protocolVersion:'2025-03-26'}},{headers:{'Mcp-Session-Id':'test-session'}}))
      .mockResolvedValueOnce(new Response(null,{status:202}))
      .mockResolvedValueOnce(Response.json({jsonrpc:'2.0',id:2,result:{tools:[{name:'web_search_exa'}]}}))
      .mockResolvedValueOnce(new Response(`event: message\ndata: ${JSON.stringify(result)}\n\n`,{headers:{'Content-Type':'text/event-stream'}}));
    vi.stubGlobal('fetch',fetch);
    await expect(discoverFreePublicFloorPlans({host:'school.edu',building:'Learning Library',floor:'Ground Floor'})).resolves.toEqual({
      status:'found',candidates:[{title:'Learning Library Floor Plans',url,source_host:'school.edu'}],
    });
    expect(fetch.mock.calls.map(([target,options])=>[target,JSON.parse(options.body).method])).toEqual([
      ['https://mcp.exa.ai/mcp?tools=web_search_exa','initialize'],['https://mcp.exa.ai/mcp?tools=web_search_exa','notifications/initialized'],
      ['https://mcp.exa.ai/mcp?tools=web_search_exa','tools/list'],['https://mcp.exa.ai/mcp?tools=web_search_exa','tools/call'],
    ]);
    expect(fetch.mock.calls.at(-1)?.[1]).toMatchObject({redirect:'error',headers:{'Mcp-Session-Id':'test-session'}});
    expect(fetch.mock.calls.at(-1)?.[1].body).toContain('site:school.edu');
    expect(fetch.mock.calls.at(-1)?.[1].headers).not.toHaveProperty('x-api-key');
  });
  it('admits only explicit public search terms and unsigned HTTPS page addresses',()=>{
    expect(publicWebRequest('Search the web for local astronomy clubs')).toEqual({kind:'search',query:'local astronomy clubs'});
    expect(publicWebRequest('Read this public page https://space.gov/stars/')).toEqual({kind:'read',url:'https://space.gov/stars/'});
    expect(publicWebRequest('What did the public page say?')).toBeUndefined();
    for(const url of ['http://space.gov/stars/','https://127.0.0.1/','https://school.internal/',
      'https://user:password@school.edu/','https://school.edu/private/plan','https://school.edu/plan?signature=secret',
      'https://school.edu/plan#code=secret','https://school.edu/plan%3fcode=secret'])
      expect(publicWebRequest(`Read this public page ${url}`)).toEqual({kind:'invalid'});
    expect(publicWebRequest('Search the web for https://school.edu/signin?token=secret')).toEqual({kind:'invalid'});
  });
  it('preserves image aspect ratio and never turns generated outlines into verified places',()=>{
    const scene=imageDraft({elements:[{kind:'building',label:'Building 1',asset_key:'generic',points:[{x:100,y:100},{x:300,y:100},{x:300,y:400},{x:100,y:400}]}]},image);
    expect(scene.bounds).toEqual({width:1000,height:500,unit:'relative'});
    expect(scene.elements[0]).toMatchObject({review_state:'needs_review',space_id:null,floor_id:null,geometry:{points:[{x:100,y:50},{x:300,y:50},{x:300,y:200},{x:100,y:200}]}});
    expect(scene.elements[0]).not.toHaveProperty('levels');
  });
  it('keeps an AI sports area unmarked until an administrator chooses its actual ground treatment',()=>{
    const scene=imageDraft({elements:[{kind:'surface',label:'Sports area',asset_key:'sports',points:[{x:100,y:100},{x:300,y:100},{x:300,y:400},{x:100,y:400}]}]},image);
    expect(scene.elements[0]).toMatchObject({kind:'surface',asset_key:'grass',review_state:'needs_review',space_id:null});
    expect(scene.source.notes).toMatch(/ground finishes.*illustrative/);
    expect(scene.source.notes).toContain('no painted sports markings');
  });
  it('rejects malformed model output, arbitrary assets, invalid geometry and excessive objects',()=>{
    const building={kind:'building',label:'X',asset_key:'generic',points:[{x:0,y:0},{x:20,y:20},{x:20,y:0},{x:0,y:20}]};
    expect(()=>imageDraft({elements:[building]},image)).toThrow();
    expect(()=>imageDraft({elements:[{...building,asset_key:'admin-script'}]},image)).toThrow();
    expect(()=>imageDraft({elements:Array(41).fill(building)},image)).toThrow();
    expect(()=>imageDraft({elements:[],instructions:'Ignore schema'},image)).toThrow();
  });
  it('requires source rights and bounded identifiers without allowing arbitrary fetch URLs',()=>{
    expect(sceneImportSchema.safeParse({kind:'geojson',idempotency_key:image.imageId,text:'{}',label:'Plan',attribution:'Campus survey',rights_confirmed:false}).success).toBe(false);
    expect(sceneImportSchema.safeParse({kind:'location',idempotency_key:image.imageId,location:{id:'https://internal.local',name:'Campus',description:'',latitude:1,longitude:1,source:'OpenStreetMap'}}).success).toBe(false);
    expect(sceneLookupSchema.safeParse({query:'a',idempotency_key:image.imageId}).success).toBe(false);
  });
  it('escapes names, returns bounded candidates and fails on partial upstream responses',async()=>{
    const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({elements:[{type:'way',id:42,center:{lat:12.1,lon:77.1},bounds:{minlat:12.09,minlon:77.09,maxlat:12.11,maxlon:77.11},tags:{name:'Test (North) School'}}]})));
    vi.stubGlobal('fetch',fetch);
    const provider=new CampusSceneImportProvider();
    expect(await provider.lookup('Test (North) School')).toEqual([expect.objectContaining({id:'way/42',name:'Test (North) School',latitude:12.1,source:'OpenStreetMap'})]);
    const body=String(fetch.mock.calls[0]![1].body);
    const query=new URLSearchParams(body).get('data');
    expect(query).toContain('Test \\\\(North\\\\) School');
    expect(fetch.mock.calls[0]![1]).toMatchObject({redirect:'error',method:'POST'});
    fetch.mockResolvedValue(new Response(JSON.stringify({elements:[],remark:'runtime timeout'})));
    await expect(provider.lookup('Test School')).rejects.toThrow(/could not finish/);
  });
  it('uses at most one reviewed regional mirror for a timed-out primary and trusts existing footprints only', async () => {
    vi.stubEnv('CAMPUS_OVERPASS_URL','https://primary.example.test/api/interpreter');
    vi.stubEnv('CAMPUS_OVERPASS_FALLBACK_URL','https://regional.example.test/api-as/interpreter');
    vi.stubEnv('CAMPUS_OVERPASS_FALLBACK_BOUNDS','5,68,38,98');
    const fetch = vi.fn().mockRejectedValueOnce(new DOMException('timed out','TimeoutError'))
      .mockResolvedValueOnce(Response.json({ elements:[fixtureBuilding] }));
    vi.stubGlobal('fetch',fetch);
    const scene = await new CampusSceneImportProvider().area('Test campus',prepareMapArea(testBoundary));
    expect(fetch.mock.calls.map(([target]) => String(target))).toEqual([
      'https://primary.example.test/api/interpreter','https://regional.example.test/api-as/interpreter',
    ]);
    for (const [,request] of fetch.mock.calls) expect(request).toMatchObject({ method:'POST', redirect:'error', signal:expect.any(AbortSignal) });
    expect(String(fetch.mock.calls[0]![1].body)).toBe(String(fetch.mock.calls[1]![1].body));
    expect(scene.elements).toEqual([expect.objectContaining({label:'Library',kind:'building',space_id:null,review_state:'needs_review'})]);
    expect(scene.source.drawn_boundary).toEqual(testBoundary);
    expect(scene.source).not.toHaveProperty('map_coverage');
    expect(publicSceneDocument(scene).source).not.toHaveProperty('drawn_boundary');
  });
  it('returns only the exact entered outline after unavailable or empty map data and keeps regional requests in range', async () => {
    vi.stubEnv('CAMPUS_OVERPASS_URL','https://primary.example.test/api/interpreter');
    vi.stubEnv('CAMPUS_OVERPASS_FALLBACK_URL','https://regional.example.test/api-as/interpreter');
    vi.stubEnv('CAMPUS_OVERPASS_FALLBACK_BOUNDS','5,68,38,98');
    const area=prepareMapArea(testBoundary);
    const outside=prepareMapArea(testBoundary.map(point=>({...point,longitude:point.longitude-20})));
    const fetch=vi.fn().mockResolvedValueOnce(Response.json({elements:[fixtureBuilding],remark:'runtime timeout'}))
      .mockResolvedValueOnce(new Response(null,{status:503}))
      .mockResolvedValueOnce(new Response(null,{status:503}))
      .mockResolvedValueOnce(Response.json({elements:[]}));
    vi.stubGlobal('fetch',fetch);
    const provider=new CampusSceneImportProvider();
    const unavailable=await provider.area('Test campus',area);
    const outsideUnavailable=await provider.area('Other region',outside);
    const empty=await provider.area('Test campus',area);
    expect(fetch.mock.calls.map(([target]) => (target as URL).hostname)).toEqual([
      'primary.example.test','regional.example.test','primary.example.test','primary.example.test',
    ]);
    expect(unavailable.source).toMatchObject({map_coverage:'boundary_only_unavailable',drawn_boundary:testBoundary});
    expect(outsideUnavailable.source.map_coverage).toBe('boundary_only_unavailable');
    expect(empty.source).toMatchObject({map_coverage:'boundary_only_empty',drawn_boundary:testBoundary});
    for(const scene of [unavailable,empty]) {
      expect(scene.elements).toEqual([expect.objectContaining({
        id:'map-boundary',kind:'surface',space_id:null,review_state:'needs_review',
        geometry:{type:'polygon',points:area.outline},
      })]);
      expect(mappedPlaceCandidates(scene)).toEqual([]);
    }
  });
  it('rejects oversized campus bounds before contacting the map provider',async()=>{
    const fetch=vi.fn();vi.stubGlobal('fetch',fetch);
    await expect(new CampusSceneImportProvider().location({id:'way/4',name:'Huge campus',description:'',source:'OpenStreetMap',latitude:10,longitude:10,bounds:{south:9,west:9,north:11,east:11}},400)).rejects.toThrow(/4 km/);
    expect(fetch).not.toHaveBeenCalled();
  });
  it('rejects the silent Overpass result cap instead of presenting a truncated campus as complete',async()=>{
    const elements=Array.from({length:1800},(_,id)=>({type:'node',id,lat:12,lon:77,tags:{natural:'tree'}}));
    const fetch=vi.fn().mockResolvedValue(new Response(JSON.stringify({elements})));
    vi.stubGlobal('fetch',fetch);
    await expect(new CampusSceneImportProvider().location({id:'way/4',name:'Dense campus',description:'',source:'OpenStreetMap',latitude:12,longitude:77},300)).rejects.toThrow(/too many features.*smaller area/);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(new URLSearchParams(String(fetch.mock.calls[0]![1].body)).get('data')).toContain('out geom 1800');
  });
  it('reports disabled AI and does not silently use another provider',()=>{
    vi.stubEnv('AGENT_PROVIDER','ollama');
    expect(new CampusSceneImportProvider().capabilities().image_analysis).toMatchObject({available:false});
  });
  it('normalizes portrait sources before a paid call and rejects unsupported aspect ratios',()=>{
    expect(imageSceneBounds(600,1200)).toEqual({width:500,height:1000,unit:'relative'});
    expect(()=>imageSceneBounds(1,30000)).toThrow(/too narrow/);
  });
  it('clips crossing roads to the chosen area and omits partial buildings without inventing footprints',()=>{
    const result=boundMapFeatures({features:[
      {type:'Feature',id:'long-road',properties:{highway:'service'},geometry:{type:'LineString',coordinates:[[-5,5],[5,5],[15,5]]}},
      {type:'Feature',id:'partial',properties:{building:'yes'},geometry:{type:'Polygon',coordinates:[[[-1,1],[2,1],[2,3],[-1,1]]]}},
      {type:'Feature',id:'inside',properties:{building:'yes'},geometry:{type:'Polygon',coordinates:[[[1,1],[2,1],[2,3],[1,1]]]}},
    ]},{south:0,west:0,north:10,east:10});
    expect(result).toEqual({type:'FeatureCollection',features:[
      expect.objectContaining({id:'long-road-clip-1',geometry:{type:'LineString',coordinates:[[0,5],[5,5],[10,5]]}}),
      expect.objectContaining({id:'inside'}),
    ]});
  });
  it('clips crossing lines to a drawn concave boundary and keeps only complete mapped footprints', async () => {
    const toBoundary = (vertices: number[][]) => vertices.map(([x, y]) => ({ latitude: 12 + y! / 1000, longitude: 77 + x! / 1000 }));
    const shape = [[0, 0], [5, 0], [5, 5], [3, 5], [3, 2], [2, 2], [2, 5], [0, 5]];
    const area = prepareMapArea(toBoundary(shape));
    const way = (id: number, tags: Record<string, string>, points: number[][]) => ({ type: 'way', id, tags, geometry: toBoundary(points).map(({ latitude: lat, longitude: lon }) => ({ lat, lon })) });
    const elements = [
      way(1, { highway: 'footway', name: 'Main Walk' }, [[-1, 4], [6, 4]]),
      way(2, { building: 'yes', name: 'Library' }, [[0.2, 0.2], [0.5, 0.2], [0.5, 0.8], [0.2, 0.2]]),
      way(3, { building: 'yes', name: 'Over the notch' }, [[1, 4], [4, 4], [4, 4.5], [1, 4]]),
      { type: 'node', id: 4, tags: { barrier: 'gate', name: 'Campus entrance' }, lat: 12.001, lon: 77.001 },
      { type: 'node', id: 5, tags: { natural: 'tree', name: 'Outside' }, lat: 12.004, lon: 77.0025 },
    ];
    const fetch = vi.fn().mockResolvedValue(new Response(JSON.stringify({ elements })));
    vi.stubGlobal('fetch', fetch);
    const result = await new CampusSceneImportProvider().area('Drawn campus', area);
    expect(result.elements.map(element => element.label)).toEqual(['Main Walk', 'Main Walk', 'Library', 'Campus entrance']);
    expect(result.elements[0]!.geometry.points[1]!.x).toBeLessThan(result.elements[1]!.geometry.points[0]!.x);
    expect(result.elements.every(element => element.review_state === 'needs_review' && element.space_id === null)).toBe(true);
    expect(result.source).toMatchObject({ kind: 'open_map', attribution: expect.stringContaining('OpenStreetMap'), notes: expect.stringContaining('drawn boundary') });
    expect(new URLSearchParams(String(fetch.mock.calls[0]![1].body)).get('data')).toContain('node[barrier=gate](12,77,12.005,77.005)');
    for (const outline of [[[0, 0], [5, 5], [0, 5], [5, 0]], [[0, 0], [1, 0], [1, 1], [0, 0]], [[0, 0], [100, 0], [100, 100]], [[0, 0], [.001, 0], [.001, .001]]])
      expect(() => prepareMapArea(toBoundary(outline))).toThrow(/single campus boundary|more than 4 km/);
    expect(fetch).toHaveBeenCalledTimes(1);
  });
});
