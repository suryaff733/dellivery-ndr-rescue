(() => {
  const API = (window.API_BASE || '').replace(/\/$/, '');
  const $ = (id) => document.getElementById(id);
  const chat = $('chat'), chips = $('chips'), text = $('text'), sendBtn = $('sendBtn'), startBtn = $('startBtn');
  let convId = null, busy = false, turn = 0, shown = '';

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

  function bubble(role, t) {
    const d = document.createElement('div');
    d.className = `msg ${role}`;
    d.textContent = t;
    chat.appendChild(d);
    chat.scrollTop = chat.scrollHeight;
  }
  function typing(on) {
    chat.querySelector('.typing')?.remove();
    if (on) { const d = document.createElement('div'); d.className = 'typing'; d.setAttribute('aria-label', 'Dellivery is typing'); d.innerHTML = '<i></i><i></i><i></i>'; chat.appendChild(d); chat.scrollTop = chat.scrollHeight; }
  }
  function setBusy(b) { busy = b; sendBtn.disabled = b || !convId; text.disabled = !convId; text.placeholder = convId ? 'Reply as the customer' : 'Start a chat to reply'; chips.querySelectorAll('button').forEach((x) => (x.disabled = b)); }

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

  // One word for where the parcel stands, stamped on the label.
  function stamp(sh) {
    const did = (e) => sh.timeline.some((t) => t.event === e);
    const [text, tone] = sh.status === 'REATTEMPT_SCHEDULED' ? ['Rebooked', 'good']
      : sh.status === 'RTO_CONFIRMED' ? ['Going back', 'plain']
      : /PREPAID/.test(sh.payment_mode) ? ['Paying online', 'good']
      : did('ADDRESS_UPDATED') ? ['Address fixed', 'good']
      : sh.opted_out ? ['Opted out', 'plain']
      : sh.status === 'NDR' ? ['Delivery failed', 'bad'] : [words(sh.status), 'plain'];
    const el = $('stamp');
    if (el.textContent === text) return;
    el.textContent = text; el.className = `stamp ${tone}`; void el.offsetWidth; el.classList.add('hit');
  }
  // Decorative barcode; the bar widths come from the AWB.
  function drawBars(awb) {
    let x = 0, out = '';
    for (const ch of awb) {
      const c = ch.charCodeAt(0);
      for (let i = 0; i < 3; i++) { const w = 1 + ((c >> (i * 2)) & 3); out += `<rect x="${x}" width="${w}" height="10"/>`; x += w + 1 + ((c >> i) & 1); }
    }
    const b = $('bars');
    b.setAttribute('viewBox', `0 0 ${x - 1} 10`); b.setAttribute('fill', 'currentColor'); b.innerHTML = out;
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
    try {
      const s = await api(`/api/demo/conversations/${convId}`);
      if ($('fAwb').textContent !== s.awb) { $('fAwb').textContent = s.awb; drawBars(s.awb); }
      setFact('fState', STATE_LABEL[s.state] || s.state);
      const sh = s.shipment;
      if (sh) {
        stamp(sh);
        setFact('fNext', sh.next_attempt ? `${fmtDate(sh.next_attempt.date)}, ${sh.next_attempt.slot}` : 'None');
        setFact('fPay', PAY[sh.payment_mode] || words(sh.payment_mode));
        setFact('fPin', sh.pincode || '–');
        setFact('fOpt', sh.opted_out ? 'Stopped by customer' : 'Allowed');
        const tl = $('timeline');
        tl.innerHTML = '';
        (sh.timeline.length ? sh.timeline : [{ event: 'NOTHING_YET' }]).forEach((t) => {
          const li = document.createElement('li');
          li.appendChild(document.createTextNode(EVENT[t.event] || words(t.event)));
          if (t.at) { const tm = document.createElement('time'); tm.textContent = fmtTime(t.at); li.appendChild(tm); }
          tl.appendChild(li);
        });
      }
    } catch { /* keep the last view */ }
  }

  // Pick up messages the customer didn't trigger: a person at the desk, or a reminder.
  async function poll() {
    if (!convId || busy || document.hidden) return;
    const id = convId, at = turn;
    try {
      const { messages } = await api(`/api/demo/conversations/${id}/messages`);
      const key = JSON.stringify(messages);
      if (id !== convId || busy || at !== turn || key === shown) return; // something was sent meanwhile
      const isNew = shown && messages.at(-1)?.role !== 'customer';
      shown = key;
      chat.innerHTML = '';
      messages.forEach((m) => bubble(m.role, m.text));
      if (isNew) refresh();
    } catch { /* try again next time */ }
  }
  setInterval(poll, 4000);

  async function send(t) {
    t = (t ?? text.value).trim();
    if (!t || !convId || busy) return;
    text.value = '';
    turn++;
    bubble('customer', t);
    setBusy(true); typing(true);
    try {
      const r = await api(`/api/demo/conversations/${convId}/messages`, { method: 'POST', body: JSON.stringify({ text: t }) });
      typing(false);
      if (!r.messages.length) bubble('system', 'No reply: the bot stays silent here (opted out or handed to a person).');
      r.messages.forEach((m) => bubble('agent', m.text));
    } catch (e) {
      typing(false); bubble('system', e.message);
    }
    setBusy(false); text.focus();
    refresh();
  }

  $('setup').addEventListener('submit', async (e) => {
    e.preventDefault();
    const pick = new FormData(e.target), reason = pick.get('reason'), language = pick.get('language');
    startBtn.disabled = true; startBtn.textContent = 'Starting…';
    const slow = setTimeout(() => ($('coldHint').hidden = false), 4000);
    chat.innerHTML = ''; chips.innerHTML = ''; convId = null; shown = ''; setBusy(true); typing(true);
    $('chatSub').textContent = 'Opening a new shipment…';
    if (matchMedia('(max-width: 1080px)').matches) $('phone').scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
    try {
      const r = await api('/api/demo/start', { method: 'POST', body: JSON.stringify({ reason, language }) });
      convId = r.conversation_id;
      typing(false);
      $('chatSub').textContent = REASON_LABEL[r.reason] || r.reason;
      r.messages.forEach((m) => bubble('agent', m.text));
      renderChips(language, reason);
      setBusy(false); text.focus();
      refresh();
    } catch (err) {
      typing(false); $('chatSub').textContent = 'No chat open'; bubble('system', `The chat didn't start. ${err.message}`); setBusy(false);
    }
    clearTimeout(slow); $('coldHint').hidden = true;
    startBtn.disabled = false; startBtn.textContent = 'New chat';
  });
  $('composer').addEventListener('submit', (e) => { e.preventDefault(); send(); });

  drawBars('DELLIVERY');

  // API status
  (async () => {
    const el = $('api');
    try {
      const h = await fetch(API + '/health').then((r) => r.json());
      el.classList.add('up'); $('apiText').textContent = 'Live';
    } catch { el.classList.add('down'); $('apiText').textContent = 'Server unreachable'; }
  })();
})();
