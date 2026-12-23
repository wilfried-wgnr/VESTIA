// Réglages de confidentialité et suppression du compte (complète app.js).
const PRIVACY_ZONE_LABELS = { 0: "Désactivé : trace complète visible", 200: "200 m", 500: "500 m (conseillé)", 1000: "1 km", 2000: "2 km" };

const renderProfileBase = renderProfile;
renderProfile = function (d) {
  renderProfileBase(d);
  if (!d.isSelf) return;
  const rgpdCard = document.querySelector('[onclick="exportData()"]')?.closest(".card");
  if (!rgpdCard) return;
  const options = Object.entries(PRIVACY_ZONE_LABELS).map(([v, label]) => `<option value="${v}" ${Number(v) === me.privacyZoneM ? "selected" : ""}>${label}</option>`).join("");
  rgpdCard.insertAdjacentHTML("beforebegin", `<div class="card"><h3>📍 Départ et arrivée</h3><p class="small muted">Les autres membres ne voient pas la partie de tes parcours située près du départ et de l'arrivée. Toi, tu vois toujours la trace complète. Le réglage s'applique aussi à tes activités déjà publiées.</p><label>Distance masquée (au minimum)</label><select id="privacyZone" onchange="savePrivacyZone()">${options}</select><p id="privacyZoneStatus" class="small muted" role="status"></p></div>`);
};

async function savePrivacyZone() {
  const select = document.getElementById("privacyZone"), status = document.getElementById("privacyZoneStatus");
  try {
    const d = await api("/api/me", { method: "POST", body: JSON.stringify({ privacyZoneM: Number(select.value) }) });
    me = d.user;
    status.textContent = "Réglage enregistré.";
  } catch (e) {
    select.value = String(me.privacyZoneM);
    status.textContent = e.message;
  }
}

deleteAccount = function () {
  const field = me.hasPassword
    ? `<label for="deleteConfirm">Ton mot de passe</label><input id="deleteConfirm" type="password" autocomplete="current-password" required/>`
    : `<label for="deleteConfirm">Écris SUPPRIMER pour confirmer</label><input id="deleteConfirm" autocomplete="off" required/>`;
  const overlay = document.createElement("div");
  overlay.className = "modal-overlay";
  overlay.innerHTML = `<div class="modal-card"><h3>Supprimer mon compte</h3><p>Ton profil, tes activités, tes publications, tes commentaires et tes messages seront effacés définitivement. Exporte tes données avant si tu veux les garder.</p><form onsubmit="return confirmDeleteAccount(event)">${field}<p id="deleteError" class="small" role="alert"></p><div style="display:flex;gap:10px;margin-top:12px"><button class="btn danger" type="submit">Supprimer définitivement</button><button class="btn" type="button" onclick="this.closest('.modal-overlay').remove()">Annuler</button></div></form></div>`;
  document.body.appendChild(overlay);
  document.getElementById("deleteConfirm").focus();
};

async function confirmDeleteAccount(e) {
  e.preventDefault();
  const value = document.getElementById("deleteConfirm").value;
  try {
    await api("/api/delete-account", { method: "POST", body: JSON.stringify(me.hasPassword ? { password: value } : { confirm: value.trim() }) });
    location.reload();
  } catch (err) { document.getElementById("deleteError").textContent = err.message; }
  return false;
}
