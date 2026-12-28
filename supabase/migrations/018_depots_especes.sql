-- ============================================================
-- 018 : espèces : dépôts en banque, mouvements de caisse, rapprochement
-- ============================================================
-- ÉCRITE, NON APPLIQUÉE. À rejouer d'abord dans une transaction de test
-- (owner, membre, compte étranger, anonyme) terminée par un rollback.
-- À appliquer APRÈS 017 (sessions_caisse) ; réécrit gestion_set_farm (014)
-- et gestion_immuable (012).
--
-- Besoin (Marine, 12/2026) : savoir à tout moment où est l'argent liquide et
-- retrouver son fond de caisse. Une seule caisse pour tous les marchés
-- (validé). Trois endroits :
--   * DANS LA CAISSE : fond laissé à la dernière fin de marché comptée,
--     + apports − sorties datés APRÈS cette fin de marché ;
--   * RETIRÉ, À DÉPOSER : retraits de fin de marché (sessions_caisse.retrait,
--     017) qu'aucun dépôt ne couvre encore ;
--   * DÉPOSÉ EN BANQUE : somme des dépôts.
-- Ces montants se CALCULENT (src/lib/domain/especes.ts) ; rien de dérivé
-- n'est stocké.
--
-- Choix :
--  * depots_especes : un dépôt d'espèces à la banque (date, montant
--    réellement déposé, notes).
--  * depot_retraits : retraits de fin de marché couverts par un dépôt. Un
--    retrait n'est couvert que par UN dépôt (session_id unique). Le montant
--    couvert n'est pas recopié : c'est le retrait de la fin de marché, qu'on
--    ne peut plus modifier tant qu'il est couvert (trigger, section C). Écart
--    du dépôt = montant déposé − somme des retraits couverts, calculé, jamais
--    stocké ; il est conservé de fait (Marine dépose 320 € pour 300 € de
--    retraits : écart + 20 €, visible dans l'historique et l'export).
--    Un dépôt couvre au moins un retrait, d'une fin de marché datée au plus
--    tard le jour du dépôt.
--  * mouvements_caisse : mouvements manuels de la caisse entre deux marchés,
--    « apport » (monnaie retirée à la banque pour le fond) ou « sortie »
--    (achat payé avec les espèces de la caisse), datés, avec un libellé. Ils
--    entrent dans le fond au départ proposé de la fin de marché suivante :
--      fond proposé = fond laissé à la dernière fin de marché
--                     + apports − sorties datés après elle et au plus tard le jour du marché.
--    Un mouvement daté du jour d'une fin de marché est réputé fait AVANT la
--    fin de ce marché (il compte pour ce marché, pas pour le suivant).
--    Une sortie n'est PAS une dépense : la dépense se saisit à part (Dépenses).
--  * Écritures UNIQUEMENT par enregistrer_depot / supprimer_depot et
--    enregistrer_mouvement_caisse / supprimer_mouvement_caisse, SECURITY
--    DEFINER avec contrôle explicite d'appartenance (my_farm_ids). Les tables
--    ne sont accordées qu'en lecture.
--  * Une fin de marché dont le retrait est couvert par un dépôt ne change
--    plus de retrait (espèces comptées, fond laissé), ni de date au-delà du
--    dépôt, et ne se supprime pas : retirer d'abord le retrait du dépôt.
--
-- Rapprochement bancaire (012, 014) :
--  * nouveau type de lien « depot » (bank_matches.depot_id) : le versement
--    d'espèces du relevé se rapproche du DÉPÔT, pas des ventes de marché.
--    C'est un mouvement de fonds : la recette a déjà été comptée à la date du
--    marché par la vente de fin de marché (encaissée TTC le jour même). Le
--    rapprocher en « recette hors facture » la compterait DEUX fois.
--    Un dépôt n'a qu'un lien actif, de montant au plus égal au dépôt, sur un
--    crédit. Un dépôt rapproché ne se supprime pas et son montant ne descend
--    pas sous le rapproché (défaire d'abord).
--  * une vente peut désormais être couverte par PLUSIEURS mouvements (Wero
--    d'un côté, remise de chèques de l'autre), dans la limite de ce qui
--    arrive en banque : son TTC encaissé, MOINS LES ESPÈCES pour une vente de
--    fin de marché (elles arrivent par le dépôt). L'index unique « une vente,
--    un lien actif » est remplacé par ce contrôle de somme, sous verrou de la
--    vente. Une vente de fin de marché payée tout en espèces ne se rapproche
--    plus : c'est le dépôt qui se rapproche.
--
-- RLS : les trois tables ont farm_id, lues par l'équipe (farm_id in
-- my_farm_ids()), jamais écrites directement.
--   owner   : saisit, modifie, supprime, lit ;
--   membre  : idem (comme la fin de marché, 017) ;
--   étranger: ne voit rien, toute écriture refusée ;
--   anonyme : aucun droit (revoke), auth.uid() null refusé.
-- Aucune policy de lecture ne dépend d'une ligne insérée dans la même
-- instruction : my_farm_ids lit farm_members, que ces écritures ne touchent pas.
-- Retour arrière : bloc « -- down » commenté en fin de fichier.
-- ============================================================

-- ------------------------------------------------------------
-- A. Tables
-- ------------------------------------------------------------
create table public.depots_especes (
  id          uuid primary key default gen_random_uuid(),
  farm_id     uuid not null references public.farms(id) on delete cascade,
  date        date not null,
  montant     numeric(12,2) not null check (montant > 0),
  notes       text check (notes is null or length(notes) <= 500),
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index depots_especes_farm_idx on public.depots_especes(farm_id, date desc);
comment on table public.depots_especes is
  'Dépôt d''espèces en banque (018). Écrit par enregistrer_depot seulement.';
comment on column public.depots_especes.montant is 'Montant réellement déposé (celui du bordereau et du relevé).';

create table public.depot_retraits (
  depot_id    uuid not null references public.depots_especes(id) on delete cascade,
  -- cascade : seule une suppression de saison (017, cascade) emporte une fin de
  -- marché couverte ; une suppression directe est refusée (section C).
  session_id  uuid not null unique references public.sessions_caisse(id) on delete cascade,
  farm_id     uuid not null references public.farms(id) on delete cascade,
  primary key (depot_id, session_id)
);
create index depot_retraits_farm_idx on public.depot_retraits(farm_id);
comment on table public.depot_retraits is
  'Retraits de fin de marché couverts par un dépôt (018). Un retrait, un seul dépôt.';

create table public.mouvements_caisse (
  id          uuid primary key default gen_random_uuid(),
  farm_id     uuid not null references public.farms(id) on delete cascade,
  date        date not null,
  sens        text not null check (sens in ('apport', 'sortie')),
  montant     numeric(12,2) not null check (montant > 0),
  libelle     text not null check (length(btrim(libelle)) between 1 and 120),
  created_by  uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);
create index mouvements_caisse_farm_idx on public.mouvements_caisse(farm_id, date desc);
comment on table public.mouvements_caisse is
  'Mouvement manuel de la caisse entre deux marchés : apport au fond, ou sortie (018).';

-- ------------------------------------------------------------
-- B. RLS : lecture par l'équipe de la ferme, aucune écriture directe
-- ------------------------------------------------------------
alter table public.depots_especes    enable row level security;
alter table public.depot_retraits    enable row level security;
alter table public.mouvements_caisse enable row level security;

create policy "dépôts d'espèces : lecture équipe" on public.depots_especes for select to authenticated
  using (farm_id in (select public.my_farm_ids()));
create policy "retraits déposés : lecture équipe" on public.depot_retraits for select to authenticated
  using (farm_id in (select public.my_farm_ids()));
create policy "mouvements de caisse : lecture équipe" on public.mouvements_caisse for select to authenticated
  using (farm_id in (select public.my_farm_ids()));

revoke all on public.depots_especes, public.depot_retraits, public.mouvements_caisse from public, anon;
revoke insert, update, delete, truncate, references, trigger
  on public.depots_especes, public.depot_retraits, public.mouvements_caisse from authenticated;
grant select on public.depots_especes, public.depot_retraits, public.mouvements_caisse to authenticated;

-- ------------------------------------------------------------
-- C. Une fin de marché déposée garde son retrait
-- ------------------------------------------------------------
create or replace function public.especes_proteger_session()
returns trigger language plpgsql security definer set search_path = '' as $$
declare d public.depots_especes%rowtype;
begin
  select de.* into d from public.depot_retraits r join public.depots_especes de on de.id = r.depot_id
   where r.session_id = old.id;
  if d.id is null then
    return case when tg_op = 'DELETE' then old else new end;
  end if;
  if tg_op = 'DELETE' then
    -- Cascade (saison supprimée) : on laisse passer, comme 017
    if pg_trigger_depth() = 1 then
      raise exception 'Fin de marché du % déposée en banque (dépôt du %) : retirez-la du dépôt avant de la supprimer',
        to_char(old.date, 'DD/MM/YYYY'), to_char(d.date, 'DD/MM/YYYY');
    end if;
    return old;
  end if;
  -- AFTER UPDATE : new.retrait (colonne générée) est calculé
  if new.retrait is distinct from old.retrait then
    raise exception 'Fin de marché du % déposée en banque (dépôt du %) : retirez-la du dépôt avant de changer les espèces comptées ou le fond laissé',
      to_char(old.date, 'DD/MM/YYYY'), to_char(d.date, 'DD/MM/YYYY');
  end if;
  if new.date > d.date then
    raise exception 'Fin de marché déposée le % : elle ne peut pas être datée après son dépôt', to_char(d.date, 'DD/MM/YYYY');
  end if;
  return new;
end; $$;

create trigger trg_sessions_caisse_deposee before delete on public.sessions_caisse
  for each row execute function public.especes_proteger_session();
create trigger trg_sessions_caisse_deposee_maj after update on public.sessions_caisse
  for each row execute function public.especes_proteger_session();

-- ------------------------------------------------------------
-- D. Écritures atomiques
-- ------------------------------------------------------------
-- p : { id? (absent = création), farm_id, date, montant (€ au centime, > 0),
--       notes, sessions : [uuid] (fins de marché dont le retrait est déposé) }
-- Renvoie l'id du dépôt.
create or replace function public.enregistrer_depot(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_farm uuid := nullif(p->>'farm_id', '')::uuid;
  v_date date := nullif(p->>'date', '')::date;
  v_montant numeric := nullif(p->>'montant', '')::numeric;
  v_notes text := nullif(btrim(coalesce(p->>'notes', '')), '');
  v_sessions uuid[];
  v_rapproche numeric;
  d public.depots_especes%rowtype;
  s record;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if v_farm is null or v_farm not in (select public.my_farm_ids()) then
    raise exception 'Ferme introuvable ou inaccessible' using errcode = '42501';
  end if;
  if v_date is null then raise exception 'Date du dépôt requise'; end if;
  if v_montant is null or v_montant <= 0 or v_montant <> round(v_montant, 2) then
    raise exception 'Montant déposé invalide : %', coalesce(p->>'montant', 'vide');
  end if;
  if v_notes is not null and length(v_notes) > 500 then raise exception 'Notes : 500 caractères au plus'; end if;
  if jsonb_typeof(coalesce(p->'sessions', '[]'::jsonb)) <> 'array' then raise exception 'Retraits : liste attendue'; end if;
  select coalesce(array_agg(distinct x.v::uuid), '{}') into v_sessions from jsonb_array_elements_text(coalesce(p->'sessions', '[]'::jsonb)) x(v);
  if cardinality(v_sessions) = 0 then raise exception 'Choisissez au moins un retrait à déposer'; end if;

  if v_id is not null then
    select * into d from public.depots_especes where id = v_id for update;
    if not found or d.farm_id <> v_farm then raise exception 'Dépôt introuvable ou inaccessible' using errcode = '42501'; end if;
    -- Un dépôt rapproché du relevé ne descend pas sous le montant rapproché
    select coalesce(sum(m.amount), 0) into v_rapproche from public.bank_matches m where m.depot_id = v_id and m.annule_le is null;
    if v_montant < v_rapproche then
      raise exception 'Dépôt rapproché du relevé pour % € : défaites le rapprochement avant de baisser son montant', v_rapproche;
    end if;
  end if;

  -- Retraits : de la ferme, comptés, positifs, pas après le dépôt, pas déjà déposés ailleurs
  if exists (select 1 from unnest(v_sessions) u(id)
              where not exists (select 1 from public.sessions_caisse c where c.id = u.id and c.farm_id = v_farm)) then
    raise exception 'Fin de marché introuvable ou inaccessible' using errcode = '42501';
  end if;
  for s in select c.id, c.date, c.retrait from public.sessions_caisse c
            where c.id = any(v_sessions) order by c.date, c.created_at for update loop
    if s.retrait is null or s.retrait <= 0 then
      raise exception 'Fin de marché du % : aucun retrait à déposer (espèces non comptées ou tout laissé en caisse)', to_char(s.date, 'DD/MM/YYYY');
    end if;
    if s.date > v_date then
      raise exception 'Fin de marché du % : postérieure au dépôt du %', to_char(s.date, 'DD/MM/YYYY'), to_char(v_date, 'DD/MM/YYYY');
    end if;
    if exists (select 1 from public.depot_retraits r where r.session_id = s.id and r.depot_id is distinct from v_id) then
      raise exception 'Le retrait du % est déjà couvert par un autre dépôt', to_char(s.date, 'DD/MM/YYYY');
    end if;
  end loop;

  if v_id is null then
    insert into public.depots_especes (farm_id, date, montant, notes, created_by)
    values (v_farm, v_date, v_montant, v_notes, v_uid) returning id into v_id;
  else
    update public.depots_especes set date = v_date, montant = v_montant, notes = v_notes, updated_at = now() where id = v_id;
    delete from public.depot_retraits where depot_id = v_id;
  end if;
  insert into public.depot_retraits (depot_id, session_id, farm_id) select v_id, u, v_farm from unnest(v_sessions) u;
  return v_id;
end; $$;

-- Suppression : le dépôt et ses retraits couverts (qui redeviennent « à déposer »).
-- Refusée si le dépôt est rapproché d'un mouvement bancaire (trigger, section E).
create or replace function public.supprimer_depot(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare d public.depots_especes%rowtype;
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  select * into d from public.depots_especes where id = p_id for update;
  if not found or d.farm_id not in (select public.my_farm_ids()) then
    raise exception 'Dépôt introuvable ou inaccessible' using errcode = '42501';
  end if;
  delete from public.depots_especes where id = p_id;  -- retraits couverts en cascade
end; $$;

-- p : { id? , farm_id, date, sens ('apport' | 'sortie'), montant (> 0), libelle }
create or replace function public.enregistrer_mouvement_caisse(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_farm uuid := nullif(p->>'farm_id', '')::uuid;
  v_date date := nullif(p->>'date', '')::date;
  v_sens text := p->>'sens';
  v_montant numeric := nullif(p->>'montant', '')::numeric;
  v_libelle text := nullif(btrim(coalesce(p->>'libelle', '')), '');
  m public.mouvements_caisse%rowtype;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if v_farm is null or v_farm not in (select public.my_farm_ids()) then
    raise exception 'Ferme introuvable ou inaccessible' using errcode = '42501';
  end if;
  if v_date is null then raise exception 'Date du mouvement requise'; end if;
  if v_sens is null or v_sens not in ('apport', 'sortie') then raise exception 'Sens du mouvement inconnu : %', coalesce(v_sens, 'vide'); end if;
  if v_montant is null or v_montant <= 0 or v_montant <> round(v_montant, 2) then
    raise exception 'Montant invalide : %', coalesce(p->>'montant', 'vide');
  end if;
  if v_libelle is null then raise exception 'Libellé requis (ex. monnaie retirée à la banque)'; end if;
  if length(v_libelle) > 120 then raise exception 'Libellé : 120 caractères au plus'; end if;

  if v_id is null then
    insert into public.mouvements_caisse (farm_id, date, sens, montant, libelle, created_by)
    values (v_farm, v_date, v_sens, v_montant, v_libelle, v_uid) returning id into v_id;
  else
    select * into m from public.mouvements_caisse where id = v_id for update;
    if not found or m.farm_id <> v_farm then raise exception 'Mouvement de caisse introuvable ou inaccessible' using errcode = '42501'; end if;
    update public.mouvements_caisse set date = v_date, sens = v_sens, montant = v_montant, libelle = v_libelle, updated_at = now()
     where id = v_id;
  end if;
  return v_id;
end; $$;

create or replace function public.supprimer_mouvement_caisse(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare m public.mouvements_caisse%rowtype;
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  select * into m from public.mouvements_caisse where id = p_id for update;
  if not found or m.farm_id not in (select public.my_farm_ids()) then
    raise exception 'Mouvement de caisse introuvable ou inaccessible' using errcode = '42501';
  end if;
  delete from public.mouvements_caisse where id = p_id;
end; $$;

-- ------------------------------------------------------------
-- E. Rapprochement bancaire : lien « depot », ventes sur plusieurs mouvements
-- ------------------------------------------------------------
alter table public.bank_matches add column depot_id uuid references public.depots_especes(id) on delete set null;
alter table public.bank_matches drop constraint bank_matches_kind_check;
alter table public.bank_matches add constraint bank_matches_kind_check
  check (kind in ('depense', 'paiement', 'vente', 'hors_facture', 'depot'));
alter table public.bank_matches drop constraint bank_matches_check;
alter table public.bank_matches add constraint bank_matches_check check (
  (kind = 'depense'      and payment_id is null and sale_id is null and depot_id is null and categorie is null and (cost_id is not null or annule_le is not null))
  or (kind = 'paiement'  and cost_id is null and sale_id is null and depot_id is null and categorie is null and payment_id is not null)
  or (kind = 'vente'     and cost_id is null and payment_id is null and depot_id is null and categorie is null and (sale_id is not null or annule_le is not null))
  or (kind = 'hors_facture' and cost_id is null and payment_id is null and sale_id is null and depot_id is null and categorie is not null)
  or (kind = 'depot'     and cost_id is null and payment_id is null and sale_id is null and categorie is null and (depot_id is not null or annule_le is not null))
);
create unique index bank_matches_depot_actif_uidx on public.bank_matches(depot_id) where annule_le is null and depot_id is not null;
create index bank_matches_sale_idx on public.bank_matches(sale_id) where sale_id is not null;
-- Une vente peut être couverte par plusieurs mouvements : contrôle de somme
-- dans gestion_set_farm, sous verrou de la vente.
drop index public.bank_matches_sale_actif_uidx;

-- 014 + branche « depot » et somme des liens d'une vente. Le reste est identique.
create or replace function public.gestion_set_farm()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_farm uuid; v_montant numeric; v_tx record; v_somme numeric; v_trouve boolean;
        v_caisse boolean; v_especes numeric; v_deja numeric;
begin
  if tg_table_name = 'receipts' then
    if tg_op = 'UPDATE' then
      if new.farm_id is distinct from old.farm_id then raise exception 'Un justificatif ne change pas de ferme'; end if;
      new.updated_at := now();
    end if;
    if new.cost_id is not null and not exists (select 1 from public.costs c where c.id = new.cost_id and c.farm_id = new.farm_id) then
      raise exception 'Dépense % hors de la ferme', new.cost_id;
    end if;
    if new.payment_id is not null and not exists (select 1 from public.payments p where p.id = new.payment_id and p.farm_id = new.farm_id) then
      raise exception 'Paiement % hors de la ferme', new.payment_id;
    end if;
    return new;
  end if;

  if tg_table_name = 'receipt_pages' then
    select r.farm_id into v_farm from public.receipts r where r.id = new.receipt_id;
    if v_farm is null then raise exception 'Justificatif % introuvable', new.receipt_id; end if;
    new.farm_id := v_farm;
    if tg_op = 'UPDATE' and (new.path is distinct from old.path or new.receipt_id is distinct from old.receipt_id) then
      raise exception 'Une page de justificatif ne change ni de fichier ni de justificatif';
    end if;
    if new.path not like v_farm::text || '/' || new.receipt_id::text || '/%' or position('..' in new.path) > 0
       or array_length(string_to_array(new.path, '/'), 1) <> 3 then
      raise exception 'Chemin de justificatif invalide : %', new.path;
    end if;
    return new;
  end if;

  if tg_table_name = 'bank_accounts' then
    if tg_op = 'UPDATE' and new.farm_id is distinct from old.farm_id then
      raise exception 'Un compte ne change pas de ferme';
    end if;
    return new;
  end if;

  if tg_table_name = 'bank_imports' or tg_table_name = 'bank_transactions' then
    select a.farm_id into v_farm from public.bank_accounts a where a.id = new.account_id;
    if v_farm is null then raise exception 'Compte % introuvable', new.account_id; end if;
    new.farm_id := v_farm;
    -- PL/pgSQL n'évalue pas en court-circuit : new.import_id n'existe pas
    -- sur bank_imports, d'où les if imbriqués.
    if tg_table_name = 'bank_transactions' then
      if new.import_id is not null
         and not exists (select 1 from public.bank_imports i where i.id = new.import_id and i.account_id = new.account_id) then
        raise exception 'Import % d''un autre compte', new.import_id;
      end if;
    end if;
    return new;
  end if;

  if tg_table_name = 'bank_matches' then
    -- Verrou du mouvement : deux rapprochements simultanés ne dépassent pas son montant
    select t.id, t.farm_id, t.amount into v_tx from public.bank_transactions t where t.id = new.transaction_id for update;
    if v_tx.id is null then raise exception 'Mouvement % introuvable', new.transaction_id; end if;
    new.farm_id := v_tx.farm_id;
    new.annule_le := null; new.annule_par := null;
    if sign(new.amount) <> sign(v_tx.amount) then
      raise exception 'Le rapprochement doit être de même sens que le mouvement';
    end if;
    select coalesce(sum(abs(m.amount)), 0) into v_somme from public.bank_matches m
      where m.transaction_id = new.transaction_id and m.annule_le is null;
    if v_somme + abs(new.amount) > abs(v_tx.amount) then
      raise exception 'Rapprochement supérieur au reste du mouvement (reste % €)', abs(v_tx.amount) - v_somme;
    end if;

    if new.kind = 'depense' then
      select c.amount into v_montant from public.costs c where c.id = new.cost_id and c.farm_id = v_tx.farm_id;
      if v_montant is null then raise exception 'Dépense % hors de la ferme', new.cost_id; end if;
      if v_tx.amount > 0 then raise exception 'Une dépense se rapproche d''un débit'; end if;
    elsif new.kind = 'paiement' then
      select p.amount into v_montant from public.payments p where p.id = new.payment_id and p.farm_id = v_tx.farm_id;
      if v_montant is null then raise exception 'Paiement % hors de la ferme', new.payment_id; end if;
      if sign(v_montant) <> sign(v_tx.amount) then raise exception 'Paiement et mouvement de sens contraires'; end if;
    elsif new.kind = 'vente' then
      -- 014 : une vente se rapproche de ce qui a été ENCAISSÉ, donc de son TTC.
      -- 018 : verrou de la vente (plusieurs liens possibles, somme contrôlée).
      select s.total_ttc, true into v_montant, v_trouve from public.sales s join public.seasons se on se.id = s.season_id
        where s.id = new.sale_id and se.farm_id = v_tx.farm_id for update of s;
      if not coalesce(v_trouve, false) then raise exception 'Vente % hors de la ferme', new.sale_id; end if;
      if v_montant is null then
        raise exception 'Vente % : TVA non calculable (catégorie manquante), montant encaissé inconnu', new.sale_id;
      end if;
      if v_tx.amount < 0 then raise exception 'Une vente se rapproche d''un crédit'; end if;
      -- 018 : fin de marché : les espèces arrivent en banque par le dépôt, pas par la vente
      select true, coalesce(sum(e.montant) filter (where e.mode = 'especes'), 0) into v_caisse, v_especes
        from public.sessions_caisse c left join public.encaissements e on e.session_id = c.id
       where c.sale_id = new.sale_id group by c.id;
      if coalesce(v_caisse, false) then
        v_montant := v_montant - v_especes;
        if v_montant <= 0 then
          raise exception 'Fin de marché encaissée en espèces : rapprochez le dépôt en banque des espèces, pas la vente';
        end if;
      end if;
      select coalesce(sum(m.amount), 0) into v_deja from public.bank_matches m
        where m.sale_id = new.sale_id and m.annule_le is null;
      if v_deja + new.amount > v_montant then
        raise exception 'Rapprochement (% €) supérieur au reste à rapprocher de la vente (% €)', new.amount, v_montant - v_deja;
      end if;
    elsif new.kind = 'depot' then
      select d.montant into v_montant from public.depots_especes d where d.id = new.depot_id and d.farm_id = v_tx.farm_id;
      if v_montant is null then raise exception 'Dépôt d''espèces % hors de la ferme', new.depot_id; end if;
      if v_tx.amount < 0 then raise exception 'Un dépôt d''espèces se rapproche d''un crédit'; end if;
    end if;
    if v_montant is not null and abs(new.amount) > abs(v_montant) then
      raise exception 'Rapprochement (% €) supérieur au montant de la pièce (% €)', abs(new.amount), abs(v_montant);
    end if;
    return new;
  end if;

  raise exception 'gestion_set_farm : table % inattendue', tg_table_name;
end; $$;

-- 012 + dépôt : un lien défait dont le dépôt est supprimé perd sa cible (set null) ;
-- un dépôt rapproché ne se supprime pas. Le reste est identique.
create or replace function public.gestion_immuable()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'TRUNCATE' then
    raise exception 'Table % : rien ne se supprime dans le flux financier', tg_table_name;
  end if;

  if tg_table_name = 'bank_matches' then
    if tg_op = 'DELETE' then
      raise exception 'Un rapprochement ne se supprime pas : le défaire';
    end if;
    -- Défaire : annule_le posé une fois, rien d'autre
    if old.annule_le is null and new.annule_le is not null
       and (to_jsonb(new) - 'annule_le' - 'annule_par') = (to_jsonb(old) - 'annule_le' - 'annule_par') then
      new.annule_par := auth.uid();
      return new;
    end if;
    -- Lien déjà défait dont la dépense, la vente ou le dépôt est supprimé (on delete set null)
    if old.annule_le is not null
       and ((old.cost_id is not null and new.cost_id is null and (to_jsonb(new) - 'cost_id') = (to_jsonb(old) - 'cost_id'))
            or (old.sale_id is not null and new.sale_id is null and (to_jsonb(new) - 'sale_id') = (to_jsonb(old) - 'sale_id'))
            or (old.depot_id is not null and new.depot_id is null and (to_jsonb(new) - 'depot_id') = (to_jsonb(old) - 'depot_id'))) then
      return new;
    end if;
    raise exception 'Rapprochement figé : il ne peut qu''être défait';
  end if;

  if tg_table_name = 'receipts' then
    -- DELETE : un justificatif rattaché ne se supprime pas
    if old.cost_id is not null or old.payment_id is not null then
      raise exception 'Justificatif rattaché : le détacher avant de le supprimer';
    end if;
    return old;
  end if;

  if tg_table_name = 'costs' or tg_table_name = 'sales' then
    -- DELETE d'une dépense ou d'une vente rapprochée d'un mouvement
    if exists (select 1 from public.bank_matches m
               where m.annule_le is null and (m.cost_id = old.id or m.sale_id = old.id)) then
      raise exception '% rapprochée d''un mouvement bancaire : défaire le rapprochement d''abord',
        case tg_table_name when 'costs' then 'Dépense' else 'Vente' end;
    end if;
    return old;
  end if;

  if tg_table_name = 'depots_especes' then
    if exists (select 1 from public.bank_matches m where m.annule_le is null and m.depot_id = old.id) then
      raise exception 'Dépôt rapproché d''un mouvement bancaire : défaire le rapprochement d''abord';
    end if;
    return old;
  end if;

  -- bank_imports, bank_transactions : ni modification ni suppression
  raise exception 'Table % : un mouvement importé ne se modifie ni ne se supprime', tg_table_name;
end; $$;

create trigger trg_depots_especes_rapproches before delete on public.depots_especes
  for each row execute function public.gestion_immuable();

-- ------------------------------------------------------------
-- F. Droits sur les fonctions
-- ------------------------------------------------------------
revoke execute on function public.especes_proteger_session() from public, anon, authenticated;
revoke execute on function public.gestion_set_farm(), public.gestion_immuable() from public, anon, authenticated;
revoke execute on function
  public.enregistrer_depot(jsonb), public.supprimer_depot(uuid),
  public.enregistrer_mouvement_caisse(jsonb), public.supprimer_mouvement_caisse(uuid)
from public, anon;
grant execute on function
  public.enregistrer_depot(jsonb), public.supprimer_depot(uuid),
  public.enregistrer_mouvement_caisse(jsonb), public.supprimer_mouvement_caisse(uuid)
to authenticated;

-- ------------------------------------------------------------
-- -- down (à exécuter à la main). Les liens « depot » de bank_matches
-- -- doivent d'abord disparaître : la table est immuable (012), donc
-- -- désactiver son trigger le temps de la suppression, en connaissance de cause.
-- alter table public.bank_matches disable trigger trg_bank_matches_immuables;
-- delete from public.bank_matches where kind = 'depot';
-- alter table public.bank_matches enable trigger trg_bank_matches_immuables;
-- -- Une vente couverte par plusieurs liens actifs empêche de recréer l'index :
-- -- select sale_id from public.bank_matches where annule_le is null and sale_id is not null group by 1 having count(*) > 1;
-- drop index public.bank_matches_sale_idx;
-- create unique index bank_matches_sale_actif_uidx on public.bank_matches(sale_id) where annule_le is null and sale_id is not null;
-- drop index public.bank_matches_depot_actif_uidx;
-- alter table public.bank_matches drop constraint bank_matches_check;
-- alter table public.bank_matches add constraint bank_matches_check check (
--   (kind = 'depense' and payment_id is null and sale_id is null and categorie is null and (cost_id is not null or annule_le is not null))
--   or (kind = 'paiement' and cost_id is null and sale_id is null and categorie is null and payment_id is not null)
--   or (kind = 'vente' and cost_id is null and payment_id is null and categorie is null and (sale_id is not null or annule_le is not null))
--   or (kind = 'hors_facture' and cost_id is null and payment_id is null and sale_id is null and categorie is not null));
-- alter table public.bank_matches drop constraint bank_matches_kind_check;
-- alter table public.bank_matches add constraint bank_matches_kind_check check (kind in ('depense', 'paiement', 'vente', 'hors_facture'));
-- -- recréer gestion_set_farm telle que 014 la définit, gestion_immuable telle que 012
-- drop trigger trg_depots_especes_rapproches on public.depots_especes;
-- alter table public.bank_matches drop column depot_id;
-- drop trigger trg_sessions_caisse_deposee on public.sessions_caisse;
-- drop trigger trg_sessions_caisse_deposee_maj on public.sessions_caisse;
-- drop function public.especes_proteger_session();
-- drop function public.supprimer_mouvement_caisse(uuid);
-- drop function public.enregistrer_mouvement_caisse(jsonb);
-- drop function public.supprimer_depot(uuid);
-- drop function public.enregistrer_depot(jsonb);
-- drop table public.mouvements_caisse;
-- drop table public.depot_retraits;
-- drop table public.depots_especes;
-- ------------------------------------------------------------
