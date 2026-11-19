#!/usr/bin/env node
// Surveillance des sites devfool/web, lancée toutes les 15 minutes par GitHub Actions.
//   node surveiller.mjs          vérifie chaque site de sites.txt, alerte quand un état change
//   node surveiller.mjs bilan    envoie en plus le bilan de la semaine (preuve que tout tourne)
// Contrôles : code HTTP attendu, certificat valable encore CERTIFICAT_JOURS jours au moins.
// Alertes par ntfy (https://ntfy.sh) : sujet dans le secret NTFY_SUJET, jamais dans le dépôt.
// L'état connu est gardé dans etat.json : on n'alerte qu'au passage panne ↔ rétabli.
import fs from 'node:fs';
import tls from 'node:tls';

const CERTIFICAT_JOURS = 14;
const DELAI = 15_000; // ms par requête
const NOUVEL_ESSAI = 30_000; // ms avant de confirmer une panne (évite les fausses alertes)
const FICHIER_ETAT = new URL('./etat.json', import.meta.url);
const bilan = process.argv[2] === 'bilan';

const sites = fs
  .readFileSync(new URL('./sites.txt', import.meta.url), 'utf8')
  .split('\n')
  .map((l) => l.trim())
  .filter((l) => l && !l.startsWith('#'))
  .map((l) => {
    const [url, attendu = '200'] = l.split(/\s+/);
    return { url, attendu: Number(attendu) };
  });

/** Jours restants avant l'expiration du certificat présenté par le serveur. */
function joursCertificat(hote) {
  return new Promise((resoudre, rejeter) => {
    const socket = tls.connect({ host: hote, port: 443, servername: hote, timeout: DELAI }, () => {
      const fin = new Date(socket.getPeerCertificate().valid_to);
      socket.end();
      resoudre(Math.floor((fin - Date.now()) / 86_400_000));
    });
    socket.on('timeout', () => socket.destroy(new Error('délai dépassé')));
    socket.on('error', rejeter);
  });
}

/** Problème constaté sur un site, ou null si tout va bien. */
async function probleme({ url, attendu }) {
  try {
    const reponse = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(DELAI) });
    if (reponse.status !== attendu) return `répond ${reponse.status} au lieu de ${attendu}`;
  } catch (e) {
    return `ne répond pas (${e.cause?.code ?? e.cause?.message ?? e.message})`;
  }
  try {
    const jours = await joursCertificat(new URL(url).hostname);
    if (jours < CERTIFICAT_JOURS) return `certificat expirant dans ${jours} jour(s)`;
  } catch (e) {
    return `certificat illisible (${e.code ?? e.message})`;
  }
  return null;
}

async function alerter(titre, texte, priorite = 'default') {
  console.log(`[alerte] ${titre} : ${texte}`);
  const sujet = process.env.NTFY_SUJET;
  if (!sujet) return;
  const reponse = await fetch(`https://ntfy.sh/${sujet}`, {
    method: 'POST',
    headers: { Title: titre, Priority: priorite, Tags: priorite === 'high' ? 'warning' : 'ok' },
    body: texte,
  });
  if (!reponse.ok) throw new Error(`ntfy a répondu ${reponse.status}`);
}

const avant = fs.existsSync(FICHIER_ETAT) ? JSON.parse(fs.readFileSync(FICHIER_ETAT, 'utf8')) : {};
let constats = await Promise.all(sites.map(probleme));
// Toute panne est revérifiée une fois, un peu plus tard, avant d'alerter.
if (constats.some(Boolean)) {
  await new Promise((r) => setTimeout(r, NOUVEL_ESSAI));
  constats = await Promise.all(sites.map((s, i) => (constats[i] ? probleme(s) : null)));
}

const apres = {};
for (const [i, { url }] of sites.entries()) {
  const etat = constats[i] ?? 'ok';
  apres[url] = etat;
  console.log(`${etat === 'ok' ? '✓' : '✗'} ${url}${etat === 'ok' ? '' : ` : ${etat}`}`);
  const precedent = avant[url] ?? 'ok';
  if (etat !== 'ok' && etat !== precedent) {
    await alerter(`Panne : ${new URL(url).hostname}`, `${url} ${etat}`, 'high');
  } else if (etat === 'ok' && precedent !== 'ok') {
    await alerter(`Rétabli : ${new URL(url).hostname}`, `${url} répond de nouveau normalement.`);
  }
}

if (bilan) {
  const enPanne = Object.entries(apres).filter(([, e]) => e !== 'ok');
  await alerter(
    'Surveillance active',
    enPanne.length
      ? `${enPanne.length} site(s) en panne sur ${sites.length} : ${enPanne.map(([u]) => new URL(u).hostname).join(', ')}`
      : `Les ${sites.length} sites répondent normalement.`,
  );
}

fs.writeFileSync(FICHIER_ETAT, JSON.stringify(apres, null, 2) + '\n');
