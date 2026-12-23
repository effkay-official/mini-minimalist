import { sendSuccess } from '../utils/response.js';
import * as jobService from '../services/job.service.js';

/**
 * Jobs controller - HTTP concerns only: read the request, hand it to the service,
 * shape the response. Every rule, scope check, status transition and query lives
 * in job.service.js, which is also the only module in this domain that touches
 * prisma.
 *
 * No try/catch: Express 5 forwards a rejected handler to the central error
 * handler on its own, so an AppError thrown by the service becomes the right
 * status code and code string without a wrapper here.
 *
 * The actor, the IP and the user agent are passed straight through on every
 * write, because the audit trail is what makes a disputed visit reconstructable
 * months later and the controller is the only place all three are available.
 */

export async function listJobs(req, res) {
  const { items, meta } = await jobService.listJobs(req.query, req.user);
  return sendSuccess(res, { jobs: items }, { meta });
}

export async function getJob(req, res) {
  const job = await jobService.getJob(req.params.id, req.user);
  return sendSuccess(res, { job });
}

export async function createJob(req, res) {
  const job = await jobService.createJob(req.body, req.user, req.ip, req.get('user-agent'));
  return sendSuccess(res, { job }, { statusCode: 201 });
}

export async function updateJob(req, res) {
  const job = await jobService.updateJob(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { job });
}

export async function assignTechnician(req, res) {
  const job = await jobService.assignTechnician(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { job });
}

export async function unassignTechnician(req, res) {
  const job = await jobService.unassignTechnician(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { job });
}

export async function setJobStatus(req, res) {
  const job = await jobService.setJobStatus(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { job });
}

export async function cancelJob(req, res) {
  const job = await jobService.cancelJob(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { job });
}

export async function rescheduleJob(req, res) {
  const job = await jobService.rescheduleJob(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { job });
}

export async function setJobPests(req, res) {
  const job = await jobService.setJobPests(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { job });
}

/**
 * Three things come back, and all three are needed: the refreshed job (its status
 * and duration are settled by the submission), the report itself, and the
 * follow-up the technician asked for. The follow-up is a SUGGESTION - the client
 * confirms it with the customer and then creates the job, because nobody should
 * be booked a visit the customer never agreed to.
 */
export async function submitServiceReport(req, res) {
  const { job, serviceReport, suggestedFollowUp } = await jobService.submitServiceReport(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { job, serviceReport, suggestedFollowUp }, { statusCode: 201 });
}

export async function dayBoard(req, res) {
  const board = await jobService.dayBoard(req.query, req.user);
  return sendSuccess(res, { board });
}

export async function generateFromContract(req, res) {
  const result = await jobService.generateFromContract(
    req.params.contractId,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { generation: result }, { statusCode: 201 });
}
