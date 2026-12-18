import { SALES_DEMO_ORIGIN } from './sales-demo-origin';

export const salesDemoIds = ['coaching', 'school', 'engineering'] as const;
export type SalesDemoId = typeof salesDemoIds[number];
export type SalesDemoRole = 'admin' | 'staff' | 'student' | 'guardian' | 'member';
export interface SalesDemoAccount { id: string; label: string; role: SalesDemoRole }
export interface SalesDemoOption { id: SalesDemoId; label: string; available: boolean; accounts: SalesDemoAccount[] }
export interface SalesDemoUnlock { grant: string; expires_at: string; demos: SalesDemoOption[] }
export interface SalesDemoSelection { grant: string; demo_id: SalesDemoId; account_id: string }

export function salesDemoEntryOrigin(origin: string, development = false): boolean {
  if (origin === SALES_DEMO_ORIGIN) return true;
  if (!development) return false;
  try {
    const url = new URL(origin);
    return url.origin === origin && ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname);
  } catch { return false; }
}

export function assertSalesDemoEntry(origin: string, development: boolean) {
  if (!salesDemoEntryOrigin(origin, development)) throw new Error('Open the dedicated Sales demo to continue.');
}

export function salesPinInput(value: string): string { return value.replace(/[^0-9]/g, '').slice(0, 4); }

function record(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const text = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0 && value.length <= 80;
const role = (value: unknown): value is SalesDemoRole => typeof value === 'string' && ['admin', 'staff', 'student', 'guardian', 'member'].includes(value);
const slug = (value: unknown): value is string => typeof value === 'string' && /^[a-z][a-z0-9_-]{0,39}$/.test(value);

export function confirmedSalesDemoUnlock(value: unknown, now = Date.now()): SalesDemoUnlock {
  const input = record(value);
  const invalid = () => new Error('The demo catalogue could not be confirmed. Enter your PIN again.');
  if (!input || typeof input.grant !== 'string' || !input.grant || input.grant.length > 1024
    || typeof input.expires_at !== 'string' || !Number.isFinite(Date.parse(input.expires_at)) || Date.parse(input.expires_at) <= now
    || !Array.isArray(input.demos) || input.demos.length !== salesDemoIds.length) throw invalid();
  const catalogue = input.demos;
  const demos = salesDemoIds.map(id => {
    const demo = record(catalogue.find((item: unknown) => record(item)?.id === id));
    if (!demo || !text(demo.label) || typeof demo.available !== 'boolean' || !Array.isArray(demo.accounts) || demo.accounts.length > 30) throw invalid();
    const accounts = demo.accounts.map((value: unknown) => {
      const account = record(value);
      if (!account || !slug(account.id) || !text(account.label) || !role(account.role)) throw invalid();
      return { id: account.id, label: account.label, role: account.role };
    });
    if (new Set(accounts.map(account => account.id)).size !== accounts.length || (!demo.available && accounts.length > 0) || (demo.available && !accounts.length)) throw invalid();
    return { id, label: demo.label, available: demo.available, accounts };
  });
  return { grant: input.grant, expires_at: input.expires_at, demos };
}

export function confirmedSalesDemoSelection(response: unknown, selection: SalesDemoSelection) {
  const wire = record(response), echo = record(wire?.sales_demo_selection);
  if (!echo || echo.demo_id !== selection.demo_id || echo.account_id !== selection.account_id || wire?.mfa_required === true || wire?.public_demo === true) {
    throw new Error('The server did not confirm the selected demo account.');
  }
}

export const salesDemoRoleLabels: Record<SalesDemoRole, string> = {
  admin: 'Administrator', staff: 'Staff', student: 'Student', guardian: 'Guardian', member: 'Member',
};
