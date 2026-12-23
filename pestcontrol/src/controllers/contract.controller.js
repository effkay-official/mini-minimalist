import { sendSuccess } from '../utils/response.js';
import * as contractService from '../services/contract.service.js';

/**
 * Contract controller - HTTP concerns only. No try/catch: Express 5 forwards a
 * rejected promise to the central error handler on its own.
 *
 * The actor (req.user) is passed through to every service call because the
 * service is what decides which of this caller's contracts it may see.
 */

export async function listContracts(req, res) {
  const { items, meta } = await contractService.listContracts(req.query, req.user);
  return sendSuccess(res, { contracts: items }, { meta });
}

export async function getContract(req, res) {
  const contract = await contractService.getContract(req.params.id, req.user);
  return sendSuccess(res, { contract });
}

export async function createContract(req, res) {
  const contract = await contractService.createContract(
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { contract }, { statusCode: 201 });
}

export async function updateContract(req, res) {
  const contract = await contractService.updateContract(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { contract });
}

export async function activateContract(req, res) {
  const contract = await contractService.activateContract(
    req.params.id,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { contract });
}

export async function cancelContract(req, res) {
  const contract = await contractService.cancelContract(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { contract });
}

export async function contractJobs(req, res) {
  const { items, meta } = await contractService.contractJobs(req.params.id, req.query, req.user);
  return sendSuccess(res, { jobs: items }, { meta });
}
