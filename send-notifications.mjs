import { cert, getApps, initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { getMessaging } from 'firebase-admin/messaging';

const serviceAccountJson = process.env.FIREBASE_SERVICE_ACCOUNT_JSON;
if (!serviceAccountJson) {
  throw new Error('FIREBASE_SERVICE_ACCOUNT_JSON is required.');
}

const serviceAccount = JSON.parse(serviceAccountJson);
if (getApps().length === 0) {
  initializeApp({ credential: cert(serviceAccount) });
}

const db = getFirestore();
const messaging = getMessaging();
const appUrl =
  ((process.env.PLANNER_APP_URL || 'https://012700012016db8t-lab.github.io/planner/')
    .trim()
    .replace(/\/$/, '') || 'https://012700012016db8t-lab.github.io/planner') + '/';
const lookbackMinutes = Number(process.env.PLANNER_NOTIFICATION_LOOKBACK_MINUTES || 30);
const cutoff = Date.now() - Math.max(10, lookbackMinutes) * 60 * 1000;

function asString(value, fallback = '') {
  return typeof value === 'string' ? value : fallback;
}

function chunks(values, size) {
  const result = [];
  for (let index = 0; index < values.length; index += size) {
    result.push(values.slice(index, index + size));
  }
  return result;
}

async function sendPlanNotification(planSnapshot, devices) {
  const plan = planSnapshot.data();
  const createdById = asString(plan.createdById);
  const createdByName = asString(plan.createdByName, '家族のメンバー');
  const title = asString(plan.title, '新しい予定');
  const planId = planSnapshot.id;
  const recipients = devices.filter((device) => {
    const data = device.data();
    return asString(data.userId) && asString(data.userId) !== createdById && asString(data.token);
  });

  if (!createdById || recipients.length === 0) return;

  const titleText = `${createdByName}が新しい予定を追加しました`;
  const bodyText = `予定：${title}`;
  const invalidDevices = [];

  for (const deviceBatch of chunks(recipients, 500)) {
    const response = await messaging.sendEach(
      deviceBatch.map((device) => ({
        token: asString(device.data().token),
        data: {
          type: 'plan-created',
          title: titleText,
          body: bodyText,
          planId,
          date: asString(plan.date),
          url: appUrl,
        },
        webpush: {
          headers: { Urgency: 'high' },
        },
      })),
    );

    response.responses.forEach((result, index) => {
      if (result.success) return;
      const code = result.error?.code || '';
      if (
        code === 'messaging/registration-token-not-registered' ||
        code === 'messaging/invalid-registration-token'
      ) {
        invalidDevices.push(deviceBatch[index]);
      }
      console.warn('[planner] FCM notification failed', code, deviceBatch[index]?.id);
    });
  }

  await Promise.all(invalidDevices.map((device) => device.ref.delete()));
}

const plansSnapshot = await db
  .collection('plans')
  .where('createdAt', '>=', cutoff)
  .get();
const devicesSnapshot = await db.collection('notificationDevices').get();

let sentCount = 0;
for (const planSnapshot of plansSnapshot.docs) {
  const markerRef = db.collection('notificationDispatch').doc(planSnapshot.id);
  const marker = await markerRef.get();
  if (marker.exists) continue;

  await sendPlanNotification(planSnapshot, devicesSnapshot.docs);
  await markerRef.set({
    planId: planSnapshot.id,
    processedAt: Date.now(),
  });
  sentCount += 1;
}

console.log(
  `[planner] checked ${plansSnapshot.size} recent plans; processed ${sentCount} notification jobs`,
);
