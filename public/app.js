// Progressive enhancement: column filter popovers and sync progress. Everything works without it; see docs/web-app.md.
(() => {
  document.documentElement.classList.add('js');

  const GAP = 4;
  const EDGE = 8;
  const phone = window.matchMedia('(max-width: 720px)');
  const filters = [...document.querySelectorAll('details.fl')];

  /** Puts the panel next to its funnel, fixed so the scrolling table box cannot clip it. */
  function place(details) {
    const panel = details.querySelector('.fp');
    panel.classList.add('floating');
    // Phones use a bottom sheet, positioned entirely by the stylesheet.
    if (phone.matches) {
      panel.style.left = panel.style.top = panel.style.maxHeight = '';
      return;
    }
    panel.style.maxHeight = `${window.innerHeight - 2 * EDGE}px`;
    const funnel = details.querySelector('summary').getBoundingClientRect();
    const { offsetWidth: width, offsetHeight: height } = panel;
    const preferred = panel.classList.contains('r') ? funnel.right - width : funnel.left;
    const left = Math.max(EDGE, Math.min(preferred, document.documentElement.clientWidth - width - EDGE));
    let top = funnel.bottom + GAP;
    if (top + height > window.innerHeight - EDGE) {
      const above = funnel.top - GAP - height;
      top = above >= EDGE ? above : Math.max(EDGE, window.innerHeight - EDGE - height);
    }
    panel.style.left = `${left}px`;
    panel.style.top = `${top}px`;
  }

  const openFilter = () => filters.find((d) => d.open);

  /** Cancel: back to what the page was loaded with. */
  function discard(details) {
    const form = details.querySelector('form');
    form.reset();
    refresh(form);
  }

  function close(details) {
    discard(details);
    details.open = false;
  }

  /** Applies the search box and keeps the counts and the OK button in step with the checklist. */
  function refresh(form) {
    const search = form.querySelector('[data-search]');
    const items = [...form.querySelectorAll('.lst li')];
    if (!form.querySelector('.lst')) return;
    const term = search ? search.value.trim().toLowerCase() : '';
    for (const item of items) item.hidden = !item.textContent.toLowerCase().includes(term);
    const shown = items.filter((item) => !item.hidden);
    const checked = shown.filter((item) => item.querySelector('input').checked).length;
    const count = form.querySelector('[data-count]');
    if (count) count.textContent = String(shown.length);
    const status = form.querySelector('[data-status]');
    if (status) {
      status.textContent = status.dataset.status === 'displaying' ? `Displaying ${shown.length}` : `${checked} selected`;
    }
    form.querySelector('button[type="submit"]').disabled = checked === 0;
  }

  for (const details of filters) {
    const form = details.querySelector('form');

    details.addEventListener('toggle', () => {
      if (!details.open) return;
      for (const other of filters) if (other !== details && other.open) close(other);
      refresh(form);
      place(details);
    });

    form.addEventListener('input', (event) => {
      refresh(form);
      if (event.target.matches('[data-search]')) place(details);
    });
    form.addEventListener('change', () => refresh(form));

    form.addEventListener('click', (event) => {
      const link = event.target.closest('[data-select]');
      if (!link) return;
      for (const item of form.querySelectorAll('.lst li:not([hidden]) input')) {
        item.checked = link.dataset.select === 'all';
      }
      refresh(form);
    });

    // Without JavaScript this button only resets; here it also closes the popover.
    form.querySelector('button[type="reset"]').addEventListener('click', (event) => {
      event.preventDefault();
      close(details);
      details.querySelector('summary').focus();
    });

    form.addEventListener('submit', () => {
      // As in a spreadsheet: after a search, OK selects only what is displayed.
      for (const input of form.querySelectorAll('.lst li[hidden] input')) input.checked = false;
    });
  }

  document.addEventListener('keydown', (event) => {
    const details = openFilter();
    if (event.key !== 'Escape' || !details) return;
    event.preventDefault();
    close(details);
    details.querySelector('summary').focus();
  });

  document.addEventListener('click', (event) => {
    const details = openFilter();
    if (details && !details.contains(event.target)) close(details);
  });

  const follow = () => {
    const details = openFilter();
    if (details) place(details);
  };
  window.addEventListener('resize', follow);
  // Capture, to follow scrolling inside the table box too.
  window.addEventListener('scroll', follow, { capture: true, passive: true });

  // Coming back with the Back button must not show half-edited filters.
  window.addEventListener('pageshow', () => {
    for (const details of filters) close(details);
    for (const form of document.querySelectorAll('form[data-autosubmit]')) form.reset();
  });

  for (const form of document.querySelectorAll('form[data-autosubmit]')) {
    form.addEventListener('change', () => form.requestSubmit());
  }

  followSync();

  /** "Sync now": starts the workflow without leaving the page, then polls it until it ends. */
  function followSync() {
    const form = document.querySelector('form[data-sync]');
    if (!form) return;
    const status = form.querySelector('[data-sync-status]');
    const button = form.querySelector('button');
    const INTERVAL = 5000;
    const PATIENCE = 20 * 60 * 1000;
    const LABELS = { queued: 'Sync queued…', running: 'Sync running…', failed: 'Last sync failed.' };
    const active = (run) => run && (run.state === 'queued' || run.state === 'running');
    let started = 0;

    async function read(url, options) {
      const response = await fetch(url, { ...options, headers: { accept: 'application/json' } });
      if (!response.ok || !response.headers.get('content-type')?.includes('application/json')) {
        throw new Error(`HTTP ${response.status}`);
      }
      return (await response.json()).run;
    }

    function show(text, link) {
      status.textContent = text;
      if (!link || !link.startsWith('https://github.com/')) return;
      const anchor = document.createElement('a');
      anchor.href = link;
      anchor.textContent = 'View run';
      status.append(' ', anchor);
    }

    const idle = (text, link) => {
      show(text, link);
      button.disabled = false;
    };

    /** Watches run `id`; without one, waits for a started run to appear in the list. */
    function watch(id) {
      button.disabled = true;
      setTimeout(async () => {
        let run = null;
        try {
          run = await read(id ? `/sync/status?run=${id}` : '/sync/status');
        } catch {
          // A passing error: try again until patience runs out.
        }
        if (run && (id || active(run))) {
          // A run we watched has finished: load the new data.
          if (run.state === 'succeeded') return window.location.reload();
          if (run.state === 'failed') return idle(LABELS.failed, run.url);
          show(LABELS[run.state], run.url);
          id = run.id;
        }
        if (Date.now() - started > PATIENCE) return idle('Still not finished. Reload the page to check.');
        watch(id);
      }, INTERVAL);
    }

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      button.disabled = true;
      show('Starting sync…');
      try {
        const run = await read(form.action, { method: 'POST', body: new URLSearchParams(new FormData(form)) });
        started = Date.now();
        show(LABELS[run?.state ?? 'queued'], run?.url);
        watch(run?.id);
      } catch {
        idle('Could not start the sync. Try again.');
      }
    });

    // A scheduled run, or one started elsewhere, shows up here too.
    read('/sync/status').then(
      (run) => {
        if (run?.state === 'failed') show(LABELS.failed, run.url);
        if (!active(run)) return;
        started = Date.now();
        show(LABELS[run.state], run.url);
        watch(run.id);
      },
      () => show('Sync status unavailable.'),
    );
  }
})();
