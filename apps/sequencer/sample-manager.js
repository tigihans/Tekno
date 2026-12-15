// Sample Library Organizer — filter, audition, re-group, select active kit, and delete/restore samples
(function () {
  const tekno = window.__tekno;
  const mount = document.getElementById('sampleLibMount');
  if (!tekno || !tekno.samples || !mount) return;

  const sectionEl = document.getElementById('sampleLibSection');
  const toggleBtn = document.getElementById('sampleLibToggle');
  const bodyEl = document.getElementById('sampleLibBody');
  const summaryEl = document.getElementById('sampleLibSummary');

  const GROUPS = ['all', 'kick', 'perc', 'hat', 'click'];
  let activeGroup = 'all';
  let searchQuery = '';

  mount.innerHTML = `
    <div class="lib-toolbar">
      <div class="seg-group lib-filters">
        ${GROUPS.map((g) => `<button type="button" class="seg-btn${g === 'all' ? ' active' : ''}" data-grp="${g}">${g.toUpperCase()}</button>`).join('')}
      </div>
      <input type="text" class="lib-search" placeholder="Filter samples…" />
      <button type="button" class="btn-mini lib-all">SELECT ALL</button>
      <button type="button" class="btn-mini lib-none">SELECT NONE</button>
      <button type="button" class="btn-mini lib-restore" hidden>RESTORE 0 DELETED</button>
    </div>
    <div class="lib-list"></div>
  `;

  const filterWrap = mount.querySelector('.lib-filters');
  const searchInp = mount.querySelector('.lib-search');
  const selectAllBtn = mount.querySelector('.lib-all');
  const selectNoneBtn = mount.querySelector('.lib-none');
  const restoreBtn = mount.querySelector('.lib-restore');
  const listEl = mount.querySelector('.lib-list');

  function render() {
    const all = tekno.samples.getAll();
    const deletedCount = all.filter((s) => s.deleted).length;
    const available = all.filter((s) => !s.deleted);
    const inKitCount = available.filter((s) => s.inKit).length;

    if (summaryEl) {
      summaryEl.textContent = `${inKitCount} / ${available.length} active in sequencer` + (deletedCount ? ` · ${deletedCount} deleted` : '');
    }

    restoreBtn.hidden = deletedCount === 0;
    restoreBtn.textContent = `RESTORE ${deletedCount} DELETED`;

    filterWrap.querySelectorAll('[data-grp]').forEach((b) => {
      b.classList.toggle('active', b.dataset.grp === activeGroup);
    });

    const q = searchQuery.trim().toLowerCase();
    const filtered = available.filter((s) => {
      if (activeGroup !== 'all' && s.group !== activeGroup) return false;
      if (q && !s.label.toLowerCase().includes(q) && !s.id.toLowerCase().includes(q)) return false;
      return true;
    });

    listEl.innerHTML = '';
    if (filtered.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'lib-empty';
      empty.textContent = 'No matching samples.';
      listEl.appendChild(empty);
      return;
    }

    filtered.forEach((s) => {
      const item = document.createElement('div');
      item.className = `lib-item grp-${s.group}` + (s.inKit ? ' in-kit' : ' not-in-kit');

      const chk = document.createElement('button');
      chk.type = 'button';
      chk.className = 'lib-chk' + (s.inKit ? ' checked' : '');
      chk.textContent = s.inKit ? '✓' : '';
      chk.title = s.inKit ? 'Remove from active sequencer kit' : 'Include in active sequencer kit';
      chk.addEventListener('click', () => tekno.samples.setInKit(s.id, !s.inKit));

      const aud = document.createElement('button');
      aud.type = 'button';
      aud.className = 'lib-aud';
      aud.textContent = '▶';
      aud.title = `Audition ${s.label}`;
      aud.addEventListener('click', () => tekno.samples.audition(s.id));

      const lbl = document.createElement('span');
      lbl.className = 'lib-label';
      lbl.textContent = s.label;

      const grp = document.createElement('button');
      grp.type = 'button';
      grp.className = `lib-grp grp-${s.group}`;
      grp.textContent = s.group.toUpperCase();
      grp.title = 'Click to change sound group (kick / perc / hat / click)';
      grp.addEventListener('click', () => tekno.samples.cycleGroup(s.id));

      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'lib-del';
      del.textContent = '×';
      del.title = `Delete ${s.label} from library`;
      del.addEventListener('click', () => tekno.samples.deleteSample(s.id));

      item.appendChild(chk);
      item.appendChild(aud);
      item.appendChild(lbl);
      item.appendChild(grp);
      item.appendChild(del);
      listEl.appendChild(item);
    });
  }

  if (toggleBtn && bodyEl && sectionEl) {
    toggleBtn.addEventListener('click', () => {
      const open = bodyEl.hidden;
      bodyEl.hidden = !open;
      sectionEl.classList.toggle('open', open);
      toggleBtn.setAttribute('aria-expanded', String(open));
    });
  }

  filterWrap.querySelectorAll('[data-grp]').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeGroup = btn.dataset.grp;
      render();
    });
  });

  searchInp.addEventListener('input', () => {
    searchQuery = searchInp.value;
    render();
  });

  selectAllBtn.addEventListener('click', () => tekno.samples.setAllInKit(true));
  selectNoneBtn.addEventListener('click', () => tekno.samples.setAllInKit(false));
  restoreBtn.addEventListener('click', () => tekno.samples.restoreDeleted());

  tekno.samples.onOrgChange(render);
  render();
})();
