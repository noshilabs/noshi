// crash-ui — Help (about:help), in the start page's look: what noshi is in two lines, the few things people ask first,
// and a glossary of every word noshi uses that a newcomer meets without warning (the study of 2026-11-13: block,
// inscribe, postage, frozen, keychain, GLB…). Each word is said in plain terms, and only what is true of the app as it
// is: no feature is promised here that isn't built. Help › Glossary opens it at the glossary. noshi has no agent of
// its own: Help says how to bring yours.

import { useEffect } from 'react';
import { browseHref, START } from '@ni/app/browse';
import { useDialogs } from '@ni/app/dialogs';
import { href, useRoute } from '@ni/app/router';
import { Trail } from './ring';

/** Litecoin's words, and noshi's own, in the order a glossary keeps them. */
export const GLOSSARY: [string, string][] = [
  ['3D model (GLB)', 'A 3D object in one file (.glb). noshi shows it and lets you turn it round; it never runs anything inside it.'],
  ['Agent', 'An AI assistant of yours, such as Claude Code or Codex, connected to noshi through MCP (Agents › Connect an Agent). It looks things up and plans for free; anything that spends waits for your approval, or stays within a daily allowance you set.'],
  ['Being confirmed', 'Sent, and waiting to go into a block. It is not yours yet: noshi says so until it is in one.'],
  ['Block', 'Litecoin writes new transactions down in a block, about every 2½ minutes. Something you send counts once it is in one.'],
  ['Coin (UTXO)', 'Litecoin keeps coins, not balances: each is a separate piece you hold and spend whole, and the change comes back as a new coin. Their technical name is UTXOs, unspent outputs. Wallet › Coins lists yours.'],
  ['Final', 'Six blocks after it went in, about 15 minutes. Activity shows how far along each thing is.'],
  ['Frozen', 'Coins you set aside in Wallet › Coins, so that nothing spends them until you unfreeze them.'],
  ['Guestbook', 'Messages visitors sign on a site. An entry is inscribed, so it is there for good, and costs a network fee.'],
  ['Inscribe, inscription', 'To write a file into a Litecoin transaction, for good. The file is then an inscription: it sits on a few litoshis in your wallet, and whoever holds them holds it.'],
  ['LTC, litoshi', 'Litecoin’s coin. A litoshi is one hundred-millionth of an LTC.'],
  ['Litecoin Mainnet', 'noshi runs directly on Litecoin mainnet: every inscription, name, site, Rune, and LTC-20 token is recorded permanently on the Litecoin blockchain.'],
  ['Name', 'An address of your own, like maya.ltc: any text without spaces (a few symbols, like / and @, aside), with any ending but the web’s own (.com, .org…). The first to inscribe a name holds it for as long as they keep it. There is no renewal fee.'],
  ['Network fee', 'What Litecoin’s miners take to put your transaction in a block. It grows with the size of what you send. noshi itself charges nothing.'],
  ['Ordinals', 'A way of numbering every litoshi, so that each one can be told apart and a file can be written onto it: an inscription. noshi reads Litecoin through ord, the program that keeps that count.'],
  ['Postage', 'The 0.0001 LTC each inscription sits on. It isn’t spent: it stays in your wallet with the inscription, and goes with it if you send or sell it.'],
  ['Recovery words', 'Twelve words that rebuild your wallet on any computer. Whoever has them has your coins and names: write them down, and never type them into a site.'],
  ['Site, version', 'Pages and files under a name. Each time you publish, a new version is added; the old ones stay, and anyone can still open them.'],
  ['Step 1 of 2, Step 2 of 2', 'An inscription takes two transactions: the first sets it up, the second writes it. Both are in what you approved.'],
  ['System keychain', 'Where your computer keeps the wallet’s password, locked by your login.'],
  ['Wallet', 'Your coins, names and files, kept on this computer. Its keys never leave it: only transactions it has signed do, after you approve them.'],
  ['Webring', 'A loop of sites that link to each other. Under a member site, Previous, Random and Next go round it.'],
];

/** "Being confirmed" → "being-confirmed": each word has an address of its own. */
const anchor = (word: string) => word.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export function HelpPage() {
  const dialogs = useDialogs();
  const topic = useRoute().query.get('topic');
  // the part asked for comes into view
  useEffect(() => {
    if (topic) document.getElementById(`help-${topic}`)?.scrollIntoView({ block: 'start' });
  }, [topic]);
  return (
    <div className="cr-home cr-help">
      <div className="cr-home__inner">
        <Trail steps={[{ label: 'Home', to: START }, { label: 'Help' }]} />
        <header className="cr-ring__head">
          <div>
            <h1>Help</h1>
            <p className="cr-dim">
              noshi is a browser for The New Internet: names, sites and files kept on Litecoin. Looking round is free and
              needs no wallet. Anything you make or buy is shown in full, with what it costs, before you approve it.
            </p>
          </div>
        </header>

        <section className="cr-help__asks" aria-label="Where to start">
          <div>
            <h2>Find something</h2>
            <p>Press ⌘K and type a name, a person or words from a title. <a href={browseHref('about:rings')}>Webrings</a> group sites by what they are about, and Surprise Me puts on one you haven’t seen.</p>
          </div>
          <div>
            <h2>Make something</h2>
            <p>Create, in the bar, claims a name, starts a site or inscribes a file. You see every coin it uses, and the fee, before anything is sent.</p>
          </div>
          <div>
            <h2>See what you paid</h2>
            <p>Wallet › Activity, or Go › Activity, lists everything you paid, sent, claimed and published, with where it is now.</p>
          </div>
          <div>
            <h2>Bring your own agent</h2>
            <p>Connect Claude Code, Codex, Cursor or Claude Desktop in <a href={href('/agents', { tab: 'setup' })}>Agents</a>. It can claim names, build and publish sites and inscribe collections for you, and it asks before it spends.</p>
          </div>
          <div>
            <h2>Keys</h2>
            <p>Every key noshi answers to is in <button type="button" className="cr-help__link" onClick={() => dialogs.open({ kind: 'shortcuts' })}>Keyboard Shortcuts</button> (⌘/).</p>
          </div>
        </section>

        <section id="help-glossary" className="cr-help__words" aria-label="Glossary">
          <h2>Glossary</h2>
          <dl>
            {GLOSSARY.map(([word, says]) => (
              <div key={word} id={`help-${anchor(word)}`}>
                <dt>{word}</dt>
                <dd>{says}</dd>
              </div>
            ))}
          </dl>
        </section>
      </div>
    </div>
  );
}
