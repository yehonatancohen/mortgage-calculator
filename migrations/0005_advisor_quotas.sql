-- Trial quotas and operator notes on advisors (see SALES-PLAN.md: first 5 leads free per trial advisor).
-- max_leads IS NULL means unlimited (paid advisor); an integer caps total delivered real leads.
-- Apply: npx wrangler d1 migrations apply mortgage-leads --local   (or --remote)

ALTER TABLE advisors ADD COLUMN max_leads INTEGER;
ALTER TABLE advisors ADD COLUMN notes TEXT;
