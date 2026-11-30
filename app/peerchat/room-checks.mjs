import { msg } from '../i18n/i18n.mjs'

/**
 * @typedef {{
 *   abuseFilter: boolean,
 *   nsfwFilter: boolean,
 *   adultDomainFilter: boolean,
 *   explicitMediaFilter: boolean,
 *   graphicMediaFilter: boolean
 * }} RoomChecks
 */

// The checks a group's creator turns on or off, in the order the create form,
// Edit room and Room info show them. All on in a new group. The settings and
// what they do are in backend/peerchat/moderation.mjs, which keeps the ones
// marked keptOnInRepublic on in P2P Republic.
/** @type {ReadonlyArray<{ key: keyof RoomChecks, label: string, detail: string, on: string, off: string, keptOnInRepublic?: boolean }>} */
export const ROOM_CHECKS = Object.freeze([
  {
    key: 'abuseFilter',
    label: msg('Abuse filter'),
    detail: msg('Block threats and targeted harassment'),
    on: msg('Abuse filter: On'),
    off: msg('Abuse filter: Off')
  },
  {
    key: 'nsfwFilter',
    label: msg('Profanity & slurs'),
    detail: msg('Filter the shared PeerChat word list'),
    on: msg('Profanity & slurs: On'),
    off: msg('Profanity & slurs: Off')
  },
  {
    key: 'adultDomainFilter',
    label: msg('Adult links'),
    detail: msg('Block links to adult sites'),
    on: msg('Adult links: On'),
    off: msg('Adult links: Off'),
    keptOnInRepublic: true
  },
  {
    key: 'explicitMediaFilter',
    label: msg('Explicit pictures'),
    detail: msg('Refuse explicit pictures before they are sent'),
    on: msg('Explicit pictures: On'),
    off: msg('Explicit pictures: Off'),
    keptOnInRepublic: true
  },
  {
    key: 'graphicMediaFilter',
    label: msg('Violent or graphic pictures'),
    detail: msg('Refuse violent or graphic pictures before they are sent'),
    on: msg('Violent or graphic pictures: On'),
    off: msg('Violent or graphic pictures: Off'),
    keptOnInRepublic: true
  }
])

/**
 * A room's checks, each on unless it was turned off. A room from before a
 * check existed has it on.
 * @param {Partial<RoomChecks> | null | undefined} moderation
 * @returns {RoomChecks}
 */
export function roomChecksOf (moderation) {
  return /** @type {RoomChecks} */ (Object.fromEntries(ROOM_CHECKS.map(({ key }) => [key, moderation?.[key] !== false])))
}
