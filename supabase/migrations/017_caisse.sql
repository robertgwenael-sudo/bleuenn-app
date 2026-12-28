-- ============================================================
-- 017 : fin de marché (caisse) : encaissements par moyen de paiement,
--       fond de caisse, vente correspondante
-- ============================================================
-- ÉCRITE, NON APPLIQUÉE. À rejouer d'abord dans une transaction de test
-- (owner, membre, compte étranger, anonyme) terminée par un rollback.
-- À appliquer APRÈS 014 (sales_set_total réécrite ici) et 016 (seasons.year).
--
-- Besoin (Marine, 12/2026) : à la fin de chaque marché, saisir en une fois le
-- chiffre d'affaires encaissé, ventilé par moyen de paiement (espèces, Wero,
-- chèque, autre), et tenir le fond de caisse. La comptable a demandé un
-- « tableau de caisse » : ce journal doit pouvoir l'alimenter.
--
-- Choix :
--  * sessions_caisse : une ligne par fin de marché (ferme, date, canal, lieu
--    « Marché de Merville », fond au départ, espèces comptées à la fin, fond
--    laissé pour la prochaine fois ; retrait = comptées − fond laissé, colonne
--    générée). L'écart de caisse (comptées − (fond de départ + ventes en
--    espèces)) n'est pas stocké : il se lit des encaissements, toujours juste.
--  * encaissements : un montant TTC par moyen de paiement et par fin de
--    marché (un seul « autre », avec un libellé facultatif).
--  * caisse_tva : ventilation du TTC encaissé par catégorie de TVA de la
--    ferme (farm_vat_rates, 014), taux recopié et figé. Elle n'est PAS portée
--    par les encaissements : au marché, on sait combien on a encaissé en
--    espèces et combien de compositions on a vendues, pas les compositions
--    payées en espèces. Somme de la ventilation = somme des encaissements,
--    contrôlée à l'écriture.
--  * LE TTC SAISI EST LA VÉRITÉ. Une vente au marché est encaissée TTC : la
--    TVA s'en déduit, par taux, sur le total TTC de ce taux :
--        TVA du taux = round(TTC du taux × taux / (10000 + taux), 2)
--        HT = TTC − TVA.
--    Le modèle de 014 part du HT (TVA = round(HT × taux), TTC = HT + TVA) et
--    ne retombe pas toujours sur le TTC encaissé : 430,04 € TTC à 10 % donne
--    TVA 39,09 et HT 390,95, mais round(390,95 × 10 %) = 39,10, soit
--    430,05 € TTC. Environ un montant sur onze à 10 % diffère ainsi d'un
--    centime. Enregistrer la vente en HT aurait faussé l'encaissé, donc le
--    rapprochement bancaire et le tableau de caisse. sales_set_total reçoit une branche
--    « fin de marché » qui part du TTC (section D) ; le reste de 014 est
--    inchangé.
--  * La vente correspondante est créée dans `sales` (canal choisi, client =
--    lieu, cultures_sold = « Fin de marché », sans lignes, tiges 0) : CA,
--    tableau de bord, gestion (total_ttc encaissé le jour même), rentabilité
--    et exports la voient sans changement. sales.total reste le HT.
--  * Saison de la vente : celle de l'année civile de la date (016) ; à
--    défaut (saison pas encore créée), la saison fournie par l'appli (saison
--    active), qui doit être de la même ferme.
--  * Écritures UNIQUEMENT par enregistrer_fin_de_marche(p) et
--    supprimer_fin_de_marche(id), SECURITY DEFINER avec contrôle explicite
--    d'appartenance à la ferme (my_farm_ids) : les invariants (ventilation =
--    encaissé, fond laissé ≤ comptées, vente et session d'un bloc) ne peuvent
--    pas être contournés par une écriture directe. Les tables ne sont
--    accordées qu'en lecture.
--  * Une vente de fin de marché ne se facture pas (vente au comptant à des
--    particuliers) et ne se supprime pas depuis l'écran Ventes : triggers
--    explicites (section E).
--
-- RLS : les trois tables ont farm_id, lues par l'équipe (farm_id in
-- my_farm_ids()), jamais écrites directement (aucun droit d'écriture).
--   owner   : saisit, modifie, supprime, lit ;
--   membre  : idem (au marché, c'est souvent une salariée qui tient la caisse,
--             comme pour les ventes, ouvertes aux membres depuis 004) ;
--   étranger: ne voit rien, toute écriture refusée (ferme hors my_farm_ids) ;
--   anonyme : aucun droit (revoke), auth.uid() null refusé.
-- Aucune policy de lecture ne dépend d'une ligne insérée dans la même
-- instruction : my_farm_ids lit farm_members, que ces écritures ne touchent pas.
-- Retour arrière : bloc « -- down » commenté en fin de fichier.
-- ============================================================

-- ------------------------------------------------------------
-- A. Tables
-- ------------------------------------------------------------
create table public.sessions_caisse (
  id               uuid primary key default gen_random_uuid(),
  farm_id          uuid not null references public.farms(id) on delete cascade,
  season_id        uuid not null references public.seasons(id) on delete cascade,
  -- NO ACTION : supprimée avec la saison (cascade) ; jamais seule (trigger E)
  sale_id          uuid not null unique references public.sales(id),
  date             date not null,
  channel          text not null default 'Marché'
                   check (channel in ('Marché','Fleuriste','Abonnements','Mariage','Deuil')),
  lieu             text not null check (length(trim(lieu)) > 0 and length(lieu) <= 120),
  fond_debut       numeric(12,2) not null default 0 check (fond_debut >= 0),
  especes_comptees numeric(12,2) check (especes_comptees >= 0),
  fond_fin         numeric(12,2) check (fond_fin >= 0),
  retrait          numeric(12,2) generated always as (especes_comptees - fond_fin) stored,
  notes            text,
  created_by       uuid default auth.uid() references public.profiles(id) on delete set null,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint sessions_caisse_fond_laisse_check
    check (fond_fin is null or (especes_comptees is not null and fond_fin <= especes_comptees))
);
create index sessions_caisse_farm_idx on public.sessions_caisse(farm_id, date desc);
create index sessions_caisse_season_idx on public.sessions_caisse(season_id);
comment on table public.sessions_caisse is
  'Fin de marché : fond de caisse et vente globale du jour (017). Écrite par enregistrer_fin_de_marche seulement.';
comment on column public.sessions_caisse.lieu is 'Lieu de vente, ex. « Marché de Merville ». Recopié dans sales.client.';
comment on column public.sessions_caisse.especes_comptees is 'Espèces comptées en fin de marché, fond compris. NULL = non comptées (écart non calculable).';
comment on column public.sessions_caisse.fond_fin is 'Fond laissé dans la caisse pour la prochaine fois.';
comment on column public.sessions_caisse.retrait is 'Espèces retirées de la caisse (dépôt en banque) = comptées − fond laissé.';

create table public.encaissements (
  id         uuid primary key default gen_random_uuid(),
  session_id uuid not null references public.sessions_caisse(id) on delete cascade,
  farm_id    uuid not null references public.farms(id) on delete cascade,
  mode       text not null check (mode in ('especes','wero','cheque','autre')),
  libelle    text check (libelle is null or (mode = 'autre' and length(trim(libelle)) between 1 and 80)),
  montant    numeric(12,2) not null check (montant > 0),
  unique (session_id, mode)
);
create index encaissements_farm_idx on public.encaissements(farm_id);
comment on table public.encaissements is 'Montant TTC encaissé par moyen de paiement lors d''une fin de marché (017).';

create table public.caisse_tva (
  id           uuid primary key default gen_random_uuid(),
  session_id   uuid not null references public.sessions_caisse(id) on delete cascade,
  farm_id      uuid not null references public.farms(id) on delete cascade,
  vat_rate_id  uuid references public.farm_vat_rates(id) on delete set null,
  libelle_tva  text not null,
  taux_tva_pb  integer not null check (taux_tva_pb between 0 and 10000),
  montant_ttc  numeric(12,2) not null check (montant_ttc > 0),
  unique (session_id, vat_rate_id)
);
create index caisse_tva_farm_idx on public.caisse_tva(farm_id);
comment on table public.caisse_tva is
  'Ventilation du TTC d''une fin de marché par catégorie de TVA, taux et libellé figés (017).';

-- ------------------------------------------------------------
-- B. RLS : lecture par l'équipe de la ferme, aucune écriture directe
-- ------------------------------------------------------------
alter table public.sessions_caisse enable row level security;
alter table public.encaissements   enable row level security;
alter table public.caisse_tva      enable row level security;

create policy "fins de marché : lecture équipe" on public.sessions_caisse for select to authenticated
  using (farm_id in (select public.my_farm_ids()));
create policy "encaissements : lecture équipe" on public.encaissements for select to authenticated
  using (farm_id in (select public.my_farm_ids()));
create policy "ventilation TVA de caisse : lecture équipe" on public.caisse_tva for select to authenticated
  using (farm_id in (select public.my_farm_ids()));

revoke all on public.sessions_caisse, public.encaissements, public.caisse_tva from public, anon;
revoke insert, update, delete, truncate, references, trigger
  on public.sessions_caisse, public.encaissements, public.caisse_tva from authenticated;
grant select on public.sessions_caisse, public.encaissements, public.caisse_tva to authenticated;

-- ------------------------------------------------------------
-- C. Écritures atomiques
-- ------------------------------------------------------------
-- p : {
--   id?          : fin de marché à modifier (absent = création),
--   farm_id, season_id (saison de repli), date, channel, lieu, notes,
--   fond_debut, especes_comptees (null = non comptées), fond_fin,
--   encaissements : [{mode, libelle, montant}]  (montants TTC > 0, un par mode),
--   tva           : [{vat_rate_id, montant}]    (TTC par catégorie ; absent =
--                   tout en « non travaillée » ; ignoré si la ferme n'est pas assujettie)
-- }
-- Renvoie l'id de la fin de marché.
create or replace function public.enregistrer_fin_de_marche(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_id uuid := nullif(p->>'id', '')::uuid;
  v_farm uuid := nullif(p->>'farm_id', '')::uuid;
  v_date date := nullif(p->>'date', '')::date;
  v_channel text := coalesce(nullif(trim(p->>'channel'), ''), 'Marché');
  v_lieu text := nullif(trim(coalesce(p->>'lieu', '')), '');
  v_notes text := nullif(trim(coalesce(p->>'notes', '')), '');
  v_fond_debut numeric := coalesce(nullif(p->>'fond_debut', '')::numeric, 0);
  v_comptees numeric := nullif(p->>'especes_comptees', '')::numeric;
  v_fond_fin numeric := nullif(p->>'fond_fin', '')::numeric;
  v_season uuid;
  v_sale uuid;
  v_assuj boolean;
  v_total numeric;
  v_ventile numeric;
  v_n int;
  v_anciens jsonb := '{}'::jsonb;
  s public.sessions_caisse%rowtype;
  e record;
  r public.farm_vat_rates%rowtype;
begin
  if v_uid is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  if v_farm is null or v_farm not in (select public.my_farm_ids()) then
    raise exception 'Ferme introuvable ou inaccessible' using errcode = '42501';
  end if;
  if v_date is null then raise exception 'Date de la fin de marché requise'; end if;
  if v_lieu is null then raise exception 'Lieu de vente requis (ex. Marché de Merville)'; end if;
  -- Montants : centimes exacts, jamais arrondis en silence
  if v_fond_debut < 0 or v_fond_debut <> round(v_fond_debut, 2) then raise exception 'Fond de caisse au départ invalide : %', v_fond_debut; end if;
  if v_comptees is not null and (v_comptees < 0 or v_comptees <> round(v_comptees, 2)) then
    raise exception 'Espèces comptées invalides : %', v_comptees;
  end if;
  if v_fond_fin is not null then
    if v_comptees is null then raise exception 'Fond laissé saisi sans espèces comptées'; end if;
    if v_fond_fin < 0 or v_fond_fin <> round(v_fond_fin, 2) then raise exception 'Fond laissé invalide : %', v_fond_fin; end if;
    if v_fond_fin > v_comptees then
      raise exception 'Fond laissé (% €) supérieur aux espèces comptées (% €)', v_fond_fin, v_comptees;
    end if;
  end if;

  -- Encaissements : modes connus, un par mode, montants au centime, > 0
  if jsonb_typeof(coalesce(p->'encaissements', '[]'::jsonb)) <> 'array' then raise exception 'Encaissements : liste attendue'; end if;
  for e in select x.mode, x.libelle, x.montant from jsonb_to_recordset(coalesce(p->'encaissements', '[]'::jsonb))
             as x(mode text, libelle text, montant numeric) loop
    if e.mode is null or e.mode not in ('especes','wero','cheque','autre') then raise exception 'Moyen de paiement inconnu : %', e.mode; end if;
    if e.montant is null or e.montant <= 0 or e.montant <> round(e.montant, 2) then
      raise exception 'Montant invalide pour % : %', e.mode, e.montant;
    end if;
  end loop;
  select count(*), count(distinct x.mode), coalesce(sum(x.montant), 0) into v_n, v_ventile, v_total
    from jsonb_to_recordset(coalesce(p->'encaissements', '[]'::jsonb)) as x(mode text, montant numeric);
  if v_n = 0 or v_total <= 0 then raise exception 'Aucun encaissement saisi'; end if;
  if v_ventile <> v_n then raise exception 'Un seul montant par moyen de paiement'; end if;

  -- Saison : celle de l'année civile de la date, sinon celle fournie (même ferme)
  select se.id into v_season from public.seasons se
   where se.farm_id = v_farm and se.year = extract(year from v_date)::int
   order by se.is_active desc nulls last, se.created_at limit 1;
  if v_season is null then
    select se.id into v_season from public.seasons se
     where se.id = nullif(p->>'season_id', '')::uuid and se.farm_id = v_farm;
  end if;
  if v_season is null then
    raise exception 'Aucune saison % pour cette ferme : créez-la avant de saisir cette fin de marché', extract(year from v_date)::int;
  end if;

  if v_id is null then
    insert into public.sales (season_id, user_id, date, channel, client, cultures_sold, notes, tiges, prix_unitaire)
    values (v_season, v_uid, v_date, v_channel, v_lieu, 'Fin de marché', v_notes, 0, 0)
    returning id into v_sale;
    insert into public.sessions_caisse (farm_id, season_id, sale_id, date, channel, lieu, fond_debut,
      especes_comptees, fond_fin, notes, created_by)
    values (v_farm, v_season, v_sale, v_date, v_channel, v_lieu, v_fond_debut, v_comptees, v_fond_fin, v_notes, v_uid)
    returning id into v_id;
  else
    select * into s from public.sessions_caisse where id = v_id for update;
    if not found or s.farm_id <> v_farm then raise exception 'Fin de marché introuvable ou inaccessible' using errcode = '42501'; end if;
    v_sale := s.sale_id;
    -- Taux figés à la première saisie, repris tels quels pour les mêmes catégories
    select coalesce(jsonb_object_agg(t.vat_rate_id::text, jsonb_build_object('pb', t.taux_tva_pb, 'lib', t.libelle_tva)), '{}'::jsonb)
      into v_anciens from public.caisse_tva t where t.session_id = v_id and t.vat_rate_id is not null;
    update public.sales set season_id = v_season, date = v_date, channel = v_channel, client = v_lieu, notes = v_notes
     where id = v_sale;
    update public.sessions_caisse set season_id = v_season, date = v_date, channel = v_channel, lieu = v_lieu,
      fond_debut = v_fond_debut, especes_comptees = v_comptees, fond_fin = v_fond_fin, notes = v_notes, updated_at = now()
     where id = v_id;
    delete from public.encaissements where session_id = v_id;
    delete from public.caisse_tva where session_id = v_id;
  end if;

  insert into public.encaissements (session_id, farm_id, mode, libelle, montant)
  select v_id, v_farm, x.mode, case when x.mode = 'autre' then nullif(trim(coalesce(x.libelle, '')), '') end, x.montant
    from jsonb_to_recordset(p->'encaissements') as x(mode text, libelle text, montant numeric);

  -- Ventilation TVA (ferme assujettie au jour de la vente : régime figé sur la vente, 014)
  select s2.assujettie_tva into v_assuj from public.sales s2 where s2.id = v_sale;
  if v_assuj then
    if p->'tva' is null or jsonb_typeof(p->'tva') = 'null' or jsonb_array_length(p->'tva') = 0 then
      select * into r from public.farm_vat_rates
       where farm_id = v_farm and categorie = 'non_travaillee' and actif order by ordre limit 1;
      if r.id is null then
        raise exception 'Aucun taux de TVA actif « non travaillée » pour cette ferme : complétez les réglages de facturation';
      end if;
      insert into public.caisse_tva (session_id, farm_id, vat_rate_id, libelle_tva, taux_tva_pb, montant_ttc)
      values (v_id, v_farm, r.id, coalesce(v_anciens->r.id::text->>'lib', r.libelle),
              coalesce((v_anciens->r.id::text->>'pb')::int, r.taux_pb), v_total);
    else
      for e in select x.vat_rate_id, x.montant from jsonb_to_recordset(p->'tva') as x(vat_rate_id uuid, montant numeric) loop
        if e.montant is null or e.montant < 0 or e.montant <> round(e.montant, 2) then
          raise exception 'Montant TTC par catégorie de TVA invalide : %', e.montant;
        end if;
        continue when e.montant = 0;
        select * into r from public.farm_vat_rates where id = e.vat_rate_id and farm_id = v_farm;
        if r.id is null then raise exception 'Catégorie de TVA % introuvable pour cette ferme', e.vat_rate_id; end if;
        if not r.actif and not (v_anciens ? r.id::text) then raise exception 'Catégorie de TVA « % » désactivée', r.libelle; end if;
        insert into public.caisse_tva (session_id, farm_id, vat_rate_id, libelle_tva, taux_tva_pb, montant_ttc)
        values (v_id, v_farm, r.id, coalesce(v_anciens->r.id::text->>'lib', r.libelle),
                coalesce((v_anciens->r.id::text->>'pb')::int, r.taux_pb), e.montant);
      end loop;
      select coalesce(sum(montant_ttc), 0) into v_ventile from public.caisse_tva where session_id = v_id;
      if v_ventile <> v_total then
        raise exception 'Ventilation TVA (% €) différente du total encaissé (% €)', v_ventile, v_total;
      end if;
    end if;
  end if;

  -- Totaux de la vente recalculés depuis le TTC (sales_set_total, section D)
  update public.sales set total = total where id = v_sale;
  return v_id;
end; $$;

-- Suppression : la fin de marché, ses encaissements, sa ventilation et sa vente.
-- Refusée (par les triggers 010 et 012) si la vente est facturée ou rapprochée.
create or replace function public.supprimer_fin_de_marche(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
declare s public.sessions_caisse%rowtype;
begin
  if auth.uid() is null then raise exception 'Connexion requise' using errcode = '42501'; end if;
  select * into s from public.sessions_caisse where id = p_id for update;
  if not found or s.farm_id not in (select public.my_farm_ids()) then
    raise exception 'Fin de marché introuvable ou inaccessible' using errcode = '42501';
  end if;
  delete from public.sessions_caisse where id = p_id;  -- encaissements et ventilation en cascade
  delete from public.sales where id = s.sale_id;
end; $$;

-- ------------------------------------------------------------
-- D. Totaux de la vente : branche « fin de marché » (TTC saisi = vérité)
-- ------------------------------------------------------------
-- Identique à 014 pour toute autre vente.
create or replace function public.sales_set_total()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_n int; v_ht numeric; v_sans int; v_tva numeric; r public.farm_vat_rates%rowtype;
        v_caisse uuid; v_ttc numeric; v_ventile numeric;
begin
  if tg_op = 'INSERT' then
    select coalesce(b.assujettie_tva, false), se.farm_id into new.assujettie_tva, r.farm_id
      from public.seasons se left join public.farm_billing b on b.farm_id = se.farm_id where se.id = new.season_id;
    new.assujettie_tva := coalesce(new.assujettie_tva, false);
    new.vat_rate_id := null; new.taux_tva_pb := null;
    if new.assujettie_tva then
      select * into r from public.farm_vat_rates
       where farm_id = r.farm_id and categorie = 'non_travaillee' and actif order by ordre limit 1;
      new.vat_rate_id := r.id; new.taux_tva_pb := r.taux_pb;
    end if;
  else
    -- Régime et catégorie par défaut figés à la création
    new.assujettie_tva := old.assujettie_tva;
    new.vat_rate_id := old.vat_rate_id;
    new.taux_tva_pb := old.taux_tva_pb;
  end if;

  -- 017 : vente d'une fin de marché. TTC = somme des encaissements ; TVA par
  -- taux sur le TTC de ce taux ; HT = TTC − TVA. Les lignes et tiges × prix
  -- sont ignorés.
  select c.id into v_caisse from public.sessions_caisse c where c.sale_id = new.id;
  if v_caisse is not null then
    select coalesce(sum(e.montant), 0) into v_ttc from public.encaissements e where e.session_id = v_caisse;
    if not new.assujettie_tva then
      v_tva := 0;
    else
      select coalesce(sum(m), 0), coalesce(sum(round(m * t / (10000.0 + t), 2)), 0) into v_ventile, v_tva
        from (select taux_tva_pb as t, sum(montant_ttc) as m from public.caisse_tva
               where session_id = v_caisse group by taux_tva_pb) x;
      if v_ventile <> v_ttc then
        raise exception 'Fin de marché : ventilation TVA (% €) différente du total encaissé (% €)', v_ventile, v_ttc;
      end if;
    end if;
    new.total := v_ttc - v_tva;
    new.total_ht := new.total;
    new.total_tva := v_tva;
    new.total_ttc := v_ttc;
    return new;
  end if;

  select count(*), coalesce(sum(line_total), 0), count(*) filter (where taux_tva_pb is null)
    into v_n, v_ht, v_sans from public.sale_lines where sale_id = new.id;
  if v_n = 0 then
    -- Vente sans lignes : comportement historique, total = tiges × prix
    new.total := round(coalesce(new.tiges, 0)::numeric * coalesce(new.prix_unitaire, 0), 2);
    v_ht := new.total;
    if new.taux_tva_pb is null then v_sans := 1;
    else v_sans := 0; v_tva := round(v_ht * new.taux_tva_pb / 10000.0, 2); end if;
  else
    new.total := v_ht;
    select coalesce(sum(round(b * t / 10000.0, 2)), 0) into v_tva
      from (select taux_tva_pb as t, sum(line_total) as b from public.sale_lines
             where sale_id = new.id and taux_tva_pb is not null group by taux_tva_pb) x;
  end if;
  new.total_ht := v_ht;
  new.total_tva := case when not new.assujettie_tva then 0 when v_sans > 0 then null else v_tva end;
  new.total_ttc := new.total_ht + new.total_tva;  -- NULL si TVA non calculable
  return new;
end; $$;

-- ------------------------------------------------------------
-- E. Une vente de fin de marché ne se facture pas, ne se supprime pas seule,
--    et ne reçoit pas de lignes
-- ------------------------------------------------------------
create or replace function public.caisse_proteger_vente()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_table_name = 'invoice_sales' then
    if exists (select 1 from public.sessions_caisse c where c.sale_id = new.sale_id) then
      raise exception 'Vente de fin de marché : encaissée au comptant, elle ne se facture pas';
    end if;
    return new;
  end if;
  if tg_table_name = 'sale_lines' then
    if exists (select 1 from public.sessions_caisse c where c.sale_id = new.sale_id) then
      raise exception 'Vente de fin de marché : elle se modifie depuis l''écran Fin de marché';
    end if;
    return new;
  end if;
  -- sales, DELETE. Une suppression en cascade (saison supprimée) emporte aussi
  -- la fin de marché : on la laisse passer (profondeur de trigger > 1).
  if pg_trigger_depth() = 1 and exists (select 1 from public.sessions_caisse c where c.sale_id = old.id) then
    raise exception 'Vente de fin de marché : supprimez-la depuis l''écran Fin de marché';
  end if;
  return old;
end; $$;

create trigger trg_invoice_sales_caisse before insert on public.invoice_sales
  for each row execute function public.caisse_proteger_vente();
create trigger trg_sale_lines_caisse before insert or update of sale_id on public.sale_lines
  for each row execute function public.caisse_proteger_vente();
create trigger trg_sales_caisse before delete on public.sales
  for each row execute function public.caisse_proteger_vente();

-- ------------------------------------------------------------
-- F. Droits sur les fonctions
-- ------------------------------------------------------------
revoke execute on function public.caisse_proteger_vente() from public, anon, authenticated;
revoke execute on function public.sales_set_total() from public, anon, authenticated;
revoke execute on function public.enregistrer_fin_de_marche(jsonb), public.supprimer_fin_de_marche(uuid) from public, anon;
grant execute on function public.enregistrer_fin_de_marche(jsonb), public.supprimer_fin_de_marche(uuid) to authenticated;

-- ------------------------------------------------------------
-- -- down (à exécuter à la main ; les ventes de fin de marché restent dans
-- -- `sales` comme ventes sans lignes : leurs totaux, figés, ne bougent plus
-- -- tant qu'on ne les modifie pas)
-- drop trigger trg_sales_caisse on public.sales;
-- drop trigger trg_sale_lines_caisse on public.sale_lines;
-- drop trigger trg_invoice_sales_caisse on public.invoice_sales;
-- drop function public.caisse_proteger_vente();
-- drop function public.supprimer_fin_de_marche(uuid);
-- drop function public.enregistrer_fin_de_marche(jsonb);
-- -- recréer sales_set_total telle que 014 (section C bis) la définit
-- drop table public.caisse_tva;
-- drop table public.encaissements;
-- drop table public.sessions_caisse;
-- ------------------------------------------------------------
