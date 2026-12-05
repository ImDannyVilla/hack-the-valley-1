// Shared admin/organizer walk-in identity picker. Only an explicit selection can submit.
window.createWalkInPicker = ({ form, toggle, status, scope, api, onSaved }) => {
  const searchState = form.querySelector('[data-walkin-search-state]');
  const selectedState = form.querySelector('[data-walkin-selected-state]');
  const input = form.querySelector('[data-walkin-search]');
  const list = form.querySelector('[data-walkin-options]');
  const hint = form.querySelector('[data-walkin-hint]');
  const chosen = form.querySelector('[data-walkin-selected]');
  const change = form.querySelector('[data-walkin-change]');
  const fields = form.querySelector('[data-walkin-fields]');
  const name = form.elements.name, email = form.elements.email;
  const submit = form.querySelector('[type="submit"]');
  let selected = null, mode = null, options = [], active = -1, sequence = 0, timer;

  const showFields = visible => {
    fields.hidden = !visible;
    name.disabled = email.disabled = !visible;
    name.required = email.required = visible;
  };
  const clearOptions = () => {
    list.replaceChildren(); list.hidden = true; input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant'); options = []; active = -1;
  };
  const invalidate = () => { sequence++; clearTimeout(timer); clearOptions(); };
  const setActive = index => {
    active = index;
    Array.from(list.children).forEach((row, i) => row.setAttribute('aria-selected', String(i === index)));
    if (index >= 0) {
      input.setAttribute('aria-activedescendant', list.children[index].id);
      list.children[index].scrollIntoView({ block: 'nearest' });
    } else input.removeAttribute('aria-activedescendant');
  };
  const choose = person => {
    invalidate(); selected = person; mode = 'existing';
    chosen.textContent = `${person.name} · ${person.email}`;
    searchState.hidden = true; selectedState.hidden = false; showFields(false);
    submit.hidden = false; status.textContent = ''; submit.focus();
  };
  const chooseNew = () => {
    const typedName = input.value.trim();
    invalidate(); selected = null; mode = 'create';
    chosen.textContent = 'New user';
    searchState.hidden = true; selectedState.hidden = false; showFields(true);
    name.value = typedName; email.value = ''; submit.hidden = false;
    status.textContent = ''; name.focus();
  };
  const render = people => {
    clearOptions();
    options = [...people.map(person => ({ person })), { create: true }];
    for (const [index, person] of people.entries()) {
      const row = document.createElement('div');
      row.id = `${input.id}-option-${index}`; row.setAttribute('role', 'option');
      row.setAttribute('aria-selected', 'false'); row.tabIndex = -1;
      row.textContent = `${person.name} · ${person.email}`;
      row.className = 'cursor-pointer rounded-lg border border-slate-600 p-3 hover:border-cyan-400 focus:border-cyan-400';
      row.addEventListener('pointerdown', event => event.preventDefault());
      row.addEventListener('click', () => choose(person));
      list.append(row);
    }
    const createOption = document.createElement('div');
    createOption.id = `${input.id}-option-${people.length}`;
    createOption.setAttribute('role', 'option'); createOption.setAttribute('aria-selected', 'false');
    createOption.tabIndex = -1;
    createOption.textContent = `Create new user · ${input.value.trim()}`;
    createOption.className = 'cursor-pointer rounded-lg border border-slate-600 p-3 text-cyan-300 hover:border-cyan-400 focus:border-cyan-400';
    createOption.addEventListener('pointerdown', event => event.preventDefault());
    createOption.addEventListener('click', chooseNew);
    list.append(createOption);
    list.hidden = false; input.setAttribute('aria-expanded', 'true');
    hint.textContent = people.length ? `${people.length} matching accounts` : 'No matching accounts';
  };
  input.addEventListener('input', () => {
    invalidate(); selected = null; mode = null;
    const query = input.value.trim();
    if (query.length < 2) { hint.textContent = 'Type at least two letters.'; return; }
    const token = sequence, current = scope();
    hint.textContent = 'Searching accounts…';
    timer = setTimeout(async () => {
      try {
        if (!current.slug || !current.id) throw Error('Select an event date first.');
        const url = `/api/events/${encodeURIComponent(current.slug)}/checkins?lookup=walkin&instance_id=${encodeURIComponent(current.id)}&query=${encodeURIComponent(query)}`;
        const data = await api(url);
        if (token !== sequence || scope().slug !== current.slug || scope().id !== current.id) return;
        render(data.people || []);
      } catch (error) { if (token === sequence) { clearOptions(); hint.textContent = error.message; } }
    }, 180);
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') { invalidate(); return; }
    if (!options.length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Enter') {
      if (active >= 0) options[active].create ? chooseNew() : choose(options[active].person);
    } else setActive(event.key === 'ArrowDown' ? (active + 1) % options.length : (active + options.length - 1) % options.length);
  });
  change.addEventListener('click', () => {
    invalidate(); selected = null; mode = null; chosen.textContent = '';
    showFields(false); selectedState.hidden = true; searchState.hidden = false;
    input.value = ''; hint.textContent = 'Type at least two letters.';
    submit.hidden = true; status.textContent = ''; input.focus();
  });
  toggle.addEventListener('click', () => {
    form.hidden = !form.hidden; toggle.setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) (searchState.hidden ? change : input).focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const current = scope();
    if (!current.slug || !current.id) { status.textContent = 'Select an event date first.'; return; }
    if (mode !== 'create' && (!selected || mode !== 'existing')) {
      status.textContent = 'Select an account or choose Create new user.'; input.focus(); return;
    }
    const payload = { walk_in: true, event_instance_id: current.id, identity_mode: mode,
      ...(mode === 'existing' ? { user_id: selected.id } : { name: name.value.trim(), email: email.value.trim() }) };
    submit.disabled = true; status.textContent = 'Recording attendance…';
    try {
      const result = await api(`/api/events/${encodeURIComponent(current.slug)}/checkins`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      status.textContent = result.attendance.already_checked_in ? `${result.attendance.name} was already checked in; no duplicate attendance.` : `${result.attendance.name} checked in.`;
      const saved = { ...current }; reset(false); await onSaved(saved);
    } catch (error) { status.textContent = error.message; }
    finally { submit.disabled = false; }
  });
  function reset(hide = true) {
    invalidate(); form.reset(); input.value = ''; chosen.textContent = '';
    selected = null; mode = null; showFields(false);
    selectedState.hidden = true; searchState.hidden = false; submit.hidden = true;
    hint.textContent = 'Type at least two letters.';
    if (hide) { form.hidden = true; toggle.setAttribute('aria-expanded', 'false'); status.textContent = ''; }
  }
  reset();
  return { reset };
};
