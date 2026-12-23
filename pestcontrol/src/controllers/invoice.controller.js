import { sendSuccess } from '../utils/response.js';
import * as invoiceService from '../services/invoice.service.js';

/**
 * Invoice controller - HTTP concerns only: read the request, shape the response.
 * Every rule (scoping, status transitions, money arithmetic) lives in the
 * service.
 *
 * No try/catch: Express 5 forwards a rejected handler to the central error
 * handler on its own, so an AppError thrown by the service becomes the right
 * status code without a wrapper.
 *
 * req.user is passed to every call because the service is what decides which of
 * this caller's invoices it may see and which it may only read.
 */

export async function listInvoices(req, res) {
  const { items, meta } = await invoiceService.listInvoices(req.query, req.user);
  return sendSuccess(res, { invoices: items }, { meta });
}

export async function getInvoice(req, res) {
  const invoice = await invoiceService.getInvoice(req.params.id, req.user);
  return sendSuccess(res, { invoice });
}

export async function createInvoice(req, res) {
  const invoice = await invoiceService.createInvoice(
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { invoice }, { statusCode: 201 });
}

export async function updateInvoice(req, res) {
  const invoice = await invoiceService.updateInvoice(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { invoice });
}

export async function issueInvoice(req, res) {
  const invoice = await invoiceService.issueInvoice(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { invoice });
}

export async function voidInvoice(req, res) {
  const invoice = await invoiceService.voidInvoice(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { invoice });
}

export async function recordPayment(req, res) {
  const { payment, invoice } = await invoiceService.recordPayment(
    req.params.id,
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  // The refreshed invoice rides along: a cashier who has just taken the money
  // needs the new balance on screen without a second round trip.
  return sendSuccess(res, { payment, invoice }, { statusCode: 201 });
}

export async function deletePayment(req, res) {
  const { payment, invoice } = await invoiceService.deletePayment(
    req.params.id,
    req.params.paymentId,
    // Optional: the route has no body schema, so a missing body is {} and the
    // service decides whether a reason was actually needed.
    req.body ?? {},
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  return sendSuccess(res, { payment, invoice });
}

export async function generateFromJobs(req, res) {
  const { invoice, jobs } = await invoiceService.generateFromJobs(
    req.body,
    req.user,
    req.ip,
    req.get('user-agent'),
  );
  // 201 only when an invoice was actually raised; "nothing to bill this period"
  // is a normal answer and must not be reported as a created resource.
  return sendSuccess(res, { invoice, jobs }, { statusCode: invoice ? 201 : 200 });
}

export async function overdueInvoices(req, res) {
  const { invoices, totalOutstanding } = await invoiceService.overdueInvoices(req.user);
  // totalOutstanding is a Decimal, not a float: the office adds it to a
  // spreadsheet and it has to survive that.
  return sendSuccess(res, { overdue: { invoices, totalOutstanding } });
}
