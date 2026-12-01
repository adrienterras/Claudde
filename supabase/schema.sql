-- Atelier Gribouille — schéma Supabase pour les comptes et les compositions sauvegardées.
-- À exécuter une fois dans l'éditeur SQL du projet (Dashboard → SQL Editor → New query → Run).

-- Compositions : une ligne par composition sauvegardée, visible et modifiable par son auteur seulement.
create table if not exists public.compositions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  thumb text,                 -- vignette (data URL JPEG, quelques Ko)
  meta jsonb not null,        -- réglages, mise en place, liste des dessins (chemins des fichiers) ;
                              -- meta.draft : l'œuvre en cours ; meta.cart : un article du panier (produit,
                              -- finition, taille, quantité), même panier sur tous les appareils du compte
  created_at timestamptz not null default now()
);
create index if not exists compositions_user_idx on public.compositions (user_id, created_at desc);
alter table public.compositions enable row level security;
drop policy if exists "compositions: own rows" on public.compositions;
create policy "compositions: own rows" on public.compositions
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Exports : chaque fichier téléchargé (JPEG, PNG, PDF, guide) est aussi gardé dans le compte.
create table if not exists public.exports (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  name text not null,
  kind text not null,          -- jpg | png | pdf | guide
  dpi integer,
  width integer,
  height integer,
  size bigint,
  thumb text,
  path text not null,          -- chemin du fichier dans le bucket
  comp_name text,
  created_at timestamptz not null default now()
);
create index if not exists exports_user_idx on public.exports (user_id, created_at desc);
alter table public.exports enable row level security;
drop policy if exists "exports: own rows" on public.exports;
create policy "exports: own rows" on public.exports
  for all to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- Fichiers (images des dessins, masques de retouche, exports) : bucket privé, un dossier par utilisateur.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('drawings', 'drawings', false, 52428800, array['image/jpeg', 'image/png', 'image/webp', 'application/pdf'])
  on conflict (id) do update set file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- (les règles du dossier de chacun — lire, ajouter, remplacer, effacer — sont en fin de fichier, avec
-- « Œuvre commandée figée » : un fichier d'une œuvre commandée ne se remplace ni ne s'efface)

-- Ancien partage des retouches de découpe (retiré le 22 octobre 2026) : plus aucun envoi anonyme.
-- Le bucket « retouches » se vide puis se supprime depuis le tableau de bord (Storage → retouches) :
-- Supabase interdit d'effacer ses fichiers en SQL.
drop policy if exists "retouches: write only" on storage.objects;
drop table if exists public.retouches;

-- Suppression du compte par l'utilisateur lui-même (bouton « Supprimer mon compte ») :
-- efface ses compositions (cascade) et son compte ; ses fichiers sont effacés avant par l'application.
create or replace function public.delete_account()
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is null then
    raise exception 'non connecté';
  end if;
  -- (les fichiers du stockage sont effacés par l'application juste avant, avec l'API Storage :
  -- Supabase interdit de les effacer en SQL ; les lignes des tables partent en cascade)
  delete from auth.users where id = auth.uid();
end;
$$;
revoke all on function public.delete_account() from public;
-- Supabase donne aussi le droit d'exécution au rôle anon par défaut : on le retire (la fonction refusait déjà ces appels)
revoke execute on function public.delete_account() from anon;
grant execute on function public.delete_account() to authenticated;

-- Administration (8 novembre 2026 ; rôle serveur depuis le 12 novembre ; double authentification,
-- périmètre réduit et journal depuis le 16 novembre). Le compte administrateur lit les œuvres des
-- autres comptes, en lecture seule (il les rouvre en copie dans son propre compte ; il ne modifie ni
-- n'efface rien chez les autres) :
--   - il est désigné par un rôle dans app_metadata, que seul le serveur peut écrire ;
--   - il doit s'être connecté avec la double authentification (code à 6 chiffres d'une application
--     d'authentification) : niveau « aal2 » du jeton ; un mot de passe volé ne suffit pas ;
--   - il ne lit pas directement les tables : la liste passe par admin_works, l'ouverture d'une œuvre
--     par admin_open, qui l'inscrit au journal admin_log ; les fichiers d'un compte ne lui sont ouverts
--     que dans l'heure qui suit l'ouverture d'une de ses œuvres, et jamais ses exports ;
--   - ni le panier ni les exports des autres comptes ne lui sont ouverts.
create or replace function public.is_admin()
returns boolean
language sql
stable
as $$
  select coalesce((select auth.jwt() -> 'app_metadata' ->> 'atelier_role'), '') = 'admin'
     and coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2';
$$;
revoke all on function public.is_admin() from public;
grant execute on function public.is_admin() to authenticated;
-- l'équipe (27 novembre 2026) : l'administrateur, ou un compte au rôle « tableau », avec la double
-- authentification. Elle lit et gère les commandes et ouvre les œuvres commandées (pour les imprimer),
-- sans voir les autres œuvres des clients ; « Toutes les œuvres » et les quotas restent à l'administrateur.
create or replace function public.is_staff()
returns boolean
language sql
stable
as $$
  select coalesce((select auth.jwt() -> 'app_metadata' ->> 'atelier_role'), '') in ('admin', 'tableau')
     and coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2';
$$;
revoke all on function public.is_staff() from public;
grant execute on function public.is_staff() to authenticated;
-- Le rôle se donne une fois, à la main, dans l'éditeur SQL (il prend effet à la prochaine connexion) :
--   update auth.users set raw_app_meta_data = coalesce(raw_app_meta_data, '{}'::jsonb) || '{"atelier_role": "admin"}'::jsonb
--     where id = '<identifiant du compte, Authentication → Users>';
-- Pour le retirer : « - 'atelier_role' » au lieu de « || … ». (Plus d'adresse e-mail dans ce fichier.)
-- Le rôle « tableau » (l'équipe, 27 novembre 2026) ouvre le tableau de bord du site et la gestion des
-- commandes (voir is_staff ci-dessous) ; ni « Toutes les œuvres », ni les autres œuvres des clients, ni
-- les quotas. Il se donne de même, avec '{"atelier_role": "tableau"}'.

-- Les anciennes règles de lecture directe sont retirées
drop policy if exists "compositions: admin reads all" on public.compositions;
drop policy if exists "drawings: admin reads all" on storage.objects;
drop function if exists public.admin_owners(uuid[]);

-- Journal des consultations : qui a ouvert quelle œuvre de quel compte, et quand. Écrit seulement par
-- les fonctions ci-dessous ; ni lu ni modifié depuis le navigateur (aucune règle d'accès) ; gardé
-- même après la suppression du compte consulté. À lire dans Table Editor → admin_log.
create table if not exists public.admin_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  admin_id uuid not null,
  owner_id uuid,
  composition_id uuid,
  action text not null
);
create index if not exists admin_log_admin_idx on public.admin_log (admin_id, owner_id, at desc);
alter table public.admin_log enable row level security;
revoke all on public.admin_log from anon, authenticated;

-- La liste des œuvres des autres comptes (sans le panier ni l'ancien brouillon unique), par pages,
-- avec l'e-mail du propriétaire
create or replace function public.admin_works(p_from integer default 0, p_count integer default 60)
returns table (id uuid, user_id uuid, email text, name text, created_at timestamptz, thumb text, meta jsonb)
language plpgsql
security definer
set search_path = public
stable
as $$
begin
  if not public.is_admin() then
    raise exception 'réservé à l''administrateur, connecté avec la double authentification';
  end if;
  return query
    select c.id, c.user_id, u.email::text, c.name, c.created_at, c.thumb,
      jsonb_build_object('date', c.meta -> 'date', 'n', c.meta -> 'n', 'ordered', c.meta -> 'ordered', 'frozen', c.meta -> 'frozen',
        'comp', jsonb_build_object('style', c.meta -> 'comp' -> 'style', 'W', c.meta -> 'comp' -> 'W', 'H', c.meta -> 'comp' -> 'H'),
        'settings', jsonb_build_object('mode', c.meta -> 'settings' -> 'mode', 'format', c.meta -> 'settings' -> 'format'))
    from public.compositions c
    left join auth.users u on u.id = c.user_id
    where c.user_id <> auth.uid() and c.meta ->> 'cart' is null and c.meta ->> 'draft' is null
    order by c.created_at desc
    offset greatest(p_from, 0) limit least(greatest(p_count, 1), 200);
end;
$$;
revoke all on function public.admin_works(integer, integer) from public;
revoke execute on function public.admin_works(integer, integer) from anon;
grant execute on function public.admin_works(integer, integer) to authenticated;

-- Ouvrir une œuvre d'un autre compte : la fiche complète, inscrite au journal ; ses fichiers sont
-- alors lisibles pendant une heure (règle « drawings: admin reads opened works » ci-dessous)
create or replace function public.admin_open(p_id uuid)
returns table (id uuid, user_id uuid, name text, created_at timestamptz, thumb text, meta jsonb)
language plpgsql
security definer
set search_path = public
as $$
declare
  owner uuid;
begin
  if not public.is_staff() then
    raise exception 'réservé à l''administrateur, connecté avec la double authentification';
  end if;
  -- (l'équipe : seulement une œuvre d'une commande, pour l'imprimer)
  if not public.is_admin() and not exists (
    select 1 from public.orders o, jsonb_array_elements(o.items) it
    where it ->> 'compId' = p_id::text and o.status not in ('attente_paiement', 'abandonnee')) then
    raise exception 'œuvre introuvable';
  end if;
  select c.user_id into owner from public.compositions c where c.id = p_id and c.meta ->> 'cart' is null;
  if owner is null then
    raise exception 'œuvre introuvable';
  end if;
  insert into public.admin_log (admin_id, owner_id, composition_id, action) values (auth.uid(), owner, p_id, 'open');
  return query select c.id, c.user_id, c.name, c.created_at, c.thumb, c.meta from public.compositions c where c.id = p_id;
end;
$$;
revoke all on function public.admin_open(uuid) from public;
revoke execute on function public.admin_open(uuid) from anon;
grant execute on function public.admin_open(uuid) to authenticated;

-- (pour la règle du stockage : une œuvre de ce compte ouverte par cet administrateur dans l'heure)
create or replace function public.admin_opened(owner text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.is_admin() and exists (
    select 1 from public.admin_log l
    where l.admin_id = auth.uid() and l.action = 'open' and l.owner_id::text = owner and l.at > now() - interval '1 hour');
$$;
revoke all on function public.admin_opened(text) from public;
revoke execute on function public.admin_opened(text) from anon;
grant execute on function public.admin_opened(text) to authenticated;

-- (l'équipe : les fichiers de l'œuvre commandée ouverte dans l'heure, et ceux de l'œuvre d'où elle vient,
-- jamais tout le dossier du client)
create or replace function public.staff_opened(owner text, work text)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.is_staff() and exists (
    select 1 from public.admin_log l
    left join public.compositions c on c.id = l.composition_id
    where l.admin_id = auth.uid() and l.action = 'open' and l.owner_id::text = owner and l.at > now() - interval '1 hour'
      and (l.composition_id::text = work or coalesce(c.meta ->> 'fromWork', '') = work));
$$;
revoke all on function public.staff_opened(text, text) from public;
revoke execute on function public.staff_opened(text, text) from anon;
grant execute on function public.staff_opened(text, text) to authenticated;

drop policy if exists "drawings: admin reads opened works" on storage.objects;
create policy "drawings: admin reads opened works" on storage.objects
  for select to authenticated
  using (bucket_id = 'drawings'
    and coalesce((storage.foldername(name))[2], '') <> 'exports'
    and (public.admin_opened((storage.foldername(name))[1])
      or public.staff_opened((storage.foldername(name))[1], coalesce((storage.foldername(name))[2], ''))));

-- Limites côté serveur (16 novembre 2026) : la limite de 15 œuvres et la purge à 60 jours sont tenues
-- par l'atelier ; le serveur pose en plus des plafonds larges, qu'un script ne peut pas contourner.
-- Le compte administrateur (rôle) n'est pas plafonné en nombre : il rouvre en copie les œuvres des autres.
-- (depuis le 28 novembre 2026 : seulement avec la double authentification, comme is_admin ; un mot de
-- passe volé seul ne lève plus les plafonds)
create or replace function public.has_admin_role()
returns boolean
language sql
stable
as $$
  select coalesce((select auth.jwt() -> 'app_metadata' ->> 'atelier_role'), '') = 'admin'
     and coalesce((select auth.jwt() ->> 'aal'), '') = 'aal2';
$$;

-- Taille des champs (NOT VALID : les lignes déjà en place ne sont pas revérifiées)
alter table public.compositions drop constraint if exists compositions_sizes;
alter table public.compositions add constraint compositions_sizes check (
  char_length(name) <= 300 and coalesce(octet_length(thumb), 0) <= 1000000 and octet_length(meta::text) <= 8000000) not valid;
alter table public.exports drop constraint if exists exports_sizes;
alter table public.exports add constraint exports_sizes check (
  char_length(name) <= 300 and coalesce(octet_length(thumb), 0) <= 1000000 and char_length(path) <= 300
  and kind in ('jpg', 'png', 'pdf', 'guide') and coalesce(char_length(comp_name), 0) <= 300) not valid;

-- Nombre de lignes par compte : 300 œuvres (panier et commandes compris), 1 000 exports
create or replace function public.limit_rows()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  n integer;
  cap integer := case tg_table_name when 'compositions' then 300 else 1000 end;
begin
  if public.has_admin_role() then
    return new;
  end if;
  execute format('select count(*) from public.%I where user_id = $1', tg_table_name) into n using new.user_id;
  if n >= cap then
    raise exception 'quota atteint : % lignes au plus par compte', cap;
  end if;
  return new;
end;
$$;
revoke all on function public.limit_rows() from public;
drop trigger if exists compositions_limit on public.compositions;
create trigger compositions_limit before insert on public.compositions for each row execute function public.limit_rows();
drop trigger if exists exports_limit on public.exports;
create trigger exports_limit before insert on public.exports for each row execute function public.limit_rows();

-- Fichiers par compte : 5 000 fichiers et 3 Go au plus (vérifié à chaque envoi)
create or replace function public.drawings_room()
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select public.has_admin_role() or (
    select count(*) < 5000 and coalesce(sum((o.metadata ->> 'size')::bigint), 0) < 3221225472
    from storage.objects o
    where o.bucket_id = 'drawings' and o.name like auth.uid()::text || '/%');
$$;
revoke all on function public.drawings_room() from public;
revoke execute on function public.drawings_room() from anon;
grant execute on function public.drawings_room() to authenticated;
drop policy if exists "drawings: quota" on storage.objects;
create policy "drawings: quota" on storage.objects
  as restrictive
  for insert to authenticated
  with check (bucket_id <> 'drawings' or public.drawings_room());

-- Commandes payées en ligne (Stripe, 25 novembre 2026). Une ligne par commande, écrite seulement par les
-- fonctions « commande » (création, en attente de paiement) et « stripe-webhook » (payée, abandonnée),
-- avec la clé serveur : le navigateur ne peut ni en créer ni en modifier une. Chaque compte lit les
-- siennes (« Mes commandes ») ; l'administrateur (double authentification) les lit toutes et en change
-- le statut et le suivi. Gardées après la suppression du compte (obligations comptables) : user_id passe
-- alors à null. Statuts : attente_paiement, payee, en_preparation, expediee, livree, annulee, abandonnee.
-- Livraison : à domicile, standard ou express (delivery). Annulation (fonction commande-annuler) :
-- remboursée par Stripe (refund, cancelled_at). E-mails des étapes : fonctions, avec la clé RESEND_API_KEY.
create table if not exists public.orders (
  id uuid primary key default gen_random_uuid(),
  user_id uuid references auth.users (id) on delete set null,
  ref text not null unique,
  status text not null default 'attente_paiement'
    check (status in ('attente_paiement', 'payee', 'en_preparation', 'expediee', 'livree', 'annulee', 'abandonnee')),
  email text,
  consent boolean not null default false,   -- accord pour montrer l'œuvre (réseaux, publicité)
  items jsonb not null,                     -- articles : œuvre (compId, title), produit, taille, quantité, prix unitaire
  subtotal_cents integer not null,
  shipping_cents integer not null default 0,
  total_cents integer not null,
  delivery text,                           -- mode de livraison : domicile (Colissimo), express (Chronopost)
  stripe_session text,
  payment_intent text,
  shipping jsonb,                           -- nom et adresse de livraison (Stripe)
  customer jsonb,                           -- nom, e-mail, téléphone (Stripe)
  carrier text,
  tracking text,                            -- numéro de suivi du colis
  created_at timestamptz not null default now(),
  paid_at timestamptz,
  updated_at timestamptz not null default now()
);
create index if not exists orders_user_idx on public.orders (user_id, created_at desc);
alter table public.orders add column if not exists delivery text; -- (table créée avant cette colonne)
alter table public.orders add column if not exists refund text;               -- remboursement Stripe (annulation)
alter table public.orders add column if not exists cancelled_at timestamptz;
alter table public.orders enable row level security;
revoke all on public.orders from anon;
revoke insert, delete on public.orders from authenticated;
drop policy if exists "orders: own rows" on public.orders;
create policy "orders: own rows" on public.orders
  for select to authenticated
  using (auth.uid() = user_id);
drop policy if exists "orders: admin reads" on public.orders;
create policy "orders: admin reads" on public.orders
  for select to authenticated
  using (public.is_staff());
-- (le statut, le transporteur et le numéro de suivi ne changent que par la fonction « commande-statut »,
-- qui vérifie l'administrateur et l'ordre des étapes : aucune modification directe depuis le navigateur)
drop policy if exists "orders: admin updates" on public.orders;
revoke update on public.orders from authenticated;

-- Journal du site (27 novembre 2026) : les erreurs des fonctions serveur et les e-mails qui ne sont pas
-- partis. Écrit seulement par les fonctions (clé serveur), lu seulement par le tableau de bord de
-- l'administrateur (fonction admin_dashboard ci-dessous) ; gardé 30 jours. Aucun accès depuis le navigateur.
create table if not exists public.site_events (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  kind text not null check (kind in ('erreur', 'email')),
  fn text check (char_length(fn) <= 40),
  message text not null check (char_length(message) <= 400),
  ref text check (char_length(ref) <= 60)
);
create index if not exists site_events_at_idx on public.site_events (at desc);
alter table public.site_events enable row level security;
revoke all on public.site_events from anon, authenticated;

-- Les chiffres du tableau de bord (tableau-de-bord.html), en un appel : ventes, commandes à préparer,
-- comptes, œuvres, partages, stockage, journal. Appelée seulement par la fonction « tableau-de-bord »
-- (clé serveur), qui vérifie d'abord l'administrateur et sa double authentification ; jours comptés à
-- l'heure de Paris. Ventes : commandes payées, sans les annulées (remboursées) ni les abandonnées.
-- (le tableau de bord compte les œuvres par date sans relire leurs réglages : index partiel sur la date
-- des œuvres enregistrées ; les œuvres récentes par date)
create index if not exists compositions_works_idx on public.compositions (created_at)
  where meta ->> 'cart' is null and meta ->> 'draft' is null;
create index if not exists compositions_created_idx on public.compositions (created_at);
-- Compteurs d'usage anonymes (29 novembre 2026) : le nombre, par jour, d'œuvres créées dans l'atelier
-- sans compte et avec un compte, et d'ajouts au panier. Rien d'autre : ni personne, ni adresse, ni
-- œuvre (une œuvre faite sans compte reste dans le navigateur du visiteur). L'atelier appelle
-- count_usage, ouvert à tous ; la table n'est lisible que par admin_dashboard. 100 000 par jour au plus.
create table if not exists public.usage_daily (
  d date not null,
  kind text not null check (kind in ('oeuvre_sans', 'oeuvre_avec', 'panier')),
  n integer not null default 0,
  primary key (d, kind)
);
alter table public.usage_daily enable row level security;
revoke all on public.usage_daily from anon, authenticated;
create or replace function public.count_usage(p_kind text)
returns void
language sql
security definer
set search_path = public
as $$
  insert into public.usage_daily (d, kind, n)
  select (now() at time zone 'Europe/Paris')::date, p_kind, 1
  where p_kind in ('oeuvre_sans', 'oeuvre_avec', 'panier')
  on conflict (d, kind) do update set n = public.usage_daily.n + 1 where public.usage_daily.n < 100000;
$$;
revoke all on function public.count_usage(text) from public;
grant execute on function public.count_usage(text) to anon, authenticated;

create or replace function public.admin_dashboard()
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  today date := (now() at time zone 'Europe/Paris')::date;
  now_iso text := to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS');
  out jsonb;
begin
  delete from public.site_events where at < now() - interval '30 days';
  delete from public.usage_daily where d < today - 400;
  with days as (
    select (today - g)::date as d from generate_series(0, 29) as g
  ),
  paid as (
    select o.total_cents, (o.paid_at at time zone 'Europe/Paris')::date as d
    from public.orders o
    where o.paid_at is not null and o.status not in ('annulee', 'abandonnee', 'attente_paiement')
  ),
  -- (les œuvres : la date seulement ; l'index partiel compositions_works_idx évite de relire les
  -- réglages de chaque œuvre, volumineux, à chaque ouverture du tableau de bord)
  works as (
    select c.created_at from public.compositions c
    where c.meta ->> 'cart' is null and c.meta ->> 'draft' is null
  )
  select jsonb_build_object(
    'at', now(),
    'ventes', jsonb_build_object(
      'today', (select jsonb_build_object('cents', coalesce(sum(total_cents), 0), 'n', count(*)) from paid where d = today),
      'd7', (select jsonb_build_object('cents', coalesce(sum(total_cents), 0), 'n', count(*)) from paid where d > today - 7),
      'd30', (select jsonb_build_object('cents', coalesce(sum(total_cents), 0), 'n', count(*)) from paid where d > today - 30),
      'byDay', (select jsonb_agg(jsonb_build_object('d', days.d, 'cents', coalesce(s.cents, 0), 'n', coalesce(s.n, 0)) order by days.d)
                from days left join (select d, sum(total_cents) as cents, count(*) as n from paid group by d) s on s.d = days.d),
      'statuts', coalesce((select jsonb_object_agg(status, n) from (select status, count(*) as n from public.orders group by status) st), '{}'::jsonb),
      'aPreparer', coalesce((select jsonb_agg(x order by x.paid_at) from (
          select o.ref, o.total_cents, o.paid_at, o.delivery,
            coalesce(o.shipping ->> 'name', o.customer ->> 'name', '') as client,
            (select coalesce(sum(greatest(coalesce((it ->> 'qty')::int, 1), 1)), 0) from jsonb_array_elements(o.items) it where (it ->> 'qty') is null or (it ->> 'qty') ~ '^[0-9]{1,3}$') as articles
          from public.orders o where o.status = 'payee'
            -- (rien à préparer pour une commande de fichiers HD et de guides seulement)
            and exists (select 1 from jsonb_array_elements(o.items) it where coalesce(it ->> 'product', '') not in ('hd', 'guide'))
          order by o.paid_at limit 20) x), '[]'::jsonb),
      -- l'historique des commandes (order_log) : les dernières actions de l'équipe, et les annulations
      'equipe', coalesce((select jsonb_agg(jsonb_build_object('at', l.at, 'actor', l.actor, 'action', l.action, 'ref', l.ref) order by l.at desc) from (
          select g.at, g.actor, g.action, o.ref from public.order_log g join public.orders o on o.id = g.order_id
          where g.at > now() - interval '30 days' and g.action not in ('payée', 'e-mail de confirmation envoyé au client') order by g.at desc limit 25) l), '[]'::jsonb)
    ),
    'activite', jsonb_build_object(
      'comptes', (select jsonb_build_object('total', count(*), 'd7', count(*) filter (where created_at > now() - interval '7 days')) from auth.users),
      -- les comptes créés ces 30 derniers jours (50 au plus, les plus récents d'abord) : l'adresse, la date,
      -- Google ou e-mail, adresse confirmée ou non (montrés à l'administrateur seulement : voir tableau-de-bord)
      'derniers', coalesce((select jsonb_agg(jsonb_build_object('email', u.email, 'at', u.created_at,
          'via', coalesce(u.raw_app_meta_data ->> 'provider', 'email'), 'confirme', u.email_confirmed_at is not null) order by u.created_at desc)
        from (select email, created_at, raw_app_meta_data, email_confirmed_at from auth.users
              where created_at > now() - interval '30 days' order by created_at desc limit 50) u), '[]'::jsonb),
      'oeuvres', (select jsonb_build_object('total', count(*), 'd7', count(*) filter (where created_at > now() - interval '7 days')) from works),
      'partages', jsonb_build_object(
        'actifs', (select count(*) from public.compositions c where c.meta -> 'share' ->> 'token' is not null
          and (c.meta -> 'share' ->> 'expires') ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T' and (c.meta -> 'share' ->> 'expires') > now_iso),
        'recus7', (select count(*) from public.compositions c where c.created_at > now() - interval '7 days' and c.meta ? 'sharedFrom')),
      'stockage', (select jsonb_build_object('bytes', coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]{1,15}$' then (o.metadata ->> 'size')::bigint else 0 end), 0), 'files', count(*))
                   from storage.objects o where o.bucket_id = 'drawings'),
      'byDay', (select jsonb_agg(jsonb_build_object('d', days.d, 'comptes', coalesce(u.n, 0), 'oeuvres', coalesce(w.n, 0)) order by days.d)
                from days
                left join (select (created_at at time zone 'Europe/Paris')::date as d, count(*) as n from auth.users group by 1) u on u.d = days.d
                left join (select (created_at at time zone 'Europe/Paris')::date as d, count(*) as n from works group by 1) w on w.d = days.d),
      -- les œuvres créées dans l'atelier, avec ou sans compte, et le parcours sur 30 jours (count_usage)
      'usage', jsonb_build_object(
        'sans', jsonb_build_object('d7', (select coalesce(sum(n), 0) from public.usage_daily where kind = 'oeuvre_sans' and d > today - 7),
                                   'd30', (select coalesce(sum(n), 0) from public.usage_daily where kind = 'oeuvre_sans' and d > today - 30)),
        'avec', jsonb_build_object('d7', (select coalesce(sum(n), 0) from public.usage_daily where kind = 'oeuvre_avec' and d > today - 7),
                                   'd30', (select coalesce(sum(n), 0) from public.usage_daily where kind = 'oeuvre_avec' and d > today - 30)),
        'byDay', (select jsonb_agg(jsonb_build_object('d', days.d, 'sans', coalesce(x.n, 0), 'avec', coalesce(y.n, 0), 'panier', coalesce(z.n, 0)) order by days.d)
                  from days left join public.usage_daily x on x.d = days.d and x.kind = 'oeuvre_sans'
                            left join public.usage_daily y on y.d = days.d and y.kind = 'oeuvre_avec'
                            left join public.usage_daily z on z.d = days.d and z.kind = 'panier'),
        'parcours', jsonb_build_array(
          jsonb_build_object('label', 'Œuvres créées sans compte', 'n', (select coalesce(sum(n), 0) from public.usage_daily where kind = 'oeuvre_sans' and d > today - 30)),
          jsonb_build_object('label', 'Comptes créés', 'n', (select count(*) from auth.users where created_at > now() - interval '30 days')),
          jsonb_build_object('label', 'Ajouts au panier', 'n', (select coalesce(sum(n), 0) from public.usage_daily where kind = 'panier' and d > today - 30)),
          jsonb_build_object('label', 'Commandes payées', 'n', (select count(*) from paid where d > today - 30))))
    ),
    'sante', jsonb_build_object(
      'erreurs24', (select count(*) from public.site_events where kind = 'erreur' and at > now() - interval '24 hours'),
      'erreurs', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'fn', e.fn, 'message', e.message, 'ref', e.ref) order by e.at desc)
                 from (select * from public.site_events where kind = 'erreur' and at > now() - interval '7 days' order by at desc limit 20) e), '[]'::jsonb),
      'emails', coalesce((select jsonb_agg(jsonb_build_object('at', e.at, 'fn', e.fn, 'what', e.message, 'ref', e.ref) order by e.at desc)
                 from (select * from public.site_events where kind = 'email' and at > now() - interval '7 days' order by at desc limit 20) e), '[]'::jsonb)
    )
  ) into out;
  return out;
end;
$$;
revoke all on function public.admin_dashboard() from public;
revoke execute on function public.admin_dashboard() from anon, authenticated;
grant execute on function public.admin_dashboard() to service_role;

-- Partage d'une œuvre (renforcé le 27 novembre 2026) : le lien est créé par la fonction « partage »
-- (share_set : le jeton tiré par le serveur, écrit dans la fiche sans toucher au reste) ; recevoir une
-- œuvre n'est possible que si la copie tient dans la place du compte (share_room : 3 Go et 5 000 fichiers,
-- comme drawings_room). Deux fonctions appelables seulement avec la clé serveur.
create or replace function public.share_set(p_id uuid, p_uid uuid, p_share jsonb)
returns boolean
language sql
security definer
set search_path = public
as $$
  with u as (
    update public.compositions set meta = jsonb_set(coalesce(meta, '{}'::jsonb), '{share}', p_share)
    where id = p_id and user_id = p_uid
    returning 1
  )
  select exists (select 1 from u);
$$;
revoke all on function public.share_set(uuid, uuid, jsonb) from public;
revoke execute on function public.share_set(uuid, uuid, jsonb) from anon, authenticated;
grant execute on function public.share_set(uuid, uuid, jsonb) to service_role;

create or replace function public.share_room(p_uid uuid, p_paths text[], p_admin boolean default false)
returns boolean
language sql
security definer
set search_path = public
stable
as $$
  select p_admin or (
    with mine as (
      select count(*) as files, coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]{1,15}$' then (o.metadata ->> 'size')::bigint else 0 end), 0) as bytes
      from storage.objects o where o.bucket_id = 'drawings' and o.name like p_uid::text || '/%'
    ), src as (
      select count(*) as files, coalesce(sum(case when (o.metadata ->> 'size') ~ '^[0-9]{1,15}$' then (o.metadata ->> 'size')::bigint else 0 end), 0) as bytes
      from storage.objects o where o.bucket_id = 'drawings' and o.name = any (p_paths)
    )
    select mine.files + src.files <= 5000 and mine.bytes + src.bytes <= 3221225472 from mine, src
  );
$$;
revoke all on function public.share_room(uuid, text[], boolean) from public;
revoke execute on function public.share_room(uuid, text[], boolean) from anon, authenticated;
grant execute on function public.share_room(uuid, text[], boolean) to service_role;

-- un jeton de partage ne mène qu'à une seule œuvre (un compte ne peut pas recopier celui d'un autre sur
-- la sienne), et l'ouverture d'un lien est une simple lecture d'index
create unique index if not exists compositions_share_token_key
  on public.compositions ((meta -> 'share' ->> 'token'))
  where meta -> 'share' ->> 'token' is not null;

-- Gestion des commandes (page gestion-commandes.html, 27 novembre 2026) : les vignettes des œuvres
-- commandées (pour l'équipe, qui ne lit pas les fiches des clients), et les fichiers d'impression HD,
-- préparés par l'équipe dans l'atelier et rangés avec la commande, dans un espace à part (bucket
-- « impressions ») que seule l'équipe lit et écrit : jamais le client.
create or replace function public.staff_order_thumbs(p_ids uuid[])
returns table (id uuid, thumb text)
language sql
security definer
set search_path = public
stable
as $$
  select c.id, c.thumb from public.compositions c
  where public.is_staff() and c.id = any (p_ids)
    and exists (select 1 from public.orders o, jsonb_array_elements(o.items) it
      where it ->> 'compId' = c.id::text and o.status not in ('attente_paiement', 'abandonnee'));
$$;
revoke all on function public.staff_order_thumbs(uuid[]) from public;
revoke execute on function public.staff_order_thumbs(uuid[]) from anon;
grant execute on function public.staff_order_thumbs(uuid[]) to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('impressions', 'impressions', false, 209715200, array['application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
-- (un dossier par commande : <id de la commande>/<n° de l'article>.pdf)
drop policy if exists "impressions: staff" on storage.objects;
create policy "impressions: staff" on storage.objects
  for all to authenticated
  using (bucket_id = 'impressions' and public.is_staff()
    and exists (select 1 from public.orders o where o.id::text = (storage.foldername(name))[1]))
  with check (bucket_id = 'impressions' and public.is_staff()
    and exists (select 1 from public.orders o where o.id::text = (storage.foldername(name))[1]));

-- ---------- L'historique des commandes : qui a fait quoi, et quand ----------
-- Une ligne par action : paiement, étape suivante, suivi, annulation et remboursement (écrites par les
-- fonctions serveur, avec le compte qui agit), fichier HD d'impression (fonction order_log_hd ci-dessous,
-- appelée par l'équipe depuis l'atelier). Lue seulement par l'équipe (page Gestion des commandes), jamais
-- par le client ; personne ne la modifie ni ne l'efface depuis le navigateur.
create table if not exists public.order_log (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  order_id uuid not null references public.orders (id) on delete cascade,
  actor_id uuid,
  actor text,                     -- le nom montré : prénom du compte, « le client »…
  action text not null
);
create index if not exists order_log_order_idx on public.order_log (order_id, at);
alter table public.order_log enable row level security;
revoke all on public.order_log from anon, authenticated;
grant select on public.order_log to authenticated;
drop policy if exists "order_log: staff reads" on public.order_log;
create policy "order_log: staff reads" on public.order_log for select to authenticated using (public.is_staff());

create or replace function public.order_log_hd(p_order uuid, p_index integer, p_dpi integer)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_name text;
begin
  if not public.is_staff() then raise exception 'réservé à l’équipe'; end if;
  if not exists (select 1 from public.orders where id = p_order) then raise exception 'commande inconnue'; end if;
  select coalesce(nullif(split_part(trim(coalesce(raw_user_meta_data ->> 'name', raw_user_meta_data ->> 'full_name', '')), ' ', 1), ''), split_part(email, '@', 1))
    into v_name from auth.users where id = auth.uid();
  insert into public.order_log (order_id, actor_id, actor, action)
    values (p_order, auth.uid(), left(coalesce(v_name, ''), 60),
      format('fichier HD préparé (article %s, %s dpi)', greatest(p_index, 0) + 1, greatest(least(p_dpi, 1200), 0)));
end;
$$;
revoke all on function public.order_log_hd(uuid, integer, integer) from public;
revoke execute on function public.order_log_hd(uuid, integer, integer) from anon;
grant execute on function public.order_log_hd(uuid, integer, integer) to authenticated;

-- Fichier HD acheté seul (30 novembre 2026). Le client le télécharge depuis Mes commandes, au format de son
-- choix (fait dans son navigateur, depuis l'œuvre commandée). Le premier téléchargement est noté ici : la
-- commande ne s'annule plus en ligne (contenu numérique fourni : voir commande-annuler), et une commande
-- qui n'a que des fichiers HD passe « livrée ». Le client seulement, pour sa commande payée.
alter table public.orders add column if not exists hd_downloaded_at timestamptz;
-- (préparé d'avance par GitHub Actions, voir supabase/functions/_shared/imprimerie.js : lancé à hd_requested_at,
-- prêt à hd_ready_at ; les fichiers dans le bucket privé « fichiers-hd », <commande>/<n° de l'article>.<jpg|png|pdf>,
-- écrits par le serveur seul, lus par le client de la commande payée et par l'équipe)
alter table public.orders add column if not exists hd_requested_at timestamptz;
alter table public.orders add column if not exists hd_ready_at timestamptz;
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('fichiers-hd', 'fichiers-hd', false, 524288000, array['image/jpeg', 'image/png', 'application/pdf'])
  on conflict (id) do update set public = false, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
drop policy if exists "fichiers-hd: lecture" on storage.objects;
-- (lecture directe : l'équipe seulement ; le client passe par la fonction fichier-hd, qui note le
-- téléchargement avant de donner le lien : la commande ne s'annule plus une fois le fichier sorti)
create policy "fichiers-hd: lecture" on storage.objects
  for select to authenticated
  using (bucket_id = 'fichiers-hd' and public.is_staff());
create or replace function public.order_hd_download(p_order uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  o public.orders;
  v_only boolean;
begin
  select * into o from public.orders where id = p_order for update;
  if o.id is null or o.user_id is distinct from auth.uid() then raise exception 'commande inconnue'; end if;
  if o.status not in ('payee', 'en_preparation', 'expediee', 'livree') then raise exception 'commande non payée'; end if;
  if not exists (select 1 from jsonb_array_elements(o.items) it where it ->> 'product' = 'hd') then raise exception 'pas de fichier HD dans cette commande'; end if;
  if o.hd_downloaded_at is null then
    -- (rien d'autre à livrer : fichiers HD et guides, envoyés avec la confirmation)
    v_only := not exists (select 1 from jsonb_array_elements(o.items) it where coalesce(it ->> 'product', '') not in ('hd', 'guide'));
    update public.orders set hd_downloaded_at = now(), updated_at = now(),
      status = case when v_only and o.status = 'payee' then 'livree' else o.status end
      where id = p_order;
    insert into public.order_log (order_id, actor_id, actor, action)
      values (p_order, auth.uid(), 'le client', case when v_only and o.status = 'payee' then 'fichier HD téléchargé par le client : livrée' else 'fichier HD téléchargé par le client' end);
  end if;
  return (select jsonb_build_object('status', x.status, 'hd_downloaded_at', x.hd_downloaded_at) from public.orders x where x.id = p_order);
end;
$$;
revoke all on function public.order_hd_download(uuid) from public;
revoke execute on function public.order_hd_download(uuid) from anon;
grant execute on function public.order_hd_download(uuid) to authenticated;

-- Œuvre commandée figée (28 novembre 2026). Une fois payée, l'œuvre d'une commande ne change plus depuis
-- le navigateur : ni son contenu (dessins, composition, réglages, vignette), ni ses fichiers ; seuls son nom
-- et son lien de partage peuvent encore changer. Tant que la commande est en cours (payée, en préparation,
-- expédiée), l'œuvre et ses fichiers ne s'effacent pas non plus (ni le compte qui les porte) : l'équipe
-- imprime exactement ce qui a été payé. Le serveur (clé service_role : paiement, partage) n'est pas concerné.
create or replace function public.order_in_progress(p_comp uuid, p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.orders o
    where o.user_id = p_user and o.status in ('payee', 'en_preparation', 'expediee')
      and o.items @> jsonb_build_array(jsonb_build_object('compId', p_comp::text)));
$$;
revoke all on function public.order_in_progress(uuid, uuid) from public;
revoke execute on function public.order_in_progress(uuid, uuid) from anon, authenticated;

create or replace function public.compositions_frozen()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if coalesce(auth.role(), '') <> 'authenticated' or coalesce(old.meta ->> 'ordered', '') <> 'true' then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    if public.order_in_progress(old.id, old.user_id) then
      raise exception 'œuvre commandée en cours' using errcode = 'P0001';
    end if;
    return old;
  end if;
  if new.user_id is distinct from old.user_id or new.thumb is distinct from old.thumb
     or (new.meta - 'share' - 'workName') is distinct from (old.meta - 'share' - 'workName') then
    raise exception 'œuvre commandée figée' using errcode = 'P0001';
  end if;
  return new;
end;
$$;
revoke all on function public.compositions_frozen() from public;
drop trigger if exists compositions_frozen on public.compositions;
create trigger compositions_frozen before update or delete on public.compositions
  for each row execute function public.compositions_frozen();

-- les fichiers d'une œuvre commandée (y compris ceux d'une œuvre d'où vient l'article) : jamais remplacés,
-- et pas effacés tant que la commande est en cours
create or replace function public.drawing_frozen(p_name text, p_delete boolean)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (select 1 from public.compositions c
    where c.user_id = auth.uid() and coalesce(c.meta ->> 'ordered', '') = 'true'
      and strpos(c.meta::text, to_jsonb(p_name)::text) > 0
      and (not p_delete or public.order_in_progress(c.id, c.user_id)));
$$;
revoke all on function public.drawing_frozen(text, boolean) from public;
revoke execute on function public.drawing_frozen(text, boolean) from anon;
grant execute on function public.drawing_frozen(text, boolean) to authenticated;

drop policy if exists "drawings: own folder" on storage.objects;
drop policy if exists "drawings: own folder read" on storage.objects;
drop policy if exists "drawings: own folder add" on storage.objects;
drop policy if exists "drawings: own folder replace" on storage.objects;
drop policy if exists "drawings: own folder remove" on storage.objects;
create policy "drawings: own folder read" on storage.objects
  for select to authenticated
  using (bucket_id = 'drawings' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "drawings: own folder add" on storage.objects
  for insert to authenticated
  with check (bucket_id = 'drawings' and (storage.foldername(name))[1] = auth.uid()::text);
create policy "drawings: own folder replace" on storage.objects
  for update to authenticated
  using (bucket_id = 'drawings' and (storage.foldername(name))[1] = auth.uid()::text and not public.drawing_frozen(name, false))
  with check (bucket_id = 'drawings' and (storage.foldername(name))[1] = auth.uid()::text and not public.drawing_frozen(name, false));
create policy "drawings: own folder remove" on storage.objects
  for delete to authenticated
  using (bucket_id = 'drawings' and (storage.foldername(name))[1] = auth.uid()::text and not public.drawing_frozen(name, true));

-- Nettoyage du stockage (28 novembre 2026). Les fichiers du bucket « drawings » qu'aucune fiche n'utilise
-- plus (aucune œuvre, article du panier, commande, œuvre reçue, ni export ne cite leur chemin) et qui n'ont
-- pas bougé depuis au moins p_days jours (un envoi en cours n'est jamais touché : ses fichiers partent
-- avant sa fiche). La fonction « tableau-de-bord » les efface avec l'API Storage, une fois par jour au plus,
-- et l'inscrit au journal (kind « nettoyage »). Appelable seulement avec la clé serveur.
alter table public.site_events drop constraint if exists site_events_kind_check;
alter table public.site_events add constraint site_events_kind_check check (kind in ('erreur', 'email', 'nettoyage', 'recap'));

create or replace function public.storage_unused(p_days integer default 7, p_limit integer default 1000)
returns table (name text, size bigint)
language sql
stable
security definer
set search_path = public
as $$
  with used as (
    select distinct m[1] as name
    from public.compositions c, regexp_matches(c.meta::text, '"([0-9a-f]{8}-[0-9a-f-]{27}/[^"\\]+)"', 'g') as m
    union
    select e.path from public.exports e
  )
  select o.name, case when (o.metadata ->> 'size') ~ '^[0-9]{1,15}$' then (o.metadata ->> 'size')::bigint else 0 end
  from storage.objects o
  where o.bucket_id = 'drawings'
    and coalesce(o.updated_at, o.created_at) < now() - make_interval(days => greatest(p_days, 1))
    and not exists (select 1 from used u where u.name = o.name)
  order by o.created_at
  limit least(greatest(p_limit, 1), 5000);
$$;
revoke all on function public.storage_unused(integer, integer) from public;
revoke execute on function public.storage_unused(integer, integer) from anon, authenticated;
grant execute on function public.storage_unused(integer, integer) to service_role;

-- Le récapitulatif du matin (29 novembre 2026) : chaque jour à 7 h 10, heure de Paris, la base appelle la
-- fonction « recapitulatif », qui envoie à la boutique l'essentiel du tableau de bord de la veille (voir
-- supabase/functions/_shared/recap.js). Deux heures UTC (5 h 10 et 6 h 10) : 7 h 10 en été comme en
-- hiver ; la fonction n'envoie qu'entre 7 h et 8 h à Paris, une fois par jour (marque « recap » du journal).
-- (seulement là où pg_cron et pg_net existent : Supabase ; ailleurs, rien)
do $do$
begin
  if exists (select 1 from pg_available_extensions where name = 'pg_cron')
     and exists (select 1 from pg_available_extensions where name = 'pg_net') then
    create extension if not exists pg_net with schema extensions;
    create extension if not exists pg_cron;
    perform cron.schedule('recapitulatif-du-matin', '10 5,6 * * *', $cmd$
      select net.http_post(
        url := 'https://yfrerlyndrpfgerkbkyr.supabase.co/functions/v1/recapitulatif',
        headers := '{"Content-Type": "application/json"}'::jsonb,
        body := '{}'::jsonb,
        timeout_milliseconds := 30000)
    $cmd$);
  end if;
end
$do$;
