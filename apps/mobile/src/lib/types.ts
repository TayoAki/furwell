export type DogSize = "small" | "medium" | "large" | "giant";

export interface User {
  id: string;
  email: string;
  name: string;
  phone?: string;
}

export interface Session {
  token: string;
  user: User;
}

export interface Dog {
  id: string;
  name: string;
  breed: string;
  weightLb: number;
  size: DogSize;
  photoUri?: string;
  ageYears?: number;
  ageMonths?: number;
  sex?: "male" | "female";
  coat?: string;
  matting?: string;
  okWithDogs?: string;
  okWithDryer?: string;
  handlingNotes?: string;
  rabiesExpiry?: string;
  vetInfo?: string;
}

export interface Category {
  id: string;
  name: string;
}

export interface Service {
  id: string;
  categoryIds: string[];
  name: string;
  description: string;
  durationMin: Record<DogSize, number>;
  price: Record<DogSize, number>;
}

export interface Groomer {
  id: string;
  name: string;
}

export interface Salon {
  name: string;
  kind: string;
  rating: number;
  reviews: number;
  address: string;
  fullAddress: string;
  lat: number;
  lng: number;
  phone: string;
  opensAt: number; // minutes from midnight
  closesAt: number;
  closedWeekdays: number[]; // 0 = Sunday
  about: string;
  arrival: string;
  policy: string;
  lateCancelHours: number;
  lateCancelFeePct: number;
}

export interface Catalog {
  salon: Salon;
  categories: Category[];
  services: Service[];
  groomers: Groomer[];
}

export type AppointmentStatus = "confirmed" | "action_required" | "completed" | "cancelled";

export interface Appointment {
  id: string;
  ref: string;
  dogIds: string[];
  serviceIds: string[];
  groomerId: string;
  start: string; // ISO
  durationMin: number;
  total: number;
  payment: "now" | "in_salon";
  cardLast4?: string;
  paidAt?: string;
  paymentIntentId?: string;
  status: AppointmentStatus;
  notes?: string;
  cancellationFee?: number;
  reminderIds?: string[];
  intake?: IntakeForm;
  /** Furwell: PaymentIntent client secret to pay this booking now. */
  paymentClientSecret?: string;
}

export interface IntakeForm {
  emergencyName: string;
  emergencyPhone: string;
  vaccinesUpToDate: boolean;
  healthNotes: string;
  photoConsent: boolean;
  signedName: string;
  signedAt: string;
}

export interface PaymentMethod {
  id: string;
  brand: string;
  last4: string;
  expMonth: number;
  expYear: number;
}

export interface WaitlistRequest {
  date: string; // yyyy-mm-dd
  timeOfDay: "any" | "morning" | "afternoon";
  flexibleDays: number;
  serviceIds: string[];
  dogIds: string[];
}

export interface NewAppointment {
  dogIds: string[];
  serviceIds: string[];
  groomerId: string | null;
  start: string;
  durationMin: number;
  total: number;
  payment: "now" | "in_salon";
  notes?: string;
  firstVisit: boolean;
  /** Stripe mode: the confirmed PaymentIntent. Demo mode: a demo card. */
  paymentIntentId?: string;
  demoCard?: { number: string; expMonth: number; expYear: number };
  /** Demo mode: pay with a saved card. */
  paymentMethodId?: string;
}
