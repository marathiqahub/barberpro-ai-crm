'use strict';

async function rescheduleQuietHourMessages(db) {
  return db.query(`
    UPDATE shop_customer_reminders r
    SET scheduled_at = (
      (
        (NOW() AT TIME ZONE sh.timezone)::date
        + CASE
            WHEN m.quiet_hours_start > m.quiet_hours_end
             AND (NOW() AT TIME ZONE sh.timezone)::time >= m.quiet_hours_start
            THEN 1 ELSE 0
          END
        + m.quiet_hours_end
      ) AT TIME ZONE sh.timezone
    )
    FROM shop_messaging_settings m
    JOIN shops sh ON sh.id = m.shop_id
    WHERE r.shop_id = m.shop_id
      AND r.status = 'PENDING'
      AND r.channel IN ('EMAIL','SMS','WHATSAPP')
      AND m.quiet_hours_start IS NOT NULL
      AND m.quiet_hours_end IS NOT NULL
      AND r.scheduled_at < (
        (
          (NOW() AT TIME ZONE sh.timezone)::date
          + CASE
              WHEN m.quiet_hours_start > m.quiet_hours_end
               AND (NOW() AT TIME ZONE sh.timezone)::time >= m.quiet_hours_start
              THEN 1 ELSE 0
            END
          + m.quiet_hours_end
        ) AT TIME ZONE sh.timezone
      )
      AND CASE
        WHEN m.quiet_hours_start < m.quiet_hours_end THEN
          (NOW() AT TIME ZONE sh.timezone)::time >= m.quiet_hours_start
          AND (NOW() AT TIME ZONE sh.timezone)::time < m.quiet_hours_end
        ELSE
          (NOW() AT TIME ZONE sh.timezone)::time >= m.quiet_hours_start
          OR (NOW() AT TIME ZONE sh.timezone)::time < m.quiet_hours_end
      END
    RETURNING r.id
  `);
}

module.exports = { rescheduleQuietHourMessages };
