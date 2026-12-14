// ni-desktop-ui — where the desktop's site frame is (review finding 7). A site's page loads in a frame of its own
// origin (nisite://<host>/…), and the window's navigation hook tells the interface each time a frame goes to a site's
// page (`page` events). The hook can't tell the site frame from frames inside it (an iframe counter, a frameset's
// frames), so its events are hints: the Go to bar takes one only when the site frame's own load follows it, and never
// one that was a frame inside a page before.
//
// What the frame element shows of its load, without reading the page (it is another origin): that its own document
// loaded, and how many frames that document has. Its own navigation starts before those frames can start theirs, so
// its hint comes before theirs; a frame inside the page before may have moved before it. Hints that no load of the
// frame's own followed were frames inside the page.

/** A `page` event: where a frame went ("bob.ltc/about.html"), and its URL in the site's own origin. */
export interface PageHint {
  location: string;
  url: string;
}

/**
 * A frame URL as it is compared: no query or fragment, a folder's index.html as the folder, and Windows's
 * http://nisite.<host>/ as the nisite://<host>/ the hook's events name.
 */
export function frameUrl(url: string): string {
  return url.replace(/^http:\/\/nisite\./i, 'nisite://').replace(/[?#].*$/, '').replace(/\/index\.html$/i, '/');
}

/**
 * The hint that is the frame's own page, of those since its last load: the one the frames of the new page follow
 * (`children` of them), or the first after it that wasn't a frame inside a page before; null when none can be.
 */
export function framePage(hints: readonly PageHint[], children: number, nested: ReadonlySet<string>): PageHint | null {
  for (let i = Math.max(0, hints.length - 1 - Math.max(0, children)); i < hints.length; i++) {
    if (!nested.has(frameUrl(hints[i]!.url))) return hints[i]!;
  }
  return null;
}

/** The hints of one site frame, from its first load to the last: which page it is on. */
export class FrameFollower {
  private hints: PageHint[] = [];
  private readonly nested = new Set<string>();
  private expected: string | null = null;

  /** A `page` event. */
  hint(h: PageHint): void {
    this.hints.push(h);
  }

  /** The app sends the frame to `url` itself: its next load is that page, whatever the hints say. */
  expect(url: string): void {
    this.expected = frameUrl(url);
    this.hints = [];
  }

  /**
   * The frame element's own load, its document holding `children` frames: the hint that is its page, when it moved
   * by itself (a link in it), else null. Every other hint since the last load was a frame inside a page.
   */
  loaded(children: number): PageHint | null {
    const expected = this.expected;
    this.expected = null;
    const pick = expected === null ? framePage(this.hints, children, this.nested) : null;
    for (const h of this.hints) {
      const u = frameUrl(h.url);
      if (h !== pick && u !== expected) this.nested.add(u);
    }
    this.hints = [];
    return pick;
  }
}
