/** Local visual fixture only. Never interprets roster-provided image URLs. */
export function syntheticAttendancePreviewAllowed(development: boolean, platform: string, location: { hostname: string; search: string } | null): boolean {
  if (!development || platform !== 'web' || !location || !['localhost', '127.0.0.1', '[::1]'].includes(location.hostname)) return false;
  const flags = new URLSearchParams(location.search).getAll('syntheticAttendancePhotos');
  return flags.length === 1 && flags[0] === '1';
}

export function syntheticAttendancePortraits(value: unknown, scope: { schoolId: string; classId: string; date: string; learnerIds: readonly string[] }): Record<string, string> | null {
  if (!value || typeof value !== 'object') return null;
  const manifest = value as { schoolId?: unknown; classId?: unknown; date?: unknown; students?: unknown };
  if (manifest.schoolId !== scope.schoolId || manifest.classId !== scope.classId || manifest.date !== scope.date || !Array.isArray(manifest.students) || manifest.students.length !== 50 || scope.learnerIds.length !== 50) return null;
  const expected = new Set(scope.learnerIds), portraits: Record<string, string> = Object.create(null), files = new Set<string>();
  if (expected.size !== 50) return null;
  for (const student of manifest.students) {
    if (!student || typeof student !== 'object' || typeof student.id !== 'string' || !expected.has(student.id) || portraits[student.id] || typeof student.image !== 'string' || !/^(0[1-9]|[1-4][0-9]|50)\.jpg$/.test(student.image) || files.has(student.image)) return null;
    portraits[student.id] = `/test-fixtures/attendance-50/${student.image}`; files.add(student.image);
  }
  return portraits;
}
