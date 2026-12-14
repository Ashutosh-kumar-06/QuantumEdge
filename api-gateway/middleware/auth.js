const admin = require('firebase-admin');
const { getAuth } = require('firebase-admin/auth');

try {
  if (!admin.getApps().length) {
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT
      ? JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT)
      : null;
    admin.initializeApp({
      projectId: process.env.FIREBASE_PROJECT_ID || serviceAccount?.project_id || process.env.GCLOUD_PROJECT,
      credential: serviceAccount ? admin.cert(serviceAccount) : admin.applicationDefault(),
    });
  }
} catch (error) {
  // Authentication fails closed below when Firebase cannot be initialized.
  console.error('Firebase Admin initialization failed:', error.message);
}

async function verifyIdToken(token) {
  if (!token || !admin.getApps().length) throw new Error('Authentication unavailable');
  return getAuth().verifyIdToken(token);
}

function getBearerToken(header = '') {
  const match = /^Bearer\s+(.+)$/i.exec(header);
  return match?.[1];
}

const requireAuth = async (req, res, next) => {
  try {
    req.user = await verifyIdToken(getBearerToken(req.headers.authorization));
    return next();
  } catch (error) {
    return res.status(401).json({ error: 'Unauthorized' });
  }
};

module.exports = { requireAuth, verifyIdToken, getBearerToken };
