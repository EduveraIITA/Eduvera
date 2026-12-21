-- A replaced responsible person must discard the former Work and agenda item.
-- Authorize only the neutral refresh for the exact accepted reassignment, using
-- the immutable immediately preceding receipt and current canonical account.
ALTER FUNCTION accommodation_event_recipient_valid(uuid,jsonb,uuid)
  RENAME TO accommodation_event_recipient_valid_before_reassignment;
CREATE FUNCTION accommodation_event_recipient_valid(tenant uuid,payload jsonb,actor uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY INVOKER SET search_path=public AS $$
  SELECT accommodation_event_recipient_valid_before_reassignment(tenant,payload,actor)
    OR EXISTS (
      SELECT 1 FROM accommodation_receipts current_receipt
      JOIN accommodation_receipts prior ON prior.school_id=current_receipt.school_id
        AND prior.stay_id=current_receipt.stay_id AND prior.revision=current_receipt.revision-1
      JOIN campus_model_agents agent ON agent.school_id=prior.school_id
        AND agent.person_id IN(prior.coordinator_person_id,prior.recorder_person_id)
      JOIN campus_model_agent_endpoints endpoint ON endpoint.school_id=agent.school_id
        AND endpoint.agent_id=agent.id AND endpoint.endpoint_kind='account' AND endpoint.user_id=actor
      WHERE current_receipt.school_id=tenant AND current_receipt.stay_id::text=payload->>'source_id'
        AND current_receipt.revision::text=payload->>'revision'
        AND current_receipt.command_id::text=payload->>'source_command_id'
        AND current_receipt.action='reassigned'
        AND accommodation_event_source_valid(tenant,'accommodation.updated','accommodation_stay',current_receipt.stay_id,payload)
        AND campus_model_account_person_is_active(tenant,actor,agent.person_id,now())
    )
$$;
