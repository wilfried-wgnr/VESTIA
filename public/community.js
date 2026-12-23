// Navigation du profil, publications, clubs, signalements et liaison Strava.
// Chargé en dernier : complète ou remplace certaines fonctions de app.js.
(() => {
  let viewedClubId = null; // club ouvert depuis la liste, sinon celui de l'utilisateur

  async function refreshMe() { me = (await api("/api/me")).user; }
  async function attempt(action) { try { await action(); } catch (e) { alert(e.message); } }

  // --- Navigation ---
  const baseShowPage = window.showPage, baseShowProfile = window.showProfile;

  // Le menu ouvre toujours son propre profil et son propre club.
  window.showPage = function (page) {
    viewedClubId = null;
    if (page === "profile") currentProfileId = me.id;
    return baseShowPage(page);
  };
  // Après un J'aime ou un commentaire, on reste sur le profil consulté.
  window.refreshCurrentPage = () => currentPage === "profile" ? showProfile(currentProfileId || me.id) : showPage(currentPage);
  window.showProfile = function (id) {
    const done = baseShowProfile(id);
    if (currentProfileId !== me.id) setActiveNav("network");
    return done;
  };

  // --- Fil et publications ---
  const baseRenderFeed = window.renderFeed;
  window.renderFeed = function (d) {
    baseRenderFeed(d);
    if (me.lat != null) return;
    document.querySelector("#page .composer")?.insertAdjacentHTML("beforebegin", `<div class="card small">📍 Ta position est inconnue : les distances et le filtre par rayon ne s'appliquent pas. Indique une commune française dans <a href="#" onclick="showPage('profile');return false">ton profil</a>.</div>`);
  };

  function commentHtml(c) {
    return `<div class="comment">${avatarHtml(c.author, 32, true)}<div class="comment-body"><div class="comment-author">${esc(c.author.name)}</div><div class="comment-text">${esc(c.text)}</div><div class="comment-time">${formatDate(c.createdAt)}</div></div></div>`;
  }

  window.renderPost = function (post) {
    const { id, author, counts, currentUser: my } = post;
    const authorName = author.id ? `<strong onclick="showProfile('${author.id}')">${esc(author.name)}</strong>` : `<strong>${esc(author.name)}</strong>`;
    const distance = post.distanceKm == null ? "distance inconnue" : `${post.distanceKm} km`;
    const action = (call, label, active) => `<button class="${active ? "active" : ""}" onclick="${call}">${label}</button>`;
    return `<article class="post">
      <div class="post-header">${avatarHtml(author, 44, true)}<div class="post-author">${authorName}<div class="muted small">${esc(author.headline || "")}</div><div class="post-meta">${formatDate(post.createdAt)} · ${esc(post.sport || "")} · ${distance}</div></div><div style="margin-left:auto">${sourceBadge(post.source)}</div></div>
      ${post.text ? `<div class="post-text">${esc(post.text)}</div>` : ""}
      ${post.image ? `<img class="post-image" src="${esc(post.image)}" alt=""/>` : ""}
      ${post.activity ? renderActivityCard(post.activity, post.source) : ""}
      ${post.need ? renderNeedCard(post.need, post.club) : ""}
      <div class="post-stats"><span>👍 ${counts.like}</span><span>🙌 ${counts.kudos}</span><span>💬 ${post.comments.length}</span></div>
      <div class="post-actions">
        ${action(`react('${id}','like')`, "👍 J'aime", my.liked)}
        ${action(`react('${id}','kudos')`, "🙌 Kudos", my.kudoed)}
        ${action(`toggleComments('${id}')`, "💬 Commenter")}
        ${action(`savePost('${id}')`, my.saved ? "🔖 Enregistré" : "🔖 Enregistrer", my.saved)}
        ${author.id === me.id ? "" : action(`reportPost('${id}')`, "🚩 Signaler")}
        ${my.canDelete ? action(`deletePost('${id}')`, "🗑️ Supprimer") : ""}
      </div>
      <div id="comments-${id}" style="display:none">${post.comments.map(commentHtml).join("")}<form class="comment-form" onsubmit="return addComment(event,'${id}')"><input id="comment-input-${id}" placeholder="Ajouter un commentaire..."/><button class="btn primary" type="submit">Envoyer</button></form></div>
    </article>`;
  };

  window.deletePost = id => attempt(async () => {
    if (!confirm("Supprimer définitivement cette publication, avec son activité ou son annonce et ses commentaires ?")) return;
    await api(`/api/posts/${id}`, { method: "DELETE" });
    refreshCurrentPage();
  });

  // --- Clubs ---
  const baseRenderNoClub = window.renderNoClub, baseRenderClub = window.renderClub;

  window.showClub = async function () {
    const id = viewedClubId || me.clubId;
    if (!id) return showClubList();
    const page = document.getElementById("page");
    page.innerHTML = "<p>Chargement...</p>";
    try { renderClub(await api(`/api/clubs/${id}`)); } catch (e) { page.innerHTML = errorBox(e.message); }
  };
  window.openClub = id => { viewedClubId = id; showClub(); };

  window.renderClub = function (d) {
    baseRenderClub(d);
    const membership = d.isMember
      ? `<button class="btn" onclick="leaveClub('${d.club.id}')">Quitter le club</button>`
      : `<button class="btn primary" onclick="joinClub('${d.club.id}')">Rejoindre le club</button>`;
    document.querySelector("#page h2").insertAdjacentHTML("beforebegin", `<button class="btn" style="margin-bottom:12px" onclick="showClubList()">← Tous les clubs</button>`);
    document.querySelector("#page p.muted").insertAdjacentHTML("afterend", `<div style="display:flex;gap:12px;align-items:center;margin:8px 0 16px"><span class="badge light">${d.members} membre${d.members > 1 ? "s" : ""}</span>${membership}</div>`);
  };

  window.showClubList = async function () {
    const page = document.getElementById("page");
    page.innerHTML = "<p>Chargement...</p>";
    try {
      const { clubs } = await api("/api/clubs");
      // Le formulaire de création existe déjà dans app.js pour les rôles autorisés.
      if (["coach", "admin", "recruiter"].includes(me.role)) baseRenderNoClub();
      else page.innerHTML = "<h2>Club</h2>";
      const cards = clubs.map(c => `<div class="card" style="display:flex;gap:12px;align-items:center;flex-wrap:wrap">
        <div style="flex:1;min-width:180px"><strong>${esc(c.name)}</strong>${c.isOwner ? ` <span class="badge">Responsable</span>` : ""}${c.isMember ? ` <span class="badge light">Mon club</span>` : ""}
        <div class="muted small">${esc(c.sport)} · ${esc(c.city || "—")} · ${c.members} membre${c.members > 1 ? "s" : ""}</div></div>
        <button class="btn" onclick="openClub('${c.id}')">Voir</button>
        ${c.isMember ? "" : `<button class="btn primary" onclick="joinClub('${c.id}')">Rejoindre</button>`}</div>`).join("");
      page.querySelector("h2").insertAdjacentHTML("afterend", cards || `<div class="card muted">Aucun club pour le moment.</div>`);
    } catch (e) { page.innerHTML = errorBox(e.message); }
  };

  window.joinClub = id => attempt(async () => {
    if (me.clubId && !confirm("Tu quitteras ton club actuel. Continuer ?")) return;
    await api(`/api/clubs/${id}/join`, { method: "POST" });
    await refreshMe();
    openClub(id);
  });
  window.leaveClub = id => attempt(async () => {
    if (!confirm("Quitter ce club ?")) return;
    await api(`/api/clubs/${id}/leave`, { method: "POST" });
    await refreshMe();
    viewedClubId = null;
    showClubList();
  });

  // --- Signalements (admin) ---
  const baseRenderAdmin = window.renderAdmin;
  window.renderAdmin = function (users) {
    baseRenderAdmin(users);
    document.querySelector("#page h2").insertAdjacentHTML("afterend", `<div class="card"><h3>🚩 Signalements à traiter</h3><div id="reportList"><p class="muted">Chargement...</p></div></div>`);
    loadReports();
  };

  async function loadReports() {
    const list = document.getElementById("reportList");
    try {
      const { reports } = await api("/api/admin/reports");
      list.innerHTML = reports.map(r => `<div class="need-card">
        <p><strong>Raison :</strong> ${esc(r.reason)}</p>
        <p class="muted small">Signalé par ${esc(r.reporter)} le ${formatDate(r.createdAt)} · Publié par ${esc(r.post.author)}</p>
        ${r.post.text ? `<p class="post-text" style="margin-top:10px">${esc(r.post.text)}</p>` : ""}
        ${r.post.image ? `<img class="post-image" src="${esc(r.post.image)}" alt="Image signalée"/>` : ""}
        <div style="display:flex;gap:10px;flex-wrap:wrap">
          ${r.post.authorId ? `<button class="btn" onclick="showProfile('${r.post.authorId}')">Voir le profil</button>` : ""}
          <button class="btn" onclick="resolveReport('${r.id}')">Garder la publication</button>
          <button class="btn danger" onclick="deletePost('${r.post.id}')">Supprimer la publication</button>
        </div></div>`).join("") || `<p class="muted">Aucun signalement à traiter.</p>`;
    } catch (e) { list.innerHTML = errorBox(e.message); }
  }
  window.resolveReport = id => attempt(async () => {
    await api(`/api/admin/reports/${id}/resolve`, { method: "POST" });
    loadReports();
  });

  // --- Strava ---
  const baseConnectStrava = window.connectStrava;
  window.connectStrava = function () {
    if (me.stravaAccessToken) return baseConnectStrava();
    if (confirm("Tes activités Strava récentes, y compris celles réglées en privé, seront publiées sur VESTIA et visibles par les utilisateurs connectés, avec ta fréquence cardiaque si elle est enregistrée. Acceptes-tu ?")) location.href = "/api/strava/oauth/start?consent=1";
  };
  window.disconnectStrava = () => attempt(async () => {
    if (!confirm("Déconnecter Strava ? Les activités déjà importées restent sur VESTIA : tu peux les supprimer une par une.")) return;
    await api("/api/strava/disconnect", { method: "POST" });
    await refreshMe();
    showProfile(me.id);
  });

  const baseRenderProfile = window.renderProfile;
  window.renderProfile = function (d) {
    baseRenderProfile(d);
    if (!d.isSelf) return;
    const connected = me.stravaAccessToken;
    const card = `<div class="card"><h3>🟠 Strava</h3>
      <p class="small" style="margin-bottom:12px">${connected ? "Ton compte Strava est relié." : "Relie Strava pour importer tes activités récentes."}</p>
      <div style="display:flex;gap:10px;flex-wrap:wrap"><button class="btn" onclick="connectStrava()">${connected ? "Importer mes activités" : "Connecter Strava"}</button>${connected ? `<button class="btn danger" onclick="disconnectStrava()">Déconnecter Strava</button>` : ""}</div></div>`;
    document.querySelector('#page [onclick="deleteAccount()"]')?.closest(".card").insertAdjacentHTML("beforebegin", card);
  };

  // Si app.js a déjà affiché la page avant la fin du chargement, on la redessine avec ces fonctions.
  if (me) renderApp();
})();
