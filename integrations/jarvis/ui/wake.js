// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// What a heard sentence means for the conversation. All of it is plain text from
// the speech recognition on this computer.

// "Jarvis" is no German word, so the recognition also spells it by ear.
const NAME = /(?<!\p{L})(?:(?:d?j|d?sch|t?sch|ch|dsh|sh|dj|y)[aäeo]h?r?(?:v|w|f|b)(?:i|e|ie|y)(?:s|ß|z)+)(?!\p{L})/iu;
const words = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Null without his name; otherwise what was asked of him, maybe "". */
export function calledFor(text) {
  const name = NAME.exec(text);
  if (!name) return null;
  const after = text.slice(name.index + name[0].length).replace(/^[\s,.!?:;-]+/, "").trim();
  if (words(after)) return after;
  // "Wie spät ist es, Jarvis?"
  const before = text.slice(0, name.index).replace(/[\s,]+$/, "").trim();
  return /^(?:(?:hey|he|hallo|hi|ok|okay|ja|guten morgen|guten abend) ?)*$/.test(words(before)) ? "" : before;
}

export const isGoodbye = (text) =>
  /^(?:(?:nein|ok|okay|gut|vielen|jarvis) )*(?:dank|danke(?: schön| dir)?|stopp?|halt|ruhe|sei still|das wars|das war s|das war es|tschüss|ende|schlaf(?: gut| weiter)?|abbrechen)(?: jarvis)?$/.test(words(text));

/** true or false for an open approval, null when it is neither. A shell command
 * or a file change needs the word itself: a stray "ja" must not start one. */
export function verdict(text, strict) {
  const said = words(text).replace(/^jarvis /, "").replace(/ jarvis$/, "");
  if (/^(?:nein|ablehnen|abgelehnt|nicht|lass das|lass es|stopp?|abbrechen)(?: |$)/.test(said)) return false;
  if (/^(?:ja )?(?:erlauben|erlaubt|erlaube es|ich erlaube es)$/.test(said)) return true;
  return !strict && /^(?:ja|jo|jawohl|ja bitte|ja mach|mach|mach das|mach es|ok|okay|klar|gerne)$/.test(said) ? true : null;
}

/** What the recognition makes up when it hears music, steps or breathing. */
export const isNoise = (text) => /untertitel|amara\.org|fürs? (?:zuschauen|zusehen)/i.test(text) || !words(text);
