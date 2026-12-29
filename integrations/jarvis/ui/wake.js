// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// What a heard sentence means for the conversation. All of it is plain text from
// the speech recognition on this computer.

// "Jarvis" is no German word, so the recognition also spells it by ear.
const NAME = /(?<!\p{L})(?:(?:d?j|d?sch|t?sch|ch|dsh|sh|dj|y)[aäeo]h?r?(?:v|w|f|b)(?:i|e|ie|y)(?:s|ß|z)+|klarvis)(?!\p{L})/iu;
const words = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const GREETING = /^(?:(?:aye|ey|ah|er|herr|hey|he|hallo|hi|ok|okay|ja|so|also|bitte|guten morgen|guten abend|jarvis) ?)*$/;

/** Null when he is not addressed; otherwise what was asked of him, maybe "".
 * Only a name at the start or the end counts: "ich habe Jarvis installiert" is no order. */
export function calledFor(text) {
  const names = [...text.matchAll(new RegExp(NAME.source, "giu"))];
  if (!names.length) return null;
  const first = names[0], last = names.at(-1);
  const after = text.slice(last.index + last[0].length).replace(/^[\s,.!?:;-]+/, "").trim();
  if (GREETING.test(words(text.slice(0, first.index)))) {
    return names.length > 1 && !words(after) ? text.slice(first.index + first[0].length, last.index).replace(/^[\s,.!?:;-]+|[\s,]+$/g, "") : after;
  }
  if (words(after)) { // a new sentence that starts with his name
    return /[.!?]\s*$/.test(text.slice(0, last.index)) ? after : null;
  }
  return text.slice(0, first.index).replace(/[\s,]+$/, "").trim(); // "Wie spät ist es, Jarvis?"
}

export const isGoodbye = (text) =>
  /^(?:(?:nein|ok|okay|gut|vielen|jarvis|stop|stopp) )*(?:dank|danke(?: schön| dir)?|stopp?|halt|ruhe|sei still|das wars|das war s|das war es|tschüss|ende|schlaf(?: gut| weiter)?|abbrechen)(?: jarvis)?$/.test(words(text));

/** true or false for an open approval, null when it is neither. */
export function verdict(text) {
  const said = words(text).replace(/^jarvis /, "").replace(/ jarvis$/, "");
  if (/^(?:nein|nee|nö|no|ablehnen|abgelehnt|nicht|lass das|lass es|stopp?|abbrechen)(?: |$)/.test(said)) return false;
  if (/^(?:(?:ja|bitte) )*(?:erlauben|erlaubt|erlaube|erlaube es|ich erlaube es|mach das|mach es|mach)(?: bitte)?$/.test(said)) return true;
  return /^(?:(?:ja|jap|jep|yes|okay|ok|klar) ?)+$|^(?:ja|jo|jawohl|ja bitte|ja mach|mach|mach das|mach es|ok|okay|klar|gerne)$/.test(said) ? true : null;
}

/** What the recognition makes up when it hears music, steps or breathing. */
export const isNoise = (text) => /untertitel|amara\.org|fürs? (?:zuschauen|zusehen)/i.test(text) || !words(text);

const NOT_THERE = /(datei|ordner|notiz|liste|termin|erinner|mail|tabelle|dokument|programm|webseite|frage|passwort|bildschirm)/i;
/** Is this an order for the workshop, so that it has to open? */
export const isForWorld = (text) => !NOT_THERE.test(text) && [
  /^(?:bitte |kannst du |könntest du )*(?:bau|erstell|erschaff|konstruier)/i,
  /^(?:bitte |kannst du |könntest du )*(?:zeichne|male?) (?:mir|uns|ein|einen|eine|den|die|das) /i,
  /(?:route|weg|fahr\p{L}*).* (?:nach|zu|zum|zur) \p{L}/iu,
  /^zeig\p{L}* .*(?:\b(?:karte|bild|foto)\b|google maps)/iu,
  /^wo liegt /i,
].some((r) => r.test(text));
/** Something to build, for which the language model has to think of the parts itself. */
export const isToBuild = (text) => /^(?:bitte |kannst du |könntest du )*(?:bau|erstell|erschaff|konstruier)/i.test(text) && !NOT_THERE.test(text);
