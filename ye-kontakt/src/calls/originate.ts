/**
 * Вихідний дзвінок через SIP-провайдера: провайдер набирає бізнес і з'єднує з
 * sip:<OPENAI_PROJECT_ID>@sip.api.openai.com;transport=tls, передаючи заголовок X-YK-Ref.
 * Реалізація з'явиться, коли номер схвалять (Zadarma / Binotel / інший).
 */
export interface OriginateEnv { SIP_PROVIDER?: string; OPENAI_PROJECT_ID?: string }

export const providerConfigured = (env: OriginateEnv) => ["zadarma", "binotel"].includes(env.SIP_PROVIDER ?? "") && false; // увімкнеться з адаптером

export class ProviderNotConfigured extends Error {}

export async function originate(env: OriginateEnv, to: string, ref: string, _f: typeof fetch = fetch): Promise<void> {
  switch (env.SIP_PROVIDER) {
    // case "zadarma": return zadarma(env, to, ref, f);
    default:
      throw new ProviderNotConfigured(`SIP provider not configured (${env.SIP_PROVIDER ?? "none"}) for ${ref}→${to}`);
  }
}
