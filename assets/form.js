import { API_BASE, CONTACT_EMAIL, PUBLIC_KEY } from './config.js';
import { seal } from './crypto-core.mjs';

const $ = (id) => document.getElementById(id);
const form = $('form');
const err = $('err');

if (CONTACT_EMAIL) {
  const p = $('contact');
  p.append('Questions? Email ');
  const a = document.createElement('a');
  a.href = `mailto:${CONTACT_EMAIL}`;
  a.textContent = CONTACT_EMAIL;
  p.append(a, '.');
}

function fail(msg) {
  err.textContent = msg;
  err.classList.remove('hidden');
  err.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

const MESSAGES = {
  consent_required: 'Please tick the consent box to take part.',
  adult_required: 'You need to be 18 or older to take part.',
  slow_down: 'Too many sign-ups from this network just now. Please try again in an hour.',
};

form.addEventListener('submit', async (e) => {
  e.preventDefault();
  err.classList.add('hidden');
  const name = $('name').value.trim();
  const email = $('email').value.trim();
  const category = form.querySelector('input[name=category]:checked')?.value;
  const ageBand = form.querySelector('input[name=age_band]:checked')?.value || null;

  if (name.length < 2) return fail('Please enter your name.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Please enter a valid email address.');
  if (!$('adult').checked) return fail(MESSAGES.adult_required);
  if (!$('consent').checked) return fail(MESSAGES.consent_required);

  const btn = $('submit');
  btn.disabled = true;
  btn.textContent = 'Securing your details…';
  try {
    const identity_ct = await seal(PUBLIC_KEY, { name, email });
    const res = await fetch(`${API_BASE}/v1/register`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        consent: true, adult: true, category, age_band: ageBand, identity_ct,
        website: form.elements.website.value,
      }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(MESSAGES[body.error] || 'Something went wrong. Please try again.');
    showCode(body.code);
  } catch (ex) {
    fail(ex.message || 'Could not reach the study server. Check your connection and try again.');
  } finally {
    btn.disabled = false;
    btn.textContent = 'Get my study code';
  }
});

function showCode(code) {
  // groups of four read back far more reliably than twelve characters in a row
  $('code').textContent = code.match(/.{1,4}/g).join('-').toUpperCase();
  $('open').href = `cardiosimple://join?token=${encodeURIComponent(code)}`;
  $('intro').classList.add('hidden');
  $('signup').classList.add('hidden');
  $('done').classList.remove('hidden');
  window.scrollTo({ top: 0 });
  // nothing about the person stays in this tab
  form.reset();
}
