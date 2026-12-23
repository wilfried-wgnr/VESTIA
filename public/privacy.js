// Réglage de la zone de confidentialité et suppression de compte confirmée.
// Chargé après app.js : complète renderProfile() et remplace deleteAccount().
(() => {
  const OPTIONS = [[200, "200 m"], [500, "500 m (recommandé)"], [1000, "1 km"], [2000, "2 km"], [0, "Ne rien masquer"]];
  const baseRenderProfile = window.renderProfile;

  window.renderProfile = function (d) {
    baseRenderProfile(d);
    if (!d.isSelf) return;
    const card = document.createElement("div");
    card.className = "card";
    card.innerHTML = `<h3>📍 Départ et arrivée</h3>
      <p class="small">Les autres utilisateurs ne voient pas la trace autour du départ et de l'arrivée de tes activités. Toi, tu vois toujours la trace entière.</p>
      <label for="privacyRadius">Distance masquée</label>
      <select id="privacyRadius">${OPTIONS.map(([v, label]) => `<option value="${v}" ${me.privacyRadiusM === v ? "selected" : ""}>${label}</option>`).join("")}</select>
      <p class="small muted" id="privacyStatus" role="status" style="margin-top:10px">S'applique à toutes tes activités, y compris les anciennes.</p>`;
    const page = document.getElementById("page");
    const accountCard = page.querySelector('[onclick="deleteAccount()"]')?.closest(".card");
    page.insertBefore(card, accountCard || null);
    card.querySelector("select").addEventListener("change", savePrivacyRadius);
  };

  async function savePrivacyRadius(e) {
    const select = e.target, status = document.getElementById("privacyStatus");
    select.disabled = true;
    try {
      const d = await api("/api/me", { method: "POST", body: JSON.stringify({ privacyRadiusM: Number(select.value) }) });
      me = d.user;
      status.textContent = me.privacyRadiusM ? "Enregistré." : "Enregistré : tes traces sont maintenant visibles en entier, départ compris.";
    } catch (err) {
      select.value = String(me.privacyRadiusM);
      status.textContent = `Non enregistré : ${err.message}`;
    }
    select.disabled = false;
  }

  window.deleteAccount = function () {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-labelledby="deleteTitle" style="max-width:460px">
      <h3 id="deleteTitle">Supprimer mon compte</h3>
      <p class="small">Ton profil, tes activités, tes publications, tes commentaires et tes messages envoyés seront effacés. C'est définitif : exporte d'abord tes données si tu veux les garder.</p>
      <form style="margin-top:16px">
        <label for="deleteConfirm">${me.hasPassword ? "Ton mot de passe" : "Écris SUPPRIMER pour confirmer"}</label>
        <input id="deleteConfirm" type="${me.hasPassword ? "password" : "text"}" autocomplete="${me.hasPassword ? "current-password" : "off"}" required />
        <p class="small" id="deleteError" role="alert" style="color:var(--danger);margin-top:8px"></p>
        <div style="display:flex;gap:10px;justify-content:flex-end;margin-top:12px">
          <button class="btn" type="button">Annuler</button>
          <button class="btn danger" type="submit">Supprimer mon compte</button>
        </div>
      </form></div>`;
    document.body.appendChild(overlay);
    const input = overlay.querySelector("input"), submit = overlay.querySelector('[type="submit"]');
    const close = () => overlay.remove();
    overlay.querySelector('button[type="button"]').addEventListener("click", close);
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    overlay.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    overlay.querySelector("form").addEventListener("submit", async e => {
      e.preventDefault();
      submit.disabled = true;
      try {
        const body = me.hasPassword ? { password: input.value } : { confirm: input.value.trim() };
        await api("/api/delete-account", { method: "POST", body: JSON.stringify(body) });
        location.href = "/";
      } catch (err) {
        overlay.querySelector("#deleteError").textContent = err.message;
        submit.disabled = false;
      }
    });
    input.focus();
  };
})();
