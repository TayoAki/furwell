import type { Slot } from "@/lib/availability";
import type {
  Appointment,
  Catalog,
  Dog,
  IntakeForm,
  NewAppointment,
  PaymentMethod,
  Session,
  User,
  WaitlistRequest,
} from "@/lib/types";

/** Everything the app needs from a backend. `mock.ts` and `http.ts` both implement it. */
export interface Api {
  auth: {
    /** Sends a 6-digit sign-in code by email. */
    start(email: string): Promise<void>;
    verify(email: string, code: string): Promise<Session>;
    me(token: string): Promise<User>;
    updateProfile(token: string, patch: Partial<Pick<User, "name" | "phone">>): Promise<User>;
    signOut(token: string): Promise<void>;
  };
  catalog: {
    get(): Promise<Catalog>;
  };
  dogs: {
    list(token: string): Promise<Dog[]>;
    create(token: string, dog: Omit<Dog, "id">): Promise<Dog>;
    update(token: string, id: string, patch: Partial<Dog>): Promise<Dog>;
    remove(token: string, id: string): Promise<void>;
  };
  availability: {
    slots(q: { date: string; durationMin: number; groomerId: string | null; excludeAppointmentId?: string; serviceIds?: string[]; sizes?: string[] }): Promise<Slot[]>;
  };
  appointments: {
    list(token: string): Promise<Appointment[]>;
    create(token: string, a: NewAppointment): Promise<Appointment>;
    reschedule(token: string, id: string, start: string, groomerId: string): Promise<Appointment>;
    cancel(token: string, id: string): Promise<Appointment>;
    submitIntake(token: string, id: string, form: IntakeForm): Promise<Appointment>;
    update(token: string, id: string, patch: Pick<Appointment, "reminderIds">): Promise<Appointment>;
    /** Furwell: after paying a booking's PaymentIntent in PaymentSheet. */
    confirmPayment?(token: string, id: string): Promise<Appointment>;
  };
  waitlist: {
    join(token: string, req: WaitlistRequest): Promise<{ id: string }>;
  };
  payments: {
    /**
     * Stripe mode: server prices the booking from its own catalog (never trust a client total),
     * then creates a PaymentIntent + ephemeral key for PaymentSheet.
     */
    createPaymentSheet(token: string, input: { dogIds: string[]; serviceIds: string[]; description: string }): Promise<{
      paymentIntent: string;
      paymentIntentId: string;
      customerSessionClientSecret: string;
      customer: string;
    }>;
    /** Stripe mode: SetupIntent for adding a card without paying. */
    createSetupSheet(token: string): Promise<{ setupIntent: string; customerSessionClientSecret: string; customer: string }>;
    listMethods(token: string): Promise<PaymentMethod[]>;
    /** Demo mode only: save a test card. */
    addDemoMethod(token: string, card: { number: string; expMonth: number; expYear: number }): Promise<PaymentMethod>;
    removeMethod(token: string, id: string): Promise<void>;
  };
}

export class ApiError extends Error {
  constructor(
    message: string,
    public status = 0,
    public code?: string,
  ) {
    super(message);
  }
}
