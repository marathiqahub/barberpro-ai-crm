'use strict';

function normalizeDestination(channel, destination) {
  const value = String(destination || '').trim();
  if (channel === 'EMAIL') return value.toLowerCase();
  return value.replace(/\\D/g, '');
}

async function recordOptOut(db, { shopId, channel, destination, source }) {
  const normalized = normalizeDestination(channel, destination);
  if (!Number.isSafeInteger(Number(shopId)) || Number(shopId) < 1 ||
      !['EMAIL', 'SMS', 'WHATSAPP'].includes(channel) ||
      !normalized || normalized.length > 254) {
    throw new TypeError('A valid shop, channel and destination are required to record an opt-out.');
  }
  return db.query(
    `INSERT INTO shop_message_opt_outs
      (shop_id, channel, destination, destination_normalized, source, opted_out_at)
     VALUES ($1,$2,$3,$4,$5,NOW())
     ON CONFLICT (shop_id, channel, destination_normalized)
     DO UPDATE SET destination=EXCLUDED.destination,source=EXCLUDED.source,opted_out_at=NOW()
     RETURNING id,shop_id,channel,destination,destination_normalized,source,opted_out_at`,
    [Number(shopId), channel, String(destination).trim(), normalized, String(source || 'CUSTOMER_REQUEST').slice(0, 40)]
  );
}

async function clearOptOut(db, { shopId, channel, destination }) {
  const normalized = normalizeDestination(channel, destination);
  if (!normalized) return { rowCount: 0, rows: [] };
  return db.query(
    'DELETE FROM shop_message_opt_outs WHERE shop_id=$1 AND channel=$2 AND destination_normalized=$3 RETURNING id',
    [Number(shopId), channel, normalized]
  );
}

async function isOptedOut(db, { shopId, channel, destination }) {
  const normalized = normalizeDestination(channel, destination);
  if (!normalized) return true;
  const result = await db.query(
    'SELECT 1 FROM shop_message_opt_outs WHERE shop_id=$1 AND channel=$2 AND destination_normalized=$3 LIMIT 1',
    [Number(shopId), channel, normalized]
  );
  return result.rowCount > 0;
}

module.exports = { normalizeDestination, recordOptOut, clearOptOut, isOptedOut };
