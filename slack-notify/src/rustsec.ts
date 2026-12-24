// The advisories of https://rustsec.org, as cargo audit and cargo deny write them.
import { cvssScore, rated } from '#slack-notify/cvss';
import type { Finding } from '#slack-notify/finding';
import type { Shape } from '#slack-notify/shape';
import { urlPart } from '#slack-notify/text';

export function readAdvisory(
  advisory: Shape,
): Pick<Finding, 'severity' | 'score' | 'ids' | 'url' | 'title'> {
  const id = advisory.at('id').filled();
  return {
    ...rated(cvssScore(advisory.maybe('cvss')?.text() ?? '')),
    ids: [id, ...(advisory.maybe('aliases')?.texts() ?? [])],
    url: `https://rustsec.org/advisories/${urlPart(id)}`,
    title: advisory.at('title').text(),
  };
}
