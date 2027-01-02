// Author: Eugeniu Ghelbur and contributors, https://github.com/eugeniughelbur/obsidian-second-brain (MIT)
// What a heard sentence means for the conversation. All of it is plain text from
// the speech recognition on this computer.

// "Jarvis" is no German word, so the recognition also spells it by ear.
const NAME = /(?<!\p{L})(?:(?:d?j|d?sch|t?sch|ch|dsh|sh|dj|y)[aäeo]h?r?(?:v|w|f|b)(?:i|e|ie|y)(?:s|ß|z)+|(?:k?l|g|h|m|t?r|d)[aä]r?[vw]i(?:s|ß|z)+|[dt]?s?j[aä]r?[vw]i[ns]?t?)(?!\p{L})/iu;
const words = (text) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

const GREETING = /^(?:(?:aye|ey|ah|er|herr|hey|he|hallo|hi|ok|okay|ja|so|also|bitte|guten morgen|guten abend|jarvis) ?)*$/;

let alias = ""; // the name the user gave him, or the name of the AI that thinks for him
export const setName = (name) => { alias = words(name) === "jarvis" ? "" : words(name).replace(/ /g, "[^\\p{L}\\p{N}]+"); };

/** Null when he is not addressed; otherwise what was asked of him, maybe "".
 * Only a name at the start or the end counts: "ich habe Jarvis installiert" is no order. */
export function calledFor(heard) {
  const text = heard.replace(/^((?:\s*(?:hey|ok|okay|hallo|so|ja)[\s,]+)?\s*)java(?=[\s,])/i, "$1Jarvis"); // how dictation likes to write him
  const names = [...text.matchAll(new RegExp(alias ? `${NAME.source}|(?<!\\p{L})${alias}(?!\\p{L})` : NAME.source, "giu"))];
  if (!names.length) return null;
  const first = names[0], last = names.at(-1);
  if (/(?:^| )(?:mit|von|vom|für|über|bei|zu|an|der|den|dem|dein|mein|unser|ein|einen|heißt|dieser|diesen)$/.test(words(text.slice(0, first.index)))) return null; // "ich rede mit Jarvis"
  const after = text.slice(last.index + last[0].length).replace(/^[\s,.!?:;-]+/, "").trim();
  if (GREETING.test(words(text.slice(0, first.index)))) {
    if (/^(?:soll|hat|ist|wird|war|muss|macht|redet|antwortet|funktioniert|versteht|hört|spinnt|nervt|checkt) /.test(words(after)) && !/^\s*[,.!:]/.test(text.slice(last.index + last[0].length)) && !after.endsWith("?")) return null; // about him
    return names.length > 1 && !words(after) ? text.slice(first.index + first[0].length, last.index).replace(/^[\s,.!?:;-]+|[\s,]+$/g, "") : after;
  }
  if (words(after)) { // a new sentence that starts with his name
    return /[.!?]\s*$/.test(text.slice(0, last.index)) ? after : null;
  }
  return text.slice(0, first.index).replace(/[\s,]+$/, "").trim(); // "Wie spät ist es, Jarvis?"
}

/** His name is in there, but not where one calls somebody: "Kannst du mal Jarvis die Musik ausmachen". The small model judges then. */
export const mentions = (text) => NAME.test(text);

export const isGoodbye = (text) =>
  /^(?:(?:nein|nee|ja|ok|okay|gut|sehr|vielen|schon|alles|jarvis|stop|stopp|jetzt|bitte|und) )*(?:dank|danke(?: schön| dir)?|dankeschön|stopp?|halt|ruhe|pst+|sei (?:mal |jetzt |bitte )*(?:still|ruhig|leise)|hör (?:mal |jetzt |bitte )*auf(?: zu (?:reden|sprechen|labern))?|halt (?:die|deine) klappe|klappe|nicht jetzt|genug|(?:das )?reicht|egal|ist egal|gut|lass gut sein|vergiss es|das wars|das war s|das war es|tschüss|ende|schlaf(?: gut| weiter)?|abbrechen)(?: jarvis| jetzt)?$/.test(words(text));

/** Whatever he holds or plays has to end now, said with his name or without. */
export const isHalt = (text) => /^(?:(?:jarvis|java|ok|okay|ja|nein|jetzt|bitte|und|so|hey) )*(?:stopp?|halt|hör (?:\S+ ){0,2}auf(?: damit)?|aufhören|schluss|genug|abbrechen|ende|lass (?:\S+ )?los|loslassen)(?: (?:jarvis|java|jetzt|bitte|sofort|mal|damit|stopp?))*$/.test(words(text));

/** What the user wants instead: "Nee, nimm die andere" is a no and a new order. */
export const afterNo = (text) => text.replace(/^(?:(?:jarvis|nein|nee|nö|no|ablehnen|abbrechen|stopp?|lass das|lass mal|lass es|doch nicht|danke|bitte|warte|halt)(?!\p{L})[\s,.!]*)+/iu, "").trim();

/** true or false for an open approval, null when it is neither. */
export function verdict(text) {
  const said = words(text).replace(/^jarvis /, "").replace(/ jarvis$/, "");
  if (/^(?:nein|nee|nö|no|ablehnen|abgelehnt|nicht|lass das|lass es|stopp?|abbrechen)(?: |$)/.test(said)) return false;
  if (/^(?:(?:ja|bitte) )*(?:erlauben|erlaubt|erlaube|erlaube es|ich erlaube es|mach das|mach es|mach)(?: bitte)?$/.test(said)) return true;
  return /^(?:(?:ja|jap|jep|yes|okay|ok|klar) ?)+$|^(?:ja|jo|jawohl|ja bitte|ja mach|mach|mach das|mach es|ok|okay|klar|gerne)$/.test(said) ? true : null;
}

/** The user paused, but the sentence wants to go on: "Schreib Lukas, dass", "Mach das Licht und ähm". */
export const isUnfinished = (text) => /(?:\.\.\.|,|-)\s*$/.test(text) ||
  /(?:^| )(?:und|oder|aber|denn|dass|weil|wenn|ob|also|ähm?|öhm?|hm+|mit|für|von|vom|bei|beim|in|im|am|auf|zum|zur|nach|über|unter|der|die|den|dem|des|ein|eine|einen|einem|einer|mein|meine|meinen|meinem|meiner|ich|du|er|wie|was|wo|bitte noch|erinner mich)$/.test(words(text));

/** What the recognition makes up when it hears music, steps or breathing. */
export const isNoise = (text) => /untertitel|amara\.org|fürs? (?:zuschauen|zusehen)/i.test(text) || !words(text);

/** His own voice, caught by the microphone: most of the words are what he is saying right now. */
export function isEcho(text, spoken) {
  const heard = words(text).split(" "), own = new Set(words(spoken).split(" "));
  return heard.filter((w) => own.has(w)).length >= heard.length * 0.7;
}
