import prisma from '../src/config/prisma.js';
import { hashPassword } from '../src/utils/security.js';

/**
 * Demo data.
 *
 * The point of this seed is not volume, it is COVERAGE: every complaint status,
 * every job status and every invoice status is represented at least once, so the
 * API is exercised against shapes that actually occur - an overdue invoice, a
 * complaint that breached its first-response SLA, a cancelled visit, a remedial
 * retreat spawned from a complaint - rather than only against happy paths.
 *
 * Idempotent: every table is truncated first, so `npm run db:seed` is safe to
 * re-run at any time. Deletion runs in reverse dependency order.
 */

const PASSWORD = 'Password123!';

// --- date helpers, so the data is always "current" no matter when it is run ---
const now = new Date();
const day = 86_400_000;
const hour = 3_600_000;

function atHour(offsetHours) {
  return new Date(now.getTime() + offsetHours * hour);
}
function onDay(offsetDays, hourOfDay = 9) {
  const date = new Date(now.getTime() + offsetDays * day);
  date.setHours(hourOfDay, 0, 0, 0);
  return date;
}

async function wipe() {
  // Reverse dependency order. AuditLog and the complaint children first, then
  // the rows that reference them, so no FK is violated mid-wipe.
  await prisma.auditLog.deleteMany();
  await prisma.payment.deleteMany();
  await prisma.invoice.deleteMany();
  await prisma.complaintStatusChange.deleteMany();
  await prisma.complaintResponse.deleteMany();
  // Complaints hold the remedial-job link, so the jobs have to go first.
  await prisma.complaint.deleteMany();
  await prisma.serviceReport.deleteMany();
  await prisma.jobAssignment.deleteMany();
  await prisma.jobPest.deleteMany();
  // Break the self-referential follow-up chain before deleting jobs.
  await prisma.job.updateMany({ data: { followUpOfJobId: null } });
  await prisma.job.deleteMany();
  await prisma.contractPest.deleteMany();
  await prisma.contractLocation.deleteMany();
  await prisma.contract.deleteMany();
  await prisma.location.deleteMany();
  await prisma.technicianQualification.deleteMany();
  await prisma.customer.deleteMany();
  await prisma.serviceActivity.deleteMany();
  await prisma.pestType.deleteMany();
  await prisma.refreshToken.deleteMany();
  await prisma.user.deleteMany();
}

async function seedUsers(passwordHash) {
  const [admin, dispatcherOne, dispatcherTwo, techOne, techTwo, techThree, techFour] =
    await Promise.all([
      prisma.user.create({
        data: {
          name: 'Aisha Bello',
          email: 'admin@pestcontrol.test',
          passwordHash,
          role: 'ADMIN',
          phone: '+2348010000001',
        },
      }),
      prisma.user.create({
        data: {
          name: 'Chidi Eze',
          email: 'dispatch@pestcontrol.test',
          passwordHash,
          role: 'DISPATCHER',
          phone: '+2348010000002',
        },
      }),
      prisma.user.create({
        data: {
          name: 'Ngozi Okafor',
          email: 'dispatch2@pestcontrol.test',
          passwordHash,
          role: 'DISPATCHER',
          phone: '+2348010000003',
        },
      }),
      prisma.user.create({
        data: {
          name: 'Emeka Obi',
          email: 'tech@pestcontrol.test',
          passwordHash,
          role: 'TECHNICIAN',
          phone: '+2348020000001',
          licenseNumber: 'PC-LIC-0011',
        },
      }),
      prisma.user.create({
        data: {
          name: 'Ibrahim Musa',
          email: 'tech2@pestcontrol.test',
          passwordHash,
          role: 'TECHNICIAN',
          phone: '+2348020000002',
          licenseNumber: 'PC-LIC-0012',
        },
      }),
      prisma.user.create({
        data: {
          name: 'Tunde Adeyemi',
          email: 'tech3@pestcontrol.test',
          passwordHash,
          role: 'TECHNICIAN',
          phone: '+2348020000003',
        },
      }),
      prisma.user.create({
        data: {
          name: 'Segun Lawal',
          email: 'tech4@pestcontrol.test',
          passwordHash,
          role: 'TECHNICIAN',
          phone: '+2348020000004',
        },
      }),
    ]);

  return { admin, dispatcherOne, dispatcherTwo, techOne, techTwo, techThree, techFour };
}

async function seedPests() {
  const rows = [
    ['COCKROACH', 'German Cockroach', 'Blattella germanica', 'CRITICAL', 'INSECT'],
    ['RODENT', 'Brown Rat', 'Rattus norvegicus', 'CRITICAL', 'RODENT'],
    ['TERMITE', 'Subterranean Termite', 'Reticulitermes spp.', 'CRITICAL', 'INVASIVE'],
    ['MOSQUITO', 'Malaria Mosquito', 'Anopheles gambiae', 'HIGH', 'VECTOR'],
    ['BEDBUG', 'Common Bed Bug', 'Cimex lectularius', 'CRITICAL', 'INSECT'],
    ['FLEA', 'Oriental Rat Flea', 'Xenopsylla cheopis', 'HIGH', 'VECTOR'],
    ['ANT', 'Black Garden Ant', 'Lasius niger', 'MEDIUM', 'INSECT'],
    ['SPIDER', 'House Spider', 'Parasteatoda spp.', 'LOW', 'INSECT'],
    ['SILKWORM', 'Fall Armyworm', 'Spodoptera frugiperda', 'HIGH', 'INVASIVE'],
    ['SMOKER', 'Stored-Food Beetle', 'Stegobium paniceum', 'MEDIUM', 'INSECT'],
  ];

  const created = {};
  for (const [code, name, scientificName, severity, vector] of rows) {
    created[code] = await prisma.pestType.create({
      data: {
        code,
        name,
        scientificName,
        defaultSeverity: severity,
        isPublicHealth: vector,
        description: `${name} treatment - inspection, treatment and follow-up.`,
        isActive: true,
      },
    });
  }
  return created;
}

async function seedActivities() {
  const rows = [
    ['INSPECTION', 'Pest Inspection', 30, 15000, false, 10],
    ['SPRAYING', 'Residual Space Spraying', 60, 35000, false, 20],
    ['BAITING', 'Gel Baiting', 45, 28000, false, 30],
    ['RODENT_PROOF', 'Rodent Proofing', 90, 95000, false, 40],
    ['TERMITE_TREAT', 'Termite Treatment', 240, 380000, true, 50],
    ['FOGGING', 'Space Fogging', 120, 180000, true, 60],
    ['FOLLOW_UP', 'Follow-up Visit', 30, 12000, false, 70],
    ['DISMISSAL', 'Pest Removal / Dismantling', 75, 45000, false, 80],
  ];

  const created = {};
  for (const [code, name, duration, price, requiresCert, sortOrder] of rows) {
    created[code] = await prisma.serviceActivity.create({
      data: {
        code,
        name,
        description: `${name} as defined in the standard service schedule.`,
        defaultDurationMinutes: duration,
        standardPrice: price,
        requiresCertification: requiresCert,
        isActive: true,
        sortOrder,
      },
    });
  }
  return created;
}

async function seedQualifications(techs, activities) {
  // Only the certified-only activities (termite, fogging) are gated, so this is
  // deliberately NOT "everyone is qualified for everything" - the dispatcher's
  // qualification filter has to have something to filter on.
  const pairs = [
    [techs.techOne.id, activities.TERMITE_TREAT.id, 'PC-CERT-TERM-01'],
    [techs.techOne.id, activities.FOGGING.id, 'PC-CERT-FOG-01'],
    [techs.techTwo.id, activities.FOGGING.id, 'PC-CERT-FOG-02'],
    [techs.techThree.id, activities.TERMITE_TREAT.id, 'PC-CERT-TERM-02'],
  ];

  for (const [userId, serviceActivityId, certificateNumber] of pairs) {
    await prisma.technicianQualification.create({
      data: {
        userId,
        serviceActivityId,
        certificateNumber,
        certifiedAt: onDay(-400),
        expiresAt: onDay(330),
      },
    });
  }
}

async function seedCustomersAndLocations() {
  const passwordHash = await hashPassword(PASSWORD);

  const portalUser = await prisma.user.create({
    data: {
      name: 'Fatima Sanni',
      email: 'customer@pestcontrol.test',
      passwordHash,
      role: 'CUSTOMER',
      phone: '+2348030000001',
    },
  });

  const [bakery, pharma, school, restaurant, depot, hotel] = await Promise.all([
    prisma.customer.create({
      data: {
        code: 'PC-0001',
        name: 'Sunrise Foods Bakeries Ltd',
        type: 'BUSINESS',
        status: 'ACTIVE',
        contactName: 'Fatima Sanni',
        email: 'fatima@sunrisefoods.test',
        phone: '+2348030000001',
        taxId: 'TIN-99001122',
        billingAddress: '14 Industrial Avenue, Ikeja, Lagos',
        referredBy: 'Website enquiry',
        userId: portalUser.id,
      },
    }),
    prisma.customer.create({
      data: {
        code: 'PC-0002',
        name: 'Meridian Pharmaceuticals Plc',
        type: 'CORPORATE',
        status: 'ACTIVE',
        contactName: 'Dr Olumide Fashola',
        email: 'facilities@meridianpharma.test',
        phone: '+2348030000002',
        taxId: 'TIN-44003355',
        billingAddress: '3 Ligali Ayorinde Street, Victoria Island, Lagos',
        referredBy: 'Referral - Alpha Hotels',
      },
    }),
    prisma.customer.create({
      data: {
        code: 'PC-0003',
        name: 'Bright Future Secondary School',
        // CustomerType has no INSTITUTIONAL member - that is a LocationType.
        // A school is a GOVERNMENT customer; where it is is the location's type.
        type: 'GOVERNMENT',
        status: 'ACTIVE',
        contactName: 'Mr Sunday Cole',
        email: 'admin@brightfuture.test',
        phone: '+2348030000003',
        billingAddress: '7 Ajose Road, Surulere, Lagos',
        referredBy: 'Tender 2025/11',
      },
    }),
    prisma.customer.create({
      data: {
        code: 'PC-0004',
        name: 'Suya Republic Restaurant',
        type: 'BUSINESS',
        status: 'ACTIVE',
        contactName: 'Mr Kingsley Udo',
        email: 'kingsley@suyarepublic.test',
        phone: '+2348030000004',
        billingAddress: '22 Bode Thomas Street, Victoria Island, Lagos',
      },
    }),
    prisma.customer.create({
      data: {
        code: 'PC-0005',
        name: 'Atlantic Cold Chain Depot',
        type: 'BUSINESS',
        status: 'ACTIVE',
        contactName: 'Mrs Ronke Ajayi',
        email: 'ronke@atlanticcold.test',
        phone: '+2348030000005',
        billingAddress: '45 Warehousing Layout, Apapa, Lagos',
      },
    }),
    prisma.customer.create({
      data: {
        code: 'PC-0006',
        name: 'Harbourview Suites',
        type: 'BUSINESS',
        status: 'PROSPECT',
        contactName: 'Mr Tunde Balogun',
        email: 'tunde@harbourview.test',
        phone: '+2348030000006',
        billingAddress: '18 Ozumba Mbadiwe Avenue, Victoria Island, Lagos',
      },
    }),
  ]);

  const locationRows = [
    // Sunnrise Foods: a production site and a retail outlet - the reason a
    // customer is modelled separately from its locations.
    [
      bakery.id,
      'Opebi Production Plant',
      'INDUSTRIAL',
      'Main',
      '1 Opebi Industrial Road',
      'Ikeja',
      'Lagos',
      'Gate 2, ask for the production manager',
      'Mr Yakubu Danjuma',
      '+2348031000001',
      true,
      6.5231,
      3.3792,
    ],
    [
      bakery.id,
      'Ikeja Retail Outlet',
      'COMMERCIAL',
      'Retail',
      '88 Awolowo Way',
      'Ikeja',
      'Lagos',
      null,
      'Ms Bisi Afolabi',
      '+2348031000002',
      false,
      6.5794,
      3.3516,
    ],
    [
      pharma.id,
      'Head Office',
      'COMMERCIAL',
      'Head Office',
      '3 Ligali Ayorinde Street',
      'Victoria Island',
      'Lagos',
      'Ask security to call the facility desk',
      'Dr Olumide Fashola',
      '+2348032000001',
      true,
      6.4281,
      3.4219,
    ],
    [
      pharma.id,
      'Central Store Warehouse',
      'INDUSTRIAL',
      'Warehouse',
      '9 Warehouse Road',
      'Apapa',
      'Lagos',
      'Truck gate, PPE required on entry',
      'Mr Emeka Uba',
      '+2348032000002',
      false,
      6.455,
      3.3647,
    ],
    [
      school.id,
      'Main Campus',
      'INSTITUTIONAL',
      'Campus',
      '7 Ajose Road',
      'Surulere',
      'Lagos',
      'Term-time holidays only; no access during exams',
      'Mr Sunday Cole',
      '+2348033000001',
      true,
      6.5011,
      3.3561,
    ],
    [
      restaurant.id,
      'Restaurant Floor & Kitchen',
      'COMMERCIAL',
      'Restaurant',
      '22 Bode Thomas Street',
      'Victoria Island',
      'Lagos',
      'Service entrance at the back, closed 23:00-06:00',
      'Mr Kingsley Udo',
      '+2348034000001',
      true,
      6.4285,
      3.4295,
    ],
    [
      depot.id,
      'Freezer Hall',
      'INDUSTRIAL',
      'Cold Store',
      '45 Warehousing Layout',
      'Apapa',
      'Lagos',
      'Temperature lock, cannot be held open over 20 minutes',
      'Mrs Ronke Ajayi',
      '+2348035000001',
      true,
      6.4537,
      3.3653,
    ],
    [
      hotel.id,
      'Hotel Wing',
      'COMMERCIAL',
      'Hotel',
      '18 Ozumba Mbadiwe Avenue',
      'Victoria Island',
      'Lagos',
      null,
      'Front desk manager on duty',
      null,
      true,
      6.4263,
      3.4337,
    ],
  ];

  const locations = {};
  for (const row of locationRows) {
    const [
      customerId,
      label,
      type,
      ,
      addressLine1,
      city,
      state,
      accessNotes,
      contactName,
      contactPhone,
      isPrimary,
      latitude,
      longitude,
    ] = row;
    const created = await prisma.location.create({
      data: {
        customerId,
        label,
        type,
        status: 'ACTIVE',
        addressLine1,
        city,
        state,
        country: 'Nigeria',
        accessNotes,
        siteContactName: contactName,
        siteContactPhone: contactPhone,
        isPrimary,
        latitude,
        longitude,
      },
    });
    locations[label] = created;
  }

  return { bakery, pharma, school, restaurant, depot, hotel, locations, portalUser, passwordHash };
}

async function seedContracts(customers, activities, pests, locations) {
  const created = {};

  created.bakery = await prisma.contract.create({
    data: {
      code: 'CTR-2026-001',
      customerId: customers.bakery.id,
      name: 'Bakery quarterly pest management plan',
      status: 'ACTIVE',
      startDate: onDay(-120),
      endDate: onDay(245),
      frequency: 'MONTHLY',
      serviceActivityId: activities.SPRAYING.id,
      visitsPerPeriod: 2,
      pricePerVisit: 35000,
      currency: 'NGN',
      autoRenew: true,
      terms: 'Two residual spraying visits per month. Rodent proofing billed separately.',
      locations: { create: [{ locationId: locations['Opebi Production Plant'].id }] },
      pests: { create: [{ pestTypeId: pests.COCKROACH.id }, { pestTypeId: pests.RODENT.id }] },
    },
  });

  created.pharma = await prisma.contract.create({
    data: {
      code: 'CTR-2026-002',
      customerId: customers.pharma.id,
      name: 'Pharmaceutical GMP pest control agreement',
      status: 'ACTIVE',
      startDate: onDay(-200),
      endDate: onDay(165),
      frequency: 'BIWEEKLY',
      serviceActivityId: activities.INSPECTION.id,
      visitsPerPeriod: 1,
      pricePerVisit: 85000,
      currency: 'NGN',
      autoRenew: true,
      terms:
        'Documented inspection visits for regulatory audit support. All activity logged against locations.',
      locations: {
        create: [
          { locationId: locations['Head Office'].id },
          { locationId: locations['Central Store Warehouse'].id },
        ],
      },
      pests: {
        create: [
          { pestTypeId: pests.COCKROACH.id },
          { pestTypeId: pests.RODENT.id },
          { pestTypeId: pests.SILKWORM.id },
        ],
      },
    },
  });

  created.restaurant = await prisma.contract.create({
    data: {
      code: 'CTR-2026-003',
      customerId: customers.restaurant.id,
      name: 'Kitchen monthly baiting programme',
      status: 'ACTIVE',
      startDate: onDay(-60),
      endDate: onDay(305),
      frequency: 'MONTHLY',
      serviceActivityId: activities.BAITING.id,
      visitsPerPeriod: 1,
      pricePerVisit: 28000,
      currency: 'NGN',
      autoRenew: false,
      terms: 'Gel baiting of the kitchen and dining areas only.',
      locations: { create: [{ locationId: locations['Restaurant Floor & Kitchen'].id }] },
      pests: { create: [{ pestTypeId: pests.COCKROACH.id }, { pestTypeId: pests.ANT.id }] },
    },
  });

  created.depot = await prisma.contract.create({
    data: {
      code: 'CTR-2026-004',
      customerId: customers.depot.id,
      name: 'Draft - cold store termite treatment',
      status: 'DRAFT',
      startDate: onDay(14),
      frequency: 'QUARTERLY',
      serviceActivityId: activities.TERMITE_TREAT.id,
      visitsPerPeriod: 1,
      pricePerVisit: 420000,
      currency: 'NGN',
      autoRenew: false,
      terms: 'Awaiting signature.',
    },
  });

  return created;
}

/**
 * Create one job and everything hanging off it. Centralised because the seed
 * creates a lot of them and the include/select shape must be identical for the
 * API to return something coherent.
 */
async function createJob({
  reference,
  customerId,
  locationId,
  serviceActivityId,
  status,
  priority = 'NORMAL',
  source = 'SCHEDULE',
  scheduledDate,
  windowStart = null,
  windowEnd = null,
  assignedTechnicianId = null,
  createdById,
  startedAt = null,
  completedAt = null,
  durationMinutes = null,
  chargeAmount = 0,
  instructions = null,
  completionNotes = null,
  cancellationReason = null,
  contractId = null,
  followUpOfJobId = null,
  pestTypes = [],
  assignedById = null,
}) {
  const job = await prisma.job.create({
    data: {
      reference,
      customerId,
      locationId,
      serviceActivityId,
      status,
      priority,
      source,
      scheduledDate,
      windowStart,
      windowEnd,
      assignedTechnicianId,
      createdById,
      startedAt,
      completedAt,
      durationMinutes,
      chargeAmount,
      instructions,
      completionNotes,
      cancellationReason,
      contractId,
      followUpOfJobId,
    },
  });

  for (const pest of pestTypes) {
    await prisma.jobPest.create({ data: { jobId: job.id, ...pest } });
  }

  if (assignedTechnicianId) {
    await prisma.jobAssignment.create({
      data: {
        jobId: job.id,
        technicianId: assignedTechnicianId,
        assignedById,
        assignedAt: new Date(scheduledDate.getTime() - day),
        reason: 'Allocated by the duty dispatcher',
      },
    });
  }

  return job;
}

async function seedJobs(users, customers, locations, activities, pests, contracts) {
  const plant = locations['Opebi Production Plant'];
  const outlet = locations['Ikeja Retail Outlet'];
  const hq = locations['Head Office'];
  const warehouse = locations['Central Store Warehouse'];
  const campus = locations['Main Campus'];
  const restaurant = locations['Restaurant Floor & Kitchen'];
  const freezer = locations['Freezer Hall'];

  // --- history: completed visits, several with service reports ---
  const pastOne = await createJob({
    reference: 'JOB-2026-0001',
    customerId: customers.bakery.id,
    locationId: plant.id,
    serviceActivityId: activities.SPRAYING.id,
    status: 'COMPLETED',
    source: 'CONTRACT',
    scheduledDate: onDay(-28, 8),
    windowStart: onDay(-28, 8),
    windowEnd: onDay(-28, 12),
    assignedTechnicianId: users.techOne.id,
    assignedById: users.dispatcherOne.id,
    createdById: users.dispatcherOne.id,
    startedAt: onDay(-28, 8),
    completedAt: onDay(-28, 9),
    durationMinutes: 62,
    chargeAmount: 35000,
    contractId: contracts.bakery.id,
    completionNotes: 'Kitchen and production line treated.',
    pestTypes: [
      {
        pestTypeId: pests.COCKROACH.id,
        severity: 'HIGH',
        notes: 'Heavy activity near the mixer room',
      },
      { pestTypeId: pests.RODENT.id, severity: 'MEDIUM' },
    ],
  });

  const pastTwo = await createJob({
    reference: 'JOB-2026-0002',
    customerId: customers.bakery.id,
    locationId: outlet.id,
    serviceActivityId: activities.INSPECTION.id,
    status: 'COMPLETED',
    scheduledDate: onDay(-21, 10),
    assignedTechnicianId: users.techTwo.id,
    assignedById: users.dispatcherOne.id,
    createdById: users.dispatcherOne.id,
    startedAt: onDay(-21, 10),
    completedAt: onDay(-21, 10),
    durationMinutes: 25,
    chargeAmount: 15000,
    pestTypes: [{ pestTypeId: pests.COCKROACH.id, severity: 'LOW' }],
  });

  const pastThree = await createJob({
    reference: 'JOB-2026-0003',
    customerId: customers.pharma.id,
    locationId: hq.id,
    serviceActivityId: activities.INSPECTION.id,
    status: 'COMPLETED',
    source: 'CONTRACT',
    scheduledDate: onDay(-14, 9),
    assignedTechnicianId: users.techOne.id,
    assignedById: users.dispatcherTwo.id,
    createdById: users.dispatcherTwo.id,
    startedAt: onDay(-14, 9),
    completedAt: onDay(-14, 10),
    durationMinutes: 48,
    chargeAmount: 85000,
    contractId: contracts.pharma.id,
    pestTypes: [
      { pestTypeId: pests.COCKROACH.id, severity: 'MEDIUM' },
      { pestTypeId: pests.RODENT.id, severity: 'LOW' },
    ],
  });

  await createJob({
    reference: 'JOB-2026-0004',
    customerId: customers.depot.id,
    locationId: freezer.id,
    serviceActivityId: activities.INSPECTION.id,
    status: 'NO_SHOW',
    scheduledDate: onDay(-9, 14),
    assignedTechnicianId: users.techTwo.id,
    assignedById: users.dispatcherOne.id,
    createdById: users.dispatcherOne.id,
    cancellationReason: 'Nobody available to grant access at the cold store.',
  });

  const pastFive = await createJob({
    reference: 'JOB-2026-0005',
    customerId: customers.restaurant.id,
    locationId: restaurant.id,
    serviceActivityId: activities.BAITING.id,
    status: 'COMPLETED',
    source: 'CONTRACT',
    scheduledDate: onDay(-5, 21),
    assignedTechnicianId: users.techThree.id,
    assignedById: users.dispatcherOne.id,
    createdById: users.dispatcherOne.id,
    startedAt: onDay(-5, 21),
    completedAt: onDay(-5, 22),
    durationMinutes: 55,
    chargeAmount: 28000,
    contractId: contracts.restaurant.id,
    pestTypes: [{ pestTypeId: pests.COCKROACH.id, severity: 'HIGH' }],
  });

  await prisma.serviceReport.create({
    data: {
      jobId: pastFive.id,
      technicianId: users.techThree.id,
      summary: 'Heavy cockroach activity in the kitchen and dry store.',
      workPerformed:
        'Applied gel bait to 18 placements behind the fryer, under the prep counter and along the wash line. Sealed two gaps behind the gas riser.',
      chemicalsUsed: [
        { name: 'Maxforce Complete', activeIngredient: 'Fipronil', quantity: 20, unit: 'g' },
        { name: 'Decis 1.3 EC', activeIngredient: 'Cypermethrin', quantity: 60, unit: 'ml' },
      ],
      equipmentUsed: 'PPE, bait gun, hand torch',
      followUpRequired: true,
      followUpInDays: 14,
      clientSignedBy: 'Mr Kingsley Udo',
    },
  });

  await prisma.serviceReport.create({
    data: {
      jobId: pastThree.id,
      technicianId: users.techOne.id,
      summary: 'Routine GMP inspection. No new activity; two monitoring stations replaced.',
      workPerformed:
        'Inspected food store, dispensary and server room. Replaced two sticky monitoring stations. Rodent portal sealing intact.',
      chemicalsUsed: [
        { name: 'Temik G', activeIngredient: 'Thiodicarb', quantity: 100, unit: 'g' },
      ],
      equipmentUsed: 'PPE, torch, camera',
      followUpRequired: false,
      clientSignedBy: 'Dr Olumide Fashola',
    },
  });

  await prisma.serviceReport.create({
    data: {
      jobId: pastOne.id,
      technicianId: users.techOne.id,
      summary: 'Residual spraying of the production line and kitchen.',
      workPerformed:
        'Residual sprayed wall junctions, floor edges and around machinery. Rodent stations checked and refilled.',
      chemicalsUsed: [
        { name: 'Duratex 4EC', activeIngredient: 'Deltamethrin', quantity: 500, unit: 'ml' },
      ],
      equipmentUsed: 'ULV machine, PPE',
      followUpRequired: false,
      clientSignedBy: 'Mr Yakubu Danjuma',
    },
  });

  // --- today: the live dispatch board ---
  await createJob({
    reference: 'JOB-2026-0006',
    customerId: customers.bakery.id,
    locationId: plant.id,
    serviceActivityId: activities.SPRAYING.id,
    status: 'IN_PROGRESS',
    source: 'CONTRACT',
    scheduledDate: onDay(0, 8),
    windowStart: onDay(0, 8),
    windowEnd: onDay(0, 12),
    assignedTechnicianId: users.techOne.id,
    assignedById: users.dispatcherOne.id,
    createdById: users.dispatcherOne.id,
    startedAt: atHour(-2),
    chargeAmount: 35000,
    contractId: contracts.bakery.id,
    instructions: 'Focus on the cold room entrance - the customer reported activity there.',
  });

  await createJob({
    reference: 'JOB-2026-0007',
    customerId: customers.pharma.id,
    locationId: warehouse.id,
    serviceActivityId: activities.INSPECTION.id,
    status: 'EN_ROUTE',
    source: 'CONTRACT',
    scheduledDate: onDay(0, 9),
    windowStart: onDay(0, 9),
    windowEnd: onDay(0, 11),
    assignedTechnicianId: users.techTwo.id,
    assignedById: users.dispatcherTwo.id,
    createdById: users.dispatcherTwo.id,
    chargeAmount: 85000,
    contractId: contracts.pharma.id,
  });

  await createJob({
    reference: 'JOB-2026-0008',
    customerId: customers.school.id,
    locationId: campus.id,
    serviceActivityId: activities.INSPECTION.id,
    status: 'DISPATCHED',
    priority: 'HIGH',
    scheduledDate: onDay(0, 13),
    assignedTechnicianId: users.techFour.id,
    assignedById: users.dispatcherOne.id,
    createdById: users.dispatcherOne.id,
    chargeAmount: 25000,
    instructions: 'Hostel block only - the school is closed for the afternoon.',
  });

  await createJob({
    reference: 'JOB-2026-0009',
    customerId: customers.restaurant.id,
    locationId: restaurant.id,
    serviceActivityId: activities.FOLLOW_UP.id,
    status: 'SCHEDULED',
    source: 'FOLLOW_UP',
    scheduledDate: onDay(0, 16),
    followUpOfJobId: pastFive.id,
    chargeAmount: 12000,
  });

  // --- upcoming ---
  await createJob({
    reference: 'JOB-2026-0010',
    customerId: customers.pharma.id,
    locationId: hq.id,
    serviceActivityId: activities.TERMITE_TREAT.id,
    status: 'SCHEDULED',
    priority: 'HIGH',
    scheduledDate: onDay(2, 8),
    windowStart: onDay(2, 8),
    windowEnd: onDay(2, 16),
    assignedTechnicianId: users.techThree.id,
    assignedById: users.dispatcherTwo.id,
    createdById: users.dispatcherTwo.id,
    chargeAmount: 380000,
    instructions: 'Requires a certified termite operator - check the qualification.',
  });

  await createJob({
    reference: 'JOB-2026-0011',
    customerId: customers.bakery.id,
    locationId: plant.id,
    serviceActivityId: activities.RODENT_PROOF.id,
    status: 'SCHEDULED',
    scheduledDate: onDay(5, 8),
    chargeAmount: 95000,
  });

  await createJob({
    reference: 'JOB-2026-0012',
    customerId: customers.depot.id,
    locationId: freezer.id,
    serviceActivityId: activities.SPRAYING.id,
    status: 'SCHEDULED',
    scheduledDate: onDay(7, 9),
    chargeAmount: 40000,
  });

  // A cancelled visit: the visit happened on paper and must stay on the record.
  await createJob({
    reference: 'JOB-2026-0013',
    customerId: customers.restaurant.id,
    locationId: restaurant.id,
    serviceActivityId: activities.SPRAYING.id,
    status: 'CANCELLED',
    scheduledDate: onDay(-2, 20),
    assignedTechnicianId: users.techThree.id,
    createdById: users.dispatcherOne.id,
    chargeAmount: 0,
    cancellationReason: 'Customer closed for a private event; rebooked for next month.',
  });

  return { pastOne, pastTwo, pastThree, pastFive };
}

async function seedComplaints(users, customers, locations, activities, pests, jobs) {
  const plant = locations['Opebi Production Plant'];
  const restaurant = locations['Restaurant Floor & Kitchen'];
  const hq = locations['Head Office'];
  const campus = locations['Main Campus'];
  const outlet = locations['Ikeja Retail Outlet'];

  // 1. Poor results - BREACHED the first-response SLA, escalated, resolved.
  const poorResults = await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-0001',
      customerId: customers.bakery.id,
      locationId: plant.id,
      jobId: jobs.pastOne.id,
      pestTypeId: pests.COCKROACH.id,
      category: 'POOR_RESULTS',
      channel: 'PHONE',
      priority: 'HIGH',
      status: 'RESOLVED',
      subject: 'Cockroaches still in the production area after spraying',
      description:
        'We sprayed on the 28th and there are still cockroaches in the mixer room and along the floor edges. We have a customer audit next week and this is unacceptable.',
      locationDetail: 'Mixer room and packing area',
      occurredAt: onDay(-2, 7),
      reporterName: 'Fatima Sanni',
      reporterPhone: '+2348030000001',
      ownerId: users.dispatcherOne.id,
      createdById: users.dispatcherOne.id,
      isEscalated: true,
      escalationLevel: 1,
      responseDueAt: atHour(-2 * 24 - 2),
      resolutionDueAt: atHour(-2 * 24 + 34),
      firstResponseAt: atHour(-2 * 24 - 30), // 28h late: a deliberate SLA breach
      resolvedAt: atHour(-20),
      rootCause:
        'The first visit used a ULV water-based application on surfaces with heavy food residue; contact was poor and the population was not knocked down.',
      resolutionNotes:
        'Free full re-treatment with a residual emulsion, plus fortnightly follow-ups until the site is clear.',
      satisfactionRating: 4,
      customerFeedback: 'Much better after the second visit. Thank you for sorting it out.',
      compensationAmount: 35000,
    },
  });

  const poorResultsResponses = [
    {
      sequence: 1,
      type: 'ACKNOWLEDGEMENT',
      channel: 'PHONE',
      message:
        'Thank you for calling, and I am sorry. I can see the visit on our system and I am treating this as a high priority because of your audit.',
      internalNotes: 'Fourth complaint from this site in one quarter. Worth a quality review.',
      actionTaken: 'Logged as high priority and assigned to Chidi.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-2 * 24 - 30),
    },
    {
      sequence: 2,
      type: 'SITE_VISIT',
      channel: 'PHONE',
      message: 'I will attend tomorrow morning to inspect and re-treat at no charge.',
      actionTaken: 'Free retreat scheduled.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-2 * 24 - 29),
    },
    {
      sequence: 3,
      type: 'CORRECTIVE_ACTION',
      channel: 'IN_PERSON',
      message: 'Re-treatment completed. Residual applied to all junctions and the mixer room.',
      chemicalUsed: 'Deltamethrin 25 EC at 0.5% concentration',
      actionTaken: 'Full re-treatment plus rodent proofing of the waste gap.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-21),
    },
    {
      sequence: 4,
      type: 'GOODWILL_CREDIT',
      channel: 'EMAIL',
      message: 'We have credited one service visit as a goodwill gesture.',
      internalNotes: 'Approved by Aisha. Not to be repeated without sign-off.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-20),
    },
    {
      sequence: 5,
      // NO_REPLY is a ResponseChannel (an internal note), not a ResponseType.
      type: 'CLARIFICATION',
      channel: 'NO_REPLY',
      message: 'Root cause is the wrong formulation for a food-processing environment.',
      internalNotes:
        'Sales sold residual spraying; the actual need was an emulsion with a food-safe profile. Update the account notes.',
      isVisibleToCustomer: false,
      respondedAt: atHour(-20),
    },
  ];

  for (const response of poorResultsResponses) {
    await prisma.complaintResponse.create({
      data: {
        complaintId: poorResults.id,
        sequence: response.sequence,
        authorId: response.sequence === 3 ? users.techOne.id : users.dispatcherOne.id,
        authorRole: response.sequence === 3 ? 'TECHNICIAN' : 'DISPATCHER',
        type: response.type,
        channel: response.channel,
        message: response.message,
        internalNotes: response.internalNotes,
        actionTaken: response.actionTaken,
        chemicalUsed: response.chemicalUsed,
        isVisibleToCustomer: response.isVisibleToCustomer,
        respondedAt: response.respondedAt,
      },
    });
  }

  const poorResultsTrail = [
    [null, 'OPEN', 'Complaint logged from the customer call.'],
    ['OPEN', 'ACKNOWLEDGED', 'Acknowledged by phone.'],
    ['ACKNOWLEDGED', 'INVESTIGATING', 'Site inspection arranged.'],
    ['INVESTIGATING', 'ACTION_PLANNED', 'Free re-treatment approved.'],
    ['ACTION_PLANNED', 'RESOLVED', 'Re-treatment completed and credited.'],
  ];
  for (const [fromStatus, toStatus, note] of poorResultsTrail) {
    await prisma.complaintStatusChange.create({
      data: {
        complaintId: poorResults.id,
        fromStatus,
        toStatus,
        changedById: toStatus === 'RESOLVED' ? users.admin.id : users.dispatcherOne.id,
        note,
        createdAt: responseTimeFor(poorResultsResponses, toStatus),
      },
    });
  }

  // 2. The remedial retreat this complaint produced - unbilled, by design.
  const remedial = await createJob({
    reference: 'JOB-2026-0014',
    customerId: customers.bakery.id,
    locationId: plant.id,
    serviceActivityId: activities.SPRAYING.id,
    status: 'COMPLETED',
    priority: 'URGENT',
    source: 'COMPLAINT',
    scheduledDate: onDay(-1, 8),
    windowStart: onDay(-1, 8),
    windowEnd: onDay(-1, 12),
    assignedTechnicianId: users.techOne.id,
    assignedById: users.dispatcherOne.id,
    createdById: users.dispatcherOne.id,
    startedAt: onDay(-1, 8),
    completedAt: onDay(-1, 10),
    durationMinutes: 105,
    chargeAmount: 0,
    instructions:
      'Remedial visit for complaint CMP-2026-0001: cockroaches still in the production area.',
    completionNotes: 'Residual emulsion applied. Rodent gap behind the waste store sealed.',
    pestTypes: [{ pestTypeId: pests.COCKROACH.id, severity: 'HIGH' }],
  });

  await prisma.complaint.update({
    where: { id: poorResults.id },
    data: { remedialJobId: remedial.id },
  });

  // 3. Missed visit - the depot no-show, still open and unanswered on purpose.
  const missedVisit = await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-0002',
      customerId: customers.depot.id,
      locationId: locations['Freezer Hall'].id,
      jobId: null,
      category: 'MISSED_VISIT',
      channel: 'PHONE',
      priority: 'NORMAL',
      status: 'OPEN',
      subject: 'Technician did not come for the cold store inspection',
      description:
        'Nobody arrived on the agreed date and nobody called to let us know. We had to delay a stock release because of it.',
      locationDetail: 'Freezer hall, loading bay 3',
      occurredAt: onDay(-9, 15),
      reporterName: 'Mrs Ronke Ajayi',
      reporterPhone: '+2348030000005',
      ownerId: users.dispatcherTwo.id,
      createdById: users.dispatcherTwo.id,
      responseDueAt: atHour(1), // already past: an unworked open complaint
      resolutionDueAt: atHour(69),
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: missedVisit.id,
      fromStatus: null,
      toStatus: 'OPEN',
      changedById: users.dispatcherTwo.id,
      note: 'Logged from the customer call.',
    },
  });

  // 4. Overcharging - investigation in progress.
  const overcharging = await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-0003',
      customerId: customers.pharma.id,
      locationId: hq.id,
      category: 'OVERCHARGING',
      channel: 'EMAIL',
      priority: 'NORMAL',
      status: 'INVESTIGATING',
      subject: 'Invoice shows two visits we did not receive',
      description:
        'Invoice INV-2026-0001 lists two inspections for this period. Our access log shows only one technician entry on the 12th.',
      occurredAt: onDay(-3),
      reporterName: 'Dr Olumide Fashola',
      reporterEmail: 'facilities@meridianpharma.test',
      ownerId: users.dispatcherOne.id,
      createdById: users.dispatcherOne.id,
      responseDueAt: atHour(-40),
      resolutionDueAt: atHour(32),
      firstResponseAt: atHour(-38),
    },
  });
  await prisma.complaintResponse.create({
    data: {
      complaintId: overcharging.id,
      sequence: 1,
      authorId: users.dispatcherOne.id,
      authorRole: 'DISPATCHER',
      type: 'ACKNOWLEDGEMENT',
      channel: 'EMAIL',
      message:
        'Thank you for flagging this. I am pulling the technician report and access records for that period today.',
      internalNotes: 'Possible duplicate generation from the contract run. Check generateFromJobs.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-38),
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: overcharging.id,
      fromStatus: null,
      toStatus: 'OPEN',
      changedById: users.dispatcherOne.id,
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: overcharging.id,
      fromStatus: 'OPEN',
      toStatus: 'ACKNOWLEDGED',
      changedById: users.dispatcherOne.id,
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: overcharging.id,
      fromStatus: 'ACKNOWLEDGED',
      toStatus: 'INVESTIGATING',
      changedById: users.dispatcherOne.id,
      note: 'Checking the technician service report and site access log.',
    },
  });

  // 5. Safety concern - a regulatory complaint, auto-escalated by design.
  const safety = await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-0004',
      customerId: customers.school.id,
      locationId: campus.id,
      category: 'SAFETY_CONCERN',
      channel: 'PHONE',
      priority: 'CRITICAL',
      status: 'ACKNOWLEDGED',
      subject: 'Strong chemical smell in the hostel corridor during term time',
      description:
        'Pupils and staff reported a strong smell in the hostel corridor and two children felt dizzy. The health authority has been notified.',
      locationDetail: 'East hostel corridor, ground floor',
      occurredAt: atHour(-30),
      reporterName: 'Mr Sunday Cole',
      reporterPhone: '+2348030000003',
      ownerId: users.admin.id,
      createdById: users.dispatcherOne.id,
      isEscalated: true,
      escalationLevel: 2,
      responseDueAt: atHour(-29),
      resolutionDueAt: atHour(42),
      firstResponseAt: atHour(-29.8),
    },
  });
  await prisma.complaintResponse.create({
    data: {
      complaintId: safety.id,
      sequence: 1,
      authorId: users.admin.id,
      authorRole: 'ADMIN',
      type: 'ACKNOWLEDGEMENT',
      channel: 'PHONE',
      message:
        'I am escalating this to the duty manager now. Please keep the hostel corridor closed and ventilate the area.',
      actionTaken: 'Escalated to the managing director and the technical manager.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-29.8),
    },
  });
  await prisma.complaintResponse.create({
    data: {
      complaintId: safety.id,
      sequence: 2,
      authorId: users.admin.id,
      authorRole: 'ADMIN',
      type: 'UPDATE',
      channel: 'NO_REPLY',
      message: 'Root cause appears to be a ULV application performed outside the agreed window.',
      internalNotes:
        'Technician log confirms spraying at 16:40 on a school day. Disciplinary process started.',
      isVisibleToCustomer: false,
      respondedAt: atHour(-28),
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: safety.id,
      fromStatus: null,
      toStatus: 'OPEN',
      changedById: users.dispatcherOne.id,
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: safety.id,
      fromStatus: 'OPEN',
      toStatus: 'ACKNOWLEDGED',
      changedById: users.admin.id,
      note: 'Regulatory exposure. Escalated to level 2.',
    },
  });

  // 6. Communication - rejected, closed out.
  const noise = await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-0005',
      customerId: customers.bakery.id,
      locationId: outlet.id,
      category: 'COMMUNICATION',
      channel: 'PHONE',
      priority: 'LOW',
      status: 'REJECTED',
      subject: 'Neighbour complained about noise from the outlet at night',
      description: 'A neighbour says our outlet is making noise at night and wants it dealt with.',
      locationDetail: 'Retail outlet, rear yard',
      occurredAt: onDay(-6, 22),
      reporterName: 'Mrs Adunni',
      reporterPhone: '+2348070000009',
      ownerId: users.dispatcherTwo.id,
      createdById: users.dispatcherTwo.id,
      responseDueAt: atHour(-80),
      resolutionDueAt: atHour(-8),
      firstResponseAt: atHour(-78),
      resolvedAt: atHour(-40),
      rootCause:
        'The noise came from the outlet air-conditioning unit and a delivery vehicle, neither of which is pest control activity.',
      resolutionNotes:
        'Explained to the reporter that we are a pest control contractor and referred them to the outlet management for the noise matter. No service failure found.',
    },
  });
  await prisma.complaintResponse.create({
    data: {
      complaintId: noise.id,
      sequence: 1,
      authorId: users.dispatcherTwo.id,
      authorRole: 'DISPATCHER',
      type: 'REJECTION',
      channel: 'PHONE',
      message:
        'I checked with the outlet and the noise is from their air conditioning unit and early deliveries. I have given them your number so they can deal with it directly.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-78),
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: noise.id,
      fromStatus: null,
      toStatus: 'OPEN',
      changedById: users.dispatcherTwo.id,
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: noise.id,
      fromStatus: 'OPEN',
      toStatus: 'REJECTED',
      changedById: users.dispatcherTwo.id,
      note: 'Not a pest control matter.',
    },
  });

  // 7. Recurrence - the closed happy path, and the only one rated 5/5.
  const recurrence = await prisma.complaint.create({
    data: {
      reference: 'CMP-2026-0006',
      customerId: customers.restaurant.id,
      locationId: restaurant.id,
      category: 'RECURRENCE',
      channel: 'WHATSAPP',
      priority: 'NORMAL',
      status: 'CLOSED',
      subject: 'Ants back in the dining area',
      description: "Ants were seen near the wash line again after last month's treatment.",
      locationDetail: 'Wash line, rear entrance',
      occurredAt: onDay(-8),
      reporterName: 'Mr Kingsley Udo',
      reporterPhone: '+2348030000004',
      ownerId: users.dispatcherOne.id,
      createdById: users.dispatcherOne.id,
      responseDueAt: atHour(-180),
      resolutionDueAt: atHour(-84),
      firstResponseAt: atHour(-179),
      resolvedAt: atHour(-96),
      closedAt: atHour(-60),
      rootCause:
        'Nesting in the wall void behind the wash line, out of reach of surface treatment.',
      resolutionNotes: 'Opened the void, removed the nest and sealed the entry point.',
      satisfactionRating: 5,
      customerFeedback: 'Excellent service, the technician explained everything as he worked.',
    },
  });
  await prisma.complaintResponse.create({
    data: {
      complaintId: recurrence.id,
      sequence: 1,
      authorId: users.dispatcherOne.id,
      authorRole: 'DISPATCHER',
      type: 'ACKNOWLEDGEMENT',
      channel: 'WHATSAPP',
      message: 'Noted, thank you. I have asked for a visit before the weekend service.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-179),
    },
  });
  await prisma.complaintResponse.create({
    data: {
      complaintId: recurrence.id,
      sequence: 2,
      authorId: users.techThree.id,
      authorRole: 'TECHNICIAN',
      type: 'CORRECTIVE_ACTION',
      channel: 'IN_PERSON',
      message: 'Nest removed from the wall void and the entry point sealed.',
      actionTaken: 'Opened wall void, removed nest, sealed with mortar and mesh.',
      isVisibleToCustomer: true,
      respondedAt: atHour(-96),
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: recurrence.id,
      fromStatus: null,
      toStatus: 'OPEN',
      changedById: users.dispatcherOne.id,
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: recurrence.id,
      fromStatus: 'OPEN',
      toStatus: 'ACKNOWLEDGED',
      changedById: users.dispatcherOne.id,
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: recurrence.id,
      fromStatus: 'ACKNOWLEDGED',
      toStatus: 'RESOLVED',
      changedById: users.dispatcherOne.id,
    },
  });
  await prisma.complaintStatusChange.create({
    data: {
      complaintId: recurrence.id,
      fromStatus: 'RESOLVED',
      toStatus: 'CLOSED',
      changedById: users.dispatcherOne.id,
      note: 'Customer confirmed the ants have not returned.',
    },
  });

  return { poorResults, missedVisit, overcharging, safety, noise, recurrence, remedial };
}

function responseTimeFor(responses, toStatus) {
  if (toStatus === 'OPEN') return new Date(now.getTime() - 2 * day);
  if (toStatus === 'ACKNOWLEDGED') return responses[0].respondedAt;
  if (toStatus === 'INVESTIGATING') return responses[1].respondedAt;
  if (toStatus === 'ACTION_PLANNED') return responses[1].respondedAt;
  if (toStatus === 'RESOLVED') return responses[3].respondedAt;
  return new Date();
}

async function seedBilling(users, customers, jobs) {
  // Period invoice, fully paid - the happy path.
  const paid = await prisma.invoice.create({
    data: {
      number: 'INV-2026-0001',
      customerId: customers.bakery.id,
      locationId: jobs.pastOne.locationId,
      status: 'PAID',
      currency: 'NGN',
      periodStart: onDay(-30),
      periodEnd: onDay(-1),
      subtotal: 70000,
      discount: 0,
      taxRate: 7.5,
      taxAmount: 5250,
      total: 75250,
      amountPaid: 75250,
      balance: 0,
      issuedAt: onDay(-20),
      dueAt: onDay(10),
      paidAt: onDay(-12),
      notes: 'Two contract spraying visits.',
      createdById: users.dispatcherOne.id,
    },
  });
  await prisma.payment.create({
    data: {
      invoiceId: paid.id,
      amount: 75250,
      method: 'BANK_TRANSFER',
      reference: 'TRF-881234',
      paidAt: onDay(-12),
      recordedById: users.dispatcherOne.id,
    },
  });

  // Issued, partly paid - what a chasing-the-customer screen looks like.
  const partial = await prisma.invoice.create({
    data: {
      number: 'INV-2026-0002',
      customerId: customers.pharma.id,
      status: 'PARTIALLY_PAID',
      currency: 'NGN',
      periodStart: onDay(-45),
      periodEnd: onDay(-15),
      subtotal: 170000,
      discount: 20000,
      taxRate: 7.5,
      taxAmount: 11250,
      total: 161250,
      amountPaid: 80000,
      balance: 81250,
      issuedAt: onDay(-14),
      dueAt: onDay(16),
      createdById: users.dispatcherTwo.id,
    },
  });
  await prisma.payment.create({
    data: {
      invoiceId: partial.id,
      amount: 80000,
      method: 'BANK_TRANSFER',
      reference: 'TRF-889901',
      paidAt: onDay(-8),
      recordedById: users.dispatcherTwo.id,
    },
  });

  // Overdue - a past dueAt with no payment at all. Drives the overdue screen.
  await prisma.invoice.create({
    data: {
      number: 'INV-2026-0003',
      customerId: customers.restaurant.id,
      status: 'ISSUED',
      currency: 'NGN',
      periodStart: onDay(-75),
      periodEnd: onDay(-45),
      subtotal: 28000,
      discount: 0,
      taxRate: 7.5,
      taxAmount: 2100,
      total: 30100,
      amountPaid: 0,
      balance: 30100,
      issuedAt: onDay(-44),
      dueAt: onDay(-14),
      createdById: users.dispatcherOne.id,
    },
  });

  // A draft nobody has issued yet.
  await prisma.invoice.create({
    data: {
      number: 'INV-2026-0004',
      customerId: customers.depot.id,
      status: 'DRAFT',
      currency: 'NGN',
      subtotal: 40000,
      discount: 0,
      taxRate: 7.5,
      taxAmount: 3000,
      total: 43000,
      amountPaid: 0,
      balance: 43000,
      createdById: users.dispatcherOne.id,
    },
  });

  // An ad-hoc invoice for a single completed job - the "we only came out once"
  // case, linked to the job so it can never be billed twice.
  await prisma.invoice.create({
    data: {
      number: 'INV-2026-0005',
      customerId: customers.bakery.id,
      jobId: jobs.pastTwo.id,
      status: 'ISSUED',
      currency: 'NGN',
      subtotal: 15000,
      discount: 0,
      taxRate: 7.5,
      taxAmount: 1125,
      total: 16125,
      amountPaid: 0,
      balance: 16125,
      issuedAt: onDay(-20),
      dueAt: onDay(10),
      createdById: users.dispatcherOne.id,
    },
  });

  return { paid, partial };
}

async function main() {
  console.log('Seeding pest control demo data...');
  await wipe();

  const passwordHash = await hashPassword(PASSWORD);
  const users = await seedUsers(passwordHash);
  const pests = await seedPests();
  const activities = await seedActivities();
  await seedQualifications(users, activities);

  const { bakery, pharma, school, restaurant, depot, hotel, locations } =
    await seedCustomersAndLocations();
  const customers = { bakery, pharma, school, restaurant, depot, hotel };
  const contracts = await seedContracts(customers, activities, pests, locations);
  const jobs = await seedJobs(users, customers, locations, activities, pests, contracts);
  await seedComplaints(users, customers, locations, activities, pests, jobs);
  await seedBilling(users, customers, jobs);

  // A little audit history so the trail is not empty on a fresh database.
  await prisma.auditLog.createMany({
    data: [
      {
        actorId: users.admin.id,
        actorEmail: 'admin@pestcontrol.test',
        action: 'SEED',
        resourceType: 'System',
        metadata: { note: 'Demo dataset loaded' },
      },
      {
        actorId: users.dispatcherOne.id,
        actorEmail: 'dispatch@pestcontrol.test',
        action: 'CREATE_COMPLAINT',
        resourceType: 'Complaint',
        resourceId: 'CMP-2026-0001',
        metadata: { category: 'POOR_RESULTS', priority: 'HIGH' },
      },
    ],
  });

  const counts = {
    users: await prisma.user.count(),
    pestTypes: await prisma.pestType.count(),
    activities: await prisma.serviceActivity.count(),
    customers: await prisma.customer.count(),
    locations: await prisma.location.count(),
    contracts: await prisma.contract.count(),
    jobs: await prisma.job.count(),
    complaints: await prisma.complaint.count(),
    complaintResponses: await prisma.complaintResponse.count(),
    invoices: await prisma.invoice.count(),
    payments: await prisma.payment.count(),
  };

  console.log('\nSeeded:', counts);
  console.log(`\nEvery account uses the password: ${PASSWORD}`);
  console.log('  admin@pestcontrol.test      ADMIN');
  console.log('  dispatch@pestcontrol.test   DISPATCHER');
  console.log('  tech@pestcontrol.test       TECHNICIAN (termite + fogging certified)');
  console.log('  customer@pestcontrol.test   CUSTOMER (Sunrise Foods Bakeries)');
  console.log('\nAPI: http://localhost:3010');
}

main()
  .catch((err) => {
    console.error('\nSeed failed:', err);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
