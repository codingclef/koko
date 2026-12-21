// Pure lease code, shared by the browser cache. It never grants access to a photo.
export const PHOTO_LEASE_MS = 50_000;
export const PHOTO_RECHECK_MS = 45_000;

/** A late read or HEAD cannot revive a closed lease. Response time never extends its deadline. */
export function createPhotoReadLease(now, schedule, cancel, expired) {
  let live=true, deadline=null, alarm=null;
  function close() {
    live=false;
    if (alarm!==null) cancel(alarm);
    alarm=null;
  }
  function expire() {
    if (!live) return;
    close();
    expired();
  }
  function current() {
    return live && deadline!==null && now()<deadline;
  }
  function acceptStartedAt(startedAt) {
    if (!live) return false;
    const at=now(), next=startedAt+PHOTO_LEASE_MS;
    if (!Number.isFinite(startedAt) || startedAt>at || next<=at ||
        (deadline!==null && at>=deadline)) {
      expire();
      return false;
    }
    if (alarm!==null) cancel(alarm);
    deadline=next;
    const expected=next;
    alarm=schedule(() => {
      // A timer from an older generation cannot expire or re-enable a new lease.
      if (live && deadline===expected) expire();
    },Math.max(0,next-at));
    return true;
  }
  return { acceptStartedAt, current, close };
}
