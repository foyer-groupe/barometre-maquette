/* Sert les maquettes déchiffrées une fois le code donné. Sans clé, tout passe au réseau : la porte s'affiche. */
const BASE = new URL("./", self.location).pathname;
let memo = null; // { cle, inventaire }, perdu quand le navigateur arrête le service : relu au besoin

const base = () => new Promise((ok, non) => { const r = indexedDB.open("porte", 1); r.onupgradeneeded = () => r.result.createObjectStore("c"); r.onsuccess = () => ok(r.result); r.onerror = () => non(r.error); });
// La clé est rangée en octets : dans Safari, le service relit « null » si la page range un objet CryptoKey.
const lireCle = async () => {
  const b = await base(), o = await new Promise((ok, non) => { const r = b.transaction("c").objectStore("c").get("octets"); r.onsuccess = () => ok(r.result); r.onerror = () => non(r.error); });
  return o ? crypto.subtle.importKey("raw", o, "AES-GCM", false, ["decrypt"]) : null;
};
const ouvrir = async (cle, nom, options) => {
  const r = await fetch(BASE + "f/" + nom, options);
  if (!r.ok) throw new Error("fichier " + r.status);
  const t = new Uint8Array(await r.arrayBuffer());
  return crypto.subtle.decrypt({ name: "AES-GCM", iv: t.subarray(0, 12) }, cle, t.subarray(12));
};
const charger = async frais => {
  if (memo && !frais) return memo;
  const cle = await lireCle();
  if (!cle) return memo = null;
  try { return memo = { cle, inventaire: JSON.parse(new TextDecoder().decode(await ouvrir(cle, "inventaire", { cache: "no-store" }))) }; }
  catch (e) { if (e.name === "OperationError") return memo = null; throw e; } // code changé depuis : retour à la porte
};

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("message", e => { if (e.data === "relire") { memo = null; e.ports[0]?.postMessage("ok"); } });
self.addEventListener("fetch", e => {
  const u = new URL(e.request.url);
  if (e.request.method !== "GET" || u.origin !== self.location.origin || !u.pathname.startsWith(BASE)) return;
  const nom = decodeURIComponent(u.pathname.slice(BASE.length)) || "index.html";
  if (nom.startsWith("f/") || nom === "sw.js") return;
  e.respondWith(servir(e.request, nom));
});

async function servir(requete, nom) {
  // Une nouvelle page relit l'inventaire : une version publiée entre-temps s'affiche sans vider le cache.
  const m = await charger(requete.mode === "navigate" && requete.destination === "document").catch(() => memo);
  const f = m?.inventaire[nom];
  if (!f) return fetch(requete);
  let clair;
  try { clair = await ouvrir(m.cle, f[0]); }
  catch { const n = await charger(true); clair = await ouvrir(n.cle, n.inventaire[nom][0]); } // version remplacée pendant la visite
  const entetes = { "Content-Type": f[1], "Cache-Control": "no-cache", "Accept-Ranges": "bytes" };
  const plage = /^bytes=(\d*)-(\d*)$/.exec(requete.headers.get("range") || ""); // Safari ne lit une vidéo que par morceaux
  if (plage && (plage[1] || plage[2])) {
    const t = clair.byteLength, a = plage[1] ? +plage[1] : Math.max(0, t - plage[2]), b = plage[1] && plage[2] ? Math.min(+plage[2], t - 1) : t - 1;
    if (a >= t || a > b) return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${t}` } });
    return new Response(clair.slice(a, b + 1), { status: 206, headers: { ...entetes, "Content-Range": `bytes ${a}-${b}/${t}`, "Content-Length": String(b - a + 1) } });
  }
  return new Response(clair, { headers: entetes });
}
