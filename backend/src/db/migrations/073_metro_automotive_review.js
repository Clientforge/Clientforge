/**
 * Metro Automotive Services — review landing + in-app patient feedback + post-service SMS link.
 */
const { METRO_POST_SERVICE_REVIEW_MESSAGE } = require('../../config/metroAutomotive');
const { isMigrationDefaultPostServiceMessage } = require('../../config/southlakeAutoShop');

const METRO_REVIEW_FLOW = 'metro-automotive-review';

function isMetroTenantName(name) {
  const n = String(name || '').toLowerCase();
  return n.includes('metro') && n.includes('automotive');
}

exports.up = async function up(knex) {
  const tenants = await knex('tenants')
    .whereRaw("name ILIKE '%metro%' AND name ILIKE '%automotive%'")
    .select('id', 'name', 'appointment_automation_config');

  for (const tenant of tenants) {
    if (!isMetroTenantName(tenant.name)) continue;

    await knex('tenants')
      .where({ id: tenant.id })
      .update({
        patient_feedback_enabled: true,
        patient_review_flow: METRO_REVIEW_FLOW,
      });

    let config = tenant.appointment_automation_config;
    if (typeof config === 'string') {
      try {
        config = JSON.parse(config);
      } catch {
        config = {};
      }
    }
    if (!config || typeof config !== 'object') config = {};

    const post = config.post_appointment || {};
    const steps = Array.isArray(post.steps) ? [...post.steps] : [];

    if (steps.length === 0) {
      steps.push({
        id: 'post-service-30m',
        enabled: true,
        channel: 'sms',
        offset_minutes: 30,
        message: METRO_POST_SERVICE_REVIEW_MESSAGE,
        email_subject: 'How Was Your Service? — {businessName}',
      });
    } else {
      const current = steps[0]?.message || '';
      if (isMigrationDefaultPostServiceMessage(current) || !current.includes('metro-review')) {
        steps[0] = {
          ...steps[0],
          id: steps[0].id || 'post-service-30m',
          enabled: steps[0].enabled !== false,
          channel: steps[0].channel || 'sms',
          offset_minutes: Number.isFinite(Number(steps[0].offset_minutes))
            ? Number(steps[0].offset_minutes)
            : 30,
          message: METRO_POST_SERVICE_REVIEW_MESSAGE,
          email_subject: steps[0].email_subject || 'How Was Your Service? — {businessName}',
        };
      }
    }

    config.post_appointment = {
      enabled: post.enabled !== false,
      steps,
    };

    await knex('tenants')
      .where({ id: tenant.id })
      .update({ appointment_automation_config: JSON.stringify(config) });
  }
};

exports.down = async function down(knex) {
  await knex('tenants')
    .whereRaw("name ILIKE '%metro%' AND name ILIKE '%automotive%'")
    .update({
      patient_feedback_enabled: false,
      patient_review_flow: null,
    });
};