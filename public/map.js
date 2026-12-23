// Import GPX et cartes OpenStreetMap des activités.
// Chargé après app.js : remplace parseGPX(), renderActivityCard() et openRealMap().
(() => {
  const TILES = "https://tile.openstreetmap.org/{z}/{x}/{y}.png";
  const ATTRIBUTION = '&copy; <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>';
  const MAX_POINTS = 1000;

  // Allège la trace sur toute sa longueur, en gardant le premier et le dernier point.
  function sample(points) {
    if (points.length <= MAX_POINTS) return points;
    const step = (points.length - 1) / (MAX_POINTS - 1);
    return Array.from({ length: MAX_POINTS }, (_, i) => points[Math.round(i * step)]);
  }

  window.parseGPX = async function (file) {
    const xml = new DOMParser().parseFromString(await file.text(), "application/xml");
    if (xml.querySelector("parsererror")) throw new Error("GPX invalide.");
    let nodes = [...xml.querySelectorAll("trkpt")];
    if (!nodes.length) nodes = [...xml.querySelectorAll("rtept")];

    const points = [], times = [];
    let meters = 0, climb = 0, previousElevation = null;
    for (const node of nodes) {
      const lat = parseFloat(node.getAttribute("lat")), lng = parseFloat(node.getAttribute("lon"));
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const last = points[points.length - 1];
      if (last) meters += haversine(last[0], last[1], lat, lng);
      points.push([lat, lng]);
      const elevation = parseFloat(node.querySelector("ele")?.textContent);
      if (Number.isFinite(elevation)) {
        if (previousElevation != null && elevation > previousElevation) climb += elevation - previousElevation;
        previousElevation = elevation;
      }
      const time = Date.parse(node.querySelector("time")?.textContent);
      if (Number.isFinite(time)) times.push(time);
    }
    if (!points.length) throw new Error("Aucun point GPX.");

    // Date de la sortie : premier point daté, sinon date du fichier GPX, sinon maintenant.
    const metadataTime = Date.parse(xml.querySelector("metadata > time")?.textContent);
    const start = times[0] ?? (Number.isFinite(metadataTime) ? metadataTime : Date.now());
    const km = Number((meters / 1000).toFixed(2));
    const minutes = Math.max(1, Math.round(times.length >= 2 ? (times[times.length - 1] - times[0]) / 60000 : km * 6));
    return {
      id: "draft", source: "gpx",
      sport: me.sport && me.sport !== "Multi-sport" ? me.sport : "Course à pied",
      title: xml.querySelector("trk > name")?.textContent || xml.querySelector("name")?.textContent || file.name,
      description: `Import GPX — ${file.name}`, locationName: "",
      lat: points[0][0], lng: points[0][1], date: new Date(start).toISOString(),
      distanceKm: km, movingMinutes: minutes, elapsedMinutes: minutes, elevationGain: Math.round(climb),
      trackpoints: sample(points),
      performanceScore: Math.min(99, Math.round(50 + km * 2 + climb / 40))
    };
  };

  const hasTrack = a => Array.isArray(a.trackpoints) && a.trackpoints.length >= 2;
  const hasPosition = a => a.lat != null && a.lng != null;

  function activityDate(value) {
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("fr-FR", { weekday: "long", day: "numeric", month: "long", year: "numeric", hour: "2-digit", minute: "2-digit" });
  }

  window.renderActivityCard = function (a, source) {
    if (a.id) activityCache[a.id] = a;
    const stats = [
      ["Distance", a.distanceKm ? `${a.distanceKm} km` : "—"], ["Temps", formatDuration(a.movingMinutes)],
      ["Dénivelé", a.elevationGain ? `+${a.elevationGain} m` : "—"], ["Vitesse", a.avgSpeed ? `${a.avgSpeed} km/h` : "—"],
      ["Allure", formatPace(a.pace)], ["FC moy", a.avgHr ? `${a.avgHr} bpm` : "—"],
      ["Puissance", a.avgPower ? `${a.avgPower} W` : "—"], ["Score", a.performanceScore || "—"]
    ];
    let map;
    if (hasTrack(a) || hasPosition(a)) {
      map = `<div class="activity-map" data-map="${esc(a.id)}"></div>
        ${a.trackMasked ? `<p class="muted xs" style="margin-top:6px">Le départ et l'arrivée sont masqués.</p>` : ""}
        <button class="btn" style="margin-top:10px" onclick="openRealMap('${esc(a.id)}')">🗺️ Agrandir la carte</button>`;
    } else {
      map = `<div class="map-placeholder">${a.trackMasked ? "🔒 Trace masquée par la zone de confidentialité" : "🗺️ Pas de trace GPS"}</div>`;
    }
    return `<div class="activity-card ${esc(source || "vestia")}">
      <div class="activity-card-header">${sourceBadge(source || a.source)}<strong>${esc(a.title)}</strong></div>
      <div class="muted small">📅 ${esc(activityDate(a.date))}</div>
      <div class="muted small">${esc(a.description || "")}</div>
      <div class="stats-grid">${stats.map(([label, value]) => `<div class="stat-box"><span class="xs">${label}</span><strong>${esc(value)}</strong></div>`).join("")}</div>
      ${map}</div>`;
  };

  const liveMaps = new Set();

  function drawMap(el, a, interactive) {
    const map = L.map(el, {
      zoomControl: interactive, dragging: interactive, scrollWheelZoom: interactive, touchZoom: interactive,
      doubleClickZoom: interactive, boxZoom: interactive, keyboard: interactive
    });
    liveMaps.add(map);
    L.tileLayer(TILES, { maxZoom: 19, attribution: ATTRIBUTION }).addTo(map);
    if (interactive) L.control.scale({ imperial: false }).addTo(map);
    const dot = (point, color, label) => L.circleMarker(point, { radius: 7, color: "#fff", weight: 3, fillColor: color, fillOpacity: 1 }).bindTooltip(label).addTo(map);

    if (hasTrack(a)) {
      const points = a.trackpoints;
      L.polyline(points, { color: "#fff", weight: 8, opacity: 0.9, interactive: false }).addTo(map);
      const line = L.polyline(points, { color: "#fc4c02", weight: 4, interactive: false }).addTo(map);
      // Sur une trace masquée, les extrémités ne sont ni le départ ni l'arrivée.
      if (!a.trackMasked) {
        dot(points[points.length - 1], "#0f172a", "Arrivée");
        dot(points[0], "#10b981", "Départ");
      }
      map.fitBounds(line.getBounds(), { padding: [24, 24], maxZoom: 17 });
    } else {
      map.setView([a.lat, a.lng], 13);
      dot([a.lat, a.lng], "#fc4c02", "Lieu");
    }
    return map;
  }

  function drawPreview(el) {
    const a = activityCache[el.dataset.map];
    if (!a) return;
    // Leaflet indisponible (hors ligne, bloqueur) : on garde au moins le tracé.
    if (!window.L) { el.innerHTML = mapSvg(a.trackpoints); return; }
    const box = document.createElement("div");
    el.appendChild(box);
    drawMap(box, a, false).on("click", () => openRealMap(a.id));
  }

  // Les cartes ne sont dessinées qu'à l'approche de l'écran, pour limiter les téléchargements.
  const visibility = new IntersectionObserver(entries => entries.forEach(entry => {
    if (!entry.isIntersecting) return;
    visibility.unobserve(entry.target);
    drawPreview(entry.target);
  }), { rootMargin: "200px" });

  function scan() {
    for (const map of liveMaps) {
      if (!map.getContainer().isConnected) { liveMaps.delete(map); map.remove(); }
    }
    document.querySelectorAll(".activity-map:not([data-ready])").forEach(el => { el.dataset.ready = "1"; visibility.observe(el); });
  }
  new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
  scan();

  window.openRealMap = function (id) {
    const a = activityCache[id];
    if (!a) return;
    if (!window.L) { alert("La carte n'a pas pu être chargée. Vérifie ta connexion, puis recharge la page."); return; }
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";
    overlay.innerHTML = `<div class="modal-card" role="dialog" aria-modal="true" aria-label="Carte de l'activité">
      <div style="display:flex;justify-content:space-between;align-items:center;gap:12px"><strong>${esc(a.title)}</strong><button class="btn" type="button">Fermer</button></div>
      <div id="real-map"></div></div>`;
    document.body.appendChild(overlay);
    const close = () => overlay.remove();
    overlay.querySelector("button").addEventListener("click", close);
    overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
    overlay.addEventListener("keydown", e => { if (e.key === "Escape") close(); });
    overlay.querySelector("button").focus();
    drawMap(overlay.querySelector("#real-map"), a, true);
  };
})();
