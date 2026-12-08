// Taking a Radio off a Channel from the Channel's card (#635): DELETE
// /portal/api/channels/<ref>/members/<radio ref>, which closes its connection to the
// Channel if it is on it now, and leaves it paired.
//
// A Radio that follows a Person's Channels (#340) has no Channels of its own to change, so
// the service refuses it (409). Its Remove… asks to unlink it first: unlinked, it keeps the
// Channels it has as its own, and then comes off this one. A Person with no role can be
// taken off the Channel instead, on the People tab; an Owner or Admin has every Channel.
import { named } from "../talk/talk-names.js?v=636-last-used";

/** Whether the signed-in Person's role may take a Radio off a Channel: Owners and Admins. */
export function mayTakeOff(role) {
  return role === "owner" || role === "admin";
}

/**
 * The confirm for taking `radio` (a Member, {name, person}) off the Channel `channel`:
 * {text, yes, unlink}. `role` is the role of the Person it follows, when known; `others`,
 * how many other Channels it is on, when known: with none it goes back to its pairing screen.
 */
export function takeOffConfirm(radio, channel, role, others) {
  const last = others === 0 ? " It has no other Channel, so it goes back to its pairing screen until it's added to one." : "";
  if (!radio.person) {
    return { text: [...named`Take ${radio.name} off #${channel}? It leaves the Channel now, and stays paired.`, ...(last ? [last] : [])], yes: "Remove", unlink: false };
  }
  const who = radio.person;
  const text = [
    ...named`${radio.name} follows `,
    `${who}'s Channels, so it can't leave #`,
    ...named`${channel} on its own. Unlink it and take it off #${channel}? `,
    `It stays paired, keeps its other Channels as its own, and stops following ${who}.${last}`,
  ];
  if (role === "none") text.push(` Or keep it linked: take ${who} off #`, { name: channel }, " on the People tab.");
  else if (role === "owner" || role === "admin") text.push(` ${who} is ${role === "owner" ? "an Owner" : "an Admin"}, who has every Channel, so unlinking is the only way.`);
  return { text, yes: "Unlink and remove", unlink: true };
}

/** What the page says once the Radio is off the Channel. */
export function tookOffText(radio, channel) {
  return radio.person
    ? [...named`Unlinked ${radio.name} from `, `${radio.person} and took it off `, ...named`${channel}. It stays paired.`]
    : named`Took ${radio.name} off ${channel}. It stays paired.`;
}
