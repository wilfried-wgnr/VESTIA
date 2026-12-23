import { ADMIN_EMAIL } from "./config.mjs";
import { hashPassword } from "./crypto.mjs";
import { makeUser, makePost } from "./models.mjs";
import { uid, nowIso, isoDaysAgo, isoDaysAhead, computeDerived } from "./utils.mjs";

// Données de démonstration créées au premier lancement.
export function seed() {
  const d = { version: 5, users: [], sessions: [], clubs: [], activities: [], clubNeeds: [], posts: [], reactions: [], saves: [], reports: [], comments: [], conversations: [], messages: [], oauthStates: [] };
  const ids = { admin: uid(), coach: uid(), recruteur: uid(), brand: uid(), foot1: uid(), run1: uid(), clubRun: uid(), clubFoot: uid() };
  const toulouse = { city: "Toulouse", lat: 43.6045, lng: 1.4442 };

  d.users.push(
    makeUser({ id: ids.admin, email: ADMIN_EMAIL, name: "Admin VESTIA", role: "admin", headline: "Admin", bio: "Admin.", ...toulouse, radiusKm: 150 }), // mot de passe : voir secureAdminAccount()
    makeUser({ id: ids.coach, email: "coach.course@vestia.local", passwordHash: hashPassword("Coach123!"), name: "Coach Course à Pied", role: "coach", sport: "Course à pied", headline: "Coach running", bio: "Endurance.", ...toulouse, radiusKm: 80, clubId: ids.clubRun }),
    makeUser({ id: ids.recruteur, email: "recruteur.foot@vestia.local", passwordHash: hashPassword("Recruteur123!"), name: "Recruteur Football", role: "recruiter", sport: "Football", headline: "Recruteur", bio: "Détection.", ...toulouse, radiusKm: 120, clubId: ids.clubFoot }),
    makeUser({ id: ids.brand, email: "marque.demo@vestia.local", passwordHash: hashPassword("Marque123!"), name: "Marque Sponsor", role: "brand", headline: "Sponsor", bio: "Partenariats.", city: "Montpellier", lat: 43.6108, lng: 3.8767, radiusKm: 250 }),
    makeUser({ id: ids.foot1, email: "athlete.foot1@vestia.local", passwordHash: hashPassword("Athlete123!"), name: "Kylian T.", sport: "Football", headline: "Attaquant U19", bio: "Vitesse.", ...toulouse, clubId: ids.clubFoot }),
    makeUser({ id: ids.run1, email: "athlete.run1@vestia.local", passwordHash: hashPassword("Athlete123!"), name: "Léa P.", sport: "Course à pied", headline: "Coureuse 10km", bio: "Prépa semi.", city: "Toulouse", lat: 43.598, lng: 1.452, clubId: ids.clubRun })
  );

  d.clubs.push(
    { id: ids.clubRun, name: "Toulouse Running Club", sport: "Course à pied", ...toulouse, adminId: ids.coach, createdAt: nowIso() },
    { id: ids.clubFoot, name: "Toulouse Football Académie", sport: "Football", city: "Toulouse", lat: 43.61, lng: 1.43, adminId: ids.recruteur, createdAt: nowIso() }
  );

  const activity = o => { const a = { id: uid(), externalId: null, source: "vestia", locationName: "Toulouse", avgPower: null, calories: null, ...o, createdAt: nowIso() }; computeDerived(a); return a; };
  d.activities.push(
    activity({ userId: ids.foot1, clubId: ids.clubFoot, sport: "Football", title: "Match U19", description: "2 buts.", lat: 43.6045, lng: 1.4442, date: isoDaysAgo(1, 18), distanceKm: 9.6, movingMinutes: 88, elapsedMinutes: 88, elevationGain: 12, avgHr: 162, maxHr: 188, performanceScore: 94, trackpoints: [[43.6045, 1.4442], [43.606, 1.446], [43.607, 1.4435], [43.6045, 1.4442]], metrics: ["2 buts"] }),
    activity({ userId: ids.run1, clubId: ids.clubRun, sport: "Course à pied", title: "10 km tempo", description: "Sortie tempo.", lat: 43.598, lng: 1.452, date: isoDaysAgo(1, 7), distanceKm: 10, movingMinutes: 45, elapsedMinutes: 47, elevationGain: 35, avgHr: 168, maxHr: 181, performanceScore: 87, trackpoints: [[43.598, 1.452], [43.6, 1.455], [43.602, 1.452], [43.598, 1.452]], metrics: ["Allure 4:30/km"] })
  );

  d.clubNeeds.push(
    { id: uid(), clubId: ids.clubFoot, title: "Arbitre recherché", competition: "Tournoi U17", role: "Arbitre", description: "Besoin d'un arbitre.", date: isoDaysAhead(6), location: "Stade Sud", status: "open", createdBy: ids.recruteur, createdAt: nowIso() },
    { id: uid(), clubId: ids.clubRun, title: "Commissaire", competition: "Cross", role: "Commissaire", description: "Sécuriser le parcours.", date: isoDaysAhead(10), location: "Prairie des Filtres", status: "open", createdBy: ids.coach, createdAt: nowIso() }
  );

  d.activities.forEach(a => d.posts.push(makePost({ userId: a.userId, type: "activity", text: a.title, activityId: a.id, source: a.source, createdAt: a.date })));
  d.clubNeeds.forEach(n => { const c = d.clubs.find(x => x.id === n.clubId); d.posts.push(makePost({ userId: c.adminId, type: "club_need", text: `${c.name} recherche ${n.role}`, needId: n.id })); });

  const conversationId = uid();
  d.conversations.push({ id: conversationId, participantIds: [ids.coach, ids.recruteur], createdAt: nowIso(), updatedAt: nowIso() });
  d.messages.push(
    { id: uid(), conversationId, senderId: ids.recruteur, text: "Salut, des profils intéressants ?", createdAt: nowIso(), readBy: [ids.recruteur] },
    { id: uid(), conversationId, senderId: ids.coach, text: "Oui, je te partage.", createdAt: nowIso(), readBy: [ids.coach] }
  );
  return d;
}
