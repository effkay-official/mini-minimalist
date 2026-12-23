import { sendSuccess } from '../utils/response.js';
import * as complaintService from '../services/complaint.service.js';

/**
 * Complaint controller - HTTP concerns only (reading the request, shaping the
 * response); every rule, scope check and query lives in the service.
 *
 * No try/catch: Express 5 forwards a rejected handler to the central error
 * handler on its own, so an AppError thrown by the service becomes the right
 * status code without a wrapper.
 */

export async function listComplaints(req, res) {
  const { items, meta } = await complaintService.listComplaints(req.query, req.user);
  return sendSuccess(res, { complaints: items }, { meta });
}

export async function getComplaint(req, res) {
  const complaint = await complaintService.getComplaint(req.params.id, req.user);
  return sendSuccess(res, { complaint });
}

export async function createComplaint(req, res) {
  const complaint = await complaintService.createComplaint(
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { complaint }, { statusCode: 201 });
}

export async function triageComplaint(req, res) {
  const complaint = await complaintService.triageComplaint(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { complaint });
}

export async function addResponse(req, res) {
  const response = await complaintService.addResponse(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { response }, { statusCode: 201 });
}

export async function changeStatus(req, res) {
  const complaint = await complaintService.changeStatus(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { complaint });
}

export async function escalateComplaint(req, res) {
  const complaint = await complaintService.escalateComplaint(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { complaint });
}

export async function createRemedialJob(req, res) {
  const { complaint, job } = await complaintService.createRemedialJob(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { complaint, job }, { statusCode: 201 });
}

/**
 * Flat on purpose: this feeds a queue badge and a status bar, not a screen that
 * would benefit from nesting.
 */
export async function complaintSla(req, res) {
  const sla = await complaintService.complaintSla(req.params.id, req.user);
  return sendSuccess(res, { sla });
}

export async function complaintMetrics(req, res) {
  const metrics = await complaintService.complaintMetrics(req.user);
  return sendSuccess(res, { metrics });
}
