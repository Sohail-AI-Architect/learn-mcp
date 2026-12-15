-- 0009_semantic_search_pgvector.sql
-- Step 08: semantic search with pgvector (pgvector inside Neon, under the same
-- RLS + tenant model as the rest of the business data).
--
-- What this migration adds:
-- - pgvector extension (vector type + <=> cosine distance operator)
-- - policy_documents / policy_passages: one passage per rule, per company
-- - products.description + products.description_embedding for semantic product search
-- - HNSW indexes for fast nearest-neighbour search (cosine distance)
-- - FORCE RLS + fail-closed tenant policies + connector grants on new tables

begin;

create extension if not exists vector;

create table if not exists policy_documents (
  org_id       text not null,
  document_id  text not null,
  title        text not null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  primary key (org_id, document_id)
);

create table if not exists policy_passages (
  org_id       text not null,
  document_id  text not null,
  line_number  integer not null,
  content      text not null,
  embedding    vector(1024) not null,
  primary key (org_id, document_id, line_number),
  foreign key (org_id, document_id)
    references policy_documents (org_id, document_id)
    on delete cascade
);

-- Product descriptions for semantic search ("something for keeping vaccines cold").
alter table products add column if not exists description text;
alter table products add column if not exists description_embedding vector(1024);

-- HNSW indexes (cosine distance). Small tables scan fine; index matters as data grows.
create index if not exists policy_passages_embedding_hnsw
  on policy_passages using hnsw (embedding vector_cosine_ops);

create index if not exists products_description_embedding_hnsw
  on products using hnsw (description_embedding vector_cosine_ops)
  where description_embedding is not null;

-- RLS: fail closed. A row is visible/writable only when its org_id matches the
-- transaction-local tenant GUC set by forTenant()/withTenant().
alter table policy_documents enable row level security;
alter table policy_documents force row level security;
drop policy if exists policy_documents_tenant_isolation on policy_documents;
create policy policy_documents_tenant_isolation on policy_documents
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

alter table policy_passages enable row level security;
alter table policy_passages force row level security;
drop policy if exists policy_passages_tenant_isolation on policy_passages;
create policy policy_passages_tenant_isolation on policy_passages
  using (org_id = current_setting('app.tenant_id', true))
  with check (org_id = current_setting('app.tenant_id', true));

-- products already has RLS from 0007; no change needed.

-- Connector role (NOBYPASSRLS) gets only the access it needs.
grant select, insert, update, delete on table policy_documents to learn_mcp_connector;
grant select, insert, update, delete on table policy_passages to learn_mcp_connector;

commit;