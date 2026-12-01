import { inArray } from "drizzle-orm";
import type { Deps } from "../context.ts";
import { appointmentItems, clients, lodgingUnits, pets, staff } from "../db/schema.ts";
import type { Appointment } from "./booking.ts";

/** Appointment rows → API shape with items, pets, client, staff and unit names (4 queries, no N+1). */
export async function serializeAppointments(deps: Deps, rows: Appointment[]) {
  if (!rows.length) return [];
  const ids = rows.map((r) => r.id);
  const items = await deps.db.select().from(appointmentItems).where(inArray(appointmentItems.appointmentId, ids));
  const petIds = [...new Set(items.map((i) => i.petId).filter((x): x is string => !!x))];
  const [petRows, clientRows, staffRows, unitRows] = await Promise.all([
    petIds.length ? deps.db.select({ id: pets.id, name: pets.name, breed: pets.breed, size: pets.size, photoUrl: pets.photoUrl, behaviorFlags: pets.behaviorFlags }).from(pets).where(inArray(pets.id, petIds)) : [],
    deps.db.select({ id: clients.id, firstName: clients.firstName, lastName: clients.lastName, phone: clients.phone, email: clients.email, address: clients.address, zip: clients.zip, lat: clients.lat, lng: clients.lng, gateCode: clients.gateCode, accessNotes: clients.accessNotes }).from(clients).where(inArray(clients.id, [...new Set(rows.map((r) => r.clientId))])),
    (() => { const s = rows.map((r) => r.staffId).filter((x): x is string => !!x); return s.length ? deps.db.select({ id: staff.id, name: staff.name, color: staff.color }).from(staff).where(inArray(staff.id, [...new Set(s)])) : []; })(),
    (() => { const u = rows.map((r) => r.unitId).filter((x): x is string => !!x); return u.length ? deps.db.select({ id: lodgingUnits.id, name: lodgingUnits.name }).from(lodgingUnits).where(inArray(lodgingUnits.id, [...new Set(u)])) : []; })(),
  ]);
  return rows.map((r) => {
    const its = items.filter((i) => i.appointmentId === r.id);
    const ps = [...new Set(its.map((i) => i.petId))].map((id) => petRows.find((p) => p.id === id)).filter(Boolean);
    return {
      ...r,
      items: its,
      pets: ps,
      client: clientRows.find((c) => c.id === r.clientId) ?? null,
      staff: staffRows.find((s) => s.id === r.staffId) ?? null,
      unit: unitRows.find((u) => u.id === r.unitId) ?? null,
      balanceDue: Math.max(0, r.subtotal - r.amountPaid - (r.status === "cancelled" ? r.subtotal - r.cancellationFee : 0)),
    };
  });
}
