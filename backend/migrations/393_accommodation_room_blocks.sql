CREATE TABLE accommodation_room_blocks (
  id uuid PRIMARY KEY, school_id uuid NOT NULL, room_id uuid NOT NULL,
  starts_at timestamptz NOT NULL, ends_at timestamptz NOT NULL CHECK(ends_at>starts_at),
  reason text NOT NULL CHECK(length(trim(reason)) BETWEEN 3 AND 500),
  active boolean NOT NULL, revision integer NOT NULL CHECK(revision>0),
  created_at timestamptz NOT NULL, updated_at timestamptz NOT NULL,
  UNIQUE(school_id,id), FOREIGN KEY(room_id,school_id) REFERENCES accommodation_rooms(id,school_id) ON DELETE RESTRICT
);
CREATE INDEX accommodation_room_block_period_idx ON accommodation_room_blocks(school_id,room_id,starts_at,ends_at) WHERE active;
ALTER TABLE accommodation_setup_receipts DROP CONSTRAINT accommodation_setup_receipts_kind_check;
ALTER TABLE accommodation_setup_receipts ADD CONSTRAINT accommodation_setup_receipts_kind_check CHECK(kind IN('room_type','room','place','room_block'));
-- Capacity checks and room blocking both use the existing space-use lock.
ALTER FUNCTION accommodation_assert_capacity(uuid,uuid,uuid,uuid,uuid,timestamptz,timestamptz,boolean) RENAME TO accommodation_assert_capacity_before_blocks;
CREATE FUNCTION accommodation_assert_capacity(tenant uuid,target_room uuid,excluded uuid,resident uuid,target_place uuid,starts timestamptz,ends timestamptz,physical boolean)
RETURNS void LANGUAGE plpgsql SECURITY INVOKER SET search_path=public AS $$
BEGIN
  PERFORM accommodation_assert_capacity_before_blocks(tenant,target_room,excluded,resident,target_place,starts,ends,physical);
  IF EXISTS(SELECT 1 FROM accommodation_room_blocks b WHERE b.school_id=tenant AND b.room_id=target_room AND b.active AND tstzrange(b.starts_at,b.ends_at,'[)')&&tstzrange(starts,ends,'[)')) THEN
    RAISE EXCEPTION 'Room is blocked for maintenance in the selected interval' USING ERRCODE='23514';
  END IF;
END $$;
