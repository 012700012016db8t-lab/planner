import crypto from 'node:crypto';

const serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON || '{}');
if (!serviceAccount.client_email || !serviceAccount.private_key || !serviceAccount.project_id) {
  throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is missing or invalid.');
}

const projectId = serviceAccount.project_id;
const appUrl =
  ((process.env.PLANNER_APP_URL || 'https://012700012016db8t-lab.github.io/planner/')
    .trim()
    .replace(/\/$/, '') || 'https://012700012016db8t-lab.github.io/planner') + '/';
const cutoff = Date.now() - Math.max(10, Number(process.env.PLANNER_NOTIFICATION_LOOKBACK_MINUTES || 30)) * 60 * 1000;
const databaseRoot = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`;

function base64url(value) {
  return Buffer.from(value).toString('base64url');
}

function signedJwt() {
  const header = base64url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const payload = base64url(JSON.stringify({
    iss: serviceAccount.client_email,
    scope: 'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging',
    aud: 'https://oauth2.googleapis.com/token',
    iat: Math.floor(Date.now() / 1000),
    exp: Math.floor(Date.now() / 1000) + 3600,
  }));
  const unsigned = `${header}.${payload}`;
  const signature = crypto.sign('RSA-SHA256', Buffer.from(unsigned), serviceAccount.private_key);
  return `${unsigned}.${signature.toString('base64url')}`;
}

async function accessToken() {
  const response = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion: signedJwt(),
    }),
  });
  if (!response.ok) throw new Error(`OAuth token request failed: ${response.status} ${await response.text()}`);
  return (await response.json()).access_token;
}

function firestoreValue(value) {
  if (!value) return null;
  if ('stringValue' in value) return value.stringValue;
  if ('integerValue' in value) return Number(value.integerValue);
  if ('doubleValue' in value) return value.doubleValue;
  if ('booleanValue' in value) return value.booleanValue;
  if ('timestampValue' in value) return value.timestampValue;
  if ('nullValue' in value) return null;
  if ('arrayValue' in value) return (value.arrayValue.values || []).map(firestoreValue);
  if ('mapValue' in value) return Object.fromEntries(
    Object.entries(value.mapValue.fields || {}).map(([key, item]) => [key, firestoreValue(item)]),
  );
  return null;
}

function documentData(document) {
  return Object.fromEntries(
    Object.entries(document.fields || {}).map(([key, value]) => [key, firestoreValue(value)]),
  );
}

function documentId(document) {
  return document.name.split('/').pop();
}

async function firestoreRequest(token, url, options = {}) {
  const response = await fetch(url, {
    ...options,
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', ...(options.headers || {}) },
  });
  if (!response.ok) throw new Error(`Firestore request failed: ${response.status} ${await response.text()}`);
  return response.status === 204 ? null : response.json();
}

async function listCollection(token, collection) {
  const result = await firestoreRequest(token, `${databaseRoot}/${collection}?pageSize=1000`);
  return result.documents || [];
}

async function findRecentPlans(token) {
  const result = await firestoreRequest(token, `${databaseRoot}:runQuery`, {
    method: 'POST',
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'plans' }],
        where: { fieldFilter: {
          field: { fieldPath: 'createdAt' },
          op: 'GREATER_THAN_OR_EQUAL',
          value: { integerValue: String(cutoff) },
        } },
      },
    }),
  });
  return (result || []).filter((item) => item.document).map((item) => item.document);
}

async function sendMessage(token, message) {
  const response = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
    body: JSON.stringify({ message }),
  });
  if (!response.ok) {
    const error = new Error(`FCM request failed: ${response.status} ${await response.text()}`);
    error.code = response.status;
    throw error;
  }
}

async function markProcessed(token, planId) {
  await firestoreRequest(token, `${databaseRoot}/notificationDispatch/${encodeURIComponent(planId)}`, {
    method: 'PATCH',
    body: JSON.stringify({ fields: {
      planId: { stringValue: planId },
      processedAt: { integerValue: String(Date.now()) },
    } }),
  });
}

async function deleteDevice(token, device) {
  await firestoreRequest(token, `${databaseRoot}/${device.name.split('/documents/')[1]}`, { method: 'DELETE' });
}

const token = await accessToken();
const [plans, devices, processed] = await Promise.all([
  findRecentPlans(token),
  listCollection(token, 'notificationDevices'),
  listCollection(token, 'notificationDispatch'),
]);
const processedIds = new Set(processed.map(documentId));
let processedCount = 0;

for (const planDocument of plans) {
  const planId = documentId(planDocument);
  if (processedIds.has(planId)) continue;
  const plan = documentData(planDocument);
  const recipients = devices.filter((device) => {
    const data = documentData(device);
    return data.token && data.userId && data.userId !== plan.createdById;
  });

  for (const device of recipients) {
    const data = documentData(device);
    try {
      await sendMessage(token, {
        token: data.token,
        data: {
          type: 'plan-created',
          title: `${plan.createdByName || '家族のメンバー'}が新しい予定を追加しました`,
          body: `予定：${plan.title || '新しい予定'}`,
          planId,
          date: plan.date || '',
          url: appUrl,
        },
        webpush: { headers: { Urgency: 'high' } },
      });
    } catch (error) {
      console.warn('[planner] notification failed', error.message);
      if (error.message.includes('registration-token-not-registered') || error.message.includes('UNREGISTERED')) {
        await deleteDevice(token, device);
      }
    }
  }
  await markProcessed(token, planId);
  processedCount += 1;
}

console.log(`[planner] checked ${plans.length} recent plans; processed ${processedCount} notification jobs`);
