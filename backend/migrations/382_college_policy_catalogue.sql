-- Higher education needs its own policy register. Seed catalogue suggestions
-- only; institution applicability, drafting, review and adoption remain explicit.
ALTER TABLE institution_policy_families
  DROP CONSTRAINT institution_policy_families_default_audiences_check,
  ADD CONSTRAINT institution_policy_families_default_audiences_check CHECK (default_audiences <@ ARRAY['admin','staff','guardian','student','member']::text[]);
ALTER TABLE institution_policy_versions
  DROP CONSTRAINT institution_policy_versions_audience_roles_check,
  ADD CONSTRAINT institution_policy_versions_audience_roles_check CHECK (audience_roles <@ ARRAY['admin','staff','guardian','student','member']::text[]);
ALTER TABLE institution_policy_acknowledgements
  DROP CONSTRAINT institution_policy_acknowledgements_membership_role_check,
  ADD CONSTRAINT institution_policy_acknowledgements_membership_role_check CHECK (membership_role IN ('admin','staff','guardian','student','member'));

-- Assigned-work invitations do not confer institution-wide member policies.
CREATE OR REPLACE FUNCTION validate_policy_acknowledgement()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE version_status varchar; audiences text[]; active_member boolean;
BEGIN
  SELECT status,audience_roles INTO version_status,audiences FROM institution_policy_versions
    WHERE id=NEW.policy_version_id AND school_id=NEW.school_id;
  SELECT EXISTS(SELECT 1 FROM school_memberships WHERE school_id=NEW.school_id AND user_id=NEW.user_id
    AND role=NEW.membership_role AND is_active AND (role<>'member' OR access_scope='campus')) INTO active_member;
  IF version_status IS DISTINCT FROM 'published' OR NOT (NEW.membership_role=ANY(audiences)) OR NOT active_member THEN
    RAISE EXCEPTION 'Acknowledgement requires an active audience membership and published version' USING ERRCODE='23514';
  END IF;
  RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION validate_policy_acknowledgement() FROM PUBLIC;

-- Use the current published audience for event and notification visibility;
-- the event's frozen recipient list by itself is insufficient authorization.
ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) RENAME TO event_user_is_authorized_before_college_policies;
CREATE FUNCTION event_user_is_authorized(event_school_id uuid,event_name text,event_payload jsonb,candidate_user_id uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT CASE WHEN event_name IN ('governance.policy.published','governance.policy.acknowledged') THEN EXISTS (
    SELECT 1 FROM institution_policy_versions version
    JOIN school_memberships membership ON membership.school_id=version.school_id AND membership.user_id=candidate_user_id
      AND membership.is_active AND membership.role=ANY(version.audience_roles)
      AND (membership.role<>'member' OR membership.access_scope='campus')
    JOIN users account ON account.id=membership.user_id AND account.is_active
    WHERE version.school_id=event_school_id AND version.id::text=event_payload->>'version_id' AND version.status='published'
      AND (event_name='governance.policy.published' OR EXISTS (
        SELECT 1 FROM institution_policy_acknowledgements acknowledgement
        WHERE acknowledgement.school_id=version.school_id AND acknowledgement.policy_version_id=version.id AND acknowledgement.user_id=candidate_user_id
      ))
  ) ELSE event_user_is_authorized_before_college_policies(event_school_id,event_name,event_payload,candidate_user_id) END
$$;
REVOKE ALL ON FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) FROM PUBLIC;

CREATE FUNCTION seed_college_policy_catalogue(target_school uuid)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  INSERT INTO institution_policy_families(school_id,code,title,category,capability_pack,applicable_institution_kinds,source_references,default_audiences,default_requires_acknowledgement,risk_level,guidance,sort_order)
  SELECT target_school,t.code,t.title,t.category,'india_college_core',ARRAY['college','hybrid'],t.sources::jsonb,t.audiences,t.ack,t.risk,t.guidance,t.sort_order
  FROM (VALUES
    ('college_grievances','Learner grievances and appeals','student_operations','[{"label":"UGC student grievance regulations, 2023","url":"https://www.ugc.gov.in/pdfnews/4675881_Regulation.pdf"}]',ARRAY['admin','staff','student','member'],true,'high','Confirm the applicable grievance committee and university appeal arrangements. Record intake, escalation, response times and confidential handling.',10),
    ('college_anti_ragging','Anti-ragging and campus conduct','safeguarding','[{"label":"UGC anti-ragging regulations, 2009 and amendments","url":"https://www.ugc.gov.in/regulations/UGC_Regulations_Student_Centric"}]',ARRAY['admin','staff','student','member'],true,'high','Review the applicable anti-ragging provisions. Name reporting channels, prevention activities, response ownership and escalation. Keep case details restricted.',20),
    ('college_sexual_harassment','Prevention of sexual harassment','safeguarding','[{"label":"UGC sexual harassment regulations for higher education, 2015","url":"https://www.ugc.gov.in/regulations/UGC_Regulations_Student_Centric"}]',ARRAY['admin','staff','student','member'],true,'high','Confirm the applicable statutory process and committee structure for employees and learners. Define confidential reporting, protection and response without retaining allegations in policies.',30),
    ('college_admission_progression','Admissions, registration and progression','student_operations','[{"label":"UGC university regulations and guidance","url":"https://www.ugc.gov.in/regulations/UGC_Regulations_university"}]',ARRAY['admin','staff','student','member'],false,'standard','Record the applicable programme entry, registration, credits, progression, withdrawal and transfer rules from the awarding or affiliating institution.',40),
    ('college_assessment_integrity','Assessment and academic integrity','student_operations','[]',ARRAY['admin','staff','student','member'],true,'high','Record approved examination rules, academic integrity, moderation, result review and appeals. Identify the authority responsible for programme-specific rules.',50),
    ('college_attendance','Attendance and participation','student_operations','[]',ARRAY['admin','staff','student','member'],false,'standard','Define attendance or participation evidence, exceptions, corrections and applicable programme requirements. Review university or programme regulations before adoption.',60),
    ('college_fees_refunds','Fees, refunds and payment arrangements','finance','[{"label":"UGC fee refund notice 2025-26","url":"https://www.ugc.gov.in/pdfnews/1857727_Fee-Refund-Policy-2025-26.pdf"}]',ARRAY['admin','staff','student','member'],true,'high','Confirm the current applicable fee refund directions and approved institutional fee rules. Record payment, receipt, refund, self-payer and authorised payment-arrangement procedures and limits.',70),
    ('college_equity_access','Equity and accessibility','inclusion','[{"label":"UGC equity regulations and student guidance","url":"https://www.ugc.gov.in/regulations/UGC_Regulations_Student_Centric"}]',ARRAY['admin','staff','student','member'],false,'high','Confirm the current applicable equality and disability requirements. Specify accessible learning, adjustments and a protected accommodation route.',80),
    ('college_privacy_records','Privacy and academic records','privacy','[{"label":"Digital Personal Data Protection framework","url":"https://www.meity.gov.in/data-protection-framework"}]',ARRAY['admin','staff','student','member'],true,'high','Review applicable commencement dates, lawful handling, notices, retention and records access. Distinguish adult self-service from guardian authority and protect sensitive records.',90),
    ('college_staff_conduct','Staff professional conduct','staff','[]',ARRAY['admin','staff'],true,'standard','Record employment and professional expectations, reporting channels and review under current applicable institutional and employment rules.',100),
    ('college_health_safety','Health, laboratory and emergency safety','health_safety','[]',ARRAY['admin','staff','student','member'],true,'high','Set emergency arrangements, laboratory training, safety inspections, reporting, responsibilities and restricted information handling for each campus.',110),
    ('college_residential_mobility','Residence, travel and campus access','events_transport','[]',ARRAY['admin','staff','student','member'],false,'high','Review applicability where residences, events or transport are offered. Define adult departures, visitor access, emergency contacts, accessibility and any separately applicable child safeguards.',120),
    ('college_communications','Communications and acceptable use','communications','[]',ARRAY['admin','staff','student','member'],true,'standard','Publish official channels, acceptable use, account security, reporting and communications preferences.',130)
  ) AS t(code,title,category,sources,audiences,ack,risk,guidance,sort_order)
  ON CONFLICT(school_id,code) DO NOTHING;
END $$;
REVOKE ALL ON FUNCTION seed_college_policy_catalogue(uuid) FROM PUBLIC;
SELECT seed_college_policy_catalogue(id) FROM schools;

CREATE FUNCTION seed_new_college_policy_catalogue()
RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  PERFORM seed_college_policy_catalogue(NEW.id);
  RETURN NEW;
END $$;
CREATE TRIGGER schools_college_policy_catalogue AFTER INSERT ON schools
  FOR EACH ROW EXECUTE FUNCTION seed_new_college_policy_catalogue();
REVOKE ALL ON FUNCTION seed_new_college_policy_catalogue() FROM PUBLIC;
DO $$ DECLARE owner_name text;
BEGIN
  SELECT pg_get_userbyid(relowner) INTO owner_name FROM pg_class WHERE oid='institution_policy_families'::regclass;
  EXECUTE format('ALTER FUNCTION event_user_is_authorized(uuid,text,jsonb,uuid) OWNER TO %I',owner_name);
  EXECUTE format('ALTER FUNCTION seed_college_policy_catalogue(uuid) OWNER TO %I',owner_name);
  EXECUTE format('ALTER FUNCTION seed_new_college_policy_catalogue() OWNER TO %I',owner_name);
END $$;
