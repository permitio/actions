// The people whom a message pings, by the ID that Slack gives them.
import type { Shape } from '#slack-notify/shape';

/** The pattern of an ID, for a longer pattern. */
export const PERSON_ID = '[UW][A-Z0-9]{2,20}';
const PERSON = new RegExp(`^${PERSON_ID}$`, 'u');

export function isPerson(id: string): boolean {
  return PERSON.test(id);
}

/** The ID in the `slack` key of a file, or empty without one. */
export function readPerson(entry: Shape): string {
  const id = entry.maybe('slack')?.text() ?? '';
  return id === '' || isPerson(id) ? id : entry.at('slack').fail('is not the ID of a Slack user');
}
