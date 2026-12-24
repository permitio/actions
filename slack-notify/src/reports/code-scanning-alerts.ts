// `gh api --paginate 'repos/octo/example/code-scanning/alerts?state=open'`
import { readAlerts, readRating } from '#slack-notify/alerts';
import type { Finding, Report, ReportFormat } from '#slack-notify/finding';
import type { Shape } from '#slack-notify/shape';
import { plural } from '#slack-notify/text';

/** What a tool that is not about security calls its findings. */
const LEVELS = ['error', 'warning', 'note', 'none'] as const;

/** An alert has a severity as a security finding, or only a level that its tool gave. */
function ratingOf(rule: Shape): Pick<Finding, 'severity' | 'level'> & { readonly text: string } {
  const security = rule.maybe('security_severity_level');
  if (security !== null) {
    return { ...readRating(security), text: '' };
  }
  const given = rule.maybe('severity')?.value ?? 'none';
  const level = LEVELS.find((known) => known === given);
  if (level === undefined) {
    return { severity: 'UNKNOWN', level: 'alert', text: ', with an unknown level' };
  }
  if (level === 'none') {
    return { severity: 'UNKNOWN', text: '' };
  }
  return {
    severity: 'UNKNOWN',
    level: level === 'error' ? 'alert' : 'notice',
    text: `, level ${level}`,
  };
}

function toolOf(alert: Shape): string {
  return alert.maybe('tool')?.maybe('name')?.text().trim() ?? '';
}

function readFinding(alert: Shape): Finding {
  const rule = alert.at('rule');
  const { text, ...rating } = ratingOf(rule);
  const id = rule.maybe('id')?.text() ?? '';
  const title = rule.maybe('description')?.text() ?? '';
  const location = alert.maybe('most_recent_instance')?.maybe('location');
  const path = location?.maybe('path')?.text() ?? '';
  const line = location?.maybe('start_line')?.count();
  return {
    ...rating,
    score: null,
    ids: [id].filter(Boolean),
    url: alert.at('html_url').filled(),
    // Docker Scout and others describe a rule by its ID alone.
    title: title === id ? '' : title,
    package: '',
    installed: [],
    advice: `reported by ${toolOf(alert) || 'an unknown tool'}${text}`,
    where: path === '' ? [] : [line === undefined ? path : `${path}:${line}`],
  };
}

/**
 * `"covered-tools": ["Trivy"]` names the tools whose alerts another part of the message has. They
 * are a notice with their number, not findings.
 */
function read(content: string, part: Shape): Report {
  const { open, text } = readAlerts(content);
  const tools = (part.maybe('covered-tools')?.texts() ?? []).map((tool) => tool.trim());
  const names = new Set(tools.map((tool) => tool.toLowerCase()));
  const own = open.filter((alert) => !names.has(toolOf(alert).toLowerCase()));
  const covered = open.length - own.length;
  const alerts = plural(covered, 'open alert', 'open alerts');
  return {
    findings: own.map((alert) => readFinding(alert)),
    scanned: text,
    incomplete: '',
    notes:
      covered === 0 ? [] : [`${alerts} from ${tools.join(' or ')}, which another part reports`],
  };
}

export const codeScanningAlerts: ReportFormat = { keys: ['covered-tools'], read };
