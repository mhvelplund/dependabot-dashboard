/** A bigger data set, for paging and for judging speed. */
import { SEVERITIES, type RepoResult } from '../src/shared/model.ts';
import { alert, on, repository } from './build.ts';

export function largeResults(alertCount = 1000): RepoResult[] {
  const repoNames = Array.from({ length: 30 }, (_, i) => `sample-org/service-${String(i + 1).padStart(2, '0')}`);
  const alerts = Array.from({ length: alertCount }, (_, i) =>
    alert({
      kind: 'dependabot',
      repo: repoNames[i % repoNames.length]!,
      ref: String(i + 1),
      title: `Sample issue ${i % 400} in library-${i % 120}`,
      severity: SEVERITIES[i % 4]!,
      cvss: Math.round((3 + (i % 70) / 10) * 10) / 10,
      package: `library-${i % 120} 1.${i % 9}.0`,
      fixVersion: i % 11 === 0 ? null : `1.${(i % 9) + 1}.0`,
      openedAt: on((i % 10) + 1, (i % 28) + 1),
    }),
  );
  return repoNames.map((name, i) => repository(name, i % 3 === 0 ? 'public' : 'private', alerts));
}
