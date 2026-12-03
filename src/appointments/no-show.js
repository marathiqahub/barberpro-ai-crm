'use strict';

async function markNoShows(db) {
  return db.query(`
    WITH eligible AS (
      SELECT a.id,a.shop_id,a.customer_id,a.status AS previous_status,
             bp.no_show_fee_paise,bp.no_show_grace_minutes
      FROM appointments a
      JOIN shop_booking_policies bp ON bp.shop_id=a.shop_id
      WHERE bp.no_show_auto_mark_enabled=TRUE
        AND a.status IN('BOOKED','CONFIRMED')
        AND a.starts_at<=NOW()-make_interval(mins=>bp.no_show_grace_minutes)
        AND a.starts_at>NOW()-INTERVAL '7 days'
      FOR UPDATE OF a SKIP LOCKED
    ), updated AS (
      UPDATE appointments a
      SET status='NO_SHOW',
          no_show_fee_due_paise=GREATEST(0,e.no_show_fee_paise),
          no_show_fee_status=CASE WHEN e.no_show_fee_paise>0 THEN 'DUE' ELSE 'NOT_DUE' END,
          updated_at=NOW()
      FROM eligible e
      WHERE a.id=e.id AND a.status=e.previous_status
      RETURNING a.id,a.shop_id,a.customer_id,a.no_show_fee_due_paise,
                a.no_show_fee_status,e.previous_status,e.no_show_grace_minutes
    ), events AS (
      INSERT INTO appointment_events(appointment_id,shop_id,actor_user_id,event_type,from_status,to_status,details)
      SELECT id,shop_id,NULL,'STATUS_CHANGED',previous_status,'NO_SHOW',
        jsonb_build_object('source','AUTOMATIC_NO_SHOW','graceMinutes',no_show_grace_minutes,
                           'feePaise',no_show_fee_due_paise,'feeStatus',no_show_fee_status)
      FROM updated
      RETURNING appointment_id
    ), reminders AS (
      INSERT INTO shop_customer_reminders
        (shop_id,customer_id,appointment_id,channel,template_key,scheduled_at,dedupe_key)
      SELECT u.shop_id,u.customer_id,u.id,c.channel,'NO_SHOW_NOTICE',NOW(),
             'no-show:'||u.id::text||':'||c.channel
      FROM updated u
      JOIN shop_message_consents c ON c.shop_id=u.shop_id AND c.customer_id=u.customer_id
      JOIN shop_messaging_settings m ON m.shop_id=u.shop_id AND c.channel=ANY(m.enabled_channels)
      JOIN shop_message_templates t ON t.shop_id=u.shop_id AND t.channel=c.channel
        AND t.template_key='NO_SHOW_NOTICE' AND t.is_active=TRUE
      JOIN users usr ON usr.id=u.customer_id
      WHERE c.consent=TRUE AND c.revoked_at IS NULL
        AND ((c.channel='EMAIL' AND c.destination=usr.email)
          OR (c.channel IN('SMS','WHATSAPP') AND c.destination=usr.phone))
        AND NOT EXISTS (
          SELECT 1 FROM shop_message_opt_outs o
          WHERE o.shop_id=u.shop_id AND o.channel=c.channel
            AND o.destination_normalized=CASE WHEN c.channel='EMAIL'
              THEN lower(trim(c.destination))
              ELSE regexp_replace(c.destination,'[^0-9]','','g') END
        )
      ON CONFLICT(dedupe_key) WHERE dedupe_key IS NOT NULL DO NOTHING
      RETURNING id
    )
    SELECT u.id,u.shop_id,u.customer_id,u.no_show_fee_due_paise,u.no_show_fee_status,
           (SELECT COUNT(*)::int FROM reminders) AS reminders_queued
    FROM updated u
    ORDER BY u.id
  `);
}

module.exports={markNoShows};
