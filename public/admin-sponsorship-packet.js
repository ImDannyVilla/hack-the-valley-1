import { createMutationKeyStore } from './admin-idempotency.js';
import { formatMoney, moneyInput, parseMoney } from './admin-money.js';

const API = '/api/admin/sponsorships';
const $ = selector => document.querySelector(selector);
const state = { campaigns: [], campaignId: '', packet: null, editing: null };
const keys = createMutationKeyStore();
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));

// Writes carry an Idempotency-Key that stays the same until the write
// succeeds, so retrying after a dropped connection cannot save twice.
async function request(path, { method = 'GET', body } = {}) {
  const serialized = body === undefined ? undefined : JSON.stringify(body);
  const headers = { Accept: 'application/json' };
  if (serialized !== undefined) headers['Content-Type'] = 'application/json';
  if (method !== 'GET') headers['Idempotency-Key'] = keys.key(method, path, serialized ?? '');
  let response;
  try { response = await fetch(`${API}${path}`, { method, credentials: 'same-origin', headers, body: serialized, cache: 'no-store' }); }
  catch { throw new Error('Connection interrupted. Nothing was lost; try again to safely retry.'); }
  const data = await response.json().catch(() => ({}));
  if (response.status === 401) {
    window.location.assign(`/login/?next=${encodeURIComponent(window.location.pathname + window.location.search)}`);
    throw new Error('Your session expired. Sign in again.');
  }
  if (!response.ok) {
    const error = new Error(response.status === 403 ? 'A global organizer or admin role is required to use this workspace.' : data.error || 'This change could not be saved.');
    error.status = response.status;
    throw error;
  }
  if (method !== 'GET') keys.complete(method, path, serialized ?? '');
  return data;
}

function notice(message, error = false) {
  const node = $('#global-status');
  node.textContent = message;
  node.classList.toggle('error', error);
  node.hidden = !message;
}

const editingThis = (type, id) => state.editing?.type === type && state.editing.id === id;
// An archived campaign's packet is a record of what was offered: shown, not editable.
const frozen = () => Boolean(state.packet?.campaign.archived_at);

function benefitRow(benefit) {
  if (editingThis('benefit', benefit.id)) {
    return `<li><form class="packet-form" data-form="edit-benefit" data-id="${escapeHtml(benefit.id)}">
      <label><span>Benefit</span><input name="name" required maxlength="250" value="${escapeHtml(benefit.name)}"></label>
      <label><span>Detail · optional</span><input name="description" maxlength="2000" value="${escapeHtml(benefit.description)}"></label>
      <span class="button-row"><button class="button primary small">Save</button><button type="button" class="button quiet small" data-action="cancel">Cancel</button></span>
    </form></li>`;
  }
  return `<li><div><strong>${escapeHtml(benefit.name)}</strong>${benefit.description ? `<span class="subtext">${escapeHtml(benefit.description)}</span>` : ''}</div>
    ${frozen() ? '' : `<span class="row-actions"><button type="button" class="button quiet small" data-action="edit-benefit" data-id="${escapeHtml(benefit.id)}" aria-label="Edit ${escapeHtml(benefit.name)}">Edit</button><button type="button" class="button danger small" data-action="remove-benefit" data-id="${escapeHtml(benefit.id)}" aria-label="Remove ${escapeHtml(benefit.name)}">Remove</button></span>`}</li>`;
}

function tierCard(tier) {
  const head = editingThis('tier', tier.id)
    ? `<form class="packet-form" data-form="edit-tier" data-id="${escapeHtml(tier.id)}">
        <label><span>Tier name</span><input name="name" required maxlength="250" value="${escapeHtml(tier.name)}"></label>
        <label><span>Amount · optional</span><input name="amount" inputmode="decimal" value="${escapeHtml(moneyInput(tier.amount_cents))}"></label>
        <span class="button-row"><button class="button primary small">Save</button><button type="button" class="button quiet small" data-action="cancel">Cancel</button></span>
      </form>`
    : `<div class="tier-head"><div><h3>${escapeHtml(tier.name)}</h3><p class="tier-amount${tier.amount_cents == null ? ' unset' : ''}">${tier.amount_cents == null ? 'No amount set' : escapeHtml(formatMoney(tier.amount_cents))}</p></div>
        ${frozen() ? '' : `<span class="row-actions"><button type="button" class="button quiet small" data-action="edit-tier" data-id="${escapeHtml(tier.id)}" aria-label="Edit ${escapeHtml(tier.name)} tier">Edit</button><button type="button" class="button danger small" data-action="remove-tier" data-id="${escapeHtml(tier.id)}" aria-label="Remove ${escapeHtml(tier.name)} tier">Remove</button></span>`}</div>`;
  const benefits = tier.benefits.length
    ? `<ul class="benefit-list" aria-label="${escapeHtml(tier.name)} benefits">${tier.benefits.map(benefitRow).join('')}</ul>`
    : '<p class="benefit-empty">No benefits yet.</p>';
  const addBenefit = frozen() ? '' : `<form class="packet-form" data-form="add-benefit" data-id="${escapeHtml(tier.id)}">
      <label><span>Add a benefit</span><input name="name" required maxlength="250" placeholder="e.g. Logo on website" autocomplete="off"></label>
      <label><span>Detail · optional</span><input name="description" maxlength="2000" placeholder="e.g. Sponsors section placement" autocomplete="off"></label>
      <button class="button secondary small">+ Add benefit</button>
    </form>`;
  return `<article class="tier-card" data-tier="${escapeHtml(tier.id)}">${head}${benefits}${addBenefit}</article>`;
}

function render() {
  const select = $('#campaign-select');
  select.innerHTML = state.campaigns.map(campaign => `<option value="${escapeHtml(campaign.id)}"${campaign.id === state.campaignId ? ' selected' : ''}>${escapeHtml(campaign.name)} · ${escapeHtml(campaign.year)}${campaign.archived_at ? ' · Archived' : ''}</option>`).join('');
  select.disabled = !state.campaigns.length;
  const packet = state.packet;
  $('#tier-form').hidden = !packet || frozen();
  if (!state.campaigns.length) {
    $('#tiers').innerHTML = '<div class="empty-state"><h3>No campaigns yet</h3><p>A packet belongs to a sponsorship campaign. Create one under “Manage campaigns” first.</p><a class="button primary" href="/admin-sponsorships">Open the outreach workspace</a></div>';
  } else if (!packet) {
    $('#tiers').innerHTML = '<div class="loading-text">Loading packet…</div>';
  } else if (!packet.tiers.length) {
    $('#tiers').innerHTML = `<div class="empty-state"><h3>No tiers yet</h3><p>${frozen() ? 'This campaign is archived, so its packet can no longer be changed.' : 'Add the first tier above, for example Community, Bronze, Silver, or Gold.'}</p></div>`;
  } else {
    const archivedNote = frozen() ? '<p class="drawer-callout warning packet-frozen">This campaign is archived. Its packet is kept as a record and can no longer be changed.</p>' : '';
    $('#tiers').innerHTML = `${archivedNote}<div class="tier-grid">${packet.tiers.map(tierCard).join('')}</div>`;
  }
}

async function loadPacket() {
  state.editing = null;
  if (!state.campaignId) { state.packet = null; render(); return; }
  state.packet = await request(`/campaigns/${encodeURIComponent(state.campaignId)}/packet`);
  history.replaceState(null, '', `?campaign=${encodeURIComponent(state.campaignId)}`);
  render();
}

// Saves, then redraws from the server so every card shows its current revision.
async function save(action, done) {
  try {
    await action();
    await loadPacket();
    notice(done);
  } catch (error) {
    if (error.status === 409 || error.status === 404) await loadPacket().catch(() => {});
    notice(error.message, true);
  }
}

const findTier = id => state.packet.tiers.find(tier => tier.id === id);
const findBenefit = id => state.packet.tiers.flatMap(tier => tier.benefits).find(benefit => benefit.id === id);
const formValues = form => Object.fromEntries(new FormData(form));
const tierInput = form => { const values = formValues(form); return { name: values.name, amount_cents: parseMoney(values.amount) }; };
const benefitInput = form => { const values = formValues(form); return { name: values.name, description: values.description }; };

function bind() {
  $('#campaign-select').addEventListener('change', async event => {
    state.campaignId = event.target.value;
    notice('');
    try { await loadPacket(); } catch (error) { notice(error.message, true); }
  });

  $('#tier-form').addEventListener('submit', event => {
    event.preventDefault();
    const form = event.currentTarget;
    void save(async () => {
      await request('/tiers', { method: 'POST', body: { campaign_id: state.campaignId, ...tierInput(form) } });
      form.reset();
    }, 'Tier added.');
  });

  $('#tiers').addEventListener('submit', event => {
    event.preventDefault();
    const form = event.target;
    const id = form.dataset.id;
    if (form.dataset.form === 'add-benefit') {
      void save(() => request('/benefits', { method: 'POST', body: { tier_id: id, ...benefitInput(form) } }), 'Benefit added.')
        .then(() => $(`[data-form="add-benefit"][data-id="${CSS.escape(id)}"] input[name="name"]`)?.focus());
    } else if (form.dataset.form === 'edit-tier') {
      void save(() => request(`/tiers/${encodeURIComponent(id)}`, { method: 'PATCH', body: { revision: findTier(id).revision, ...tierInput(form) } }), 'Tier updated.');
    } else if (form.dataset.form === 'edit-benefit') {
      void save(() => request(`/benefits/${encodeURIComponent(id)}`, { method: 'PATCH', body: { revision: findBenefit(id).revision, ...benefitInput(form) } }), 'Benefit updated.');
    }
  });

  $('#tiers').addEventListener('click', event => {
    const button = event.target.closest('[data-action]');
    if (!button) return;
    const { action, id } = button.dataset;
    if (action === 'cancel') { state.editing = null; render(); }
    else if (action === 'edit-tier' || action === 'edit-benefit') {
      state.editing = { type: action === 'edit-tier' ? 'tier' : 'benefit', id };
      render();
      $(`[data-form="${action}"] input[name="name"]`)?.focus();
    } else if (action === 'remove-tier') {
      const tier = findTier(id);
      const warning = tier.benefits.length ? ` and its ${tier.benefits.length} benefit${tier.benefits.length === 1 ? '' : 's'}` : '';
      if (confirm(`Remove the "${tier.name}" tier${warning}?`)) void save(() => request(`/tiers/${encodeURIComponent(id)}?revision=${tier.revision}`, { method: 'DELETE' }), 'Tier removed.');
    } else if (action === 'remove-benefit') {
      const benefit = findBenefit(id);
      if (confirm(`Remove "${benefit.name}"?`)) void save(() => request(`/benefits/${encodeURIComponent(id)}?revision=${benefit.revision}`, { method: 'DELETE' }), 'Benefit removed.');
    }
  });
}

async function initialize() {
  try {
    const session = await request('');
    $('#session-name').textContent = `Signed in as ${session.user.name || session.user.email}`;
    const campaigns = (await request('/campaigns?limit=100')).items || [];
    // Active campaigns first; the API already orders by newest year.
    state.campaigns = [...campaigns.filter(row => !row.archived_at), ...campaigns.filter(row => row.archived_at)];
    const requested = new URLSearchParams(window.location.search).get('campaign');
    state.campaignId = state.campaigns.find(row => row.id === requested)?.id || state.campaigns[0]?.id || '';
    $('#loading').hidden = true;
    $('#app').hidden = false;
    bind();
    render();
    await loadPacket();
  } catch (error) {
    $('#loading').textContent = error.message;
    if (!$('#app').hidden) notice(error.message, true);
  }
}

if (typeof document !== 'undefined' && document.querySelector('#workspace')) void initialize();
