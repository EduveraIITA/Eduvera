CREATE OR REPLACE FUNCTION accommodation_physical_topology_guard() RETURNS trigger LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
DECLARE residential_descendant boolean; invalid_parent boolean;
BEGIN
 PERFORM pg_advisory_xact_lock(hashtextextended('accommodation-capacity:'||OLD.school_id::text,0));
 IF TG_TABLE_NAME='campus_spaces' THEN
  WITH RECURSIVE descendants AS(
   SELECT id,ARRAY[id] AS visited FROM campus_spaces WHERE school_id=OLD.school_id AND id=OLD.id
   UNION ALL SELECT child.id,parent.visited||child.id FROM campus_spaces child JOIN descendants parent ON child.parent_space_id=parent.id WHERE child.school_id=OLD.school_id AND NOT child.id=ANY(parent.visited))
  SELECT EXISTS(SELECT 1 FROM accommodation_rooms room JOIN descendants ON descendants.id=room.space_id WHERE room.school_id=OLD.school_id AND room.active) INTO residential_descendant;
  IF residential_descendant THEN
   IF NEW.status<>'active' OR NEW.kind='virtual' OR NEW.campus_id IS DISTINCT FROM OLD.campus_id THEN
    RAISE EXCEPTION 'End active residential use before inactivating or moving this place to a different campus.'
      USING ERRCODE='23514', CONSTRAINT='accommodation_space_active_hierarchy';
   END IF;
   IF NEW.parent_space_id IS DISTINCT FROM OLD.parent_space_id AND NEW.parent_space_id IS NOT NULL THEN
    -- A breadcrumb correction preserves the site and residential record. The
    -- destination must keep every room under an active physical campus path.
    WITH RECURSIVE ancestors AS (
     SELECT id,parent_space_id,campus_id,status,kind,ARRAY[id] AS visited
     FROM campus_spaces WHERE school_id=OLD.school_id AND id=NEW.parent_space_id
     UNION ALL
     SELECT parent.id,parent.parent_space_id,parent.campus_id,parent.status,parent.kind,child.visited||parent.id
     FROM campus_spaces parent JOIN ancestors child ON parent.id=child.parent_space_id
     WHERE parent.school_id=OLD.school_id AND NOT parent.id=ANY(child.visited) AND cardinality(child.visited)<33
    )
    SELECT NOT EXISTS(SELECT 1 FROM ancestors) OR COALESCE(bool_or(
     id=NEW.id OR status<>'active' OR kind='virtual' OR campus_id<>NEW.campus_id
     OR parent_space_id=ANY(visited) OR cardinality(visited)>=33
    ),false) INTO invalid_parent FROM ancestors;
    IF invalid_parent THEN
     RAISE EXCEPTION 'Choose an active physical parent in the same campus for this residential place.'
       USING ERRCODE='23514', CONSTRAINT='accommodation_space_active_hierarchy';
    END IF;
   END IF;
  END IF;
 ELSIF TG_TABLE_NAME='institution_campuses' THEN
  IF NEW.status<>'active' AND EXISTS(SELECT 1 FROM accommodation_rooms room JOIN campus_spaces space ON space.id=room.space_id AND space.school_id=room.school_id WHERE space.campus_id=OLD.id AND room.school_id=OLD.school_id AND room.active) THEN RAISE EXCEPTION 'This campus still has active residential rooms.' USING ERRCODE='23514';END IF;
 ELSIF TG_TABLE_NAME='campus_resource_holdings' THEN
  IF EXISTS(SELECT 1 FROM accommodation_places WHERE school_id=OLD.school_id AND holding_id=OLD.id AND active) AND ROW(NEW.space_id,NEW.campus_id,NEW.resource_type_id,NEW.state) IS DISTINCT FROM ROW(OLD.space_id,OLD.campus_id,OLD.resource_type_id,OLD.state) THEN RAISE EXCEPTION 'End or correct the named-place furniture link before relocating, retyping or retiring that holding.' USING ERRCODE='23514';END IF;
 ELSIF TG_TABLE_NAME='campus_resource_types' THEN
  IF (NEW.tracking_mode<>'individual' OR NOT NEW.is_active) AND EXISTS(SELECT 1 FROM accommodation_places place JOIN campus_resource_holdings holding ON holding.id=place.holding_id AND holding.school_id=place.school_id WHERE place.school_id=OLD.school_id AND holding.resource_type_id=OLD.id AND place.active) THEN RAISE EXCEPTION 'This resource type still identifies active named-place furniture.' USING ERRCODE='23514';END IF;
 END IF;RETURN NEW;
END $$;
