// The origin that the browser gives a frame at `url`, for the tests that make an IPC sender by hand:
// scheme and host of an address that has them, "null" (as text) for any other, a file's included.
export function originOf(url: string): string {
  const at = /^([a-z-]+:\/\/[^/?#]+)(?:[/?#]|$)/.exec(url);
  return at === null || url.startsWith("file:") ? "null" : at[1]!;
}

/** Each shipped page's address, written out for the tests that make a sender by hand. */
export const PRESENTER_URL = "cbp-app://presenter/presenter.html";
export const LIST_URL = "cbp-app://list/classlist.html";
export const ROOM_URL = "cbp-app://room/room.html";
