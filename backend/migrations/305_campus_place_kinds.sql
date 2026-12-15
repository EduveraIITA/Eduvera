ALTER TABLE campus_spaces DROP CONSTRAINT campus_spaces_kind_check;
ALTER TABLE campus_spaces ADD CONSTRAINT campus_spaces_kind_check CHECK (kind IN (
  'hostel', 'residential_room', 'building', 'wing', 'floor', 'classroom', 'laboratory', 'library', 'office', 'auditorium', 'seminar_hall',
  'dining_hall', 'clinic', 'server_room', 'sports_area', 'workshop', 'staff_room', 'gate', 'parking', 'outdoor_area', 'virtual', 'other'
));
