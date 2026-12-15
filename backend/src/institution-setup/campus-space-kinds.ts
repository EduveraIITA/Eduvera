export const campusSpaceKinds = [
  "hostel", "residential_room", "building", "wing", "floor", "classroom", "laboratory", "library", "office", "auditorium", "seminar_hall",
  "dining_hall", "clinic", "server_room", "sports_area", "workshop", "staff_room", "gate", "parking", "outdoor_area", "virtual", "other",
] as const;
export type CampusSpaceKind = typeof campusSpaceKinds[number];

const homeRoomKinds = new Set<CampusSpaceKind>(["classroom", "laboratory", "workshop", "auditorium", "seminar_hall"]);
export const isCampusHomeRoomKind = (kind: CampusSpaceKind) => homeRoomKinds.has(kind);
