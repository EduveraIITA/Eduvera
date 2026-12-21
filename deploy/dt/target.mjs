export const TARGET = Object.freeze({
  repository: 'EduveraIITA/Eduvera', repositoryId: '1361145323', ownerId: '328263463',
  ref: 'refs/heads/codex/campus-digital-twin', project: 'eduera-511111', region: 'asia-south1',
  workflowRef: 'EduveraIITA/Eduvera/.github/workflows/digital-twin-deploy.yml@refs/heads/codex/campus-digital-twin',
  service: 'thatcampus-dt', job: 'thatcampus-dt-migrate',
  image: 'asia-south1-docker.pkg.dev/eduera-511111/thatcampus-dt/app',
  origin: 'https://app2.thatcampus.com', cookie: 'thatcampus_dt_session',
  sqlInstance: 'eduera-511111:asia-south1:eduera-db',
  wifProvider: 'projects/367469594690/locations/global/workloadIdentityPools/github-dt/providers/github',
  filesBucket: 'eduera-511111-thatcampus-dt-files', filesMount: '/app/storage/leave-documents',
  sourceStaging: 'gs://eduera-511111-thatcampus-dt-build/sources',
  candidateTag: 'dt-candidate',
});
