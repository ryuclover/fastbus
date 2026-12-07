import type { ScraperResult } from "../../scrapers/shared/types";
import type { OfferEvidence } from "../../scrapers/shared/types";
import type { MonitorConfig } from "./schema";

export type AlertPayload = {
  evidence?: OfferEvidence;
  departureAt?: number;
  priceMinor?: number;
  providerTripId?: string;
  origin: string;
  destination: string;
  date: string;
  departure: string;
  company: string;
  provider: string;
  price: number;
  benefit: string;
  url: string;
  observedAt: number;
};
export type Query = (
  config: MonitorConfig,
  provider: MonitorConfig["providers"][number],
  date: string,
) => Promise<{
  result: ScraperResult;
  blockedUntil?: number;
  limited?: boolean;
}>;
