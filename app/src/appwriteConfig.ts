// Zentrale Appwrite-Zugangsdaten (öffentlich, kein Geheimnis - die Daten selbst sind über den
// Login geschützt). Vorher nur in main.tsx; seit der Belegerkennung (14.12.2026) auch von
// lib/belegErkennung.ts gebraucht.
export const APPWRITE_CONFIG = {
  endpoint: 'https://fra.cloud.appwrite.io/v1',
  projectId: '6a92d8e0002e9b585e39',
  databaseId: '6a92dad20003b47b4a19',
  tableId: 'key-value',
  bucketId: '6a92dd0f003962ea7128',
};

/** Appwrite Function für die KI-Belegerkennung (functions/beleg-erkennung). */
export const BELEG_ERKENNUNG_FUNCTION_ID = 'beleg-erkennung';
