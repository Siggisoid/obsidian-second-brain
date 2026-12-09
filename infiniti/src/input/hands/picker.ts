// Hand pickers for native controls whose popups browsers only open for a real
// mouse, touch or key input (select lists, colour and date inputs). The hand
// cursor opens the matching picker; src/shell/HandPicker.tsx draws it.
import { createStore } from '../../core/store';
import { pickerKind } from './assist';
import { setNativeValue } from './keyboard';

export type PickerKind = 'select' | 'color' | 'date';

export const pickerStore = createStore<{ el: HTMLSelectElement | HTMLInputElement | null; kind: PickerKind | null }>({ el: null, kind: null });

/** Open the hand picker for a control; returns false if it needs none. */
export function openPickerFor(el: Element): boolean {
  const kind = pickerKind(el);
  if (!kind) return false;
  pickerStore.set({ el: el as HTMLSelectElement | HTMLInputElement, kind });
  return true;
}

export function closePicker() {
  pickerStore.set({ el: null, kind: null });
}

/** Write a value into a native control the way a user edit would (React onChange fires). */
export function commitValue(el: HTMLSelectElement | HTMLInputElement, value: string) {
  if (el.value === value) return;
  setNativeValue(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Days of a month as a Monday-first grid (null = blank cell). */
export function monthGrid(year: number, month: number): (number | null)[] {
  const first = (new Date(year, month, 1).getDay() + 6) % 7;
  const days = new Date(year, month + 1, 0).getDate();
  const cells: (number | null)[] = Array.from({ length: first }, () => null);
  for (let d = 1; d <= days; d++) cells.push(d);
  while (cells.length % 7) cells.push(null);
  return cells;
}
