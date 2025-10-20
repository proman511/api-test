
/* =========================================================================
   script.js
   - Contient la logique principale pour :
     * la barre Favoris (ouverture/fermeture, drag & drop, context menu, modal)
     * le formulaire d'activités (sauvegarde localStorage)
     * la page memo (export/import/affichage)
     * le resizer (redimensionnement gauche/droite)
     * la recherche (filtrage pages + vidéos)
     * la section "Vidéos" (gestion, persistance, affichage)
     * le footer (tentatives d'ouverture de protocole) et l'horloge
   - Commentaires détaillés en français inclus tout au long du fichier.
   ========================================================================= */

(function () {
  'use strict';

  /* -------------------------
     UTILITAIRES & CONSTANTES
     - cssVarPx : lit une variable CSS et renvoie sa valeur en px (nombre entier)
  ------------------------- */
  function cssVarPx(name, fallback) {
    const val = getComputedStyle(document.documentElement).getPropertyValue(name).trim();
    if (!val) return fallback;
    const m = val.match(/(-?\d+(\.\d+)?)/);
    return m ? Math.round(Number(m[1])) : fallback;
  }

  // Lecture des variables CSS (synchronisées visuellement)
  const MENU_HEIGHT = cssVarPx('--menu-height', 50);
  const FOOTER_HEIGHT = cssVarPx('--footer-height', 56);

  // Clés localStorage
  const TAB_ORDER_KEY = 'tabOrder';
  const ACTIVITIES_KEY = 'activities';
  const VIDEOS_KEY = 'videos_v1'; // clé pour stocker les vidéos — versionnée (modifiable)

  /* -------------------------
     RÉFÉRENCES DOM (initialisées dans init)
  ------------------------- */
  let topMenu, addButton, contextMenu, modalOverlay, modalTitle, modalName, modalLink, cancelBtn, saveBtn;
  let favoritesToggle, mainContent, resizer, leftPanel;
  let winTime, winDate;

  /* -------------------------
     ÉTAT local
  ------------------------- */
  let draggedTab = null;
  let currentContextTab = null;
  let editingTab = null;
  let isEditing = false;
  let isResizing = false;

  // état vidéos courant (catégorie affichée)
  let currentVideoCat = 'films';
  // structure des vidéos en mémoire (chargée depuis localStorage)
  let videosStore = {
    films: [],
    series: [],
    docs: [],
    dessins: []
  };

  /* -------------------------
     GESTION MARGES (footer & top menu)
     - on fixe margin-bottom pour laisser la place au footer
     - on initialise margin-top à 0 afin que la transition d'ouverture du top menu fonctionne
  ------------------------- */
  function ensureContentMargins() {
    document.documentElement.style.setProperty('--footer-height', FOOTER_HEIGHT + 'px');
    if (mainContent) mainContent.style.marginBottom = FOOTER_HEIGHT + 'px';
    if (mainContent && (mainContent.style.marginTop === '' || mainContent.style.marginTop == null)) {
      mainContent.style.marginTop = '0px';
    }
  }

  /* -------------------------
     MENU FAVORIS (ouverture / fermeture)
  ------------------------- */
  function openMenu() {
    if (!topMenu) return;
    topMenu.classList.add('open');
    if (mainContent) mainContent.style.marginTop = MENU_HEIGHT + 'px';
    topMenu.setAttribute('aria-hidden', 'false');
  }
  function closeMenu() {
    if (!topMenu) return;
    topMenu.classList.remove('open');
    if (mainContent) mainContent.style.marginTop = '0px';
    topMenu.setAttribute('aria-hidden', 'true');
  }
  function toggleMenu() {
    if (!topMenu) return;
    topMenu.classList.contains('open') ? closeMenu() : openMenu();
  }

  /* -------------------------
     SAUVEGARDE / RESTAURATION DES ONGLETS (localStorage)
     - stocke un tableau d'objets { text, link }
  ------------------------- */
  function saveTabOrder() {
    if (!topMenu) return;
    const tabs = Array.from(topMenu.querySelectorAll('.tab:not(.add-tab)'));
    const order = tabs.map(tab => ({ text: tab.textContent.trim(), link: tab.dataset.link || '' }));
    try { localStorage.setItem(TAB_ORDER_KEY, JSON.stringify(order)); } catch (e) { console.warn('Impossible de sauvegarder les onglets', e); }
  }

  function restoreTabOrder() {
    if (!topMenu) return false;
    const raw = localStorage.getItem(TAB_ORDER_KEY);
    if (!raw) return false;
    let parsed;
    try { parsed = JSON.parse(raw); } catch (err) { return false; }
    if (!Array.isArray(parsed)) return false;
    topMenu.querySelectorAll('.tab:not(.add-tab)').forEach(t => t.remove());
    parsed.forEach(item => {
      const tab = document.createElement('div');
      tab.className = 'tab';
      tab.draggable = true;
      tab.dataset.link = item.link || '';
      tab.textContent = item.text || 'Nouvel onglet';
      topMenu.insertBefore(tab, addButton);
    });
    attachHandlersToTabs();
    return true;
  }

  /* -------------------------
     TRI alphabétique (onglets)
  ------------------------- */
  function sortTabsAlphabetically() {
    if (!topMenu) return;
    const tabs = Array.from(topMenu.querySelectorAll('.tab:not(.add-tab)'));
    tabs.sort((a, b) => a.textContent.trim().localeCompare(b.textContent.trim(), 'fr'));
    tabs.forEach(t => topMenu.removeChild(t));
    tabs.forEach(t => topMenu.insertBefore(t, addButton));
    saveTabOrder();
    attachHandlersToTabs();
  }

  /* -------------------------
     CRÉATION D'UN ONGLET (DOM)
  ------------------------- */
  function createTab(name, link) {
    if (!topMenu) return null;
    const tab = document.createElement('div');
    tab.className = 'tab';
    tab.draggable = true;
    tab.dataset.link = link || '';
    tab.textContent = name || 'Nouvel onglet';
    topMenu.insertBefore(tab, addButton);
    attachHandlersToTab(tab);
    return tab;
  }

  /* -------------------------
     ATTACH HANDLERS PAR ONGLET
     - click : ouvre le lien si présent
     - dragstart/dragend/dragover : permet réordonner par drag & drop
     - contextmenu : ouvre menu contextuel personnalisé
     - keydown Enter : ouvre le lien (accessibilité)
  ------------------------- */
  function attachHandlersToTab(tab) {
    if (!tab || tab.dataset.handlersAttached) return;
    tab.dataset.handlersAttached = 'true';

    tab.addEventListener('click', () => {
      if (tab.classList.contains('add-tab')) return;
      const link = tab.dataset.link;
      if (link) window.open(link, '_blank');
    });

    tab.addEventListener('dragstart', (e) => {
      draggedTab = tab;
      tab.classList.add('dragging');
      try { e.dataTransfer.setData('text/plain', 'drag'); } catch (err) {}
      e.dataTransfer.effectAllowed = 'move';
    });

    tab.addEventListener('dragend', () => {
      if (draggedTab) draggedTab.classList.remove('dragging');
      draggedTab = null;
      saveTabOrder();
    });

    tab.addEventListener('dragover', (e) => {
      if (!draggedTab || draggedTab === tab) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = 'move';
      const rect = tab.getBoundingClientRect();
      const offset = e.clientX - rect.left;
      if (offset > rect.width / 2) tab.insertAdjacentElement('afterend', draggedTab);
      else tab.insertAdjacentElement('beforebegin', draggedTab);
    });

    tab.addEventListener('contextmenu', (e) => {
      if (tab.classList.contains('add-tab')) return;
      e.preventDefault();
      currentContextTab = tab;
      openContextMenuAt(e.clientX, e.clientY);
    });

    tab.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        const link = tab.dataset.link;
        if (link) window.open(link, '_blank');
      }
    });
  }

  function attachHandlersToTabs() {
    if (!topMenu) return;
    const tabs = Array.from(topMenu.querySelectorAll('.tab:not(.add-tab)'));
    tabs.forEach(tab => attachHandlersToTab(tab));
  }

  /* -------------------------
     MENU CONTEXTUEL : position / ouverture / fermeture
  ------------------------- */
  function openContextMenuAt(x, y) {
    if (!contextMenu) return;
    const menu = contextMenu;
    menu.style.display = 'flex';
    menu.style.left = '0px'; menu.style.top = '0px';
    const menuRect = menu.getBoundingClientRect();
    const vw = Math.max(document.documentElement.clientWidth || 0, window.innerWidth || 0);
    const vh = Math.max(document.documentElement.clientHeight || 0, window.innerHeight || 0);
    let left = x, top = y;
    if (left + menuRect.width > vw) left = Math.max(8, vw - menuRect.width - 8);
    if (top + menuRect.height > vh) top = Math.max(8, vh - menuRect.height - 8);
    menu.style.left = left + 'px'; menu.style.top = top + 'px';
    menu.setAttribute('aria-hidden', 'false');
  }

  function closeContextMenu() {
    if (!contextMenu) return;
    contextMenu.style.display = 'none';
    contextMenu.setAttribute('aria-hidden', 'true');
    currentContextTab = null;
  }

  /* fermer au clic à l'extérieur + gestion touche Escape */
  function attachGlobalContextAndKeyboard() {
    document.addEventListener('click', (e) => {
      if (!contextMenu) return;
      if (!contextMenu.contains(e.target)) closeContextMenu();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') { closeContextMenu(); closeModal(); }
    });

    if (topMenu) {
      topMenu.addEventListener('contextmenu', (e) => {
        const tab = e.target.closest('.tab');
        if (!tab || tab.classList.contains('add-tab')) return;
        e.preventDefault(); // empêche le menu natif quand on clique droit sur un onglet
      });
    }
  }

  /* -------------------------
     ACTIONS menu contextuel (liées aux boutons du menu)
  ------------------------- */
  function ctxEditAction() {
    if (!currentContextTab) { closeContextMenu(); return; }
    isEditing = true; editingTab = currentContextTab;
    modalTitle.textContent = 'Modifier l\'onglet';
    modalName.value = editingTab.textContent.trim();
    modalLink.value = editingTab.dataset.link || '';
    openModal();
    closeContextMenu();
  }

  function ctxDeleteAction() {
    if (!currentContextTab) { closeContextMenu(); return; }
    const name = currentContextTab.textContent.trim();
    if (confirm(`Supprimer l'onglet "${name}" ?`)) { currentContextTab.remove(); saveTabOrder(); }
    closeContextMenu();
  }

  function ctxNewAction() {
    isEditing = false; editingTab = null;
    modalTitle.textContent = 'Ajouter un nouvel onglet';
    modalName.value = ''; modalLink.value = '';
    openModal(); closeContextMenu();
  }

  /* -------------------------
     MODAL (ouvrir / fermer / save)
  ------------------------- */
  function openModal() {
    if (!modalOverlay) return;
    modalOverlay.classList.add('active');
    modalOverlay.setAttribute('aria-hidden', 'false');
    setTimeout(() => modalName && modalName.focus(), 80);
  }
  function closeModal() {
    if (!modalOverlay) return;
    modalOverlay.classList.remove('active');
    modalOverlay.setAttribute('aria-hidden', 'true');
    setTimeout(() => { if (modalName) modalName.value=''; if (modalLink) modalLink.value=''; editingTab=null; isEditing=false; }, 200);
  }

  function onModalSave() {
    const name = (modalName && modalName.value || '').trim();
    const link = (modalLink && modalLink.value || '').trim();
    if (!name) { alert('Veuillez renseigner un nom.'); modalName && modalName.focus(); return; }
    if (isEditing && editingTab) {
      editingTab.textContent = name;
      editingTab.dataset.link = link;
      saveTabOrder(); attachHandlersToTabs();
    } else {
      const newTab = createTab(name, link);
      if (newTab) newTab.scrollIntoView({ behavior:'smooth', block:'nearest', inline:'nearest' });
      saveTabOrder();
    }
    closeModal();
  }

  /* -------------------------
     RESIZER (redimensionnement colonne de gauche)
     - support souris + tactile
     - contraint : left >= 200px, right >= 180px
  ------------------------- */
  function setupResizer() {
    if (!resizer || !leftPanel) return;
    resizer.addEventListener('mousedown', (e) => {
      isResizing = true; document.body.style.cursor = 'col-resize'; e.preventDefault();
    });
    document.addEventListener('mousemove', (e) => {
      if (!isResizing) return;
      const newLeftWidth = e.clientX;
      const totalWidth = window.innerWidth;
      if (newLeftWidth >= 200 && totalWidth - newLeftWidth >= 180) leftPanel.style.flex = `0 0 ${newLeftWidth}px`;
    });
    document.addEventListener('mouseup', () => { if (isResizing) { isResizing = false; document.body.style.cursor = 'default'; } });

    // support tactile (mobile)
    resizer.addEventListener('touchstart', (e) => { isResizing = true; e.preventDefault(); });
    document.addEventListener('touchmove', (e) => {
      if (!isResizing || !e.touches || e.touches.length === 0) return;
      const newLeftWidth = e.touches[0].clientX;
      const totalWidth = window.innerWidth;
      if (newLeftWidth >= 200 && totalWidth - newLeftWidth >= 180) leftPanel.style.flex = `0 0 ${newLeftWidth}px`;
    }, { passive: false });
    document.addEventListener('touchend', () => { if (isResizing) isResizing = false; });

    window.addEventListener('resize', () => {
      const totalWidth = window.innerWidth; const leftWidth = leftPanel.getBoundingClientRect().width;
      if (totalWidth - leftWidth < 180) { const adjustedLeft = totalWidth - 180 - 5; leftPanel.style.flex = `0 0 ${adjustedLeft}px`; }
      ensureContentMargins();
    });
  }

  /* -------------------------
     RECHERCHE (filtre pages + vidéos)
     - filtre les <li> de #pagesList
     - filtre aussi les éléments .video-list li
     - affiche #noResults si aucun résultat page + aucun résultat vidéo visible
  ------------------------- */
  function filterPages() {
    const q = (document.getElementById('searchInput') && document.getElementById('searchInput').value || '').toLowerCase().trim();

    // 1) filtrer la liste de pages
    const pageItems = document.querySelectorAll('#pagesList li');
    let pageVisible = false;
    pageItems.forEach(li => {
      if (li.innerText.toLowerCase().includes(q)) { li.style.display = ''; pageVisible = true; } else { li.style.display = 'none'; }
    });

    // 2) filtrer toutes les vidéos (toutes catégories confondues)
    const videoElements = document.querySelectorAll('.video-list li');
    let videoVisible = false;
    videoElements.forEach(li => {
      if (li.innerText.toLowerCase().includes(q)) { li.style.display = ''; videoVisible = true; } else { li.style.display = 'none'; }
    });

    // 3) gestion du message "Aucun résultat." : on l'affiche si rien n'est visible côté pages ET vidéos
    const noResults = document.getElementById('noResults');
    if (noResults) noResults.style.display = (pageVisible || videoVisible) ? 'none' : 'block';
  }

  // exposer globalement pour compatibilité avec oninput inline
  window.filterPages = filterPages;

  /* -------------------------
     FORMULAIRE ACTIVITÉS
     - stockage simple dans localStorage (clé ACTIVITIES_KEY)
  ------------------------- */
  function getActivities() {
    try {
      const raw = localStorage.getItem(ACTIVITIES_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch (e) { console.warn('Erreur lecture activités', e); return []; }
  }

  function setActivities(arr) {
    try { localStorage.setItem(ACTIVITIES_KEY, JSON.stringify(arr || [])); } catch (e) { console.warn('Erreur écriture activités', e); }
  }

  function onActivitySubmit(e) {
    e.preventDefault();
    const form = document.getElementById('activityForm');
    if (!form) return;
    const category = (document.getElementById('category') && document.getElementById('category').value) || '';
    const activity = (document.getElementById('activity') && document.getElementById('activity').value) || '';
    const date = (document.getElementById('date') && document.getElementById('date').value) || '';
    const comments = (document.getElementById('comments') && document.getElementById('comments').value) || '';
    if (!activity || !date) { alert('Veuillez remplir l\'activité et la date.'); return; }
    const item = { id: Date.now(), category, activity, date, comments };
    const arr = getActivities();
    arr.push(item);
    setActivities(arr);
    alert('Activité enregistrée ✅');
    form.reset();
  }

  function resetForm() {
    const form = document.getElementById('activityForm');
    if (form) form.reset();
  }
  window.resetForm = resetForm;

  /* -------------------------
     PAGE MEMO : fonctions d'export/import/affichage.
     - utilisées depuis memo.html (qui inclut script.js)
  ------------------------- */
  function loadActivities() {
    const arr = getActivities();
    const tbody = document.querySelector('#activitiesTable tbody');
    if (!tbody) return;
    tbody.innerHTML = '';
    if (!arr || arr.length === 0) {
      const tr = document.createElement('tr');
      tr.innerHTML = '<td colspan="5" style="font-style:italic;">Aucune activité enregistrée.</td>';
      tbody.appendChild(tr);
      return;
    }
    arr.forEach((it, idx) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${it.id || (idx+1)}</td>
                      <td>${escapeHtml(it.category || '')}</td>
                      <td>${escapeHtml(it.activity || '')}</td>
                      <td>${escapeHtml(it.date || '')}</td>
                      <td>${escapeHtml(it.comments || '')}</td>`;
      tbody.appendChild(tr);
    });
  }

  function escapeHtml(s) { return String(s).replace(/[&<>"']/g, function (m) { return ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[m]; }); }

  function exportToJSON() {
    const arr = getActivities();
    const blob = new Blob([JSON.stringify(arr, null, 2)], { type: 'application/json' });
    const now = new Date();
    const name = `activities-${now.getFullYear()}${String(now.getMonth()+1).padStart(2,'0')}${String(now.getDate()).padStart(2,'0')}-${String(now.getHours()).padStart(2,'0')}${String(now.getMinutes()).padStart(2,'0')}.json`;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = name; document.body.appendChild(a); a.click();
    setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 500);
  }

  function handleJSONImport(e) {
    const file = (e && e.target && e.target.files && e.target.files[0]) ? e.target.files[0] : null;
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function (ev) {
      try {
        const parsed = JSON.parse(ev.target.result);
        if (!Array.isArray(parsed)) { alert('Fichier JSON invalide (tableau attendu).'); return; }
        if (!confirm(`Importer ${parsed.length} entrées ? Cela remplacera la liste existante.`)) return;
        setActivities(parsed);
        alert('Importation terminée.');
        // si sur memo.html, recharger l'affichage
        loadActivities();
      } catch (err) { alert('Impossible de lire le fichier JSON.'); console.warn(err); }
    };
    reader.readAsText(file);
  }

  function clearAll() {
    if (!confirm('Supprimer toutes les activités ?')) return;
    try { localStorage.removeItem(ACTIVITIES_KEY); } catch (e) {}
    loadActivities();
  }

  function sortActivities() {
    const sel = document.getElementById('sortSelect');
    const val = sel ? sel.value : 'none';
    let arr = getActivities();
    if (!arr || !Array.isArray(arr)) arr = [];
    if (val === 'none') { /* no op */ }
    else if (val === 'category') arr.sort((a,b)=> (a.category||'').localeCompare(b.category||'','fr'));
    else if (val === 'activity') arr.sort((a,b)=> (a.activity||'').localeCompare(b.activity||'','fr'));
    else if (val === 'date') arr.sort((a,b)=> (a.date||'').localeCompare(b.date||'','fr'));
    setActivities(arr);
    loadActivities();
  }

  // Exposer certaines fonctions globalement pour memo.html
  window.loadActivities = loadActivities;
  window.exportToJSON = exportToJSON;
  window.handleJSONImport = handleJSONImport;
  window.clearAll = clearAll;
  window.sortActivities = sortActivities;

/* ============================================================================
   scriptIndex.js  ✅ VERSION COMPLÈTE
   - Chargement des vidéos depuis le serveur
   - Sauvegarde en localStorage
   - Ajout via formulaire
   - Rendu dynamique des listes
============================================================================ */

// =========================
// 📌 Gestion des vidéos
// =========================

// Structure par défaut si aucune donnée locale
const defaultVideoData = {
  films: [],
  series: [],
  docs: [],
  dessins: []
};

// Charger les données vidéo depuis localStorage
function loadLocalVideos() {
  const data = localStorage.getItem("videosData");
  return data ? JSON.parse(data) : { ...defaultVideoData };
}

// Sauvegarder les données vidéo dans localStorage
function saveLocalVideos(data) {
  localStorage.setItem("videosData", JSON.stringify(data));
}

// Récupérer les données vidéo depuis le serveur
async function fetchServerVideos() {
  try {
    const res = await fetch("/api/videos");
    if (!res.ok) throw new Error("Erreur réseau");
    const json = await res.json();

    // ✅ Si le fichier contient directement les 4 catégories
    if (json.films || json.series || json.docs || json.dessins) {
      saveLocalVideos(json);
      return json;
    }

    // ✅ Si le fichier est un simple tableau → on le convertit
    const structured = { ...defaultVideoData };
    if (Array.isArray(json)) {
      json.forEach(item => {
        const cat = item.category || "films";
        if (!structured[cat]) structured[cat] = [];
        structured[cat].push(item);
      });
    }
    saveLocalVideos(structured);
    return structured;
  } catch (err) {
    console.warn("⚠️ Impossible de récupérer les vidéos du serveur :", err);
    return loadLocalVideos();
  }
}

// Rendu HTML d'une seule vidéo
function renderVideoItem(video) {
  const title = video.title || "(Sans titre)";
  const link = video.link ? `<a href="${video.link}" target="_blank">🔗</a>` : "";
  const magnet = video.magnet ? `<a href="${video.magnet}" target="_blank">🧲</a>` : "";
  const cover = video.cover ? `<img src="${video.cover}" alt="cover" style="width:60px; height:auto; border-radius:4px;">` : "";

  return `
    <div class="video-item">
      <div class="video-left">
        ${cover}
      </div>
      <div class="video-right">
        <strong>${title}</strong><br>
        ${link} ${magnet}
        ${video.synopsis ? `<p style="margin-top:4px; font-size:0.9em;">${video.synopsis}</p>` : ""}
      </div>
    </div>
  `;
}

// Rendu de toutes les listes vidéos
function renderAllVideoLists() {
  const data = loadLocalVideos();
  const categories = ["films", "series", "docs", "dessins"];

  categories.forEach(cat => {
    let container = document.querySelector(`#video-list-${cat}`);
    if (!container) {
      // Crée dynamiquement les conteneurs si pas présents
      const section = document.createElement("div");
      section.id = `video-list-${cat}`;
      section.className = "video-list";
      section.style.marginTop = "12px";
      section.innerHTML = "";
      const tabsParent = document.getElementById("videosSection");
      tabsParent.appendChild(section);
      container = section;
    }

    container.innerHTML = "";
    if (data[cat] && data[cat].length > 0) {
      data[cat].forEach(video => {
        container.innerHTML += renderVideoItem(video);
      });
    } else {
      container.innerHTML = `<p style="color:#6b7280; font-style:italic;">Aucune vidéo dans cette catégorie.</p>`;
    }
  });
}

// =========================
// 📌 Ajout de vidéos
// =========================

async function handleVideoFormSubmit(e) {
  e.preventDefault();

  // Récupération des champs du formulaire
  const titleInput = document.getElementById('videoTitle');
  const linkInput = document.getElementById('videoLink');
  const magnetInput = document.getElementById('videoMagnet');
  const synopsisInput = document.getElementById('videoSynopsis');
  const coverInput = document.getElementById('videoCover');

  const title = titleInput ? titleInput.value.trim() : '';
  const link = linkInput ? linkInput.value.trim() : '';
  const magnet = magnetInput ? magnetInput.value.trim() : '';
  const synopsis = synopsisInput ? synopsisInput.value.trim() : '';
  const cover = coverInput ? coverInput.value.trim() : '';

  if (!title) {
    alert('Veuillez entrer un titre.');
    if (titleInput) titleInput.focus();
    return;
  }

  // Catégorie active (films, séries, etc.)
  const activeCatBtn = document.querySelector('#videoTabs button.active');
  const category = activeCatBtn ? activeCatBtn.dataset.cat : 'films';

  // Construction de l'objet vidéo
  const newVideo = {
    id: Date.now(),
    title,
    link,
    magnet,
    synopsis,
    cover,
    category
  };

  // ✅ Sauvegarde côté serveur (best effort)
  try {
    const res = await fetch('/api/saveVideo', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newVideo)
    });
    if (!res.ok) throw new Error('Échec de la sauvegarde serveur');
  } catch (err) {
    console.warn('⚠️ Erreur envoi serveur :', err);
  }

  // ✅ Sauvegarde locale
  const data = loadLocalVideos();
  if (!data[category]) data[category] = [];
  data[category].push(newVideo);
  saveLocalVideos(data);

  // ✅ Rafraîchir l'affichage
  renderAllVideoLists();

  // Réinitialiser le formulaire
  e.target.reset();
}

// =========================
// 📌 Gestion des onglets vidéos
// =========================
function setupVideoTabs() {
  const tabButtons = document.querySelectorAll("#videoTabs button");
  tabButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      tabButtons.forEach(b => b.classList.remove("active"));
      btn.classList.add("active");

      const cat = btn.dataset.cat;
      document.querySelectorAll(".video-list").forEach(div => {
        div.style.display = "none";
      });
      const target = document.getElementById(`video-list-${cat}`);
      if (target) target.style.display = "block";
    });
  });

  // Affiche par défaut la catégorie "films"
  const first = document.querySelector("#videoTabs button.active") || tabButtons[0];
  if (first) first.click();
}

// =========================
// 📌 Initialisation
// =========================
async function init() {
  // 1️⃣ Charger les vidéos serveur/local
  await fetchServerVideos();

  // 2️⃣ Rendu initial
  renderAllVideoLists();

  // 3️⃣ Activer les onglets
  setupVideoTabs();

  // 4️⃣ Activer le formulaire
  const videoForm = document.getElementById("videoForm");
  videoForm.addEventListener("submit", handleVideoFormSubmit);

  console.log("✅ scriptIndex.js initialisé");
}

document.addEventListener("DOMContentLoaded", init);

  /* -------------------------
     FOOTER : tentative d'ouverture de protocoles (best-effort)
     - createElement('a') + click(), ou window.location.href en fallback
     - Peut être bloqué par certains navigateurs pour security reasons
  ------------------------- */
  function tryOpenURI(uri) {
    const a = document.createElement('a');
    a.href = uri;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    try { a.click(); } catch (err) {
      try { window.location.href = uri; } catch (e) { console.warn('Impossible d\'ouvrir', uri); }
    }
  }

  function attachFooterHandlers() {
    const iconEdge = document.getElementById('iconEdge');
    const iconExplorer = document.getElementById('iconExplorer');
    const iconRecycle = document.getElementById('iconRecycle');
    const iconSettings = document.getElementById('iconSettings');

    if (iconEdge) iconEdge.addEventListener('click', (e) => { e.preventDefault(); tryOpenURI('microsoft-edge:https://www.bing.com'); });
    if (iconExplorer) iconExplorer.addEventListener('click', (e) => { e.preventDefault(); tryOpenURI('file:///C:/Users/user/Desktop/'); });
    if (iconRecycle) iconRecycle.addEventListener('click', (e) => { e.preventDefault(); tryOpenURI('shell:RecycleBinFolder'); });
    if (iconSettings) iconSettings.addEventListener('click', (e) => { e.preventDefault(); tryOpenURI('ms-settings:'); });
  }

  /* -------------------------
     HORLOGE / DATE (footer)
     - updateClock : met à jour les éléments #winTime et #winDate
  ------------------------- */
  function updateClock() {
    const now = new Date();
    const time = now.toLocaleTimeString('fr-FR', { hour:'2-digit', minute:'2-digit', second:'2-digit' });
    const date = now.toLocaleDateString('fr-FR', { weekday:'long', day:'numeric', month:'long', year:'numeric' });
    const formattedDate = date.charAt(0).toUpperCase() + date.slice(1);
    if (winTime) winTime.textContent = time;
    if (winDate) winDate.textContent = formattedDate;
  }

  /* -------------------------
     INITIALISATION (DOM READY)
     - attache tous les gestionnaires et restaure l'état (onglets, vidéos, activités)
  ------------------------- */
  function init() {
    // références DOM principales
    topMenu = document.getElementById('topMenu');
    addButton = document.getElementById('tabAdd');
    contextMenu = document.getElementById('contextMenu');
    modalOverlay = document.getElementById('modalOverlay');
    modalTitle = document.getElementById('videoTitle');
    modalName = document.getElementById('videoName');
    modalLink = document.getElementById('videoLink');
    cancelBtn = document.getElementById('cancelBtn');
    saveBtn = document.getElementById('saveBtn');
    favoritesToggle = document.getElementById('favoritesToggle');
    mainContent = document.getElementById('mainContent');
    resizer = document.getElementById('resizer');
    leftPanel = document.getElementById('leftPanel');
    winTime = document.getElementById('winTime');
    winDate = document.getElementById('winDate');

    // marges & layout
    ensureContentMargins();

    // Favoris -> toggle ouverture
    if (favoritesToggle) favoritesToggle.addEventListener('click', toggleMenu);

    // +Ajouter -> ouvre modal en mode ajout
    if (addButton) addButton.addEventListener('click', () => {
      isEditing = false; editingTab = null;
      modalTitle.textContent = 'Ajouter un nouvel onglet';
      modalName.value=''; modalLink.value='';
      openModal();
    });

    // Restauration onglets depuis localStorage ; si absent on trie alphabétiquement
    const restored = restoreTabOrder();
    if (!restored) sortTabsAlphabetically();
    attachHandlersToTabs();

    // Context menu : liaisons boutons
    const ctxEdit = document.getElementById('ctxEdit');
    const ctxDelete = document.getElementById('ctxDelete');
    const ctxNew = document.getElementById('ctxNew');
    const ctxAlphabet = document.getElementById('ctxAlphabet');
    const ctxImport = document.getElementById('ctxImport');
const ctxExport = document.getElementById('ctxExport');
const fileInputFav = document.getElementById('favoritesFileInput');

if (ctxImport && fileInputFav) {
  ctxImport.addEventListener('click', () => {
    closeContextMenu();
    fileInputFav.click();
  });
}

if (fileInputFav) {
  fileInputFav.addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (file) importFavorites(file);
    fileInputFav.value = '';
  });
}

if (ctxExport) {
  ctxExport.addEventListener('click', () => {
    exportFavorites();
    closeContextMenu();
  });
}

    if (ctxEdit) ctxEdit.addEventListener('click', ctxEditAction);
    if (ctxDelete) ctxDelete.addEventListener('click', ctxDeleteAction);
    if (ctxNew) ctxNew.addEventListener('click', ctxNewAction);
    if (ctxAlphabet) ctxAlphabet.addEventListener('click', () => { sortTabsAlphabetically(); closeContextMenu(); });

    // modal boutons
    if (cancelBtn) cancelBtn.addEventListener('click', closeModal);
    if (saveBtn) saveBtn.addEventListener('click', onModalSave);

    // global click/escape handlers
    attachGlobalContextAndKeyboard();

    // formulaire activités
    const activityForm = document.getElementById('activityForm');
    if (activityForm) activityForm.addEventListener('submit', onActivitySubmit);
    const resetBtn = document.getElementById('resetBtn');
    if (resetBtn) resetBtn.addEventListener('click', resetForm);

    // recherche : écoute input (le HTML contient aussi oninput par sécurité)
    const searchInput = document.getElementById('searchInput');
    if (searchInput) searchInput.addEventListener('input', filterPages);

    // resizer initialisation
    setupResizer();

    // footer handlers + horloge
    attachFooterHandlers();
    updateClock();
    setInterval(updateClock, 1000);

    // initialiser vidéos : charger depuis localStorage puis afficher
    // loadVideosFromStorage();
    // renderAllVideoLists();

    // setup onglets vidéos (switch catégorie)
    const videoTabs = document.querySelectorAll('#videoTabs button');
    videoTabs.forEach(btn => {
      btn.addEventListener('click', () => {
        videoTabs.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        currentVideoCat = btn.dataset.cat;
        // afficher uniquement la liste correspondante
        document.querySelectorAll('.video-list').forEach(list => {
          list.style.display = (list.dataset.cat === currentVideoCat) ? '' : 'none';
        });
        // appliquer le filtre courant (pour masquer les éléments qui ne correspondent pas à la recherche)
        filterPages();
      });
    });

    // liaison formulaire vidéo
    const videoForm = document.getElementById('videoForm');
    if (videoForm) videoForm.addEventListener('submit', handleVideoFormSubmit);

    // si on est sur memo.html : liaison import file (input)
    const importFile = document.getElementById('importFile');
    if (importFile) importFile.addEventListener('change', handleJSONImport);
  } // fin init

  // démarrer l'init au chargement DOM
  document.addEventListener('DOMContentLoaded', init);

  /* -------------------------
     FIN IIFE
  ------------------------- */
})();

// Exporte les favoris actuels dans un fichier JSON téléchargeable
function exportFavorites() {
  const tabs = Array.from(topMenu.querySelectorAll('.tab:not(.add-tab)')).map(tab => ({
    text: tab.textContent.trim(),
    link: tab.dataset.link || ''
  }));
  const blob = new Blob([JSON.stringify(tabs, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'favoris.json';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

// Importe un fichier favoris.json et remplace les onglets existants
function importFavorites(file) {
  const reader = new FileReader();
  reader.onload = (e) => {
    try {
      const data = JSON.parse(e.target.result);
      if (!Array.isArray(data)) throw new Error('Format invalide');
      // Supprimer tous les onglets existants (sauf bouton +)
      topMenu.querySelectorAll('.tab:not(.add-tab)').forEach(tab => tab.remove());
      // Recréer à partir des données importées
      data.forEach(item => createTab(item.text, item.link));
      saveTabOrder();
      attachHandlersToTabs();
      alert('✅ Favoris importés avec succès');
    } catch (err) {
      alert('❌ Fichier favoris invalide');
      console.error(err);
    }
  };
  reader.readAsText(file);
}
