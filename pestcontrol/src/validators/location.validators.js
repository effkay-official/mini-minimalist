import { z } from 'zod';
import { id, optionalPhone, requiredText, text } from './common.validators.js';

const locationTypes = ['RESIDENTIAL', 'COMMERCIAL', 'INDUSTRIAL', 'INSTITUTIONAL'];
const locationStatuses = ['ACTIVE', 'INACTIVE'];

/**
 * A service site.
 *
 * Everything a technician needs to find the door on the first visit has to be
 * captured here, because nobody rings the office from the gate: the label says
 * which site of a multi-branch customer this is, accessNotes carry the gate code
 * and "ask for the facility manager", and the site contact is who answers when
 * the customer is not there.
 *
 * `isPrimary` marks the site the office treats as the account's main address -
 * the one quoted on statements and read out on the phone. Only one per customer;
 * the service enforces that in a transaction.
 *
 * These are the bare field types, with no defaults, because the create and the
 * update schema want them to differ: the PATCH schema marks each one optional
 * explicitly. `.partial()` cannot do that job here - a default survives it, so a
 * PATCH of a single field would quietly reset type, status and isPrimary back to
 * their defaults and turn a residential site into a commercial one.
 *
 * Stored as Decimal(10,7) for the coordinates. Plain numbers, no coercion: this
 * arrives in a JSON body, and coerce.number() would turn an empty field into 0,0,
 * which is a real point in the Atlantic.
 */
const locationFields = {
  label: requiredText(120, 'Location label must be at most 120 characters.'),
  type: z.enum(locationTypes),
  status: z.enum(locationStatuses),
  addressLine1: requiredText(200, 'Address line 1 must be at most 200 characters.'),
  addressLine2: text(200),
  city: requiredText(100, 'City must be at most 100 characters.'),
  state: text(100),
  postalCode: text(20),
  country: text(80),
  accessNotes: text(2000),
  siteContactName: text(120),
  siteContactPhone: optionalPhone,
  isPrimary: z.boolean(),
  latitude: z.number().min(-90, 'Latitude must be between -90 and 90.').max(90).optional(),
  longitude: z.number().min(-180, 'Longitude must be between -180 and 180.').optional(),
};

/**
 * A half-supplied pin is worse than none: the dispatcher map would either drop
 * the marker or place it at 0,0 and the technician would drive to the wrong
 * coastline. Both halves or neither.
 */
const bothCoordinates = (data) => (data.latitude === undefined) === (data.longitude === undefined);

const coordinatesMessage = 'Provide both latitude and longitude, or neither.';

export const createLocationSchema = z
  .object({
    customerId: id,
    ...locationFields,
    // COMMERCIAL is what the field service business is, nearly always: shops,
    // offices, restaurants. The other three are the exceptions someone has to
    // correct at booking time.
    type: z.enum(locationTypes).default('COMMERCIAL'),
    status: z.enum(locationStatuses).default('ACTIVE'),
    country: text(80).default('Nigeria'),
    isPrimary: z.boolean().default(false),
  })
  .refine(bothCoordinates, { message: coordinatesMessage });

/**
 * Partial edit of a site. `customerId` is absent on purpose: jobs, complaints and
 * invoices all hang off the site, so moving a location to another customer would
 * silently re-file that history under a different account.
 */
export const updateLocationSchema = z
  .object({
    label: locationFields.label.optional(),
    type: locationFields.type.optional(),
    status: locationFields.status.optional(),
    addressLine1: locationFields.addressLine1.optional(),
    addressLine2: locationFields.addressLine2,
    city: locationFields.city.optional(),
    state: locationFields.state,
    postalCode: locationFields.postalCode,
    country: locationFields.country,
    accessNotes: locationFields.accessNotes,
    siteContactName: locationFields.siteContactName,
    siteContactPhone: locationFields.siteContactPhone,
    isPrimary: locationFields.isPrimary.optional(),
    latitude: locationFields.latitude,
    longitude: locationFields.longitude,
  })
  // Key count rather than "some value is set": sending `accessNotes: ''` IS an
  // edit, and the optional text fields collapse '' to undefined while parsing,
  // so a value check would reject a deliberate clear.
  .refine((data) => Object.keys(data).length > 0, {
    message: 'Provide at least one field to update.',
  })
  .refine(bothCoordinates, { message: coordinatesMessage });

export const listLocationsSchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  customerId: id.optional(),
  type: z.enum(locationTypes).optional(),
  status: z.enum(locationStatuses).optional(),
  city: z.string().trim().max(100).optional(),
  // stringbool, not coerce.boolean(): query params arrive as strings and
  // Boolean('false') is true, so ?isPrimary=false would return the primary
  // sites instead of everything except them.
  isPrimary: z.stringbool().optional(),
  search: z
    .string()
    .trim()
    .min(2, 'Search term must be at least 2 characters.')
    .max(120)
    .optional(),
});

/** POST /:id/primary takes no fields at all - the site id is in the path. */
export const setPrimarySchema = z
  .object({})
  // Accepted as undefined because a bodyless POST never reaches body-parser's
  // assignment, so req.body arrives undefined and a bare object would 400.
  .optional();

/** The two per-site sub-lists share the same pager as every other endpoint. */
const pageAndLimit = {
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
};

export const locationJobsSchema = z.object(pageAndLimit);

export const locationComplaintsSchema = z.object(pageAndLimit);
