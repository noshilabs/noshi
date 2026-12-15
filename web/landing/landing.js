// noshi landing: the tour video in the hero, the explainer, the bar that slides in after the hero, and the terminal
// that plays each step of "drive".
(() => {
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches;

  // ---- the tour in the hero window: still for those who ask for less motion, and paused while out of sight
  const tour = document.querySelector('.tour');
  const toggle = document.querySelector('.playpause');
  if (tour) {
    let held = still; // paused by the person (or by their setting): nothing starts it again but them
    const show = () => {
      toggle?.setAttribute('aria-pressed', String(held));
      toggle?.setAttribute('aria-label', held ? 'Play the tour' : 'Pause the tour');
    };
    if (held) { tour.removeAttribute('autoplay'); tour.pause(); }
    toggle?.addEventListener('click', () => {
      held = !held;
      if (held) tour.pause(); else tour.play().catch(() => {});
      show();
    });
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(([e]) => {
        if (e.isIntersecting && !held) tour.play().catch(() => {});
        else if (!e.isIntersecting) tour.pause();
      }).observe(tour);
    }
    show();
  }

  // ---- the explainer plays while it is in sight, and not at all for those who ask for less motion
  const explainer = document.querySelector('.explainer');
  if (explainer && !still && 'IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { explainer.preload = 'auto'; explainer.play().catch(() => {}); } else explainer.pause();
    }, { threshold: .4 }).observe(explainer);
  }

  // ---- the top bar shows once the hero is out of sight
  const bar = document.getElementById('topbar');
  const hero = document.querySelector('.hero');
  if (bar && hero && 'IntersectionObserver' in window) {
    new IntersectionObserver(([e]) => bar.classList.toggle('is-shown', !e.isIntersecting), { rootMargin: '-56px 0px 0px' }).observe(hero);
  }

  // ---- the steps: open one, type its command, print what ni printed
  const steps = [...document.querySelectorAll('#steps li')];
  const screen = document.getElementById('console');
  const title = document.getElementById('console-title');
  if (!steps.length || !screen) return;

  let run = 0; // a newer play cancels an older one
  let auto = true; // steps advance by themselves until someone picks one
  let timer;
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const el = (cls, text) => Object.assign(document.createElement('span'), { className: cls, textContent: text });

  async function play(i) {
    const me = ++run;
    clearTimeout(timer);
    steps.forEach((li, j) => li.classList.toggle('is-open', j === i));
    const command = steps[i].querySelector('code').textContent.replace(/^\$\s*/, '');
    const output = document.getElementById(`out-${i}`).content.textContent.replace(/^\n/, '');
    title.textContent = command.split(' ').slice(0, 3).join(' ');

    screen.replaceChildren(el('prompt', '$ '));
    const typed = screen.appendChild(el('typed', ''));
    const caret = screen.appendChild(el('caret', ''));
    if (still) typed.textContent = command;
    else for (const c of command) {
      if (me !== run) return;
      typed.textContent += c;
      await sleep(22 + Math.random() * 40);
    }
    await sleep(still ? 0 : 380);
    if (me !== run) return;
    caret.remove();
    screen.append('\n');
    const lines = output.split('\n');
    for (const line of lines) {
      if (me !== run) return;
      screen.append(line + '\n');
      if (!still) await sleep(40);
    }
    screen.append(el('prompt', '$ '), el('caret', ''));
    if (auto && !still) timer = setTimeout(() => play((i + 1) % steps.length), 5200);
  }

  steps.forEach((li, i) => li.querySelector('button').addEventListener('click', () => { auto = false; play(i); }));

  // start when the section comes into view, once
  const section = document.getElementById('drive');
  if ('IntersectionObserver' in window) {
    const seen = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { seen.disconnect(); play(0); }
    }, { threshold: .35 });
    seen.observe(section);
  } else play(0);
})();

// Copy the installation command, or select it when clipboard access is unavailable.
(() => {
  document.querySelectorAll('.install__copy').forEach((btn) => {
    const label = btn.querySelector('span');
    btn.addEventListener('click', async () => {
      try {
        await navigator.clipboard.writeText(btn.dataset.copy);
        label.textContent = 'Copied';
      } catch {
        // no clipboard (an insecure page, or refused): select the line so ⌘C works
        const range = document.createRange();
        range.selectNodeContents(btn.parentElement.querySelector('.install__cmd'));
        getSelection().removeAllRanges();
        getSelection().addRange(range);
        label.textContent = /Mac/.test(navigator.platform) ? 'Press ⌘C' : 'Ctrl+C';
      }
      btn.classList.add('is-done');
      clearTimeout(btn.timer);
      btn.timer = setTimeout(() => { label.textContent = 'Copy'; btn.classList.remove('is-done'); }, 1600);
    });
  });
})();

// Keep one set of file links. Without dialog support the platform links go to their section.
(() => {
  const dialog = document.querySelector('.download-dialog');
  if (!dialog?.showModal) return;
  const body = dialog.querySelector('.download-group');
  document.querySelectorAll('.platforms a').forEach((link) => {
    const source = document.getElementById(link.hash.slice(1));
    if (!source) return;
    link.setAttribute('aria-haspopup', 'dialog');
    link.addEventListener('click', (event) => {
      if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey || event.button !== 0) return;
      event.preventDefault();
      body.replaceChildren(...Array.from(source.children, (child) => child.cloneNode(true)));
      body.querySelector('h3').id = 'download-title';
      dialog.showModal();
    });
  });
  dialog.addEventListener('click', (event) => {
    if (event.target !== dialog) return;
    const area = dialog.getBoundingClientRect();
    if (event.clientX < area.left || event.clientX > area.right ||
        event.clientY < area.top || event.clientY > area.bottom) dialog.close();
  });
  dialog.addEventListener('close', () => {
    if (!dialog.open) body.replaceChildren();
  });
})();
