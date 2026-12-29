/** The admin page: edit hooks, with a preview beside the form. */

const MAX_IMAGE_BYTES = 4 * 1024 * 1024;
const NEW_HOOK = { accent: '#d4145a', tools: [{}] };
/** Form fields copied to and from a hook unchanged. */
const TEXT_FIELDS = ['headline', 'struck', 'highlight', 'subtext', 'handle', 'postUrl', 'slug', 'accent',
  'coverTop', 'coverTitle', 'coverBottom'];
const TOOL_FIELDS = [['name', 'Name'], ['url', 'Link'], ['description', 'What it does']];

const byId = id => document.getElementById(id);
const form = byId('edit');
const fields = form.elements;

let hooks = [];
let homeId = '';
let current = null;          // the saved hook being edited, or null for a new one
let coverImage = '';
let hasUnsavedEdits = false;
let discardConfirmed = false;

// ----- helpers -----

/** Calls the admin API. Shows the login form again if the session has ended. */
async function api(method, path, body) {
  const response = await fetch(`/api/admin/${path}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body && JSON.stringify(body),
  });
  const result = await response.json();
  if (response.status === 401 && path !== 'login') showLogin();
  if (!response.ok) throw new Error(result.error);
  return result;
}

function showMessage(text, isError = false) {
  byId('msg').textContent = text;
  byId('msg').classList.toggle('bad', isError);
}

/** Wraps an event handler so any failure is shown to the admin. */
const reportErrors = handler => async event => {
  try { await handler(event); } catch (error) { showMessage(error.message, true); }
};

function markEdited() {
  hasUnsavedEdits = true;
  discardConfirmed = false;
}

/** With unsaved edits, the first click warns and the second one discards them. */
function canLeave() {
  if (!hasUnsavedEdits || discardConfirmed) return true;
  discardConfirmed = true;
  showMessage('You have unsaved changes. Save, or click again to discard them.', true);
  return false;
}

/** The date field needs local time without a zone, but hooks store UTC. */
function toLocalInput(iso) {
  if (!iso) return '';
  const date = new Date(iso);
  return new Date(date - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/** Uploads a picture straight to storage and returns the path to save with the hook. */
async function uploadImage(file) {
  const { path, uploadUrl } = await api('POST', 'image', { type: file.type, size: file.size });
  const response = await fetch(uploadUrl, { method: 'PUT', headers: { 'Content-Type': file.type }, body: file });
  if (!response.ok) throw new Error('The picture could not be uploaded. Try again.');
  return path;
}

// ----- drawing -----

function showLogin() {
  byId('app').hidden = true;
  byId('login').hidden = false;
}

function addToolFields(tool = {}) {
  const box = document.createElement('div');
  box.className = 'tool';
  for (const [key, title] of TOOL_FIELDS) {
    const input = document.createElement('input');
    input.dataset.key = key;
    input.value = tool[key] || '';
    if (key === 'url') input.placeholder = 'https://';
    const label = document.createElement('label');
    label.append(title, input);
    box.append(label);
  }
  const remove = document.createElement('button');
  Object.assign(remove, { type: 'button', className: 'quiet', textContent: 'Remove tool' });
  remove.addEventListener('click', () => { box.remove(); markEdited(); });
  box.append(remove);
  byId('tools').append(box);
}

function drawHookList() {
  byId('list').replaceChildren(...hooks.map(hook => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = `/${hook.slug}${hook.id === homeId ? ' (home)' : ''}`;
    button.setAttribute('aria-current', hook === current);
    button.addEventListener('click', () => { if (canLeave()) openHook(hook); });
    return button;
  }));
}

function fillForm(hook) {
  for (const name of TEXT_FIELDS) fields[name].value = hook[name] || '';
  fields.deadline.value = toLocalInput(hook.deadline);
  coverImage = hook.coverImage || '';
  byId('image').value = '';
  byId('noImage').hidden = !coverImage;
  byId('tools').replaceChildren();
  hook.tools.forEach(addToolFields);
  byId('del').textContent = 'Delete';
  discardConfirmed = false;
  showMessage('');
}

/** These buttons only make sense once a hook has been saved. */
function showSavedHookButtons(visible) {
  for (const id of ['copy', 'home', 'del']) byId(id).hidden = !visible;
}

function openHook(hook) {
  current = hook;
  fillForm(hook);
  hasUnsavedEdits = false;
  showSavedHookButtons(true);
  const { views, linkPasted, unlocked } = hook.stats;
  byId('stats').textContent = `${views} views, ${linkPasted} pasted the link, ${unlocked} unlocked`;
  byId('frame').src = `/${hook.slug}?preview=${Date.now()}`;   // a new value forces a reload
  drawHookList();
}

/** Starts a new hook from the open one, since most hooks share a username and tools. */
function openNewHook() {
  const template = current || NEW_HOOK;
  current = null;
  fillForm({ ...template, slug: '', postUrl: '', deadline: '' });
  hasUnsavedEdits = true;
  showSavedHookButtons(false);
  byId('stats').textContent = 'New hook, not saved yet';
  byId('frame').removeAttribute('src');
  drawHookList();
  fields.headline.focus();
}

async function refreshHooks() {
  ({ hooks, home: homeId } = await api('GET', 'hooks'));
}

async function start() {
  await refreshHooks();
  byId('login').hidden = true;
  byId('app').hidden = false;
  const first = hooks.find(hook => hook.id === homeId) || hooks[0];
  if (first) openHook(first); else openNewHook();
}

function readForm() {
  const hook = { coverImage, deadline: fields.deadline.value ? new Date(fields.deadline.value).toISOString() : '' };
  for (const name of TEXT_FIELDS) hook[name] = fields[name].value;
  hook.tools = [...document.querySelectorAll('.tool')].map(box =>
    Object.fromEntries([...box.querySelectorAll('input')].map(input => [input.dataset.key, input.value])));
  return hook;
}

// ----- events -----

byId('login').addEventListener('submit', async event => {
  event.preventDefault();
  const message = event.target.querySelector('.msg');
  message.textContent = '';
  try {
    await api('POST', 'login', { password: event.target.elements.password.value });
    event.target.reset();
    await start();
  } catch (error) {
    message.textContent = error.message;
  }
});

form.addEventListener('input', markEdited);
form.addEventListener('submit', reportErrors(async event => {
  event.preventDefault();
  const saved = current
    ? await api('PUT', `hooks/${current.id}`, readForm())
    : await api('POST', 'hooks', readForm());
  await refreshHooks();
  openHook(hooks.find(hook => hook.id === saved.id));
  showMessage('Saved. The page is live.');
}));

byId('image').addEventListener('change', reportErrors(async event => {
  const [file] = event.target.files;
  if (!file) return;
  if (file.size > MAX_IMAGE_BYTES) throw new Error('Images can be up to 4 MB.');
  coverImage = await uploadImage(file);
  byId('noImage').hidden = false;
  markEdited();
  showMessage('Picture uploaded. Save to use it.');
}));

byId('noImage').addEventListener('click', () => {
  coverImage = '';
  byId('image').value = '';
  byId('noImage').hidden = true;
  markEdited();
  showMessage('Picture removed. Save to apply.');
});

byId('addTool').addEventListener('click', () => { addToolFields(); markEdited(); });
byId('new').addEventListener('click', () => { if (canLeave()) openNewHook(); });

byId('copy').addEventListener('click', reportErrors(async () => {
  await navigator.clipboard.writeText(`${location.origin}/${current.slug}`);
  showMessage('Link copied.');
}));

byId('home').addEventListener('click', reportErrors(async () => {
  await api('POST', `home/${current.id}`, {});
  homeId = current.id;
  drawHookList();
  showMessage('This hook is now your home page.');
}));

// Deleting can't be undone, so it takes two clicks.
byId('del').addEventListener('click', reportErrors(async event => {
  if (event.target.textContent === 'Delete') {
    event.target.textContent = 'Click again to delete';
    return;
  }
  await api('DELETE', `hooks/${current.id}`);
  current = null;
  await start();
  showMessage('Deleted.');
}));

byId('logout').addEventListener('click', reportErrors(async () => {
  await api('POST', 'logout', {});
  hasUnsavedEdits = false;
  location.reload();
}));

window.addEventListener('beforeunload', event => { if (hasUnsavedEdits) event.preventDefault(); });

start().catch(showLogin);
