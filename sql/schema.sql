-- Run this whole file once in the Supabase SQL editor (or: psql "$DATABASE_URL" -f sql/schema.sql)
create extension if not exists vector;

create table if not exists users (
  id          uuid primary key default gen_random_uuid(),
  google_id   text not null unique,          -- Google's stable account id ("sub")
  name        text,
  email       text,
  image       text,
  created_at  timestamptz not null default now()
);

create table if not exists conversations (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid not null references users(id) on delete cascade,
  title       text not null default 'New chat',
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, user_id)                        -- lets child rows prove the same owner
);
create index if not exists conversations_user_updated on conversations (user_id, updated_at desc);

create table if not exists messages (
  id              uuid primary key default gen_random_uuid(),
  conversation_id uuid not null,
  user_id         uuid not null,
  role            text not null check (role in ('user','assistant')),
  content         text not null default '',
  image_paths     text[] not null default '{}',   -- storage paths, not URLs
  sources         jsonb,                          -- RAG citations for assistant messages
  created_at      timestamptz not null default now(),
  -- composite FK: a message's user MUST equal its conversation's user
  foreign key (conversation_id, user_id) references conversations (id, user_id) on delete cascade
);
create index if not exists messages_convo_created on messages (conversation_id, created_at);

create table if not exists documents (
  id              uuid primary key default gen_random_uuid(),
  user_id         uuid not null,
  conversation_id uuid not null,
  filename        text not null,
  storage_path    text not null,
  size_bytes      bigint,
  page_count      int,
  status          text not null default 'uploading'
                  check (status in ('uploading','processing','ready','failed')),
  error           text,
  created_at      timestamptz not null default now(),
  unique (id, user_id),
  foreign key (conversation_id, user_id) references conversations (id, user_id) on delete cascade
);
create index if not exists documents_user on documents (user_id, created_at desc);
create index if not exists documents_convo on documents (conversation_id);

create table if not exists document_chunks (
  id              uuid primary key default gen_random_uuid(),
  document_id     uuid not null,
  user_id         uuid not null,
  chunk_index     int  not null,
  content         text not null,
  page_number     int  not null,
  metadata        jsonb not null default '{}',
  content_hash    text not null,                 -- sha256 of content: lets us reuse embeddings
  embedding_model text not null,
  embedding       vector(768) not null,          -- must match config.embeddingDims
  created_at      timestamptz not null default now(),
  unique (document_id, chunk_index),
  -- composite FK: a chunk's user MUST equal its document's user
  foreign key (document_id, user_id) references documents (id, user_id) on delete cascade
);
create index if not exists chunks_user on document_chunks (user_id);
create index if not exists chunks_user_hash on document_chunks (user_id, content_hash);
-- Approximate nearest-neighbour index for cosine distance (<=>).
create index if not exists chunks_embedding_hnsw
  on document_chunks using hnsw (embedding vector_cosine_ops);

create table if not exists usage_log (
  id            bigserial primary key,
  user_id       uuid not null references users(id) on delete cascade,
  kind          text not null check (kind in ('chat','embedding','image_chat')),
  model         text not null,
  input_tokens  int not null default 0,
  output_tokens int not null default 0,
  created_at    timestamptz not null default now()
);
create index if not exists usage_user on usage_log (user_id, created_at desc);

-- Defence in depth: switch on Row Level Security with NO policies. Supabase's public
-- REST API (anon / authenticated roles) can then read nothing. Our server connects
-- as the database owner (which bypasses RLS) and enforces ownership in every query.
alter table users           enable row level security;
alter table conversations   enable row level security;
alter table messages        enable row level security;
alter table documents       enable row level security;
alter table document_chunks enable row level security;
alter table usage_log       enable row level security;
