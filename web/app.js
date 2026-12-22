(() => {
  const API = (window.API_BASE || '').replace(/\/$/, '');
  const $ = (id) => document.getElementById(id);
  const chat = $('chat'), chips = $('chips'), text = $('text'), sendBtn = $('sendBtn'), cases = [...document.querySelectorAll('.case')];
  let convId = null, busy = false, turn = 0, shown = [], refreshes = 0;

  const REASON_LABEL = {
    CUSTOMER_NOT_REACHABLE: 'Customer not reachable', ADDRESS_ISSUE: 'Address issue', COD_NOT_READY: 'Cash not ready',
    FUTURE_DELIVERY_REQUESTED: 'Later day requested', CUSTOMER_REFUSED: 'Customer refused',
  };
  const STATE_LABEL = {
    awaiting_reply: 'Waiting for a reply', collecting: 'Talking', awaiting_confirm: 'Waiting for a yes',
    resolved: 'Resolved', closed: 'Closed', opted_out: 'Stopped', handed_off: 'With the support desk',
  };
  // Suggested customer replies per language and reason.
  const SUGGEST = {
    en: { CUSTOMER_NOT_REACHABLE: ['Sorry, I missed the call. Tomorrow evening please', 'Can you come on Sunday?'], ADDRESS_ISSUE: ['The address is Flat 302, Shanti Apartments, Sector 21, near SBI ATM, pincode 41102', '560038'], COD_NOT_READY: ['I can pay online instead', 'Give me a discount and I will take it'], FUTURE_DELIVERY_REQUESTED: ['Day after tomorrow morning', 'Next week'], CUSTOMER_REFUSED: ['I did not order this, cancel it'], _: ['yes', 'no', 'STOP'] },
    hinglish: { CUSTOMER_NOT_REACHABLE: ['Sorry phone band tha. Kal shaam ko bhej do', 'Parso subah'], ADDRESS_ISSUE: ['Address galat hai. Flat 4B, Sai Residency, MG Road, Andheri ke paas, 400053'], COD_NOT_READY: ['Cash nahi hai, online pay kar dunga'], FUTURE_DELIVERY_REQUESTED: ['Parso dopahar ko'], CUSTOMER_REFUSED: ['Maine order nahi kiya, cancel karo'], _: ['haan', 'nahi', 'STOP'] },
    hi: { CUSTOMER_NOT_REACHABLE: ['माफ़ कीजिए, फ़ोन बंद था। कल शाम को भेज दीजिए'], ADDRESS_ISSUE: ['पता गलत है। फ्लैट 12, गंगा अपार्टमेंट, सेक्टर 5, मंदिर के पास, 110016'], COD_NOT_READY: ['नकद नहीं है, ऑनलाइन भुगतान करूँगा'], FUTURE_DELIVERY_REQUESTED: ['परसों सुबह'], CUSTOMER_REFUSED: ['मैंने यह ऑर्डर नहीं किया। रद्द कीजिए।'], _: ['हाँ', 'नहीं', 'STOP'] },
    ta: { CUSTOMER_NOT_REACHABLE: ['மன்னிக்கவும். நாளை மாலை அனுப்புங்கள்'], ADDRESS_ISSUE: ['முகவரி: 7, லட்சுமி நகர், அண்ணா சாலை, கோவில் அருகில், 600040'], COD_NOT_READY: ['பணம் இல்லை. ஆன்லைனில் செலுத்தலாமா?'], FUTURE_DELIVERY_REQUESTED: ['நாளை மறுநாள் காலை'], CUSTOMER_REFUSED: ['நான் ஆர்டர் செய்யவில்லை. ரத்து செய்யுங்கள்'], _: ['ஆம்', 'இல்லை', 'STOP'] },
  };

  async function api(path, opts = {}) {
    const res = await fetch(API + path, { ...opts, headers: { 'content-type': 'application/json', ...(opts.headers || {}) } });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(body.error || `Request failed (${res.status})`);
    return body;
  }

  // `shown` lists the real messages on screen, so polling only adds what is missing and never redraws the chat.
  const keyOf = (role, t) => `${role}|${t}`;
  function bubble(role, t, animate = true) {
    const d = document.createElement('div');
    d.className = `msg ${role}${animate ? ' new' : ''}`;
    d.textContent = t;
    chat.insertBefore(d, chat.querySelector('.typing'));
    if (role !== 'system') shown.push(keyOf(role, t));
    chat.scrollTop = chat.scrollHeight;
  }
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  /** Keeps a loader up for a moment even when the server is quick, so it never just flickers. */
  const atLeast = async (ms, p) => { const [r] = await Promise.allSettled([p, wait(ms)]); if (r.status === 'rejected') throw r.reason; return r.value; };
  async function say(messages) {
    for (const [i, m] of messages.entries()) { if (i) await wait(500); bubble('agent', m.text); }
  }
  function typing(on) {
    chat.querySelector('.typing')?.remove();
    if (on) { const d = document.createElement('div'); d.className = 'typing'; d.setAttribute('aria-label', 'Dellivery is typing'); d.innerHTML = '<i></i><i></i><i></i>'; chat.appendChild(d); chat.scrollTop = chat.scrollHeight; }
  }
  function setBusy(b) { busy = b; sendBtn.disabled = b || !convId; text.disabled = !convId; text.placeholder = convId ? 'Reply as the customer' : 'Tap a problem above to start'; cases.forEach((x) => (x.disabled = b)); chips.querySelectorAll('button').forEach((x) => (x.disabled = b)); }

  function renderChips(lang, reason) {
    const s = SUGGEST[lang] || SUGGEST.en;
    chips.innerHTML = '';
    [...(s[reason] || []), ...s._].forEach((t) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = t.length > 38 ? t.slice(0, 36) + '…' : t;
      b.title = t;
      b.onclick = () => send(t);
      chips.appendChild(b);
    });
  }

  // Where the parcel stands, in a few words.
  function banner(sh) {
    const did = (e) => sh.timeline.some((t) => t.event === e);
    const n = sh.next_attempt;
    const [text, sub, tone, icon] = sh.status === 'REATTEMPT_SCHEDULED' ? ['New delivery booked', n ? `${fmtDate(n.date)}, ${n.slot}` : 'Date saved', 'mint', 'good']
      : sh.status === 'RTO_CONFIRMED' ? ['Going back to the seller', 'The customer confirmed the return', 'lilac', 'plain']
      : /PREPAID/.test(sh.payment_mode) ? ['Switched to online payment', 'Payment link sent by SMS', 'mint', 'good']
      : did('ADDRESS_UPDATED') ? ['Address corrected', 'The courier comes on the next run', 'mint', 'good']
      : sh.opted_out ? ['Customer opted out', 'No more messages will be sent', 'grey', 'plain']
      : sh.status === 'NDR' ? ['Delivery failed', 'Waiting for the customer', 'peach', 'bad'] : [words(sh.status), '', 'grey', 'plain'];
    $('banner').className = `banner ${tone}`;
    $('bannerIcon').innerHTML = $('icons').content.querySelector(`[data-i=${icon}]`).innerHTML;
    $('bannerText').textContent = text; $('bannerSub').textContent = sub;
  }
  /** Placeholder shapes while a new shipment loads. */
  function shipLoading() {
    $('banner').className = 'banner grey';
    $('bannerText').textContent = 'Creating the shipment'; $('bannerSub').textContent = 'This takes a few seconds';
    $('bannerIcon').innerHTML = '<i class="spinner" style="display:block;width:28px;height:28px"></i>';
    for (const id of ['fAwb', 'fPay', 'fPin', 'fState']) $(id).innerHTML = '<span class="bone" style="width:80%;height:22px"></span>';
    $('timeline').innerHTML = '<li><span class="bone" style="width:60%;height:18px"></span></li>';
  }
  function shipFailed() {
    $('banner').className = 'banner peach'; $('bannerIcon').innerHTML = $('icons').content.querySelector('[data-i=bad]').innerHTML;
    $('bannerText').textContent = 'No shipment'; $('bannerSub').textContent = 'Tap a problem to try again';
    for (const id of ['fAwb', 'fPay', 'fPin', 'fState']) $(id).textContent = '–';
    $('timeline').innerHTML = '<li>Nothing yet</li>';
  }
  const words = (s) => { const t = s.replaceAll('_', ' ').toLowerCase(); return t[0].toUpperCase() + t.slice(1); };
  const EVENT = { DELIVERY_FAILED: 'Delivery failed', REATTEMPT_SCHEDULED: 'New delivery booked', ADDRESS_UPDATED: 'Address updated', PAYMENT_LINK_SENT: 'Payment link sent', RTO_CONFIRMED: 'Return to seller confirmed', CUSTOMER_OPTED_OUT: 'Customer opted out' };
  const PAY = { COD: 'Cash on delivery', PREPAID_PENDING: 'Online, link sent', PREPAID: 'Paid online' };

  function setFact(id, value) {
    const el = $(id);
    if (el.textContent !== value) { el.textContent = value; el.classList.remove('changed'); void el.offsetWidth; el.classList.add('changed'); }
  }
  const fmtTime = (iso) => new Date(iso).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Kolkata' });
  const fmtDate = (d) => new Date(d + 'T00:00:00+05:30').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Asia/Kolkata' });

  async function refresh() {
    if (!convId) return;
    const id = convId, n = ++refreshes;
    $('sync').hidden = false;
    try {
      const s = await atLeast(500, api(`/api/demo/conversations/${id}`));
      if (n !== refreshes) return; // a newer refresh, or a new chat, has taken over
      setFact('fAwb', s.awb);
      setFact('fState', STATE_LABEL[s.state] || s.state);
      const sh = s.shipment;
      if (sh) {
        banner(sh);
        setFact('fPay', PAY[sh.payment_mode] || words(sh.payment_mode));
        setFact('fPin', sh.pincode || '–');
        $('timeline').replaceChildren(...sh.timeline.map((t) => {
          const li = document.createElement('li');
          li.append(EVENT[t.event] || words(t.event));
          if (t.at) { const tm = document.createElement('time'); tm.textContent = fmtTime(t.at); li.append(tm); }
          return li;
        }));
      }
    } catch {
      if (n === refreshes && $('fAwb').querySelector('.bone')) shipFailed();
    }
    if (n === refreshes) $('sync').hidden = true;
  }

  // Pick up messages the customer didn't trigger: a person at the desk, or a reminder.
  async function poll() {
    if (!convId || busy || document.hidden) return;
    const id = convId, at = turn;
    try {
      const { messages } = await api(`/api/demo/conversations/${id}/messages`);
      if (id !== convId || busy || at !== turn) return; // something was sent meanwhile
      const keys = messages.map((m) => keyOf(m.role, m.text));
      if (shown.some((k, i) => k !== keys[i])) { // out of step, e.g. a send that failed: start over
        chat.innerHTML = ''; shown = [];
        messages.forEach((m) => bubble(m.role, m.text, false));
      } else if (keys.length > shown.length) {
        messages.slice(shown.length).forEach((m) => bubble(m.role, m.text));
        refresh();
      }
    } catch { /* try again next time */ }
  }
  setInterval(poll, 4000);

  /**
   * The connection dropped after sending (a server restart, weak signal). The server may well have handled
   * the message, so read the saved chat instead of sending again. Returns the replies, or null if it never arrived.
   */
  async function recover() {
    let arrived = false;
    for (let i = 0; i < 10; i++) {
      await wait(2000);
      try {
        const { messages } = await api(`/api/demo/conversations/${convId}/messages`);
        const rest = messages.slice(shown.length);
        arrived = messages.length >= shown.length;
        if (rest.length) return rest;
        if (i >= 4) break;
      } catch { /* still down */ }
    }
    return arrived ? [] : null;
  }

  async function send(t) {
    t = (t ?? text.value).trim();
    if (!t || !convId || busy) return;
    text.value = '';
    turn++;
    bubble('customer', t);
    setBusy(true); typing(true);
    try {
      const r = await atLeast(700, api(`/api/demo/conversations/${convId}/messages`, { method: 'POST', body: JSON.stringify({ text: t }) }));
      typing(false);
      if (r.saved) { // a card number or OTP was removed: show the chat as it was saved
        const mine = [...chat.querySelectorAll('.msg.customer')].pop();
        mine.textContent = r.saved; shown[shown.length - 1] = keyOf('customer', r.saved);
      }
      if (!r.messages.length) bubble('system', 'No reply: the bot stays silent here (opted out or handed to a person).');
      await say(r.messages);
    } catch (e) {
      const rest = e instanceof TypeError ? await recover() : null; // TypeError: fetch got no answer at all
      typing(false);
      if (rest) rest.forEach((m) => bubble(m.role, m.text));
      else {
        chat.querySelector('.msg.customer:last-of-type')?.remove(); shown.pop(); text.value = t;
        bubble('system', e instanceof TypeError ? 'No connection. Your message was not sent, try again.' : e.message);
      }
    }
    setBusy(false); text.focus({ preventScroll: true });
    refresh();
  }

  /** Who the visitor is playing, so the name in the chat is no surprise. */
  function showRole(c) {
    $('role').hidden = !c;
    if (!c) return;
    $('roleName').textContent = `You are playing ${c.name}`;
    $('roleOrder').textContent = [`${c.brand} order`, c.items.join(', '), c.cod_amount ? `₹${c.cod_amount.toLocaleString('en-IN')} cash on delivery` : ''].filter(Boolean).join(' · ');
  }

  async function start(card) {
    if (busy) return;
    const reason = card.dataset.reason, language = document.querySelector('input[name=language]:checked').value;
    const tile = card.querySelector('.tile'), icon = tile.innerHTML;
    cases.forEach((c) => c.classList.toggle('on', c === card));
    convId = null; shown = []; refreshes++; $('sync').hidden = true;
    chat.innerHTML = ''; chips.innerHTML = ''; showRole(null);
    setBusy(true); typing(true); shipLoading();
    tile.innerHTML = '<i class="spinner"></i>';
    $('chatSub').textContent = 'Starting the chat…';
    const slow = setTimeout(() => ($('coldHint').hidden = false), 5000);
    if ($('phone').getBoundingClientRect().bottom > innerHeight) $('phone').scrollIntoView({ block: matchMedia('(max-width: 760px)').matches ? 'start' : 'nearest', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    try {
      const r = await atLeast(700, api('/api/demo/start', { method: 'POST', body: JSON.stringify({ reason, language }) }));
      convId = r.conversation_id;
      typing(false);
      $('chatSub').textContent = REASON_LABEL[r.reason] || r.reason;
      showRole(r.customer);
      await say(r.messages);
      renderChips(language, reason);
      refresh();
    } catch (err) {
      typing(false); shipFailed(); card.classList.remove('on');
      $('chatSub').textContent = 'No chat open'; bubble('system', `The chat didn't start. ${err.message}`);
    }
    clearTimeout(slow); $('coldHint').hidden = true;
    tile.innerHTML = icon;
    setBusy(false); if (convId) text.focus({ preventScroll: true });
  }
  cases.forEach((c) => (c.onclick = () => start(c)));
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); send(); });

  // API status
  (async () => {
    const el = $('api');
    try {
      const h = await fetch(API + '/health').then((r) => r.json());
      el.classList.add('up'); $('apiText').textContent = 'Live';
      // telegram.me, not t.me: some Indian internet providers block t.me.
      if (h.telegram?.ready && /^\w+$/.test(h.telegram.username)) { $('tgLink').href = `https://telegram.me/${h.telegram.username}`; $('tg').hidden = false; }
    } catch { el.classList.add('down'); $('apiText').textContent = 'Server unreachable'; }
  })();
})();
