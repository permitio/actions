// Turns the mrkdwn of a message into the Markdown of a job summary.

const TOKEN = new RegExp(
  [
    /`(?<code>[^`\n]+)`/u,
    /<(?<url>https:[^|>]+)\|(?<label>[^>]+)>/u,
    /<@(?<person>\w+)>/u,
    /\*(?<bold>(?:`[^`\n]*`|[^*`\n])+)\*/u,
    /(?<![\w])_(?<italic>[^_\n]+)_(?![\w])/u,
    /(?<emoji>:[a-z0-9_+-]+:)/u,
  ]
    .map(({ source }) => source)
    .join('|'),
  'gu',
);
const SPECIAL = /[!#&*/:<>@[\\\]_`|~]/gu;
const BARE_DOMAIN = /www\./giu;

function decode(mrkdwn: string): string {
  return mrkdwn.replaceAll('&lt;', '<').replaceAll('&gt;', '>').replaceAll('&amp;', '&');
}

/** Text that Markdown shows as it is, without a link, a mention or HTML. */
function plainText(mrkdwn: string): string {
  return decode(mrkdwn)
    .replaceAll(SPECIAL, String.raw`\$&`)
    .replaceAll(BARE_DOMAIN, String.raw`www\.`);
}

function token(groups: Readonly<Record<string, string | undefined>>): string {
  const { code, url, label, bold, italic, emoji } = groups;
  if (code !== undefined) {
    return `\`${decode(code)}\``;
  }
  if (url !== undefined) {
    return `[${toMarkdown(label ?? '')}](<${decode(url)}>)`;
  }
  if (bold !== undefined) {
    return `**${toMarkdown(bold)}**`;
  }
  if (italic !== undefined) {
    return `_${toMarkdown(italic)}_`;
  }
  // A person is pinged in Slack only.
  return emoji ?? '';
}

export function toMarkdown(mrkdwn: string): string {
  let markdown = '';
  let end = 0;
  for (const match of mrkdwn.matchAll(TOKEN)) {
    markdown += plainText(mrkdwn.slice(end, match.index)) + token(match.groups ?? {});
    end = match.index + match[0].length;
  }
  return markdown + plainText(mrkdwn.slice(end));
}
