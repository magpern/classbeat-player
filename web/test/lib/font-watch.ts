// What a phone page's fonts have done, for the checks (issues #1176, #1188): how many batches of
// font loads began and ended, and how many "loadingdone" listeners the page holds. Runs in the page
// before its own script, so no event is missed.

export interface FontWatch {
  begun: number;
  ended: number;
  readonly listeners: Set<unknown>;
}

export function watchFonts(): void {
  const fonts = document.fonts;
  const watch: FontWatch = { begun: 0, ended: 0, listeners: new Set() };
  (globalThis as unknown as { __fonts: FontWatch }).__fonts = watch;
  const add = fonts.addEventListener.bind(fonts);
  const remove = fonts.removeEventListener.bind(fonts);
  add("loading", () => void watch.begun++);
  add("loadingdone", () => void watch.ended++);
  fonts.addEventListener = ((type: string, listener: EventListener, options?: boolean | AddEventListenerOptions) => {
    if (type === "loadingdone") watch.listeners.add(listener);
    add(type, listener, options);
  }) as typeof fonts.addEventListener;
  fonts.removeEventListener = ((type: string, listener: EventListener, options?: boolean | EventListenerOptions) => {
    if (type === "loadingdone") watch.listeners.delete(listener);
    remove(type, listener, options);
  }) as typeof fonts.removeEventListener;
}
