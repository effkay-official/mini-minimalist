import { sendSuccess } from '../utils/response.js';
import * as customerService from '../services/customer.service.js';

/**
 * Customer controller - HTTP concerns only (reading the request, shaping the
 * response); every rule, scope check and query lives in the service.
 *
 * No try/catch: Express 5 forwards a rejected handler to the central error
 * handler on its own, so an AppError thrown by the service becomes the right
 * status code without a wrapper.
 */

export async function listCustomers(req, res) {
  const { items, meta } = await customerService.listCustomers(req.query, req.user);
  return sendSuccess(res, { customers: items }, { meta });
}

export async function getCustomer(req, res) {
  const customer = await customerService.getCustomer(req.params.id, req.user);
  return sendSuccess(res, { customer });
}

export async function createCustomer(req, res) {
  const customer = await customerService.createCustomer(
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { customer }, { statusCode: 201 });
}

export async function updateCustomer(req, res) {
  const customer = await customerService.updateCustomer(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { customer });
}

export async function customerSummary(req, res) {
  const summary = await customerService.customerSummary(req.params.id, req.user);
  return sendSuccess(res, { summary });
}
