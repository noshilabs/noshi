// crash-ui — Files › Tokens: the network's tokens, newest first, a standard at a time.
//
//   Runes    ord's own rune index: each rune's name and symbol, the most there can be (its premine and every
//            mint its terms allow), how much exists so far, and when it was etched
//   LTC-20   the mirror's count, made as ord20-indexer makes it (the reference Litecoin's LTC-20 services use):
//            each tick's supply, minted, holders, and its deploy, which opens as the inscription it is
//
// Nothing here is believed beyond being shown: a token is what its index says of it, and two indexes may say
// otherwise of an LTC-20 (it has no rules on the chain). Amounts are exact decimal text, grouped to read, never
// rounded into a float.

import { useInfiniteQuery } from '@tanstack/react-query';
import { Fragment, type RefObject, useEffect, useRef, useState } from 'react';
import { useBackend } from '@ni/app/backend';
import { browseHref } from '@ni/app/browse';
import { href as appHref } from '@ni/app/router';
import type { TokenEntry } from '@ni/backend/types';
import { compareDecimal } from '@ni/lib/decimal';
import { formatHeight } from '@ni/lib/format';
import { ago } from './when';
import { monthOf } from './scrub';
import { grouped, share, shown } from './amounts';

export type TokenStandard = 'rune' | 'ltc20';

export const STANDARDS: [TokenStandard, string][] = [['rune', 'Runes'], ['ltc20', 'LTC-20']];

function TokenRow({ token }: { token: TokenEntry }) {
  const [now] = useState(Date.now);
  const when = ago(new Date(token.time * 1000).toISOString(), now);
  const done = share(token.minted, token.supply);
  // an LTC-20 opens as its deploy inscription; a rune at its etching's block
  const href = token.standard === 'ltc20' ? browseHref(token.id) : null;
  // some of it is still to mint: Tokens looks it up (a rune's terms may have closed all the same) and plans the mint
  const mint = compareDecimal(token.minted, token.supply) < 0
    ? appHref('/tokens', token.standard === 'rune' ? { do: 'mint', rune: token.id } : { tab: 'ltc20', do: 'mint', tick: token.name }) : null;
  const facts = (
    <>
      <span className="cr-token__name">{token.symbol && <span className="cr-token__symbol">{token.symbol}</span>}{shown(token)}</span>
      <span className="cr-token__nums">
        <span>{grouped(token.minted)} of {grouped(token.supply)}{done ? ` (${done})` : ''}</span>
        {token.holders !== null && <span>{token.holders.toLocaleString('en-US')} {token.holders === 1 ? 'holder' : 'holders'}</span>}
      </span>
      <span className="cr-dim">{when ? `${when}, ` : ''}block {formatHeight(token.height)}</span>
    </>
  );
  return (
    <li className="cr-file cr-file--name cr-token" data-time={token.time}>
      {href ? <a className="cr-file__open" href={href} title={`Open ${shown(token)}'s deploy`}>{facts}</a>
        : <div className="cr-file__open">{facts}</div>}
      {mint && <a className="cr-token__mint" href={mint} title={`Mint ${shown(token)}`}>Mint</a>}
      <span className="cr-dim cr-token__id">{token.standard === 'rune' ? token.id : `#${token.number.toLocaleString('en-US')}`}</span>
    </li>
  );
}

/** The tokens of one standard, newest first, grouped by the month each was made, more as the end comes near. */
export function TokenShelf({ standard, scroller }: { standard: TokenStandard; scroller: RefObject<HTMLDivElement | null> }) {
  const backend = useBackend();
  const pages = useInfiniteQuery({
    queryKey: ['browse', 'tokens', standard],
    queryFn: ({ pageParam }: { pageParam: string | null }) => backend.networkTokens({ standard, cursor: pageParam }),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const tokens = pages.data?.pages.flatMap((p) => p.tokens) ?? [];
  const end = useRef<HTMLDivElement>(null);
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = pages;
  useEffect(() => {
    const node = end.current;
    if (!node || !hasNextPage || isFetchingNextPage) return;
    const seen = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void fetchNextPage();
    }, { root: scroller.current, rootMargin: '1200px 0px' });
    seen.observe(node);
    return () => seen.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage, tokens.length, scroller]);

  const months: { month: string; tokens: TokenEntry[] }[] = [];
  for (const t of tokens) {
    const month = monthOf(t.time);
    if (months.at(-1)?.month === month) months.at(-1)!.tokens.push(t);
    else months.push({ month, tokens: [t] });
  }

  if (pages.isError) return <p className="cr-ring__note">{(pages.error as Error).message}</p>;
  if (pages.data && tokens.length === 0) return <p className="cr-ring__note">{standard === 'rune' ? 'No runes have been etched here yet.' : 'No LTC-20 token has been deployed here yet.'}</p>;
  return (
    <div>
      <ul className="cr-files__list" aria-busy={pages.isPending}>
        {months.map((m) => (
          <Fragment key={`${m.month}-${m.tokens[0]!.id}`}>
            <li className="cr-files__month"><h2>{m.month}</h2></li>
            {m.tokens.map((t) => <TokenRow key={`${t.standard}:${t.id}`} token={t} />)}
          </Fragment>
        ))}
      </ul>
      <div ref={end} className="cr-files__end" aria-hidden={!hasNextPage}>
        {isFetchingNextPage ? <span className="cr-dim">Loading more…</span> : null}
      </div>
    </div>
  );
}
