// ni-desktop-ui — Help, as the browser's own page (about:help, so it has an address you can type and bookmark):
// Getting Started, How do I share my site?, How do I find sites?, and the keys. The Help menu opens each topic. The
// Keyboard Shortcuts sheet lists the browser's keys and the app's, the way Netscape's Help listed them.

import { type ReactNode, useEffect } from 'react';
import { browseHref, browseTo, START } from '../app/browse';
import { useNames, useSites, useWallet } from '../app/data';
import { useDialogs } from '../app/dialogs';
import { href, useRoute } from '../app/router';
import { Dialog } from '../ui/dialog';
import { ActionIcon, type ActionName } from '../ui/icons/actions';
import { Button, Kbd, Panel } from '../ui/primitives';

export type HelpTopic = 'start' | 'share' | 'find' | 'cost' | 'keys';

export const HELP_TOPICS: { id: HelpTopic; title: string; icon: ActionName }[] = [
  { id: 'start', title: 'Getting Started', icon: 'home' },
  { id: 'share', title: 'How do I share my site?', icon: 'share' },
  { id: 'find', title: 'How do I find sites?', icon: 'surf' },
  { id: 'cost', title: 'What do I pay, and why?', icon: 'inscribe' },
  { id: 'keys', title: 'Keyboard Shortcuts', icon: 'keyboard' },
];

/** about:help, at a topic: Help > Getting Started opens about:help?topic=start. */
export const helpTo = (topic: HelpTopic) => browseTo('about:help', { query: { topic } });

export function HelpPage() {
  const route = useRoute();
  const topic = route.query.get('topic');
  const dialogs = useDialogs();
  const names = useNames().data ?? [];
  const sites = useSites().data ?? [];
  const wallet = useWallet().data;
  const named = sites.find((s) => s.name && s.head);
  // the topic asked for scrolls into view
  useEffect(() => {
    if (topic) document.getElementById(`help-${topic}`)?.scrollIntoView({ block: 'start' });
  }, [topic]);
  return (
    <div className="browse__doc guide help">
      <h1 className="browse__h1"><ActionIcon name="help" size={32} /> Help</h1>
      <p>
        The New Internet is a browser for homepages that live on Litecoin, and a place to make your own. Visiting is free
        and never spends; a name and a site cost a little, once.
      </p>
      <nav className="help__topics" aria-label="Topics">
        {HELP_TOPICS.map((t) => (
          <a key={t.id} className="help__topic" href={browseHref('about:help', { topic: t.id })}>
            <ActionIcon name={t.icon} size={24} />
            <span>{t.title}</span>
          </a>
        ))}
      </nav>

      <Topic id="start" icon="home" title="Getting Started">
        <ol className="help__steps">
          <li>
            <b>Get your own name.</b> On the <a href={browseHref(START)}>start page</a>, type a name in Your corner and
            press Check. Connect or create your Litecoin wallet, review the exact mainnet fee before anything is signed,
            and claim it directly on Litecoin.
            {!wallet && <> <Button size="sm" action="claim" onClick={() => dialogs.open({ kind: 'claim' })}>Get a Name…</Button></>}
          </li>
          <li>
            <b>Make your homepage.</b> While the name settles (a few minutes), start a site from a template: pick a
            neighborhood, then click any words on the page and type, as in a word processor.{' '}
            <a href={href('/sites/new')}>New Site…</a>
          </li>
          <li>
            <b>Publish it.</b> Publish puts your page on Litecoin for good. Anyone can see it, and every version stays: you
            can publish new versions, but not erase old ones.
          </li>
          <li>
            <b>Keep your wallet.</b> Back it up: write down your 12 recovery words, the master key to your names and
            sites, and pick a password. Mainnet, with real money, waits until you have.
            {wallet && !wallet.backedUp && <> <Button size="sm" action="key" onClick={() => dialogs.open({ kind: 'backup' })}>Back Up Now…</Button></>}
          </li>
        </ol>
      </Topic>

      <Topic id="share" icon="share" title="How do I share my site?">
        <p>
          Open your site in the browser and press <b>Share</b> on the toolbar (or File, Share). You get its link and a QR
          code to send to anyone; friends with the app can just type its name{named?.name ? <>, like <a href={browseHref(named.name)}>{named.name}</a></> : ''}.
        </p>
        <p className="hint">
          Copy Coin Address, in the Wallet menu, is something else: an address to receive LTC. Never send it to someone
          who wants to see your site.
        </p>
        {named?.name && <Button action="share" onClick={() => dialogs.open({ kind: 'share', name: named.name! })}>Share {named.name}…</Button>}
      </Topic>

      <Topic id="find" icon="surf" title="How do I find sites?">
        <ul className="help__list">
          <li><ActionIcon name="surf" /> <b>Surprise Me</b> goes somewhere random that has something on it. Hold Shift to stay in a webring.</li>
          <li><ActionIcon name="guide" /> The <b>Guide</b>: <a href={browseHref('about:new')}>What's New!</a> across the whole network, <a href={browseHref('about:cool')}>What's Cool!</a>, and the <a href={browseHref('about:rings')}>webrings</a>.</li>
          <li><ActionIcon name="webring" /> <b>Webrings</b>: under a member site, Prev, Random and Next go around its ring. The neighborhoods are rings too.</li>
          <li><ActionIcon name="find" /> <b>Go to</b>: type a name (bob.ltc) or words from a site's title (recipe), and press Return.</li>
          <li><ActionIcon name="guestbook" /> <b>Guestbooks</b> and links: people link to their friends and sign each other's guestbooks (Sign Guestbook, on the toolbar), so one homepage leads to the next.</li>
        </ul>
        {names.length === 0 && <p className="hint">Visiting never spends, and needs no wallet.</p>}
      </Topic>

      <Topic id="cost" icon="inscribe" title="What do I pay, and why?">
        <p>
          Visiting is free, and so is inscribing: the app charges nothing. Putting something on Litecoin (a name, a
          page, a file, some text) costs two things, each on its own line of the review before anything is spent:
        </p>
        <ul className="help__list">
          <li><ActionIcon name="send" /> <b>Network fee</b>: what Litecoin's miners take to put your transactions in a block. It grows with the size of what you inscribe; you pick slow, normal, fast or your own rate on the review.</li>
          <li><ActionIcon name="wallet" /> <b>Postage</b>: a few litoshis that stay with each inscription, in your wallet. Not spent: they move with the inscription if you send or sell it.</li>
        </ul>
        <p className="hint">
          Nobody holds your coins on the way: your wallet builds and signs every transaction itself. Choosing a
          particular rare sat to inscribe on isn't offered: Litecoin's public explorers keep no index of sats, so the app
          couldn't check what it promised.
        </p>
      </Topic>

      <Topic id="keys" icon="keyboard" title="Keyboard Shortcuts">
        <KeyList />
        <Button action="keyboard" onClick={() => dialogs.open({ kind: 'shortcuts' })}>Show Them in a Window</Button>
      </Topic>
    </div>
  );
}

function Topic({ id, icon, title, children }: { id: HelpTopic; icon: ActionName; title: string; children: ReactNode }) {
  return (
    <div id={`help-${id}`} className="help__box">
      <Panel title={title} icon={<ActionIcon name={icon} />}>
        <div className="help__body">{children}</div>
      </Panel>
    </div>
  );
}

/** Keys in groups, as the list shows them: a combo ("mod+k") and what it does. */
export type KeyGroups = { group: string; keys: [string, string][] }[];

const KEYS: KeyGroups = [
  {
    group: 'Browsing',
    keys: [
      ['mod+[', 'Back'], ['mod+]', 'Forward'], ['mod+r', 'Reload (with Shift, skip the cache)'], ['escape', 'Stop loading'],
      ['mod+shift+h', 'Home'], ['mod+l', 'Go to: type a name or words'], ['mod+d', 'Bookmark this page'],
      ['mod+i', 'Page Info'], ['mod+u', 'View Source'], ['mod+y', 'History'],
    ],
  },
  {
    group: 'Editing a page',
    keys: [
      ['mod+z', 'Undo, in the page and its HTML source alike'], ['mod+shift+z', 'Redo'], ['mod+b', 'Bold'],
      ['mod+i', 'Italic (in the page)'], ['mod+u', 'Underline (in the page)'], ['enter', 'A new paragraph'],
    ],
  },
  {
    group: 'Everywhere',
    keys: [
      ['mod+k', 'Find: names, sites, pages and every command'], ['/', 'Search the list on screen, else Find'],
      ['mod+enter', 'Press the default button (the bold one)'], ['escape', 'Cancel: close a dialog or a menu'],
      ['mod+1', 'Browser'], ['mod+2', 'Names'], ['mod+3', 'Sites'], ['mod+4', 'Wallet'], ['mod+5', 'Agents'],
      ['mod+/', 'This list'],
    ],
  },
  {
    group: 'Lists and menus',
    keys: [['up', 'Up and down a list; Enter opens the row'], ['left', 'Across the menus and the toolbar, with →']],
  },
];

/** The keys an app answers to: the desktop's unless it gives its own (noshi binds fewer). */
export function KeyList({ groups = KEYS }: { groups?: KeyGroups }) {
  return (
    <div className="keys">
      {groups.map((g) => (
        <section key={g.group} className="keys__group" aria-label={g.group}>
          <h3 className="keys__title">{g.group}</h3>
          <dl className="keys__list">
            {g.keys.map(([combo, what]) => (
              <div key={`${combo}${what}`} className="keys__row">
                <dt><Kbd combo={combo} /></dt>
                <dd>{what}</dd>
              </div>
            ))}
          </dl>
        </section>
      ))}
    </div>
  );
}

export function ShortcutsDialog({ onClose, groups }: { onClose: () => void; groups?: KeyGroups }) {
  return (
    <Dialog
      open
      onClose={onClose}
      wide
      title="Keyboard Shortcuts"
      titleIcon="keyboard"
      footer={<Button variant="primary" onClick={onClose}>OK</Button>}
    >
      <KeyList groups={groups} />
    </Dialog>
  );
}
