/** Runs the steps card: paste the link, follow, use the tools. */

/** Set by the server. `tools` is null until this visitor has unlocked them. */
const state = JSON.parse(document.getElementById('state').textContent);
// Count down with the server's clock, because visitors' clocks can be wrong.
const clockOffset = state.now - Date.now();

const byId = id => document.getElementById(id);
/** In order. A visitor's stage is the index of the step to show. */
const steps = ['step-link', 'step-follow', 'step-tools'].map(byId);
const LAST_STEP = steps.length - 1;
let countdown;

/** Sends one step to the server. Throws an Error with a message for the visitor. */
async function sendStep(action, body = {}) {
  let response;
  try {
    response = await fetch(`/api/hook/${state.slug}/${action}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
  } catch {
    throw new Error('No connection. Check your internet and try again.');
  }
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function toolRow({ name, description, url }) {
  const title = document.createElement('b');
  title.textContent = name;
  const details = document.createElement('span');
  details.textContent = description;
  const link = document.createElement('a');
  Object.assign(link, { className: 'button', href: url, target: '_blank', rel: 'noopener' });
  link.append(title, details);
  const row = document.createElement('li');
  row.append(link);
  return row;
}

/** Draws the card from `state`. */
function render() {
  const current = state.tools ? LAST_STEP : state.stage;
  steps.forEach((step, index) => { step.hidden = index !== current; });
  document.querySelectorAll('.bars i').forEach((bar, index) => bar.classList.toggle('on', index <= current));
  byId('step-number').textContent = `Step ${current + 1} of ${LAST_STEP}`;
  byId('steps-done').textContent = `${current} of ${LAST_STEP} done`;
  if (state.tools) {
    byId('progress').hidden = true;
    byId('timer').hidden = true;
    clearInterval(countdown);
    byId('tools').replaceChildren(...state.tools.map(toolRow));
  }
}

/** Redraws, then moves focus so keyboard and screen reader users follow along. */
function advance(changes) {
  Object.assign(state, changes);
  render();
  steps.find(step => !step.hidden).querySelector('h2').focus();
}

byId('step-link').addEventListener('submit', async event => {
  event.preventDefault();
  byId('link-error').textContent = '';
  try {
    await sendStep('link', { url: byId('link').value });
    advance({ stage: 1 });
  } catch (error) {
    byId('link-error').textContent = error.message;
    byId('link').focus();
  }
});

byId('follow').addEventListener('click', () => { byId('unlock').disabled = false; });

byId('unlock').addEventListener('click', async () => {
  byId('unlock-error').textContent = '';
  try {
    const { tools } = await sendStep('unlock');
    advance({ tools });
  } catch (error) {
    byId('unlock-error').textContent = error.message;
  }
});
function tick() {
  const seconds = Math.ceil((Date.parse(state.deadline) - Date.now() - clockOffset) / 1000);
  if (seconds <= 0) {
    clearInterval(countdown);
    // A short wait makes sure the server also sees the deadline as passed.
    setTimeout(() => location.reload(), 1500);
    return;
  }
  const pad = number => String(number).padStart(2, '0');
  byId('hours').textContent = pad(Math.floor(seconds / 3600));
  byId('minutes').textContent = pad(Math.floor(seconds / 60) % 60);
  byId('seconds').textContent = pad(seconds % 60);
}

render();
if (state.deadline && !state.tools) {
  byId('timer').hidden = false;
  countdown = setInterval(tick, 1000);
  tick();
}
