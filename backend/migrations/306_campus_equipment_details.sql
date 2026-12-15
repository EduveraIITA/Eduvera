ALTER TABLE campus_resource_holdings
  ADD COLUMN serial_number varchar(120),
  ADD COLUMN manufacturer varchar(120),
  ADD COLUMN model_name varchar(120),
  ADD COLUMN next_inspection_on date,
  ADD COLUMN expires_on date,
  ADD COLUMN warranty_ends_on date,
  ADD COLUMN maintenance_contract_ends_on date;
