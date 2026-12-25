// The stream schedule. This is the only place to change it.
// Times are SAST (UTC+2, no clock changes), so visitors in the UK and US see the
// right time all year, also after their clocks change.
const SCHEDULE = {
  nights: [ // day: 0 = sunday ... 6 = saturday
    { day: 3, at: '20:00', game: 'outlast' },
    { day: 5, at: '20:00', game: 'planet coaster 2', from: '2027-01-08' },
    { day: 0, at: '18:30', game: 'fallout 3' },
  ],
  // Nights with no stream, e.g. ['2027-02-10']
  off: [],
  // One-off streams, e.g. [{ date: '2027-02-13', at: '20:00', game: 'very safe dino park' }]
  extra: [],
  // How long after the start the page says a stream is probably still on.
  hours: 3,
};

(function () {
  const MIN = 6e4, HOUR = 36e5, DAY = 864e5, SAST = 2 * HOUR;
  const $ = (id) => document.getElementById(id);
  const iso = (ms) => new Date(ms).toISOString().slice(0, 10);

  // 'YYYY-MM-DD' + 'HH:MM' in SAST -> a moment in time
  const moment = (date, at) => Date.parse(`${date}T${at}:00Z`) - SAST;

  // Every stream that hasn't finished yet, soonest first.
  function upcoming(now) {
    const list = SCHEDULE.extra.map((s) => ({ start: moment(s.date, s.at), game: s.game }));
    for (let i = -1; i < 35; i++) {
      const date = iso(now + SAST + i * DAY), wd = new Date(date).getUTCDay();
      for (const n of SCHEDULE.nights) {
        if (n.day === wd && !(n.from && date < n.from) && !SCHEDULE.off.includes(date)) {
          list.push({ start: moment(date, n.at), game: n.game, day: n.day });
        }
      }
    }
    return list.filter((s) => s.start + SCHEDULE.hours * HOUR > now).sort((a, b) => a.start - b.start);
  }

  const here = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
  const h12 = !!new Intl.DateTimeFormat(navigator.language, { hour: 'numeric' }).resolvedOptions().hour12;
  const clock = (ms, tz, twelve) => new Intl.DateTimeFormat(twelve ? 'en-US' : 'en-GB',
    { timeZone: tz, hour: twelve ? 'numeric' : '2-digit', minute: '2-digit', hour12: twelve }).format(ms).toLowerCase().replace(/\s/g, ' ');
  const weekday = (ms, tz) => new Intl.DateTimeFormat('en-GB', { timeZone: tz, weekday: 'long' }).format(ms).toLowerCase();
  const dayKey = (ms, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(ms);

  function dayName(ms, now) {
    const away = Math.round((Date.parse(dayKey(ms, here)) - Date.parse(dayKey(now, here))) / DAY);
    if (away === 0) return 'today';
    if (away === 1) return 'tomorrow';
    if (away < 7) return weekday(ms, here);
    return new Intl.DateTimeFormat('en-GB', { timeZone: here, weekday: 'long', day: 'numeric', month: 'long' }).format(ms).toLowerCase();
  }

  function wait(ms) {
    const m = Math.max(1, Math.ceil(ms / MIN)), d = Math.floor(m / 1440), h = Math.floor(m % 1440 / 60), r = m % 60;
    const s = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    if (d) return `in ${s(d, 'day')}${h ? ' ' + s(h, 'hour') : ''}`;
    if (h) return `in ${s(h, 'hour')}${r ? ' ' + s(r, 'minute') : ''}`;
    return `in ${s(r, 'minute')}`;
  }

  // UK and US East next to the visitor's own time, skipping whichever one they are in.
  function elsewhere(ms) {
    const mine = clock(ms, here, true) + weekday(ms, here);
    return [['Europe/London', false, 'UK'], ['America/New_York', true, 'ET']]
      .filter(([tz]) => clock(ms, tz, true) + weekday(ms, tz) !== mine)
      .map(([tz, t, name]) => `${clock(ms, tz, t)} ${name}`).join(', ');
  }

  let feed = null; // latest.json, refreshed every hour by the same job that feeds /hq

  function render() {
    const now = window.siteNow || Date.now();
    const list = upcoming(now), next = list[0];
    if (!next) return;
    const checked = feed ? Date.parse(feed.at) : 0;
    const fresh = checked && now >= checked && now - checked < 100 * MIN;
    const confirmed = fresh && feed.live;
    const scheduled = now >= next.start;
    // Checked well after the start time and nothing was on: don't claim she is live.
    const missing = scheduled && fresh && !feed.live && checked - next.start > 15 * MIN;
    const live = confirmed || (scheduled && !missing);

    const box = $('next');
    box.dataset.state = live ? 'live' : missing ? 'late' : 'waiting';
    $('next-label').textContent = live ? 'on twitch' : missing ? 'on twitch today' : 'next stream';
    $('next-when').textContent = confirmed ? 'live right now' : live ? 'should be live right now'
      : missing ? 'running late or not on' : `${dayName(next.start, now)} ${clock(next.start, here, h12)}`;
    $('next-game').textContent = (confirmed && feed.live.game) || next.game;
    const wait_ = $('next-wait'), other = $('next-else');
    wait_.hidden = other.hidden = live || missing;
    if (!live && !missing) { wait_.textContent = ', ' + wait(next.start - now); other.textContent = elsewhere(next.start); }
    $('next-go').textContent = live ? 'watch on twitch' : 'follow on twitch';

    // She watches the countdown, looks up on stream days and is happy when it's on.
    const pose = live ? 'happy' : dayKey(next.start, here) === dayKey(now, here) ? 'smile' : 'sideeye';
    const pic = $('hero-ally');
    if (pic.dataset.pose !== pose) {
      const from = window.sitePoses?.[pose];
      pic.dataset.pose = pose;
      if (from) { pic.removeAttribute('srcset'); pic.src = from; }
      else { pic.srcset = `img/ally-${pose}-s.webp 455w, img/ally-${pose}.webp 678w`; pic.src = `img/ally-${pose}.webp`; }
    }

    // The three nights, each at its own next date, so a clock change shows up on the right one.
    for (const n of SCHEDULE.nights) {
      const row = document.querySelector(`[data-night="${n.day}"]`);
      const s = list.find((x) => x.day === n.day && x.start > now) || list.find((x) => x.day === n.day);
      if (!row || !s) continue;
      row.querySelector('.day').textContent = weekday(s.start, here);
      row.querySelector('.time').textContent = clock(s.start, here, h12);
      row.querySelector('.else').textContent = elsewhere(s.start);
      row.classList.toggle('is-next', s.start === next.start);
      const from = row.querySelector('.from');
      if (from) from.hidden = now + SAST >= Date.parse(n.from);
    }
    $('tz').textContent = `times are yours (${here.split('/').pop().replace(/_/g, ' ')})`;
  }

  // ---- latest videos ----
  function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text) e.textContent = text; return e; }
  const ok = (v) => /^[\w-]{11}$/.test(v.id || '') && v.title;

  function thumb(id, short) {
    const img = el('img'); img.alt = ''; img.loading = 'lazy'; img.decoding = 'async';
    if (short) {
      // The Short's own upright cover; YouTube answers with a 120px grey picture if there isn't one.
      const fallback = () => { img.onload = img.onerror = null; img.className = 'boxed'; img.src = `https://i.ytimg.com/vi/${id}/hq720.jpg`; };
      img.onload = () => { if (img.naturalWidth <= 120) fallback(); };
      img.onerror = fallback;
      img.src = `https://i.ytimg.com/vi/${id}/oardefault.jpg`;
    } else img.src = `https://i.ytimg.com/vi/${id}/hq720.jpg`;
    return img;
  }

  function fill(listEl, items, short) {
    items = (items || []).filter(ok).slice(0, listEl.children.length);
    if (items.length < listEl.children.length) return;
    const have = new Map([...listEl.children].map((li) => [li.dataset.id, li]));
    if (items.every((v, i) => listEl.children[i].dataset.id === v.id)) return;
    listEl.replaceChildren(...items.map((v) => {
      if (have.has(v.id)) return have.get(v.id);
      const li = el('li'); li.dataset.id = v.id;
      const a = el('a'); a.href = short ? `https://www.youtube.com/shorts/${v.id}` : `https://www.youtube.com/watch?v=${v.id}`;
      const pic = el('span', 'pic'); pic.append(thumb(v.id, short));
      const words = el('span', 'words');
      words.append(el('b', '', v.title), el('small', '', [v.game, v.length].filter(Boolean).join(', ')));
      a.append(pic, words); li.append(a); return li;
    }));
  }

  window.siteRender = render;
  render();
  setInterval(render, 15000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) render(); });
  if (!window.sitePreview) {
    fetch('latest.json', { cache: 'no-cache' }).then((r) => (r.ok ? r.json() : null)).then((d) => {
      if (!d) return;
      feed = d; render(); fill($('shorts-list'), d.shorts, true); fill($('vods-list'), d.vods, false);
    }).catch(() => {});
  }
})();
