(() => {
  const API = (window.API_BASE || '').replace(/\/$/, '');
  const $ = (id) => document.getElementById(id);
  const el = (tag, cls, text) => { const n = document.createElement(tag); if (cls) n.className = cls; if (text !== undefined) n.textContent = text; return n; };
  const store = { get: () => sessionStorage.getItem('opsToken'), set: (t) => sessionStorage.setItem('opsToken', t), clear: () => sessionStorage.removeItem('opsToken') };

  const STATE = { awaiting_reply: 'No reply yet', collecting: 'Talking', awaiting_confirm: 'Confirming', resolved: 'Resolved', handed_off: 'Needs a person', closed: 'Closed', opted_out: 'Opted out' };
  const REASON = { CUSTOMER_NOT_REACHABLE: 'Not reachable', ADDRESS_ISSUE: 'Address issue', FUTURE_DELIVERY_REQUESTED: 'Later day', CUSTOMER_REFUSED: 'Refused', COD_NOT_READY: 'Cash not ready' };
  const LANG = { en: 'English', hinglish: 'Hinglish', hi: 'Hindi', ta: 'Tamil' };
  const EVENT = {
    NDR_RECEIVED: 'Failed delivery received', MESSAGE_IN: 'Customer wrote', MESSAGE_OUT: 'Message sent', UNDERSTOOD: 'Understood',
    TMS_WRITE_ATTEMPT: 'Writing to TMS', TMS_WRITE_OK: 'TMS updated', TMS_WRITE_REJECTED: 'TMS refused the update', TMS_WRITE_RECONCILED: 'TMS update confirmed by re-reading',
    TMS_WRITE_FAILED: 'TMS update failed', PINCODE_CHECKED: 'Pincode checked', REMINDER_SENT: 'Reminder sent', HANDED_OFF: 'Handed to the desk',
    HUMAN_TAKEOVER: 'Person took over', HUMAN_RELEASED: 'Handed back to the bot', OPTED_OUT: 'Customer opted out', CLOSED: 'Closed', RESOLVED: 'Resolved',
  };
  const SLOT = { morning: 'morning', afternoon: 'afternoon', evening: 'evening' };

  let selected = null, current = null, session = 0, timer = null, polling = false;

  class AuthError extends Error {}
  async function api(path, body) {
    const res = await fetch(API + path, {
      method: body ? 'POST' : 'GET',
      headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(store.get() ? { authorization: `Bearer ${store.get()}` } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    });
    const data = await res.json().catch(() => ({}));
    if (res.status === 401 && path !== '/api/ops/login') throw new AuthError('Your login expired. Please log in again.');
    if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
    return data;
  }

  const when = (iso) => {
    const d = new Date(iso), tz = { timeZone: 'Asia/Kolkata' };
    const day = (x) => x.toLocaleDateString('en-IN', tz);
    const time = d.toLocaleTimeString('en-IN', { hour: 'numeric', minute: '2-digit', ...tz });
    return day(d) === day(new Date()) ? time : `${d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', ...tz })}, ${time}`;
  };
  function outcome(o) {
    if (!o) return '';
    if (o.type === 'reattempt') return `Re-attempt ${new Date(o.date + 'T12:00:00Z').toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })}, ${SLOT[o.slot] || o.slot}`;
    return { address: 'Address corrected', prepaid: 'Switched to prepaid', rto: 'Return confirmed' }[o.type] || o.type;
  }

  // ---------- login ----------
  function showLogin(msg = '') {
    session++; clearInterval(timer); store.clear(); selected = current = null;
    $('app').hidden = true; $('logout').hidden = true; $('login').hidden = false; $('loginError').textContent = msg;
    $('conv').hidden = true; $('blank').hidden = false; $('desk').classList.remove('open');
    for (const id of ['list', 'chat', 'timeline', 'metrics']) $(id).replaceChildren(); // leave no customer data on screen
  }
  function showApp() {
    $('login').hidden = true; $('app').hidden = false; $('logout').hidden = false;
    refresh(); clearInterval(timer);
    timer = setInterval(() => { if (!document.hidden) refresh(); }, 5000);
  }
  $('login').addEventListener('submit', async (e) => {
    e.preventDefault();
    $('loginBtn').disabled = true; $('loginError').textContent = '';
    try {
      const { token } = await api('/api/ops/login', { user: $('user').value, password: $('password').value });
      store.set(token); $('password').value = ''; showApp();
    } catch (err) { $('loginError').textContent = err instanceof TypeError ? "Can't reach the API. It may be waking up; try again in a minute." : err.message; }
    $('loginBtn').disabled = false;
  });
  $('logout').onclick = () => showLogin();

  // ---------- data ----------
  function listUrl() {
    const q = new URLSearchParams({ limit: '100' });
    const awb = $('fAwb').value.trim().toUpperCase();
    if (awb) q.set('awb', awb); // an exact AWB should be found whatever the other filters say
    else {
      if ($('fView').value === 'replied') q.set('replied', 'true');
      for (const [k, id] of [['state', 'fState'], ['reason', 'fReason'], ['language', 'fLanguage']]) if ($(id).value) q.set(k, $(id).value);
    }
    return `/api/ops/conversations?${q}`;
  }
  function fail(err) {
    if (err instanceof AuthError) return showLogin(err.message);
    $('status').textContent = 'Not updating: ' + (err instanceof TypeError ? "can't reach the API" : err.message);
    $('status').classList.add('bad');
  }
  async function refresh() {
    if (polling) return;
    polling = true;
    const s = session, url = listUrl(), id = selected;
    try {
      const [list, metrics, conv] = await Promise.all([api(url), api('/api/ops/metrics'), id ? api(`/api/ops/conversations/${id}`) : null]);
      if (s !== session) return;
      renderMetrics(metrics);
      if (url === listUrl()) renderList(list.conversations);
      if (conv && id === selected) renderConv(conv);
      $('status').textContent = `Updated ${new Date().toLocaleTimeString('en-IN', { timeZone: 'Asia/Kolkata' })}`;
      $('status').classList.remove('bad');
    } catch (err) { if (s === session) fail(err); } finally {
      polling = false;
      if (s === session && url !== listUrl()) refresh(); // filters changed while loading
    }
  }

  // ---------- render ----------
  function renderMetrics(m) {
    const pct = (v) => (v === null ? '–' : `${v}%`);
    const mins = m.median_minutes_to_resolve;
    const items = [
      ['Orders rescued', m.rescued.toLocaleString('en-IN'), `${pct(m.rescued_pct_of_replied)} of customers who replied`],
      ['Contacted', m.contacted.toLocaleString('en-IN'), `${m.replied.toLocaleString('en-IN')} replied`],
      ['Resolved', m.resolved.toLocaleString('en-IN'), `${m.by_outcome.rto || 0} returned`],
      ['Rescue rate', pct(m.rescued_pct_of_contacted), 'of everyone contacted'],
      ['Time to resolve', mins === null ? '–' : mins < 1 ? 'Under 1 min' : mins < 90 ? `${mins} min` : `${(mins / 60).toFixed(1)} h`, 'median, target under 2 h'],
      ['AI cost per rescue', m.llm_cost_inr_per_rescue === null ? '–' : `₹${m.llm_cost_inr_per_rescue.toFixed(3)}`, 'limit ₹10'],
    ];
    $('metrics').replaceChildren(...items.map(([label, value, note]) => { const d = el('div'); d.append(el('span', '', label), el('b', '', value), el('span', '', note)); return d; }));
  }

  function renderList(convs) {
    const list = $('list'), top = list.scrollTop, focused = document.activeElement?.dataset?.id;
    if (!convs.length) { list.replaceChildren(el('li', 'none', 'No conversations match these filters.')); return; }
    list.replaceChildren(...convs.map((c) => {
      const li = el('li'), b = el('button');
      b.type = 'button'; b.dataset.id = c.id; b.setAttribute('aria-current', String(c.id === selected));
      const row = el('span', 'row');
      row.append(el('b', '', c.customer), el('span', `tag ${c.human_takeover ? 'with-desk' : c.state}`, c.human_takeover ? 'With the desk' : STATE[c.state] || c.state));
      b.append(row, el('span', 'meta', `${c.brand}, ${c.city}. ${REASON[c.reason] || c.reason}, ${LANG[c.language] || c.language}`),
        el('span', 'meta', `${c.awb} · ${outcome(c.outcome) || when(c.last_customer_at || c.last_agent_at || c.created_at)}`));
      b.onclick = () => open(c.id);
      li.append(b); return li;
    }));
    list.scrollTop = top;
    if (focused) list.querySelector(`[data-id="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  function eventNote(t) {
    const d = t.detail || {};
    if (t.type === 'UNDERSTOOD') return `${d.intent} (${d.source === 'llm' ? 'language model' : 'rules'})`;
    if (t.type === 'MESSAGE_OUT' && d.by === 'human') return 'by the desk';
    if (t.type === 'HANDED_OFF' && d.reason) return String(d.reason).replaceAll('_', ' ');
    return '';
  }

  function renderConv({ conversation: c, messages, timeline }) {
    current = c;
    $('blank').hidden = true; $('conv').hidden = false;
    $('cTitle').textContent = `${c.customer} · ${c.brand}`;
    $('cSub').textContent = [c.awb, REASON[c.reason] || c.reason, STATE[c.state] || c.state, outcome(c.outcome)].filter(Boolean).join(' · ');
    const stopped = c.state === 'opted_out';
    $('takeover').textContent = c.human_takeover ? 'Hand back to bot' : 'Take over';
    $('takeover').hidden = stopped;
    $('text').disabled = $('send').disabled = stopped || !c.human_takeover;
    $('text').placeholder = stopped ? 'Customer sent STOP. Messaging is blocked.' : c.human_takeover ? 'Write to the customer…' : 'Take over to write';

    const chat = $('chat'), atEnd = chat.scrollHeight - chat.scrollTop - chat.clientHeight < 60 || chat.dataset.id !== c.id;
    chat.dataset.id = c.id;
    chat.replaceChildren(...messages.map((m) => {
      const d = el('div', `msg ${m.role}`, m.text);
      d.append(el('small', '', `${{ customer: 'Customer', agent: 'Bot', human: 'Desk' }[m.role]} · ${when(m.at)}`));
      return d;
    }));
    if (atEnd) chat.scrollTop = chat.scrollHeight;

    $('timeline').replaceChildren(...timeline.map((t) => {
      const li = el('li'), note = eventNote(t);
      li.append(document.createTextNode((EVENT[t.type] || t.type) + (note ? `: ${note}` : '')), el('time', '', when(t.at)));
      return li;
    }));
  }

  // ---------- actions ----------
  async function reload(id) {
    const conv = await api(`/api/ops/conversations/${id}`);
    if (id === selected) renderConv(conv);
  }
  async function open(id) {
    if (id !== selected) { $('text').value = ''; $('conv').hidden = true; $('blank').hidden = false; }
    selected = id; $('sendError').textContent = '';
    $('desk').classList.add('open');
    document.querySelectorAll('#list button').forEach((b) => b.setAttribute('aria-current', String(b.dataset.id === id)));
    try { await reload(id); } catch (err) { fail(err); }
  }
  $('back').onclick = () => { $('desk').classList.remove('open'); selected = null; };
  $('takeover').onclick = async () => {
    const c = current; if (!c) return;
    $('takeover').disabled = true; $('sendError').textContent = '';
    try { await api(`/api/ops/conversations/${c.id}/${c.human_takeover ? 'release' : 'takeover'}`, {}); await reload(c.id); if (current?.human_takeover) $('text').focus(); refresh(); }
    catch (err) { err instanceof AuthError ? fail(err) : ($('sendError').textContent = err.message); }
    $('takeover').disabled = false;
  };
  $('composer').addEventListener('submit', async (e) => {
    e.preventDefault();
    const c = current, text = $('text').value.trim(); if (!c || !text || $('send').disabled) return;
    $('send').disabled = true; $('sendError').textContent = '';
    try { await api(`/api/ops/conversations/${c.id}/send`, { text }); if (selected === c.id) $('text').value = ''; await reload(c.id); }
    catch (err) { $('send').disabled = false; err instanceof AuthError ? fail(err) : ($('sendError').textContent = `Not sent: ${err.message}`); }
  });

  for (const [id, map] of [['fState', STATE], ['fReason', REASON], ['fLanguage', LANG]]) for (const [v, t] of Object.entries(map)) $(id).append(new Option(t, v));
  $('filters').addEventListener('submit', (e) => { e.preventDefault(); refresh(); });
  $('filters').addEventListener('change', () => refresh());

  store.get() ? showApp() : showLogin();
})();
