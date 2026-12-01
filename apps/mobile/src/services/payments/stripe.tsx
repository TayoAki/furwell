import { ApiError } from "../api";
import type { PaymentsHook } from "./types";

/**
 * Web / fallback build. Stripe's React Native SDK is iOS and Android only, so on web the app
 * always uses the demo card form. (For a web checkout, use Stripe.js / Payment Element.)
 */
export function PaymentsProvider({ children }: { children: React.ReactElement | React.ReactElement[] }) {
  return <>{children}</>;
}

const disabled: PaymentsHook = {
  stripeEnabled: false,
  pay: async () => {
    throw new ApiError("Card payments through Stripe run on iOS and Android.", 501);
  },
  addCard: async () => {
    throw new ApiError("Card payments through Stripe run on iOS and Android.", 501);
  },
  payIntent: async () => {
    throw new ApiError("Card payments through Stripe run on iOS and Android.", 501);
  },
};

export const usePayments = (): PaymentsHook => disabled;
