import { sendSuccess } from '../utils/response.js';
import * as pestTypeService from '../services/pestType.service.js';

/**
 * Pest catalogue controller - HTTP concerns only (reading the request, shaping
 * the response). Every rule lives in the service. No try/catch: Express 5
 * forwards a rejected promise to the central error handler on its own.
 */

export async function listPestTypes(req, res) {
  const { items, meta } = await pestTypeService.listPestTypes(req.query);
  return sendSuccess(res, { pests: items }, { meta });
}

export async function getPestType(req, res) {
  const pestType = await pestTypeService.getPestType(req.params.id);
  return sendSuccess(res, { pestType });
}

export async function createPestType(req, res) {
  const pestType = await pestTypeService.createPestType(
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { pestType }, { statusCode: 201 });
}

export async function updatePestType(req, res) {
  const pestType = await pestTypeService.updatePestType(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { pestType });
}

export async function archivePestType(req, res) {
  const pestType = await pestTypeService.archivePestType(
    req.params.id,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { pestType });
}
