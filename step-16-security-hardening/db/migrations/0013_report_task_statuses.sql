-- Step 14: allow task lifecycle statuses used by MCP Tasks flow.
alter table sales_reports drop constraint if exists sales_reports_status_check;
alter table sales_reports add constraint sales_reports_status_check
  check (status in ('queued','running','input_required','waiting_approval','approved','publishing','completed','refused','failed','cancelled'));
