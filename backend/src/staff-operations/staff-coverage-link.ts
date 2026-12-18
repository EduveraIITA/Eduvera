export function staffCoverageHref(taskId: string, revision: number | null): string {
  const search = new URLSearchParams({ coverage: taskId });
  if (revision !== null) search.set("coverage_revision", String(revision));
  return `/areas/responsibilities/coverage?${search.toString()}`;
}
