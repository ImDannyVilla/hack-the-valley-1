// Shared admin/organizer walk-in identity picker. Only selected IDs or explicit new-user fields submit.
window.createWalkInPicker = ({ form, toggle, status, scope, api, onSaved }) => {
  const input = form.querySelector('[data-walkin-search]');
  const list = form.querySelector('[data-walkin-options]');
  const hint = form.querySelector('[data-walkin-hint]');
  const chosen = form.querySelector('[data-walkin-selected]');
  const create = form.querySelector('[data-walkin-create]');
  const fields = form.querySelector('[data-walkin-fields]');
  const name = form.elements.name, email = form.elements.email;
  const submit = form.querySelector('[type="submit"]');
  let selected = null, mode = null, matches = [], active = -1, sequence = 0, timer;
  const showFields = visible => {
    fields.hidden = !visible;
    name.disabled = email.disabled = !visible;
    name.required = email.required = visible;
  };
  const clearOptions = () => {
    list.replaceChildren(); list.hidden = true; input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant'); matches = []; active = -1;
  };
  const invalidate = () => { sequence++; clearTimeout(timer); clearOptions(); };
  const setActive = index => {
    active = index;
    Array.from(list.children).forEach((row, i) => row.setAttribute('aria-selected', String(i === index)));
    if (index >= 0) { input.setAttribute('aria-activedescendant', list.children[index].id); list.children[index].scrollIntoView({ block: 'nearest' }); }
    else input.removeAttribute('aria-activedescendant');
  };
  const choose = person => {
    selected = person; mode = 'existing'; invalidate();
    chosen.textContent = `Selected: ${person.name} · ${person.email}`;
    create.hidden = false; showFields(false);
    hint.textContent = 'Account selected. Record check-in or search again to change it.';
  };
  const render = people => {
    clearOptions(); matches = people;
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
    list.hidden = !people.length; input.setAttribute('aria-expanded', String(people.length > 0));
    hint.textContent = people.length ? `${people.length} matching accounts. Use arrow keys and Enter, or tap a name.` : 'No matching accounts. Choose Create new user only if this person has no account.';
  };
  input.addEventListener('input', () => {
    invalidate(); selected = null; mode = null; chosen.textContent = ''; showFields(false);
    const query = input.value.trim();
    if (query.length < 2) { hint.textContent = 'Type at least two letters of a name.'; return; }
    const token = sequence, current = scope();
    hint.textContent = 'Searching accounts…';
    timer = setTimeout(async () => {
      try {
        if (!current.slug || !current.id) throw Error('Select an event date first.');
        const url = `/api/events/${encodeURIComponent(current.slug)}/checkins?lookup=walkin&instance_id=${encodeURIComponent(current.id)}&query=${encodeURIComponent(query)}`;
        const data = await api(url);
        if (token !== sequence || scope().slug !== current.slug || scope().id !== current.id) return;
        render(data.people || []);
      } catch (error) { if (token === sequence) hint.textContent = error.message; }
    }, 180);
  });
  input.addEventListener('keydown', event => {
    if (event.key === 'Escape') { invalidate(); return; }
    if (!matches.length || !['ArrowDown', 'ArrowUp', 'Enter'].includes(event.key)) return;
    event.preventDefault();
    if (event.key === 'Enter') { if (active >= 0) choose(matches[active]); }
    else setActive(event.key === 'ArrowDown' ? (active + 1) % matches.length : (active + matches.length - 1) % matches.length);
  });
  create.addEventListener('click', () => {
    invalidate(); selected = null; mode = 'create'; chosen.textContent = 'Create new user (not an advance signup)';
    showFields(true); name.value = input.value.trim(); email.value = ''; name.focus();
  });
  toggle.addEventListener('click', () => {
    form.hidden = !form.hidden; toggle.setAttribute('aria-expanded', String(!form.hidden));
    if (!form.hidden) input.focus();
  });
  form.addEventListener('submit', async event => {
    event.preventDefault();
    const current = scope();
    if (!current.slug || !current.id) { status.textContent = 'Select an event date first.'; return; }
    if (mode !== 'create' && (!selected || mode !== 'existing')) {
      status.textContent = 'Select an account from the results or choose Create new user.'; input.focus(); return;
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
    hint.textContent = 'Type at least two letters of a name.';
    if (hide) { form.hidden = true; toggle.setAttribute('aria-expanded', 'false'); status.textContent = ''; }
  }
  reset();
  return { reset };
};
