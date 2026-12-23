import { sendSuccess } from '../utils/response.js';
import * as locationService from '../services/location.service.js';

/**
 * Location controller - HTTP concerns only; the service owns the rules.
 *
 * No try/catch: Express 5 forwards rejected promises from handlers to the
 * central error handler natively, so a thrown AppError becomes the right status
 * without a wrapper.
 *
 * There is no delete handler. Sites are deactivated (PATCH status INACTIVE) and
 * never removed, because jobs and invoices point at them with onDelete:
 * Restrict.
 */

export async function listLocations(req, res) {
  const { items, meta } = await locationService.listLocations(req.query, req.user);
  return sendSuccess(res, { locations: items }, { meta });
}

export async function getLocation(req, res) {
  const location = await locationService.getLocation(req.params.id, req.user);
  return sendSuccess(res, { location });
}

export async function createLocation(req, res) {
  const location = await locationService.createLocation(
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { location }, { statusCode: 201 });
}

export async function updateLocation(req, res) {
  const location = await locationService.updateLocation(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { location });
}

export async function setPrimaryLocation(req, res) {
  const location = await locationService.setPrimaryLocation(
    req.params.id,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { location });
}

export async function locationHistory(req, res) {
  const { location, jobs } = await locationService.locationHistory(req.params.id, req.user);
  return sendSuccess(res, { location, jobs });
}

export async function listLocationJobs(req, res) {
  const { items, meta } = await locationService.locationJobs(req.params.id, req.user, req.query);
  return sendSuccess(res, { jobs: items }, { meta });
}

export async function listLocationComplaints(req, res) {
  const { items, meta } = await locationService.locationComplaints(
    req.params.id,
    req.user,
    req.query,
  );
  return sendSuccess(res, { complaints: items }, { meta });
}
