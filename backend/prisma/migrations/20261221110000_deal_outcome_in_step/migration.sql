-- A deal's stage, status and close date always agree, whoever writes it: the
-- app, ExecAI, the public API or a workflow. Moving to Closed Won or Closed Lost
-- sets the outcome and the date; moving back out clears them.
CREATE OR REPLACE FUNCTION crm_deal_outcome() RETURNS trigger AS $$
BEGIN
  -- Someone set only the outcome: take the stage from it.
  IF TG_OP = 'INSERT' AND NEW."stage" NOT IN ('closed_won', 'closed_lost') THEN
    IF NEW."status" = 'won' THEN NEW."stage" := 'closed_won';
    ELSIF NEW."status" = 'lost' THEN NEW."stage" := 'closed_lost';
    END IF;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW."stage" = OLD."stage" AND NEW."status" IS DISTINCT FROM OLD."status" THEN
    IF NEW."status" = 'won' THEN NEW."stage" := 'closed_won';
    ELSIF NEW."status" = 'lost' THEN NEW."stage" := 'closed_lost';
    ELSIF OLD."stage" IN ('closed_won', 'closed_lost') THEN NEW."stage" := 'negotiation';
    END IF;
  END IF;

  IF NEW."stage" = 'closed_won' THEN NEW."status" := 'won'; NEW."probability" := 100;
  ELSIF NEW."stage" = 'closed_lost' THEN NEW."status" := 'lost'; NEW."probability" := 0;
  ELSE
    NEW."status" := 'active'; NEW."closedAt" := NULL; NEW."closeReason" := NULL; NEW."renewalDate" := NULL;
    RETURN NEW;
  END IF;

  IF TG_OP = 'INSERT' OR NEW."stage" IS DISTINCT FROM OLD."stage" THEN
    NEW."closedAt" := now() AT TIME ZONE 'UTC';
  END IF;
  IF NEW."stage" = 'closed_lost' THEN NEW."renewalDate" := NULL; END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER crm_deal_outcome BEFORE INSERT OR UPDATE ON "CrmOpportunity"
FOR EACH ROW EXECUTE FUNCTION crm_deal_outcome();
