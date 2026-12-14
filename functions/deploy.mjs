// Richtet die Appwrite Function "beleg-erkennung" ein bzw. aktualisiert sie - läuft im
// GitHub-Actions-Workflow .github/workflows/deploy-beleg-erkennung.yml (Claudes Sandbox kann
// Appwrite nicht direkt erreichen, siehe PROJEKT_UEBERSICHT.md).
//
// Erwartet:
//   APPWRITE_API_KEY   Appwrite-API-Schlüssel mit den Scopes functions.read + functions.write
//   ANTHROPIC_API_KEY  wird als GEHEIME Funktions-Variable gesetzt (nur die Funktion kann sie lesen)
//   CODE_ARCHIV        Pfad zum tar.gz mit dem Funktionscode
// Gibt Schlüssel nie aus.

import { Client, Functions } from 'node-appwrite';
import { InputFile } from 'node-appwrite/file';

const ENDPOINT = 'https://fra.cloud.appwrite.io/v1';
const PROJECT_ID = '6a92d8e0002e9b585e39';
const FUNCTION_ID = 'beleg-erkennung';
const ENTRYPOINT = 'src/main.js';

const { APPWRITE_API_KEY, ANTHROPIC_API_KEY, CODE_ARCHIV } = process.env;
if (!APPWRITE_API_KEY) throw new Error('APPWRITE_API_KEY fehlt');
if (!CODE_ARCHIV) throw new Error('CODE_ARCHIV fehlt');

const client = new Client().setEndpoint(ENDPOINT).setProject(PROJECT_ID).setKey(APPWRITE_API_KEY);
const functions = new Functions(client);

async function runtimeWaehlen() {
  const { runtimes } = await functions.listRuntimes();
  const ids = runtimes.map((r) => r.$id);
  for (const wunsch of ['node-22', 'node-24', 'node-23', 'node-21.0', 'node-20.0']) {
    if (ids.includes(wunsch)) return wunsch;
  }
  const node = ids.filter((id) => id.startsWith('node-')).sort().pop();
  if (!node) throw new Error(`Keine Node-Runtime verfügbar (${ids.join(', ')})`);
  return node;
}

const einstellungen = {
  name: 'Belegerkennung',
  execute: ['users'], // nur angemeldete Nutzer der App
  timeout: 60,
  entrypoint: ENTRYPOINT,
  logging: true,
  enabled: true,
};

const runtime = await runtimeWaehlen();
let vorhanden = true;
try {
  await functions.get({ functionId: FUNCTION_ID });
} catch (e) {
  if (e?.code !== 404) throw e;
  vorhanden = false;
}
if (vorhanden) {
  await functions.update({ functionId: FUNCTION_ID, runtime, ...einstellungen });
  console.log(`Funktion aktualisiert (${runtime})`);
} else {
  await functions.create({ functionId: FUNCTION_ID, runtime, ...einstellungen });
  console.log(`Funktion angelegt (${runtime})`);
}

if (ANTHROPIC_API_KEY) {
  const { variables } = await functions.listVariables({ functionId: FUNCTION_ID });
  const v = variables.find((x) => x.key === 'ANTHROPIC_API_KEY');
  if (v) {
    await functions.updateVariable({ functionId: FUNCTION_ID, variableId: v.$id, key: 'ANTHROPIC_API_KEY', value: ANTHROPIC_API_KEY, secret: true });
  } else {
    await functions.createVariable({ functionId: FUNCTION_ID, variableId: 'anthropic', key: 'ANTHROPIC_API_KEY', value: ANTHROPIC_API_KEY, secret: true });
  }
  console.log('API-Schlüssel als geheime Variable gesetzt');
} else {
  console.log('::warning::ANTHROPIC_API_KEY ist nicht gesetzt - die Funktion antwortet mit "nicht eingerichtet".');
}

const deployment = await functions.createDeployment({
  functionId: FUNCTION_ID,
  code: InputFile.fromPath(CODE_ARCHIV, 'code.tar.gz'),
  activate: true,
  entrypoint: ENTRYPOINT,
});
console.log(`Deployment ${deployment.$id} hochgeladen, warte auf Build...`);

for (let i = 0; i < 60; i++) {
  const d = await functions.getDeployment({ functionId: FUNCTION_ID, deploymentId: deployment.$id });
  if (d.status === 'ready') { console.log('Deployment bereit und aktiv.'); process.exit(0); }
  if (d.status === 'failed' || d.status === 'canceled') {
    console.log(d.buildLogs ?? '');
    throw new Error(`Deployment fehlgeschlagen (${d.status})`);
  }
  await new Promise((r) => setTimeout(r, 5000));
}
throw new Error('Deployment nicht rechtzeitig fertig geworden');
