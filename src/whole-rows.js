// Fit the native flex grid to whole rows without listening for scroll events.
function mytubeHomeGridFit(width, columns, itemMargin, footer, gutter, available) {
  if (columns < 2 || available <= footer || width <= 0) return null;
  for (const count of [columns, columns + 1, columns - 1]) {
    if (count < 2) continue;
    const natural = width / count - itemMargin;
    if (count > columns && natural < 275) continue;
    const pitch = natural * 9 / 16 + footer + gutter;
    const fullRows = Math.floor((available + gutter) / pitch);
    if (fullRows && available + gutter - fullRows * pitch <= 32) {
      return count === columns ? null : {columns:count, inset:0};
    }
    const target = ((available + gutter) / (fullRows + 1) - footer - gutter) * 16 / 9;
    // Keep thumbnails readable. Large changes of scale or huge side gutters
    // would defeat the purpose of fitting one additional row.
    const inset = Math.ceil((natural - target) * count / 2);
    if (target >= 220 && target >= natural * .86 && inset >= 0 && inset <= 150) {
      return {columns:count, inset};
    }
  }
  return null;
}

function mytubeGroupGaps(rows, viewportHeight, headerHeight) {
  const gaps = new Map(), available = viewportHeight - headerHeight;
  if (!rows.length || available <= 0) return gaps;
  const firstTop = rows[0].top;
  // Later groups keep the feed's headroom without repeating an intro banner.
  const capacity = available - Math.min(24, Math.max(0, firstTop - headerHeight));
  let limit = firstTop < viewportHeight ? viewportHeight : firstTop + capacity;
  let earlierGaps = 0;
  for (const [i, row] of rows.entries()) {
    const top = row.top - earlierGaps;
    earlierGaps += row.extra;
    const bottom = row.bottom - earlierGaps;
    if (bottom - top > capacity) {
      // An expanded editor or tall card should flow across the viewport.
      limit = bottom;
    } else if (i && bottom > limit + 1) {
      // Move only a thin preview out of sight. A substantial part of a row
      // stays in the scroll flow instead of leaving a card-sized blank strip.
      const overlap = Math.ceil(limit - top);
      const extra = overlap <= 52 ? Math.max(0, overlap + 4) : 0;
      if (extra) for (const el of row.cards) gaps.set(el, extra);
      limit = top + capacity;
    }
  }
  return gaps;
}

const MYTUBE_WHOLE_ROWS = (() => {
  const HOME = 'ytd-browse[page-subtype="home"] ytd-rich-grid-renderer';
  const CARD = 'ytd-rich-item-renderer, yt-lockup-view-model, ytd-grid-video-renderer';
  const SHELF = 'ytd-rich-section-renderer, ytd-rich-shelf-renderer, ytd-shelf-renderer, ytd-reel-shelf-renderer';
  const TOOLBAR = '#masthead-container, ytd-masthead';
  const CHIPS = 'ytd-feed-filter-chip-bar-renderer, #header chip-bar-view-model';

  let enabled = false, navigating = false, grid = null, frame = 0;
  let pages, changes, sizes;
  const boxes = new Map(), spaced = new Map(), observed = new Set();
  let fitTarget = null, fitKey = '', fitFooter = 0;

  function clearFit() {
    if (fitTarget) {
      fitTarget.removeAttribute('data-mytube-grid-fit');
      fitTarget.style.removeProperty('--mytube-grid-columns');
      fitTarget.style.removeProperty('--mytube-grid-inset');
    }
    fitTarget = null;
    fitKey = '';
    fitFooter = 0;
  }

  function fitGrid(cards, viewportHeight, header) {
    const contents = grid.querySelector(':scope > #contents');
    const columns = Number.parseInt(getComputedStyle(grid).getPropertyValue('--ytd-rich-grid-items-per-row'), 10);
    if (!contents || !(columns >= 2) || getComputedStyle(contents).flexWrap !== 'wrap') { clearFit(); return; }
    const first = cards.find(c => c.el.parentElement === contents && c.el.matches('ytd-rich-item-renderer'));
    if (!first) { clearFit(); return; }
    const style = getComputedStyle(first.el);
    const itemMargin = parseFloat(style.marginLeft) + parseFloat(style.marginRight);
    const gutter = parseFloat(style.marginBottom) || 0;
    const available = Math.round(viewportHeight - Math.max(header, first.top) - 6);
    const key = [contents.clientWidth, columns, available, itemMargin, gutter, !!first.el.querySelector('.mytube-bar')].join('/');
    if (fitTarget?.hasAttribute('data-mytube-grid-fit') && (fitTarget !== contents || key !== fitKey)) {
      // Re-measure native columns after a breakpoint before fitting the new size.
      clearFit();
      schedule();
      return;
    }
    const footers = [];
    for (const {el} of cards.slice(0, columns * 3)) {
      if (el.parentElement !== contents || el.querySelector('.mytube-why, .mytube-visual-info, details[open]')) continue;
      const thumb = el.querySelector('a#thumbnail, yt-thumbnail-view-model, ytd-thumbnail, a[href*="watch"]:has(img)');
      const rect = thumb?.getBoundingClientRect();
      if (!rect || !rect.width || Math.abs(rect.height / rect.width - 9 / 16) > .05) continue;
      const body = thumb.closest('yt-lockup-view-model, ytd-rich-grid-media') || el;
      const ai = el.querySelector(':scope > .mytube-ai');
      const bottom = Math.max(body.getBoundingClientRect().bottom, ai?.getBoundingClientRect().bottom || -Infinity);
      const footer = bottom - rect.bottom;
      if (footer > 15 && footer < 190) footers.push(footer);
    }
    if (!footers.length) return;
    const footer = Math.ceil(Math.max(...footers));
    const wasFitted = fitTarget?.hasAttribute('data-mytube-grid-fit');
    if (fitTarget === contents && key === fitKey) {
      // When returning to native width, establish its footer height once.
      // A title that wraps only at the fitted width must not cause a loop.
      if (!fitFooter) { fitFooter = footer; return; }
      if (wasFitted ? footer <= fitFooter + 2 : Math.abs(footer - fitFooter) <= 2) return;
    }
    clearFit();
    fitTarget = contents;
    fitKey = key;
    fitFooter = footer;
    const fit = mytubeHomeGridFit(contents.clientWidth, columns, itemMargin, footer, gutter, available);
    if (fit) {
      contents.style.setProperty('--mytube-grid-columns', fit.columns);
      contents.style.setProperty('--mytube-grid-inset', fit.inset + 'px');
      contents.setAttribute('data-mytube-grid-fit', '');
    } else if (wasFitted) {
      fitFooter = 0;
      schedule();
    }
  }

  function apply(gaps) {
    let changed = false;
    for (const [el, gap] of spaced) {
      if (gaps.has(el)) continue;
      gap.animation.cancel();
      spaced.delete(el);
      changed = true;
    }
    for (const [el, extra] of gaps) {
      const gap = spaced.get(el);
      if (gap?.extra === extra) continue;
      // A fixed additive effect keeps the site's responsive margin underneath.
      // The clock stays paused, including while the viewer scrolls.
      const frames = [{marginBlockStart:extra + 'px'}, {marginBlockStart:extra + 'px'}];
      if (gap) {
        gap.animation.effect.setKeyframes(frames);
        gap.extra = extra;
      } else {
        const effect = new KeyframeEffect(el, frames, {duration:1, fill:'both', composite:'add'});
        const animation = new Animation(effect, document.timeline);
        animation.currentTime = 0;
        spaced.set(el, {animation, extra});
      }
      changed = true;
    }
    if (changed) document.dispatchEvent(new Event('mytube-whole-rows-change'));
  }

  function cardBox(card) {
    if (card.getClientRects().length || getComputedStyle(card).display !== 'contents') return card;
    return Array.from(card.children).find(el => el.getClientRects().length) || card;
  }

  function measure() {
    frame = 0;
    if (!grid?.isConnected) return;
    const viewportHeight = window.visualViewport?.height || document.documentElement.clientHeight;
    const masthead = document.querySelector(TOOLBAR), chips = grid.querySelector(CHIPS);
    const header = (masthead?.getBoundingClientRect().height || 0) + (chips?.getBoundingClientRect().height || 0);
    const targets = new Set([grid, masthead, chips].filter(Boolean));
    const cards = [];
    boxes.clear();
    for (const card of grid.querySelectorAll(CARD)) {
      if (card.parentElement?.closest(CARD) || card.closest(SHELF) || card.closest('ytd-rich-grid-renderer') !== grid) continue;
      const el = cardBox(card);
      boxes.set(card, el);
      targets.add(el);
      let rect = el.getBoundingClientRect();
      if (el !== card && card.childElementCount > 1) {
        for (const child of card.children) targets.add(child);
        const range = document.createRange();
        range.selectNodeContents(card);
        rect = range.getBoundingClientRect();
      }
      if (!rect.height || !rect.width) continue;
      // Subtract the existing margin to find the start of the actual grid
      // track, even after a breakpoint moves cards into different columns.
      const extra = spaced.get(el)?.extra || 0;
      const top = rect.top + window.scrollY - extra;
      cards.push({el, top, bottom:rect.bottom + window.scrollY, extra});
    }
    for (const el of observed) {
      if (!targets.has(el)) { sizes.unobserve(el); observed.delete(el); }
    }
    for (const el of targets) {
      if (!observed.has(el)) { observed.add(el); sizes.observe(el); }
    }

    cards.sort((a, b) => a.top - b.top);
    fitGrid(cards, viewportHeight, header);
    const rows = [];
    for (const card of cards) {
      let row = rows.at(-1);
      if (!row || card.top - row.top > 1) {
        row = {top:card.top, bottom:card.bottom, extra:0, cards:[]};
        rows.push(row);
      }
      row.cards.push(card.el);
      row.bottom = Math.max(row.bottom, card.bottom);
      row.extra = Math.max(row.extra, card.extra);
    }
    apply(mytubeGroupGaps(rows, viewportHeight, header));
  }

  function schedule() {
    if (grid && !frame) frame = requestAnimationFrame(measure);
  }

  function affectsLayout(records) {
    for (const {type, target, addedNodes, removedNodes} of records) {
      if (type === 'attributes') {
        if (boxes.has(target) || !target.closest(CARD)) return true;
        continue;
      }
      if (!target.closest(CARD) || getComputedStyle(target.closest(CARD)).display === 'contents') {
        for (const node of [...addedNodes, ...removedNodes]) {
          if (node.nodeType === Node.ELEMENT_NODE) return true;
        }
      }
    }
    return false;
  }

  function bind(next) {
    if (next === grid) return;
    cancelAnimationFrame(frame);
    frame = 0;
    sizes?.disconnect();
    changes?.disconnect();
    observed.clear();
    boxes.clear();
    clearFit();
    apply(new Map());
    grid = next;
    if (!grid) return;
    sizes = new ResizeObserver(schedule);
    changes = new MutationObserver(records => { if (affectsLayout(records)) schedule(); });
    changes.observe(grid, {subtree:true, childList:true, attributes:true,
      attributeFilter:['class', 'style', 'hidden', 'data-mytube-rec']});
    measure();
  }

  function discover() {
    if (!enabled || navigating || document.fullscreenElement || location.pathname !== '/') { bind(null); return; }
    const hidden = '[hidden], [inert], [aria-hidden="true"]';
    if (grid?.isConnected && grid.matches(HOME) && !grid.closest(hidden)) return;
    bind(Array.from(document.querySelectorAll(HOME)).find(el => !el.closest(hidden)) || null);
  }

  function refresh(newCards = false) {
    if (!enabled || navigating || location.pathname !== '/') return;
    if (!grid?.isConnected) discover();
    if (!grid) return;
    const changed = affectsLayout(changes.takeRecords());
    if (newCards || changed || frame) {
      cancelAnimationFrame(frame);
      measure();
    }
  }

  // Recommendations may normally prefetch ahead. On a grouped Home feed,
  // wait for the card to enter the viewport before spending an assessment.
  function outsideViewport(card) {
    const el = boxes.get(card);
    if (!el) return false;
    const rect = el.getBoundingClientRect(), vv = window.visualViewport;
    const top = vv?.offsetTop || 0;
    return rect.height > 0 && (rect.top >= top + (vv?.height || innerHeight) || rect.bottom <= top);
  }

  function navStart() { navigating = true; bind(null); }
  function navFinish() { navigating = false; discover(); }

  function setEnabled(on) {
    if (enabled === on) return;
    enabled = on;
    const listen = on ? 'addEventListener' : 'removeEventListener';
    document[listen]('yt-navigate-start', navStart);
    document[listen]('yt-navigate-finish', navFinish);
    document[listen]('fullscreenchange', discover);
    window[listen]('popstate', navFinish);
    window[listen]('resize', schedule);
    window.visualViewport?.[listen]('resize', schedule);
    navigating = false;
    if (on) {
      pages = new MutationObserver(discover);
      pages.observe(document, {subtree:true, childList:true, attributes:true, attributeFilter:['hidden','inert','aria-hidden','page-subtype']});
    } else pages?.disconnect();
    discover();
  }

  return { setEnabled, refresh, outsideViewport };
})();
