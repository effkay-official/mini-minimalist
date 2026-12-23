/**
 * Database verification (MongoDB).
 *
 * The API tests (scripts/verify-api.js) prove the HTTP surface works. This
 * script proves the thing underneath it is sound: that the collections and
 * indexes in MongoDB match prisma/schema.prisma, that money is stored only as
 * exact integer minor units, and that the seeded demo data is internally
 * consistent - the kind of drift that produces "it works on my machine" bugs
 * and phantom double-billing.
 *
 * It is read-only, so it is safe to run against any environment.
 *
 * Usage:
 *   node scripts/verify-db.js
 */
import 'dotenv/config';
import { MongoClient } from 'mongodb';
import { Prisma } from '@prisma/client';
import { prisma } from '../src/config/prisma.js';

let passed = 0;
let failed = 0;
const failures = [];

function ok(condition, label) {
  if (condition) {
    passed += 1;
    console.log(`  PASS  ${label}`);
  } else {
    failed += 1;
    failures.push(label);
    console.log(`  FAIL  ${label}`);
  }
}

function section(title) {
  console.log(`\n=== ${title} ===`);
}

function duplicates(values) {
  const seen = new Set();
  const dupes = new Set();
  for (const value of values) {
    if (value == null) continue;
    if (seen.has(value)) dupes.add(value);
    seen.add(value);
  }
  return [...dupes];
}

async function main() {
  console.log('Verifying the MongoDB database against the Prisma schema\n');

  // --------------------------------------------------------- connectivity
  section('Connectivity');
  let reachable = true;
  try {
    await prisma.$runCommandRaw({ ping: 1 });
  } catch (err) {
    reachable = false;
    console.error(`  FAIL  cannot reach the database: ${err.message}`);
  }
  ok(reachable, 'the database accepts a connection');
  if (!reachable) return report();

  const client = new MongoClient(process.env.DATABASE_URL);
  await client.connect();
  const db = client.db();

  try {
    const hello = await client.db('admin').command({ hello: 1 });
    ok(Boolean(hello.setName), 'MongoDB runs as a replica set (transactions available)');

    const collections = new Set((await db.listCollections().toArray()).map((c) => c.name));
    const expectedModels = [
      'User',
      'RefreshToken',
      'ServiceActivity',
      'TechnicianQualification',
      'PestType',
      'Customer',
      'Location',
      'Contract',
      'ContractLocation',
      'ContractPest',
      'Job',
      'JobPest',
      'JobAssignment',
      'ServiceReport',
      'Complaint',
      'ComplaintResponse',
      'ComplaintStatusChange',
      'Invoice',
      'Payment',
      'AuditLog',
    ];
    const missing = expectedModels.filter((m) => !collections.has(m));
    ok(missing.length === 0, `all ${expectedModels.length} model collections exist`);
    if (missing.length) console.log(`        missing: ${missing.join(', ')}`);

    // ------------------------------------------------------ indexes & enums
    section('Schema shape');
    const indexesFor = async (collection) =>
      (await db.collection(collection).listIndexes().toArray()).filter(
        (i) => !i.name.startsWith('_id'),
      );

    const invoiceIndexes = await indexesFor('Invoice');
    ok(
      invoiceIndexes.some(
        (i) =>
          i.name === 'Invoice_jobId_partial_unique' &&
          i.unique === true &&
          i.partialFilterExpression,
      ),
      'Invoice.jobId has a partial unique index (one job per ad-hoc invoice)',
    );
    const customerIndexes = await indexesFor('Customer');
    ok(
      customerIndexes.some(
        (i) =>
          i.name === 'Customer_userId_partial_unique' &&
          i.unique === true &&
          i.partialFilterExpression,
      ),
      'Customer.userId has a partial unique index (many customers have no portal login)',
    );
    const complaintIndexes = await indexesFor('Complaint');
    ok(
      complaintIndexes.some(
        (i) =>
          i.name === 'Complaint_remedialJobId_partial_unique' &&
          i.unique === true &&
          i.partialFilterExpression,
      ),
      'Complaint.remedialJobId has a partial unique index (one complaint per remedial visit)',
    );
    const responseIndexes = await indexesFor('ComplaintResponse');
    ok(
      responseIndexes.some(
        (i) => i.name === 'ComplaintResponse_complaintId_sequence_key' && i.unique,
      ),
      'ComplaintResponse (complaintId, sequence) is unique',
    );

    // Prisma's MongoDB connector enforces enums in the client, not via native
    // database enum types; verify the generated schema enums the code uses.
    const enumValues = Object.fromEntries(
      Prisma.dmmf.datamodel.enums.map((e) => [e.name, e.values.map((v) => v.name)]),
    );
    const codeResponseTypes = [
      'ACKNOWLEDGEMENT',
      'CLARIFICATION',
      'SITE_VISIT',
      'RETREAT',
      'CORRECTIVE_ACTION',
      'GOODWILL_CREDIT',
      'COMPENSATION',
      'UPDATE',
      'REJECTION',
      'CLOSURE',
    ];
    ok(
      codeResponseTypes.every((t) => enumValues.ResponseType?.includes(t)) &&
        enumValues.ResponseType?.length === codeResponseTypes.length,
      'every ResponseType used in code exists in the Prisma enum (and no others)',
    );
    ok(
      !enumValues.ResponseType?.includes('NO_REPLY'),
      'NO_REPLY is a ResponseChannel (internal note), not a ResponseType',
    );
    ok(enumValues.ResponseChannel?.includes('NO_REPLY'), 'NO_REPLY exists as a ResponseChannel');

    // ---------------------------------------------------------- money shape
    section('Exact money storage');
    const sampleCollections = [
      ['ServiceActivity', ['standardPrice']],
      ['Contract', ['pricePerVisit']],
      ['Job', ['chargeAmount']],
      ['Complaint', ['compensationAmount']],
      [
        'Invoice',
        ['subtotal', 'discount', 'taxRate', 'taxAmount', 'total', 'amountPaid', 'balance'],
      ],
      ['Payment', ['amount']],
    ];
    let floatMoney = 0;
    for (const [collection, fields] of sampleCollections) {
      const docs = await db
        .collection(collection)
        .find({}, { projection: Object.fromEntries(fields.map((f) => [f, 1])) })
        .toArray();
      for (const doc of docs) {
        for (const field of fields) {
          const value = doc[field];
          if (value !== undefined && value !== null && !Number.isInteger(value)) floatMoney += 1;
        }
      }
    }
    ok(floatMoney === 0, 'all stored money fields are integer minor units (no floats)');

    // ------------------------------------------------------------ seed data
    section('Seeded demo data');
    const users = await prisma.user.count();
    ok(users > 0, 'users are seeded');
    const admins = await prisma.user.count({ where: { role: 'ADMIN' } });
    ok(admins >= 1, 'at least one admin exists (the system is not unmanageable)');

    const portalLogins = await prisma.user.count({ where: { role: 'CUSTOMER' } });
    const customersWithLogin = await prisma.customer.count({ where: { userId: { not: null } } });
    ok(
      portalLogins > 0 && customersWithLogin > 0,
      'customer portal logins are linked to customer records',
    );

    const orphanLogins = await prisma.user.findMany({
      where: { role: 'CUSTOMER', customerAccount: null },
      select: { id: true, email: true },
    });
    ok(
      orphanLogins.length === 0,
      'every portal login is attached to a customer (no silent dead ends)',
    );

    const customers = await prisma.customer.findMany({ select: { userId: true, code: true } });
    ok(
      duplicates(customers.map((c) => c.userId)).length === 0,
      'a login is never attached to two customers',
    );
    ok(duplicates(customers.map((c) => c.code)).length === 0, 'customer codes are unique');

    const jobs = await prisma.job.findMany({ select: { reference: true } });
    ok(duplicates(jobs.map((j) => j.reference)).length === 0, 'job references are unique');

    const invoices = await prisma.invoice.findMany({
      select: { number: true, status: true, total: true, amountPaid: true, balance: true },
    });
    ok(duplicates(invoices.map((i) => i.number)).length === 0, 'invoice numbers are unique');

    const complaints = await prisma.complaint.findMany({
      select: {
        reference: true,
        remedialJobId: true,
        resolvedAt: true,
        firstResponseAt: true,
        remedialJob: { select: { chargeAmount: true } },
      },
    });
    ok(
      duplicates(complaints.map((c) => c.reference)).length === 0,
      'complaint references are unique',
    );

    // ------------------------------------------------------ referential trust
    section('Referential integrity');
    const jobsAtWrongCustomer = await prisma.job.findMany({
      select: { id: true, customerId: true, location: { select: { customerId: true } } },
    });
    ok(
      jobsAtWrongCustomer.every((j) => j.location.customerId === j.customerId),
      "no job is scheduled at another customer's location",
    );

    const negativePayments = await prisma.payment.count({ where: { amount: { lt: 0 } } });
    ok(negativePayments === 0, 'no negative payments exist');

    const badBalances = invoices.filter(
      (i) => !i.balance.equals(i.total.minus(i.amountPaid)) || i.balance.isNegative(),
    );
    ok(
      badBalances.length === 0,
      'every invoice balance equals total minus amountPaid and is never negative',
    );

    const badStatus = invoices.filter(
      (i) => i.status === 'PAID' && (!i.balance.equals(0) || !i.amountPaid.gt(0)),
    );
    ok(badStatus.length === 0, 'no PAID invoice still carries an outstanding balance');

    const badComplaintOrder = complaints.filter((c) => c.resolvedAt && !c.firstResponseAt);
    ok(badComplaintOrder.length === 0, 'no complaint is resolved without ever being responded to');

    ok(
      duplicates(complaints.map((c) => c.remedialJobId)).length === 0,
      'a remedial visit is never shared between complaints',
    );
    ok(
      complaints.every((c) => !c.remedialJob || c.remedialJob.chargeAmount.equals(0)),
      'no remedial visit is billed',
    );

    const responses = await prisma.complaintResponse.findMany({
      select: { complaintId: true, sequence: true },
    });
    const distinctSequences = new Set(responses.map((r) => `${r.complaintId}:${r.sequence}`));
    ok(
      responses.length > 0 && distinctSequences.size === responses.length,
      'complaint responses are seeded with unique (complaintId, sequence) pairs',
    );

    const auditRows = await prisma.auditLog.count();
    ok(auditRows > 0, 'the audit trail has recorded events (writes are traceable)');
    const unlabelledAudit = await prisma.auditLog.count({ where: { action: '' } });
    ok(unlabelledAudit === 0, 'no audit entry is missing its action verb');

    return report();
  } finally {
    await client.close();
  }
}

function report() {
  console.log(`\n${'='.repeat(60)}`);
  console.log(`PASSED: ${passed}   FAILED: ${failed}`);
  if (failures.length) {
    console.log('\nFailed checks:');
    for (const f of failures) console.log(`  - ${f}`);
  }
  console.log('='.repeat(60));
  return failed === 0;
}

main()
  .then(async (good) => {
    await prisma.$disconnect();
    process.exit(good ? 0 : 1);
  })
  .catch(async (err) => {
    console.error('\nVerification crashed:', err);
    await prisma.$disconnect();
    process.exit(1);
  });
