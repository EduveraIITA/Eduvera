export const copilotToolNames = [
  'open_timetable', 'open_virtual_campus', 'campus_search_places', 'campus_focus_place', 'campus_open_picker',
  'open_campus_create', 'prepare_campus_create', 'open_campus_interiors', 'open_campus_layout',
] as const;
export type CopilotToolName = typeof copilotToolNames[number];
const screens = ['workspace', 'virtual_campus', 'campus_account'] as const;
export type CopilotScreen = typeof screens[number];
export const toolPolicy: Record<CopilotToolName, { screens: readonly CopilotScreen[]; input: 'date' | 'none' | 'query' | 'name' | 'campus' | 'layout' }> = {
  open_timetable: { screens, input:'date' },
  open_virtual_campus: { screens: ['workspace'], input: 'none' },
  campus_search_places: { screens: ['virtual_campus'], input: 'query' },
  campus_focus_place: { screens: ['virtual_campus'], input: 'query' },
  campus_open_picker: { screens: ['virtual_campus'], input: 'none' },
  open_campus_create: { screens: ['workspace', 'virtual_campus'], input: 'none' },
  prepare_campus_create: { screens: ['campus_account'], input: 'name' },
  open_campus_interiors: { screens, input: 'campus' },
  open_campus_layout: { screens, input: 'layout' },
};

export type CopilotResult = { tool: CopilotToolName; status: 'applied' | 'blocked' | 'stopped'; call_id?: string };
export type CopilotContext = { screen: CopilotScreen; tools: CopilotToolName[]; campus_id?: string; last_result?: CopilotResult; workflow_steps?: true; building_selection?: true };

const record = (value: unknown): Record<string, unknown> | undefined =>
  value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined;
const exact = (value: Record<string, unknown>, keys: readonly string[]) => Object.keys(value).every(key => keys.includes(key));
export const knownTool = (value: unknown): value is CopilotToolName =>
  typeof value === 'string' && (copilotToolNames as readonly string[]).includes(value);
const knownScreen = (value: unknown): value is CopilotScreen => screens.some(screen => screen === value);
export const copilotCallId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(value);

export const knownResult = (value: unknown): value is CopilotResult['status'] =>
  value === 'applied' || value === 'blocked' || value === 'stopped';

export const copilotToolAvailableOn = (name: CopilotToolName, screen: CopilotScreen) => toolPolicy[name].screens.includes(screen);

export function parseCopilotContext(value: unknown): CopilotContext | null {
  const input = record(value);
  if (!input || !exact(input, ['screen', 'tools', 'campus_id', 'last_result', 'workflow_steps', 'building_selection']) || !knownScreen(input.screen) || !Array.isArray(input.tools) ||
      (input.workflow_steps !== undefined && input.workflow_steps !== true) ||
      (input.building_selection !== undefined && input.building_selection !== true) ||
      input.tools.length > copilotToolNames.length || !input.tools.every(knownTool) || new Set(input.tools).size !== input.tools.length)
    return null;
  const { screen, campus_id: campusId } = input;
  if (input.tools.some(tool => !copilotToolAvailableOn(tool, screen)) ||
      (campusId !== undefined && (screen !== 'virtual_campus' || !copilotCallId(campusId)))) return null;
  const result = record(input.last_result);
  if (input.last_result !== undefined && (!result || !exact(result,['tool', 'status', 'call_id']) || !knownTool(result.tool) || !knownResult(result.status) || (result.call_id !== undefined && !copilotCallId(result.call_id)))) return null;
  return { screen, tools: [...input.tools], ...(typeof campusId === 'string' ? { campus_id: campusId } : {}),
    ...(result ? { last_result: result as CopilotResult } : {}), ...(input.workflow_steps === true ? { workflow_steps: true } : {}),
    ...(input.building_selection === true ? { building_selection: true } : {}) };
}
