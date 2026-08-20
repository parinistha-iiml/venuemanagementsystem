// Local (not UTC) yyyy-mm-dd for today, matching what an <input type="date">
// value looks like. Used as min= on date pickers across the app (new
// booking, modify booking, venue blocks) so the native control itself keeps
// past dates out of the picker, rather than each form re-deriving this and
// risking a UTC/local mismatch near midnight.
export function todayDateStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Same, but as a full yyyy-mm-ddTHH:mm string for <input type="datetime-local">.
export function nowDateTimeLocalStr() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}
