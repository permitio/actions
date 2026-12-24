// A message that the workflow words itself: a failed check, a deployment, a result of a script.
import {
  COMMON_KEYS,
  optionalText,
  readEmoji,
  readFields,
  readFooter,
  readLevel,
  readLists,
  readMentions,
} from '#slack-notify/common';
import { formatHeader, withoutBold } from '#slack-notify/format';
import { type BuildMessage, EMOJI } from '#slack-notify/message';

export const KEYS = [
  ...COMMON_KEYS,
  'level',
  'emoji',
  'title',
  'text',
  'fields',
  'lists',
  'closing',
];

export const notice: BuildMessage = (config, { scope }) => {
  config.only(KEYS);
  const level = readLevel(scope, config);
  const emoji = readEmoji(scope, config) ?? EMOJI[level];
  const title = optionalText(scope, config, 'title');
  const text =
    optionalText(scope, config, 'text') ??
    config.at('text').fail('is empty once its values are filled in');
  const mentions = readMentions(scope, config, level);
  const closing = optionalText(scope, config, 'closing');
  return {
    kind: 'post',
    what: 'the notice',
    level,
    complete: true,
    content: {
      header: title === null ? null : `${emoji} ${formatHeader(scope, config.at('title').text())}`,
      text: withoutBold(`${emoji} ${title ?? text}`),
      opening: [`${title === null ? `${emoji} ` : ''}${text}${mentions}`],
      groups: [{ title: '', fields: readFields(scope, config) }],
      lists: readLists(scope, config),
      closing: closing === null ? [] : [closing],
      footer: readFooter(scope, config),
    },
  };
};
