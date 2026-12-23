import { sendSuccess } from '../utils/response.js';
import * as activityService from '../services/activity.service.js';

/**
 * Service activity controller - HTTP concerns only. No try/catch: Express 5
 * forwards a rejected promise to the central error handler on its own.
 */

export async function listActivities(req, res) {
  const { items, meta } = await activityService.listActivities(req.query);
  return sendSuccess(res, { activities: items }, { meta });
}

export async function getActivity(req, res) {
  const activity = await activityService.getActivity(req.params.id);
  return sendSuccess(res, { activity });
}

export async function createActivity(req, res) {
  const activity = await activityService.createActivity(
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { activity }, { statusCode: 201 });
}

export async function updateActivity(req, res) {
  const activity = await activityService.updateActivity(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { activity });
}

export async function archiveActivity(req, res) {
  const activity = await activityService.archiveActivity(
    req.params.id,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { activity });
}

/** Technicians qualified for one activity (GET /:id/technicians). */
export async function listActivityTechnicians(req, res) {
  const { items, meta } = await activityService.listTechnicians({
    ...req.query,
    serviceActivityId: req.params.id,
  });
  return sendSuccess(res, { technicians: items }, { meta });
}

/** The whole bench of technicians, optionally filtered by activity (GET /technicians/list). */
export async function listTechnicians(req, res) {
  const { items, meta } = await activityService.listTechnicians(req.query);
  return sendSuccess(res, { technicians: items }, { meta });
}

export async function addQualification(req, res) {
  // The activity is the URL and the technician is the body; the service takes
  // one object so that only the route knows about that split.
  const qualification = await activityService.addQualification(
    { ...req.body, serviceActivityId: req.params.id },
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { qualification }, { statusCode: 201 });
}

export async function removeQualification(req, res) {
  await activityService.removeQualification(
    req.params.id,
    req.params.userId,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, null, { statusCode: 200 });
}
