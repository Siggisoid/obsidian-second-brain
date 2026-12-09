import { describe, expect, it } from 'vitest';
import { cleanInput, evaluate, matchApp, normalizeChord, parseIntent, toExpression, type AppInfo } from '../src/assistant/intents';

const APPS: AppInfo[] = [
  { id: 'notes', name: 'Notizen' },
  { id: 'files', name: 'Dateien' },
  { id: 'gallery', name: 'Galerie' },
  { id: 'settings', name: 'Einstellungen' },
  { id: 'studio3d', name: '3D Studio' },
  { id: 'airmusic', name: 'AIR Music Studio' },
  { id: 'handcontrol', name: 'Handsteuerung' },
];

describe('math', () => {
  it('evaluates with precedence and parentheses', () => {
    expect(evaluate('2+3*4')).toBe(14);
    expect(evaluate('(2+3)*4')).toBe(20);
    expect(evaluate('2^10')).toBe(1024);
    expect(evaluate('-3+5')).toBe(2);
    expect(evaluate('sqrt 16')).toBe(4);
  });
  it('rejects anything that is not arithmetic', () => {
    expect(evaluate('alert(1)')).toBeNull();
    expect(evaluate('2+')).toBeNull();
    expect(evaluate('')).toBeNull();
    expect(evaluate('1/0')).toBeNull();
  });
  it('translates spoken German', () => {
    expect(evaluate(toExpression('12 mal 7'))).toBe(84);
    expect(evaluate(toExpression('15 Prozent von 80'))).toBe(12);
    expect(evaluate(toExpression('100 geteilt durch 8'))).toBe(12.5);
    expect(evaluate(toExpression('2,5 plus 1,5'))).toBe(4);
  });
});

describe('parseIntent', () => {
  const p = (t: string) => parseIntent(t, APPS);
  it('strips politeness', () => {
    expect(cleanInput('Bitte öffne die Notizen bitte!')).toBe('öffne die Notizen');
    expect(cleanInput('Kannst du mir bitte helfen?')).toBe('helfen');
  });
  it('opens and closes apps, with and without umlauts', () => {
    expect(p('Öffne die Notizen')).toEqual({ kind: 'openApp', appId: 'notes', target: 'die Notizen' });
    expect(p('oeffne galerie')).toMatchObject({ kind: 'openApp', appId: 'gallery' });
    expect(p('Starte das 3D Studio')).toMatchObject({ kind: 'openApp', appId: 'studio3d' });
    expect(p('Schließe die Galerie')).toMatchObject({ kind: 'closeApp', appId: 'gallery' });
    expect(p('schliesse alle fenster')).toEqual({ kind: 'closeAll' });
    expect(p('Öffne Fantasieprogramm')).toMatchObject({ kind: 'openApp', appId: null });
  });
  it('handles window, theme and volume commands', () => {
    expect(p('Ordne die Fenster an')).toEqual({ kind: 'tile' });
    expect(p('Zeig den Desktop')).toEqual({ kind: 'minimizeAll' });
    expect(p('Dunkles Design')).toEqual({ kind: 'theme', mode: 'dark' });
    expect(p('Light Mode an')).toEqual({ kind: 'theme', mode: 'light' });
    expect(p('Lautstärke auf 40 Prozent')).toEqual({ kind: 'volume', percent: 40 });
    expect(p('leiser')).toEqual({ kind: 'volume', delta: -15 });
    expect(p('Ton aus')).toEqual({ kind: 'volume', percent: 0 });
  });
  it('controls hands and the wake word', () => {
    expect(p('Starte die Handsteuerung')).toEqual({ kind: 'hands', on: true });
    expect(p('Handsteuerung aus')).toEqual({ kind: 'hands', on: false });
    expect(p('Öffne die Handsteuerung')).toMatchObject({ kind: 'openApp', appId: 'handcontrol' });
    expect(p('Wake Word an')).toEqual({ kind: 'wakeWord', on: true });
  });
  it('creates notes and timers', () => {
    expect(p('Notiz: Milch kaufen')).toMatchObject({ kind: 'note', text: 'Milch kaufen' });
    expect(p('Erstelle eine Notiz mit dem Titel Einkauf')).toEqual({ kind: 'note', title: 'Einkauf', text: '' });
    expect(p('Neue Notiz Ideen: Urlaub planen')).toEqual({ kind: 'note', title: 'Ideen', text: 'Urlaub planen' });
    expect(p('Timer 5 Minuten für Tee')).toEqual({ kind: 'timer', seconds: 300, label: 'Tee' });
    expect(p('Stelle einen Timer auf 30 Sekunden')).toMatchObject({ kind: 'timer', seconds: 30 });
    expect(p('Erinnere mich in zwei Stunden an den Anruf')).toEqual({ kind: 'timer', seconds: 7200, label: 'Anruf' });
  });
  it('answers arithmetic, time and date offline', () => {
    expect(p('Was ist 12 mal 7?')).toMatchObject({ kind: 'math', value: 84 });
    expect(p('Wie spät ist es?')).toEqual({ kind: 'time' });
    expect(p('Welches Datum ist heute')).toEqual({ kind: 'date' });
  });
  it('maps music and 3D commands to actions', () => {
    expect(p('Spiele C-Dur')).toMatchObject({ kind: 'action', id: 'music.playChord', params: { chord: 'C' } });
    expect(p('Spiele a-Moll')).toMatchObject({ params: { chord: 'Am' } });
    expect(p('Spiel den Akkord G7')).toMatchObject({ params: { chord: 'G7' } });
    expect(p('Spiele die Note c4')).toMatchObject({ kind: 'action', id: 'music.playNote', params: { note: 'C4' } });
    expect(p('Tempo 120')).toMatchObject({ kind: 'action', id: 'music.setTempo', params: { bpm: 120 } });
    expect(p('Öffne das Klavier')).toMatchObject({ kind: 'action', id: 'music.openInstrument', params: { instrument: 'piano' } });
    expect(p('Füge einen Würfel hinzu')).toMatchObject({ kind: 'action', id: 'studio3d.addObject', params: { type: 'cube' } });
    expect(p('erstelle eine Kugel')).toMatchObject({ params: { type: 'sphere' } });
  });
  it('recognises safety commands first', () => {
    expect(p('Not-Aus')).toEqual({ kind: 'killSwitch' });
    expect(p('Stopp alles')).toEqual({ kind: 'killSwitch' });
    expect(p('Stopp')).toEqual({ kind: 'stop' });
  });
  it('routes knowledge questions to research', () => {
    expect(p('Recherchiere Quantencomputer')).toEqual({ kind: 'research', query: 'Quantencomputer' });
    expect(p('Was ist ein Quasar?')).toEqual({ kind: 'question', query: 'ein Quasar' });
    expect(p('Suche Datei Rechnung')).toEqual({ kind: 'searchFiles', query: 'Rechnung' });
    // Creative writing goes to the AI, "schreib auf" is a note.
    expect(p('Schreib mir ein Gedicht über den Herbst')).toEqual({ kind: 'none' });
    expect(p('Schreib auf: Zahnarzt am Montag')).toMatchObject({ kind: 'note', text: 'Zahnarzt am Montag' });
    expect(p('Formuliere eine höfliche E-Mail an meinen Vermieter')).toEqual({ kind: 'none' });
  });
  it('opens settings sections', () => {
    expect(p('Öffne die Einstellungen für KI')).toEqual({ kind: 'settings', tab: 'ai' });
    expect(p('Einstellungen')).toEqual({ kind: 'settings', tab: null });
  });
});

describe('helpers', () => {
  it('matches apps by synonyms', () => {
    expect(matchApp('die Fotos', APPS)).toBe('gallery');
    expect(matchApp('Dateimanager', APPS)).toBe('files');
    expect(matchApp('xyz', APPS)).toBeNull();
  });
  it('normalises German chord names', () => {
    expect(normalizeChord('C-Dur')).toBe('C');
    expect(normalizeChord('fis moll')).toBe('F#m');
    expect(normalizeChord('H')).toBe('B');
    expect(normalizeChord('B')).toBe('Bb');
    expect(normalizeChord('Es-Dur')).toBe('Eb');
    expect(normalizeChord('Gmaj7')).toBe('Gmaj7');
  });
});
