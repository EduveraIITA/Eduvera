ALTER TABLE campus_resource_types
  ADD COLUMN icon_code text,
  ADD CONSTRAINT campus_resource_types_icon_code_shape
    CHECK (icon_code IS NULL OR icon_code ~ '^[a-z][a-z0-9_-]{0,23}$');

COMMENT ON COLUMN campus_resource_types.icon_code IS 'Optional app-owned resource icon code. Null uses the resource category default.';
