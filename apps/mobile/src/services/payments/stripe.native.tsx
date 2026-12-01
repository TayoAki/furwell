import { StripeProvider, useStripe } from "@stripe/stripe-react-native";
import Constants from "expo-constants";
import * as Linking from "expo-linking";
import { useCallback, useEffect } from "react";
import { Linking as RNLinking } from "react-native";
import { api, ApiError } from "../api";
import { config } from "../config";
import type { PaymentsHook } from "./types";

const urlScheme = Constants.appOwnership === "expo" ? Linking.createURL("/--/") : Linking.createURL("");

export function PaymentsProvider({ children }: { children: React.ReactElement | React.ReactElement[] }) {
  if (!config.stripeEnabled) return <>{children}</>;
  return (
    <StripeProvider
      publishableKey={config.stripePublishableKey}
      merchantIdentifier={config.merchantIdentifier || undefined}
      urlScheme={urlScheme}
    >
      <>
        <StripeRedirects />
        {children}
      </>
    </StripeProvider>
  );
}

/** Hands 3-D Secure / bank-redirect return URLs back to Stripe. */
function StripeRedirects() {
  const { handleURLCallback } = useStripe();
  useEffect(() => {
    const handle = (url: string | null | undefined) => { if (url) handleURLCallback(url).catch(() => {}); };
    RNLinking.getInitialURL().then(handle).catch(() => {});
    const sub = RNLinking.addEventListener("url", (e) => handle(e.url));
    return () => sub.remove();
  }, [handleURLCallback]);
  return null;
}

function StripePayments(): PaymentsHook {
  const { initPaymentSheet, presentPaymentSheet } = useStripe();

  const pay = useCallback<PaymentsHook["pay"]>(
    async (token, booking, description) => {
      const sheet = await api.payments.createPaymentSheet(token, { ...booking, description });
      const init = await initPaymentSheet({
        merchantDisplayName: config.merchantDisplayName,
        customerId: sheet.customer,
        customerSessionClientSecret: sheet.customerSessionClientSecret,
        paymentIntentClientSecret: sheet.paymentIntent,
        returnURL: urlScheme,
        applePay: config.merchantIdentifier ? { merchantCountryCode: "US" } : undefined,
        googlePay: { merchantCountryCode: "US", testEnv: __DEV__ },
      });
      if (init.error) throw new ApiError(init.error.message, 0, init.error.code);
      const res = await presentPaymentSheet();
      if (res.error) {
        if (res.error.code === "Canceled") return { cancelled: true as const };
        throw new ApiError(res.error.message, 402, res.error.code);
      }
      return { paymentIntentId: sheet.paymentIntentId };
    },
    [initPaymentSheet, presentPaymentSheet],
  );

  const addCard = useCallback<PaymentsHook["addCard"]>(
    async (token) => {
      const sheet = await api.payments.createSetupSheet(token);
      const init = await initPaymentSheet({
        merchantDisplayName: config.merchantDisplayName,
        ...(sheet.customer ? { customerId: sheet.customer, customerSessionClientSecret: sheet.customerSessionClientSecret } : {}),
        setupIntentClientSecret: sheet.setupIntent,
        returnURL: urlScheme,
      });
      if (init.error) throw new ApiError(init.error.message, 0, init.error.code);
      const res = await presentPaymentSheet();
      if (res.error) {
        if (res.error.code === "Canceled") return { cancelled: true as const };
        throw new ApiError(res.error.message, 402, res.error.code);
      }
      return { ok: true as const };
    },
    [initPaymentSheet, presentPaymentSheet],
  );

  const payIntent = useCallback<PaymentsHook["payIntent"]>(
    async (clientSecret) => {
      const init = await initPaymentSheet({ merchantDisplayName: config.merchantDisplayName, paymentIntentClientSecret: clientSecret, returnURL: urlScheme, applePay: config.merchantIdentifier ? { merchantCountryCode: "US" } : undefined, googlePay: { merchantCountryCode: "US", testEnv: __DEV__ } });
      if (init.error) throw new ApiError(init.error.message, 0, init.error.code);
      const res = await presentPaymentSheet();
      if (res.error) {
        if (res.error.code === "Canceled") return { cancelled: true as const };
        throw new ApiError(res.error.message, 402, res.error.code);
      }
      return { ok: true as const };
    },
    [initPaymentSheet, presentPaymentSheet],
  );
  return { stripeEnabled: true, pay, addCard, payIntent };
}

const disabled: PaymentsHook = {
  stripeEnabled: false,
  pay: async () => {
    throw new ApiError("Stripe isn't set up.", 501);
  },
  addCard: async () => {
    throw new ApiError("Stripe isn't set up.", 501);
  },
  payIntent: async () => {
    throw new ApiError("Stripe isn't set up.", 501);
  },
};

/** Stripe mode → PaymentSheet. Otherwise screens fall back to the demo card form. */
/** Decided once at launch (after loadRemoteConfig) and never changes while the app runs, so the hook order is stable. */
export const usePayments: () => PaymentsHook = () => (config.stripeEnabled ? StripePayments() : disabled);
