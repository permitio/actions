import type { ReportFormat } from '#slack-notify/finding';
import { bunAudit } from '#slack-notify/reports/bun-audit';
import { bundlerAudit } from '#slack-notify/reports/bundler-audit';
import { cargoAudit } from '#slack-notify/reports/cargo-audit';
import { cargoDeny } from '#slack-notify/reports/cargo-deny';
import { codeScanningAlerts } from '#slack-notify/reports/code-scanning-alerts';
import { composerAudit } from '#slack-notify/reports/composer-audit';
import { dependabotAlerts } from '#slack-notify/reports/dependabot-alerts';
import { dockerScout } from '#slack-notify/reports/docker-scout';
import { findings } from '#slack-notify/reports/findings';
import { govulncheck } from '#slack-notify/reports/govulncheck';
import { nugetAudit } from '#slack-notify/reports/nuget-audit';
import { osvScanner } from '#slack-notify/reports/osv-scanner';
import { pipAudit } from '#slack-notify/reports/pip-audit';
import { pnpmAudit } from '#slack-notify/reports/pnpm-audit';
import { trivy } from '#slack-notify/reports/trivy';
import { zizmor } from '#slack-notify/reports/zizmor';

/** The values of the `format` option of a part of the type `report`. */
export const FORMATS: Readonly<Record<string, ReportFormat>> = {
  'bun-audit': bunAudit,
  'bundler-audit': bundlerAudit,
  'cargo-audit': cargoAudit,
  'cargo-deny': cargoDeny,
  'code-scanning-alerts': codeScanningAlerts,
  'composer-audit': composerAudit,
  'dependabot-alerts': dependabotAlerts,
  'docker-scout': dockerScout,
  findings,
  govulncheck,
  'nuget-audit': nugetAudit,
  'osv-scanner': osvScanner,
  'pip-audit': pipAudit,
  'pnpm-audit': pnpmAudit,
  trivy,
  zizmor,
};
