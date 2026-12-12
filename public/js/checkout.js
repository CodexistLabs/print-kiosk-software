// Checkout: customer details, pickup slot, place order, confirmation.
import { el, money } from './format.js';

const $ = (id) => document.getElementById(id);

function newRequestId() {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`;
}

function pad(n) {
  return String(n).padStart(2, '0');
}

function minutesOf(hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  return h * 60 + m;
}

export function createCheckout({ getShop, getLines, getTotals, onPlaced }) {
  const dialog = $('checkout-dialog');
  const form = $('checkout-form');
  const error = $('checkout-error');
  const submit = $('place-order');
  const state = { requestId: null, day: null, time: null };

  function days() {
    const out = [];
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    const fmt = new Intl.DateTimeFormat('en-ZA', { weekday: 'short', day: 'numeric', month: 'short' });
    for (let i = 0; i < getShop().pickupDays; i += 1) {
      const d = new Date(today);
      d.setDate(d.getDate() + i);
      out.push({ date: d, label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : fmt.format(d) });
    }
    return out.filter((d) => slots(d.date).length > 0);
  }

  function slots(day) {
    const { pickupOpen, pickupClose } = getShop();
    const earliest = Date.now() + 30 * 60 * 1000; // give staff at least 30 minutes
    const out = [];
    for (let m = minutesOf(pickupOpen); m <= minutesOf(pickupClose); m += 30) {
      const when = new Date(day);
      when.setHours(Math.floor(m / 60), m % 60, 0, 0);
      if (when.getTime() >= earliest) out.push({ when, label: `${pad(when.getHours())}:${pad(when.getMinutes())}` });
    }
    return out;
  }

  function chip(label, active, onclick) {
    return el('button', { type: 'button', class: `chip${active ? ' active' : ''}`, role: 'radio', 'aria-checked': String(active), onclick }, label);
  }

  function render() {
    const dayList = days();
    if (!state.day || !dayList.some((d) => d.date.getTime() === state.day.getTime())) state.day = dayList[0]?.date ?? null;
    $('pickup-days').replaceChildren(...dayList.map((d) => chip(d.label, d.date.getTime() === state.day?.getTime(), () => {
      state.day = d.date;
      state.time = null;
      render();
    })));
    const times = state.day ? slots(state.day) : [];
    if (state.time && !times.some((t) => t.when.getTime() === state.time.getTime())) state.time = null;
    $('pickup-times').replaceChildren(...times.map((t) => chip(t.label, t.when.getTime() === state.time?.getTime(), () => {
      state.time = t.when;
      render();
    })));
    const { items, total } = getTotals();
    $('checkout-items').textContent = `${items} item${items === 1 ? '' : 's'}`;
    $('checkout-total').textContent = money(total);
  }

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  form.addEventListener('submit', async (ev) => {
    ev.preventDefault();
    error.hidden = true;
    const name = $('cust-name').value.trim();
    const phone = $('cust-phone').value.trim();
    if (name.length < 2) return showError('Please enter your name.');
    if (!/^(\+27|0)[\d\s()-]{9,14}$/.test(phone)) return showError('Please enter a valid contact number.');
    if (!state.time) return showError('Please choose a pickup time.');

    submit.disabled = true;
    submit.textContent = 'Placing order...';
    try {
      const items = getLines().map(({ photoId, productId, substrateId, filter, fit, quantity }) => ({ photoId, productId, substrateId, filter, fit, quantity }));
      const res = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ requestId: state.requestId, customer: { name, phone, pickupAt: state.time.toISOString() }, items }),
      });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(body.error ?? 'Something went wrong');
      dialog.close();
      form.reset();
      showDone(body.order);
      onPlaced(body.order);
    } catch (err) {
      showError(`${err.message}. Please try again or ask staff for help.`);
    } finally {
      submit.disabled = false;
      submit.textContent = 'Place order';
    }
  });

  function showDone(order) {
    const fmt = new Intl.DateTimeFormat('en-ZA', { timeZone: getShop().timeZone, weekday: 'long', day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit', hour12: false });
    $('done-number').textContent = order.orderNumber;
    $('done-pickup').textContent = `Ready for collection ${fmt.format(new Date(order.pickupAt))}`;
    $('done-total').textContent = `Total ${money(order.totalCents)}`;
    $('done-dialog').showModal();
  }

  $('checkout-close').addEventListener('click', () => dialog.close());
  $('done-close').addEventListener('click', () => $('done-dialog').close());

  return {
    open() {
      // One request id per checkout attempt, reused on retry so a double tap never makes two orders.
      state.requestId = newRequestId();
      error.hidden = true;
      render();
      dialog.showModal();
      $('cust-name').focus();
    },
  };
}
