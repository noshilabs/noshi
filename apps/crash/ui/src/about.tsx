// crash-ui — About: noshi's mark, the network it is on (The New Internet), what it is, its version and its keys.

import { useStatus } from '@ni/app/data';
import { NETWORK_LABEL } from '@ni/lib/allowance';
import { Dialog } from '@ni/ui/dialog';
import { Button, Kbd } from '@ni/ui/primitives';
import { Mark } from './home';

export function AboutDialog({ onClose }: { onClose: () => void }) {
  const status = useStatus().data;
  return (
    <Dialog
      open
      onClose={onClose}
      title="About noshi"
      icon={<Mark size={40} />}
      description={
        <>
          <h3>The New Internet</h3>
          <p>noshi is a browser for The New Internet: names, sites and files kept on Litecoin.</p>
          <p className="hint">noshi {status?.version ?? '…'}{status ? `, on ${status.network === 'mainnet' ? 'Litecoin' : `Litecoin ${NETWORK_LABEL[status.network]}`}` : ''}.</p>
        </>
      }
      footer={<Button variant="primary" onClick={onClose}>OK</Button>}
    >
      <dl className="props keys-list">
        <div className="props__row"><dt><Kbd combo="mod+k" /></dt><dd>Go anywhere: a name, a site, a page or a command</dd></div>
        <div className="props__row"><dt><Kbd combo="mod+enter" /></dt><dd>Press the default button</dd></div>
        <div className="props__row"><dt><Kbd combo="escape" /></dt><dd>Cancel and close</dd></div>
        <div className="props__row"><dt><Kbd combo="mod+/" /></dt><dd>Every key</dd></div>
      </dl>
    </Dialog>
  );
}
