import { assertWorkspaceManifestContext, normalizeWorkspaceManifest } from '../../../packages/contracts/src/workspace-normalizer';
import { useSession } from '../auth/SessionProvider';
import { useApi } from './query';

export function useEnrollmentAcademicSetup(schoolId: string, check: boolean) {
  const session = useSession();
  const query = useApi<unknown>(check ? '/api/v1/workspace' : null);
  let available = false;
  if (check && query.isSuccess && !query.isError && session.user) {
    try {
      const manifest = assertWorkspaceManifestContext(normalizeWorkspaceManifest(query.data),
        { actorUserId: session.user.id, institutionId: schoolId, environment: session.environment });
      available = manifest.more.setup.some(entry => entry.key === 'institution' && entry.href === '/more/setup/institution');
    } catch { /* The setup owner must be confirmed before offering the link. */ }
  }
  return { available, pending: check && query.isPending };
}
