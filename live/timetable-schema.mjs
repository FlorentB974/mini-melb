export const timetableSchemaVersion = 1;

export const timetableSchema = `
  PRAGMA user_version = ${timetableSchemaVersion};
  CREATE TABLE generation (version TEXT NOT NULL, checksum TEXT NOT NULL);
  CREATE TABLE feeds (id TEXT PRIMARY KEY) WITHOUT ROWID;
  CREATE TABLE routes (
    feed TEXT NOT NULL, route_id TEXT NOT NULL, route_short_name TEXT NOT NULL,
    route_long_name TEXT NOT NULL, agency_id TEXT NOT NULL, route_type TEXT NOT NULL,
    PRIMARY KEY (feed, route_id)
  ) WITHOUT ROWID;
  CREATE TABLE stops (
    feed TEXT NOT NULL, stop_id TEXT NOT NULL, stop_name TEXT NOT NULL,
    longitude REAL, latitude REAL, parent_station TEXT NOT NULL,
    PRIMARY KEY (feed, stop_id)
  ) WITHOUT ROWID;
  CREATE INDEX stop_children ON stops (feed, parent_station) WHERE parent_station <> '';
  CREATE TABLE calendar (
    feed TEXT NOT NULL, service_id TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
    monday TEXT NOT NULL, tuesday TEXT NOT NULL, wednesday TEXT NOT NULL, thursday TEXT NOT NULL,
    friday TEXT NOT NULL, saturday TEXT NOT NULL, sunday TEXT NOT NULL,
    PRIMARY KEY (feed, service_id)
  ) WITHOUT ROWID;
  CREATE TABLE exceptions (
    feed TEXT NOT NULL, service_id TEXT NOT NULL, date TEXT NOT NULL, exception_type TEXT NOT NULL,
    PRIMARY KEY (feed, service_id, date)
  ) WITHOUT ROWID;
  CREATE TABLE shapes (
    feed TEXT NOT NULL, shape_id TEXT NOT NULL, sequence INTEGER NOT NULL,
    longitude REAL NOT NULL, latitude REAL NOT NULL,
    PRIMARY KEY (feed, shape_id, sequence)
  ) WITHOUT ROWID;
  CREATE TABLE trips (
    feed TEXT NOT NULL, trip_id TEXT NOT NULL, route_id TEXT NOT NULL, service_id TEXT NOT NULL,
    direction_id TEXT NOT NULL, shape_id TEXT NOT NULL, trip_headsign TEXT NOT NULL,
    PRIMARY KEY (feed, trip_id), FOREIGN KEY (feed, route_id) REFERENCES routes (feed, route_id)
  ) WITHOUT ROWID;
  CREATE TABLE stop_times (
    feed TEXT NOT NULL, trip_id TEXT NOT NULL, sequence INTEGER NOT NULL, stop_id TEXT NOT NULL,
    offset INTEGER, arrival_offset INTEGER, headsign TEXT NOT NULL, pickup TEXT NOT NULL, dropoff TEXT NOT NULL,
    PRIMARY KEY (feed, trip_id, sequence),
    FOREIGN KEY (feed, trip_id) REFERENCES trips (feed, trip_id),
    FOREIGN KEY (feed, stop_id) REFERENCES stops (feed, stop_id)
  ) WITHOUT ROWID;
  CREATE INDEX stop_departures ON stop_times (feed, stop_id, offset) WHERE pickup <> '1' AND offset IS NOT NULL;
`;
