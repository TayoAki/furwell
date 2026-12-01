/**
 * Custom domains for business sites. Each domain is attached to the web service (which serves /s/<slug>) through
 * Railway's public API, so Railway handles TLS certificates. Railway returns the DNS records the owner must add.
 *
 * Env (API service):
 *   RAILWAY_API_TOKEN       account or team token (railway.com/account/tokens)
 *   SITE_DOMAINS_SERVICE_ID the web service id (the one that serves /s/<slug>)
 *   SITE_DOMAINS_PORT       the web service's port (default 8080)
 *   RAILWAY_PROJECT_ID, RAILWAY_ENVIRONMENT_ID are provided by Railway automatically.
 */
export type DnsRecord = { type: string; host: string; value: string; ok: boolean };
export interface DomainStatus { verified: boolean; certificateReady: boolean; records: DnsRecord[] }
export interface DomainProvider {
  add(domain: string): Promise<{ id: string } & DomainStatus>;
  status(id: string): Promise<DomainStatus>;
  remove(id: string): Promise<void>;
}

const GQL = "https://backboard.railway.com/graphql/v2";
const STATUS = `status { verified verificationDnsHost verificationToken certificateStatus dnsRecords { recordType hostlabel fqdn zone requiredValue currentValue status } }`;

type RawStatus = {
  verified?: boolean;
  verificationDnsHost?: string | null;
  verificationToken?: string | null;
  certificateStatus?: string | null;
  dnsRecords?: { recordType?: string; hostlabel?: string; fqdn?: string; zone?: string; requiredValue?: string; currentValue?: string; status?: string }[];
};

function toStatus(s: RawStatus | undefined): DomainStatus {
  const recs: DnsRecord[] = (s?.dnsRecords ?? []).map((r) => ({
    type: (r.recordType ?? "CNAME").replace(/^DNS_RECORD_TYPE_/, ""),
    host: r.hostlabel || "@",
    value: r.requiredValue ?? "",
    ok: /PROPAGATED/.test(r.status ?? "") || (!!r.requiredValue && r.requiredValue === r.currentValue),
  }));
  if (s?.verificationToken) recs.push({ type: "TXT", host: s.verificationDnsHost || "_railway-verify", value: s.verificationToken, ok: !!s.verified });
  const certificateReady = /VALID|ISSUED/.test(s?.certificateStatus ?? "");
  return { verified: recs.length > 0 && recs.every((r) => r.ok) && (s?.verified ?? true), certificateReady, records: recs };
}

export function railwayDomains(opts: { token: string; projectId: string; environmentId: string; serviceId: string; port: number }): DomainProvider {
  const gql = async <T,>(query: string, variables: Record<string, unknown>): Promise<T> => {
    const res = await fetch(GQL, { method: "POST", headers: { "content-type": "application/json", authorization: `Bearer ${opts.token}` }, body: JSON.stringify({ query, variables }) });
    const j = (await res.json().catch(() => ({}))) as { data?: T; errors?: { message: string }[] };
    if (!res.ok || j.errors?.length) throw new Error(`Railway: ${j.errors?.map((e) => e.message).join("; ") ?? res.status}`);
    return j.data as T;
  };
  return {
    async add(domain) {
      const d = await gql<{ customDomainCreate: { id: string; status: RawStatus } }>(
        `mutation($input: CustomDomainCreateInput!) { customDomainCreate(input: $input) { id ${STATUS} } }`,
        { input: { domain, projectId: opts.projectId, environmentId: opts.environmentId, serviceId: opts.serviceId, targetPort: opts.port } },
      );
      return { id: d.customDomainCreate.id, ...toStatus(d.customDomainCreate.status) };
    },
    async status(id) {
      const d = await gql<{ customDomain: { status: RawStatus } }>(`query($id: String!, $projectId: String!) { customDomain(id: $id, projectId: $projectId) { ${STATUS} } }`, { id, projectId: opts.projectId });
      return toStatus(d.customDomain.status);
    },
    async remove(id) { await gql(`mutation($id: String!) { customDomainDelete(id: $id) }`, { id }); },
  };
}

export function envDomains(): DomainProvider | undefined {
  const token = process.env.RAILWAY_API_TOKEN, serviceId = process.env.SITE_DOMAINS_SERVICE_ID;
  const projectId = process.env.RAILWAY_PROJECT_ID, environmentId = process.env.RAILWAY_ENVIRONMENT_ID;
  if (!token || !serviceId || !projectId || !environmentId) return undefined;
  return railwayDomains({ token, projectId, environmentId, serviceId, port: Number(process.env.SITE_DOMAINS_PORT ?? 8080) });
}

/** In-memory provider for tests: `verify(domain)` flips a domain to propagated. */
export function fakeDomains(): DomainProvider & { verify(domain: string): void } {
  const byId = new Map<string, { domain: string; ok: boolean }>();
  const recs = (domain: string, ok: boolean): DnsRecord[] => {
    const sub = domain.split(".").length > 2;
    return [
      { type: "CNAME", host: sub ? domain.split(".")[0]! : "@", value: "abc123.up.railway.app", ok },
      { type: "TXT", host: `_railway-verify${sub ? `.${domain.split(".")[0]}` : ""}`, value: "railway-verify=token123", ok },
    ];
  };
  return {
    async add(domain) {
      const id = `cd_${byId.size + 1}`;
      byId.set(id, { domain, ok: false });
      return { id, verified: false, certificateReady: false, records: recs(domain, false) };
    },
    async status(id) { const d = byId.get(id)!; return { verified: d.ok, certificateReady: d.ok, records: recs(d.domain, d.ok) }; },
    async remove(id) { byId.delete(id); },
    verify(domain) { for (const v of byId.values()) if (v.domain === domain) v.ok = true; },
  };
}
