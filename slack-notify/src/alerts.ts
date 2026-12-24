// The lists of alerts of GitHub: https://docs.github.com/rest/dependabot/alerts and
// https://docs.github.com/rest/code-scanning
import type { Finding } from '#slack-notify/finding';
import { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';

const STATES = ['open', 'dismissed', 'auto_dismissed', 'fixed'] as const;
const SEVERITY = { critical: 'CRITICAL', high: 'HIGH', medium: 'MEDIUM', low: 'LOW' } as const;
const RATED = ['critical', 'high', 'medium', 'low'] as const;

interface Alerts {
  readonly open: readonly Shape[];
  /** `3 open alerts, 2 closed`. */
  readonly text: string;
}

/**
 * The alerts that `gh api --paginate` writes, with `--slurp` a list of pages. GitHub's answer to a
 * request that failed is an object in place of a page or of the list, so it is not read as one.
 */
export function readAlerts(content: string): Alerts {
  const items = Shape.parse(content, 'report').items();
  const isPaged = items.some((item) => item.isList());
  const alerts = isPaged ? items.flatMap((page) => page.items()) : items;
  const open = alerts.filter((alert) => alert.at('state').oneOf(STATES) === 'open');
  const closed = alerts.length - open.length;
  const text = plural(open.length, 'open alert', 'open alerts');
  return { open, text: closed === 0 ? text : `${text}, ${closed} closed` };
}

/**
 * A severity of GitHub; one that is absent is an alert that nobody rated. One that is not known
 * here can be the worst, so it alerts, and the other alerts of the report are still read.
 */
export function readRating(severity: Shape | null): Pick<Finding, 'severity' | 'level'> {
  if (severity === null) {
    return { severity: 'UNKNOWN' };
  }
  const rated = RATED.find((known) => known === severity.value);
  return rated === undefined
    ? { severity: 'UNKNOWN', level: 'alert' }
    : { severity: SEVERITY[rated] };
}
